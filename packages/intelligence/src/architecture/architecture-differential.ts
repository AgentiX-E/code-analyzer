// @code-analyzer/intelligence — Architecture differential oracle (R-279, G2)
//
// **The story.** A topology traced by the cross-repository analyser is one parser's opinion. Before a reviewer trusts
// the architecture map, the checkout itself should be asked a second, independent question: what cross-repository
// references are visible in its manifests and sources? This module scans each repository's checkout for four
// syntactic marker classes that do not consult the topology at all — workspace package dependencies
// (`package.json`), module imports of sibling packages (call vs import), HTTP endpoint literals whose host names a
// sibling service, and JSON Schema `$ref` paths that land inside a sibling repository — and compares the result with
// the traced topology.
//
// **What it produces.** An agreement list (facts corroborated by both sources, with the markers that corroborate
// them) and a deterministic conflict queue in which every discrepancy is classified as `topology-only` (traced but
// no source marker — for example a broker-mediated event), `source-only` (a reference in the checkout the topology
// does not record) or `kind-mismatch` (the pair exists on both sides with a different relation kind). The queue is
// ordered and carries file:line markers, so a reviewer can open the exact line and decide.
//
// **What it does not claim.** Markers are textual, not full type-checked resolution: an endpoint literal in a
// comment or a string that merely names a service is treated as a candidate, which is why discrepancies go to a
// queue for review rather than failing silently or rewriting facts. The oracle never mutates the explorer.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import type { CrossRepoDependencyEdge, CrossRepoDependencyKind } from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export const ARCHITECTURE_DERIVATION_PARSERS = [
  'package-json',
  'module-import',
  'http-endpoint',
  'schema-ref',
] as const;
export type ArchitectureDerivationParser = (typeof ARCHITECTURE_DERIVATION_PARSERS)[number];

/** One source location that supports a derived cross-repository edge. */
export interface ArchitectureDerivationMarker {
  readonly parser: ArchitectureDerivationParser;
  readonly repo: string;
  readonly path: string;
  /** 1-based line of the marker in the checkout file. */
  readonly line: number;
  /** The literal that produced the marker (package name, declared host, or `$ref`). */
  readonly probe: string;
}

/** A cross-repository dependency edge derived from checkouts without reading the topology. */
export interface DerivedArchitectureEdge {
  readonly consumerRepo: string;
  readonly providerRepo: string;
  readonly kind: CrossRepoDependencyKind;
  readonly markers: readonly ArchitectureDerivationMarker[];
}

export interface ArchitectureSourceScan {
  readonly repositories: number;
  readonly filesScanned: number;
  readonly edges: readonly DerivedArchitectureEdge[];
}

export type ArchitectureDifferentialClassification =
  'topology-only' | 'source-only' | 'kind-mismatch';

/** A discrepancy that must be reviewed; carries the markers that argue for the source-side fact. */
export interface ArchitectureDifferentialQueueEntry {
  readonly classification: ArchitectureDifferentialClassification;
  readonly consumerRepo: string;
  readonly providerRepo: string;
  readonly kind: CrossRepoDependencyKind;
  readonly markers: readonly ArchitectureDerivationMarker[];
}

/** A topology fact corroborated by at least one independent source marker. */
export interface ArchitectureDifferentialAgreement {
  readonly consumerRepo: string;
  readonly providerRepo: string;
  readonly kind: CrossRepoDependencyKind;
  readonly markers: readonly ArchitectureDerivationMarker[];
}

export interface ArchitectureDifferential {
  readonly topologyFacts: number;
  readonly derivedFacts: number;
  readonly corroborated: number;
  readonly corroborationRate: number;
  readonly topologyOnly: number;
  readonly sourceOnly: number;
  readonly kindMismatch: number;
  readonly queueLength: number;
  readonly agreements: readonly ArchitectureDifferentialAgreement[];
  readonly queue: readonly ArchitectureDifferentialQueueEntry[];
}

export interface RenderArchitectureDifferentialOptions {
  readonly title?: string;
}

// ---------------------------------------------------------------------------
// Scanning the checkout
// ---------------------------------------------------------------------------

const SCANNED_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'];
const SKIP_DIRECTORIES = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);
const MANIFEST_FIELDS = ['dependencies', 'devDependencies'] as const;
const IMPORT_FROM = /import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
const SIDE_EFFECT_IMPORT = /import\s+['"]([^'"]+)['"]/g;
const REQUIRE_CALL = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const HTTP_ENDPOINT = /https?:\/\/([A-Za-z0-9][A-Za-z0-9.-]*)/g;

interface SourceIndex {
  readonly roots: ReadonlyMap<string, string>;
  readonly sortedRepos: readonly string[];
  readonly packageOwner: ReadonlyMap<string, string>;
  readonly sortedPackages: readonly (readonly [string, string])[];
  readonly serviceNameByRepo: ReadonlyMap<string, string>;
}

interface EdgeAccumulator {
  readonly consumerRepo: string;
  readonly providerRepo: string;
  readonly kind: CrossRepoDependencyKind;
  readonly markers: Map<string, ArchitectureDerivationMarker>;
}

type EdgeCollector = Map<string, EdgeAccumulator>;

function ascending(left: string, right: string): number {
  return left < right ? -1 : 1;
}

function lineAt(text: string, index: number): number {
  let line = 1;
  let cursor = 0;
  while (cursor < index) {
    if (text.charCodeAt(cursor) === 10) line += 1;
    cursor += 1;
  }
  return line;
}

function walkFiles(directory: string, prefix: string, out: string[]): void {
  const entries = readdirSync(directory, { withFileTypes: true });
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  for (const name of [...byName.keys()].sort()) {
    const entry = byName.get(name) as (typeof entries)[number];
    const relative = prefix === '' ? name : `${prefix}/${name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(name)) walkFiles(join(directory, name), relative, out);
      continue;
    }
    if (entry.isFile() && SCANNED_EXTENSIONS.some((extension) => name.endsWith(extension))) {
      out.push(relative);
    }
  }
}

function parseJson(text: string, where: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`${where}: invalid JSON (${String(error)})`);
  }
}

function parseJsonObject(text: string, where: string): Record<string, unknown> {
  const parsed = parseJson(text, where);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${where}: expected a JSON object`);
  }
  return parsed as Record<string, unknown>;
}

function serviceNameOf(repo: string): string {
  const slash = repo.lastIndexOf('/');
  return (slash === -1 ? repo : repo.slice(slash + 1)).toLowerCase();
}

function buildSourceIndex(roots: ReadonlyMap<string, string>): SourceIndex {
  const sortedRepos = [...roots.keys()].sort();
  const packageOwner = new Map<string, string>();
  const serviceNameByRepo = new Map<string, string>();
  for (const repo of sortedRepos) {
    serviceNameByRepo.set(repo, serviceNameOf(repo));
    const manifest = join(roots.get(repo) as string, 'package.json');
    if (!existsSync(manifest)) continue;
    const parsed = parseJsonObject(readFileSync(manifest, 'utf8'), `${repo}:package.json`);
    const name = parsed['name'];
    if (typeof name === 'string' && name !== '') packageOwner.set(name, repo);
  }
  const sortedPackages = [...packageOwner.entries()].sort((left, right) => {
    const byLength = right[0].length - left[0].length;
    return byLength !== 0 ? byLength : ascending(left[0], right[0]);
  });
  return { roots, sortedRepos, packageOwner, sortedPackages, serviceNameByRepo };
}

function resolvePackageOwner(
  specifier: string,
  index: SourceIndex,
): { readonly repo: string; readonly name: string } | null {
  for (const [name, repo] of index.sortedPackages) {
    if (specifier === name || specifier.startsWith(`${name}/`)) return { repo, name };
  }
  return null;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function importedSymbols(clause: string): string[] {
  const trimmed = clause.trim();
  const braces = /\{([\s\S]*?)\}/.exec(trimmed);
  if (braces !== null) {
    const body = braces[1] as string;
    const symbols: string[] = [];
    for (const rawPart of body.split(',')) {
      const part = rawPart.trim();
      if (part === '') continue;
      const withoutType = part.startsWith('type ') ? part.slice(5).trim() : part;
      const named = /^([A-Za-z_$][\w$]*)(?:\s+as\s+[A-Za-z_$][\w$]*)?$/.exec(withoutType);
      if (named !== null) symbols.push(named[1] as string);
    }
    return symbols;
  }
  const namespace = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(trimmed);
  if (namespace !== null) return [namespace[1] as string];
  return /^[A-Za-z_$][\w$]*$/.test(trimmed) ? [trimmed] : [];
}

function recordMarker(
  collector: EdgeCollector,
  consumerRepo: string,
  providerRepo: string,
  kind: CrossRepoDependencyKind,
  marker: ArchitectureDerivationMarker,
): void {
  const key = `${consumerRepo}|${providerRepo}|${kind}`;
  const accumulator = collector.get(key) ?? {
    consumerRepo,
    providerRepo,
    kind,
    markers: new Map<string, ArchitectureDerivationMarker>(),
  };
  const markerKey = `${marker.parser}|${marker.repo}|${marker.path}|${String(marker.line)}|${marker.probe}`;
  accumulator.markers.set(markerKey, marker);
  collector.set(key, accumulator);
}

function scanManifest(
  repo: string,
  file: string,
  text: string,
  index: SourceIndex,
  collector: EdgeCollector,
): void {
  const where = `${repo}:${file}`;
  const manifest = parseJsonObject(text, where);
  for (const field of MANIFEST_FIELDS) {
    const block = manifest[field];
    if (block === undefined) continue;
    if (typeof block !== 'object' || block === null || Array.isArray(block)) {
      throw new Error(`${where}: "${field}" must be an object`);
    }
    const dependencies = block as Record<string, unknown>;
    for (const dependency of Object.keys(dependencies).sort()) {
      const owner = index.packageOwner.get(dependency);
      if (owner === undefined || owner === repo) continue;
      const at = Math.max(0, text.indexOf(`"${dependency}"`));
      recordMarker(collector, repo, owner, 'import', {
        parser: 'package-json',
        repo,
        path: file,
        line: lineAt(text, at),
        probe: dependency,
      });
    }
  }
}

function collectSchemaRefs(node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectSchemaRefs(item, out);
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === '$ref' && typeof value === 'string') out.push(value);
    else collectSchemaRefs(value, out);
  }
}

function resolveSchemaTarget(
  ref: string,
  consumerRepo: string,
  file: string,
  index: SourceIndex,
): { readonly repo: string; readonly path: string } | null {
  if (!ref.startsWith('.')) return null;
  const resolved = posix.normalize(`${consumerRepo}/${posix.dirname(file)}/${ref}`);
  if (resolved.startsWith('../') || resolved === '..') return null;
  for (const repo of index.sortedRepos) {
    if (repo === consumerRepo || !resolved.startsWith(`${repo}/`)) continue;
    const target = resolved.slice(repo.length + 1);
    const root = index.roots.get(repo) as string;
    if (!existsSync(join(root, ...target.split('/')))) return null;
    return { repo, path: target };
  }
  return null;
}

function scanSchemaFile(
  repo: string,
  file: string,
  text: string,
  index: SourceIndex,
  collector: EdgeCollector,
): void {
  if (!text.includes('"$ref"')) return;
  const refs: string[] = [];
  collectSchemaRefs(parseJson(text, `${repo}:${file}`), refs);
  for (const ref of refs) {
    const target = resolveSchemaTarget(ref, repo, file, index);
    if (target === null) continue;
    recordMarker(collector, repo, target.repo, 'schema', {
      parser: 'schema-ref',
      repo,
      path: file,
      line: lineAt(text, Math.max(0, text.indexOf(ref))),
      probe: ref,
    });
  }
}

function scanCodeFile(
  repo: string,
  file: string,
  text: string,
  index: SourceIndex,
  collector: EdgeCollector,
): void {
  for (const match of text.matchAll(IMPORT_FROM)) {
    const clause = match[1] as string;
    const specifier = match[2] as string;
    const owner = resolvePackageOwner(specifier, index);
    if (owner === null || owner.repo === repo) continue;
    const symbols = importedSymbols(clause);
    const kind: CrossRepoDependencyKind = symbols.some((symbol) =>
      new RegExp(`\\b${escapeRegExp(symbol)}\\s*\\(`).test(text),
    )
      ? 'call'
      : 'import';
    recordMarker(collector, repo, owner.repo, kind, {
      parser: 'module-import',
      repo,
      path: file,
      line: lineAt(text, match.index),
      probe: specifier,
    });
  }
  for (const match of text.matchAll(SIDE_EFFECT_IMPORT)) {
    const specifier = match[1] as string;
    const owner = resolvePackageOwner(specifier, index);
    if (owner === null || owner.repo === repo) continue;
    recordMarker(collector, repo, owner.repo, 'import', {
      parser: 'module-import',
      repo,
      path: file,
      line: lineAt(text, match.index),
      probe: specifier,
    });
  }
  for (const match of text.matchAll(REQUIRE_CALL)) {
    const specifier = match[1] as string;
    const owner = resolvePackageOwner(specifier, index);
    if (owner === null || owner.repo === repo) continue;
    recordMarker(collector, repo, owner.repo, 'import', {
      parser: 'module-import',
      repo,
      path: file,
      line: lineAt(text, match.index),
      probe: specifier,
    });
  }
  for (const match of text.matchAll(HTTP_ENDPOINT)) {
    const host = (match[1] as string).toLowerCase();
    const label = host.split('.')[0] as string;
    const provider = index.sortedRepos.find(
      (candidate) => candidate !== repo && index.serviceNameByRepo.get(candidate) === label,
    );
    if (provider === undefined) continue;
    recordMarker(collector, repo, provider, 'http', {
      parser: 'http-endpoint',
      repo,
      path: file,
      line: lineAt(text, match.index),
      probe: host,
    });
  }
}

/**
 * Scan every declared checkout for cross-repository markers without reading any topology document. Files are walked
 * in sorted order and the returned edges and markers are sorted by stable keys, so two scans of the same bytes are
 * byte-identical.
 */
export function scanArchitectureSources(
  roots: ReadonlyMap<string, string>,
): ArchitectureSourceScan {
  const index = buildSourceIndex(roots);
  const collector: EdgeCollector = new Map<string, EdgeAccumulator>();
  let filesScanned = 0;
  for (const repo of index.sortedRepos) {
    const root = roots.get(repo) as string;
    const files: string[] = [];
    try {
      walkFiles(root, '', files);
    } catch (error) {
      throw new Error(`source checkout for ${repo} is not readable: ${String(error)}`);
    }
    for (const file of files) {
      const text = readFileSync(join(root, ...file.split('/')), 'utf8');
      filesScanned += 1;
      if (!file.endsWith('.json')) {
        scanCodeFile(repo, file, text, index, collector);
      } else if (file === 'package.json' || file.endsWith('/package.json')) {
        scanManifest(repo, file, text, index, collector);
      } else {
        scanSchemaFile(repo, file, text, index, collector);
      }
    }
  }
  const edges: DerivedArchitectureEdge[] = [...collector.keys()].sort().map((key) => {
    const accumulator = collector.get(key) as EdgeAccumulator;
    return {
      consumerRepo: accumulator.consumerRepo,
      providerRepo: accumulator.providerRepo,
      kind: accumulator.kind,
      markers: [...accumulator.markers.keys()]
        .sort()
        .map((markerKey) => accumulator.markers.get(markerKey) as ArchitectureDerivationMarker),
    };
  });
  return { repositories: index.sortedRepos.length, filesScanned, edges };
}

// ---------------------------------------------------------------------------
// Comparing the two independent fact sources
// ---------------------------------------------------------------------------

function factKey(edge: {
  readonly consumerRepo: string;
  readonly providerRepo: string;
  readonly kind: string;
}): string {
  return `${edge.consumerRepo}|${edge.providerRepo}|${edge.kind}`;
}

/**
 * Compare the traced topology with the checkout-derived edges. Both inputs are treated as sets of
 * `(consumerRepo, providerRepo, kind)` facts; the result is deterministic and reports every discrepancy once.
 */
export function compareArchitectureOracle(
  topologyEdges: readonly CrossRepoDependencyEdge[],
  derivedEdges: readonly DerivedArchitectureEdge[],
): ArchitectureDifferential {
  const topology = new Map<
    string,
    {
      readonly consumerRepo: string;
      readonly providerRepo: string;
      readonly kind: CrossRepoDependencyKind;
    }
  >();
  for (const edge of topologyEdges) {
    topology.set(factKey(edge), {
      consumerRepo: edge.consumerRepo,
      providerRepo: edge.providerRepo,
      kind: edge.kind,
    });
  }
  const derived = new Map<string, DerivedArchitectureEdge>();
  for (const edge of derivedEdges) derived.set(factKey(edge), edge);
  const topologyPairs = new Set(
    [...topology.values()].map((edge) => `${edge.consumerRepo}|${edge.providerRepo}`),
  );
  const derivedPairs = new Set(
    [...derived.values()].map((edge) => `${edge.consumerRepo}|${edge.providerRepo}`),
  );

  const agreements: ArchitectureDifferentialAgreement[] = [];
  const queue: ArchitectureDifferentialQueueEntry[] = [];
  for (const key of [...topology.keys()].sort()) {
    const fact = topology.get(key) as {
      readonly consumerRepo: string;
      readonly providerRepo: string;
      readonly kind: CrossRepoDependencyKind;
    };
    const corroborating = derived.get(key);
    if (corroborating !== undefined) {
      agreements.push({ ...fact, markers: corroborating.markers });
      continue;
    }
    const pair = `${fact.consumerRepo}|${fact.providerRepo}`;
    queue.push({
      ...fact,
      classification: derivedPairs.has(pair) ? 'kind-mismatch' : 'topology-only',
      markers: [],
    });
  }
  for (const key of [...derived.keys()].sort()) {
    const edge = derived.get(key) as DerivedArchitectureEdge;
    if (topology.has(key)) continue;
    const pair = `${edge.consumerRepo}|${edge.providerRepo}`;
    queue.push({
      consumerRepo: edge.consumerRepo,
      providerRepo: edge.providerRepo,
      kind: edge.kind,
      classification: topologyPairs.has(pair) ? 'kind-mismatch' : 'source-only',
      markers: edge.markers,
    });
  }
  queue.sort((left, right) =>
    ascending(
      `${left.consumerRepo}|${left.providerRepo}|${left.kind}|${left.classification}`,
      `${right.consumerRepo}|${right.providerRepo}|${right.kind}|${right.classification}`,
    ),
  );
  const count = (classification: ArchitectureDifferentialClassification): number =>
    queue.filter((entry) => entry.classification === classification).length;
  return {
    topologyFacts: topology.size,
    derivedFacts: derived.size,
    corroborated: agreements.length,
    corroborationRate: topology.size === 0 ? 0 : agreements.length / topology.size,
    topologyOnly: count('topology-only'),
    sourceOnly: count('source-only'),
    kindMismatch: count('kind-mismatch'),
    queueLength: queue.length,
    agreements,
    queue,
  };
}

/** One-line summary printed by the CLI and cited in records. */
export function summarizeArchitectureDifferential(differential: ArchitectureDifferential): string {
  const rate = `${(differential.corroborationRate * 100).toFixed(1)}%`;
  return (
    `Architecture differential: ${String(differential.topologyFacts)} topology fact(s), ` +
    `${String(differential.derivedFacts)} derived from sources, corroborated ` +
    `${String(differential.corroborated)} (${rate}), queue ${String(differential.queueLength)} ` +
    `(topology-only ${String(differential.topologyOnly)}, source-only ` +
    `${String(differential.sourceOnly)}, kind-mismatch ${String(differential.kindMismatch)})`
  );
}

/** One line per queue entry, naming the classification, the fact and its first source marker. */
export function formatArchitectureDifferentialQueue(
  differential: ArchitectureDifferential,
): string[] {
  return differential.queue.map((entry) => {
    const marker = entry.markers[0];
    const at =
      marker === undefined
        ? 'no source marker'
        : `${marker.repo}:${marker.path}:${String(marker.line)} (${marker.parser} ${marker.probe})`;
    return `${entry.classification} ${entry.consumerRepo} -> ${entry.providerRepo} [${entry.kind}] ${at}`;
  });
}

// ---------------------------------------------------------------------------
// Self-contained reconciliation SPA
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Render the differential as one self-contained HTML page: summary cards, the conflict queue and the corroborated
 * agreements, each row carrying every marker. The embedded JSON escapes `<` so a file path or probe cannot close
 * the script element, and the page makes no network request.
 */
export function renderArchitectureDifferentialHtml(
  differential: ArchitectureDifferential,
  options: RenderArchitectureDifferentialOptions = {},
): string {
  const title = options.title ?? 'Architecture reconciliation';
  const payload = JSON.stringify(differential).replace(/</g, '\\u003c');
  const queueRows = differential.queue
    .map((entry) => {
      const markers = entry.markers
        .map(
          (marker) =>
            `<li><code>${escapeHtml(marker.repo)}:${escapeHtml(marker.path)}:${String(marker.line)}</code> ` +
            `<span class="parser">${escapeHtml(marker.parser)}</span> ` +
            `<code>${escapeHtml(marker.probe)}</code></li>`,
        )
        .join('');
      return (
        `<tr data-classification="${escapeHtml(entry.classification)}">` +
        `<td><span class="badge ${escapeHtml(entry.classification)}">${escapeHtml(entry.classification)}</span></td>` +
        `<td><code>${escapeHtml(entry.consumerRepo)}</code></td>` +
        `<td><code>${escapeHtml(entry.providerRepo)}</code></td>` +
        `<td><code>${escapeHtml(entry.kind)}</code></td>` +
        `<td>${markers === '' ? '<em>no source marker</em>' : `<ul>${markers}</ul>`}</td>` +
        '</tr>'
      );
    })
    .join('');
  const agreementRows = differential.agreements
    .map((agreement) => {
      const markers = agreement.markers
        .map(
          (marker) =>
            `<li><code>${escapeHtml(marker.repo)}:${escapeHtml(marker.path)}:${String(marker.line)}</code> ` +
            `<span class="parser">${escapeHtml(marker.parser)}</span> ` +
            `<code>${escapeHtml(marker.probe)}</code></li>`,
        )
        .join('');
      return (
        `<tr>` +
        `<td><code>${escapeHtml(agreement.consumerRepo)}</code></td>` +
        `<td><code>${escapeHtml(agreement.providerRepo)}</code></td>` +
        `<td><code>${escapeHtml(agreement.kind)}</code></td>` +
        `<td><ul>${markers}</ul></td>` +
        '</tr>'
      );
    })
    .join('');
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${escapeHtml(title)}</title><style>` +
    `:root{color-scheme:dark;--bg:#0e1116;--panel:#161b22;--line:#30363d;--fg:#e6edf3;--muted:#8b949e;` +
    `--ok:#2ea043;--warn:#d29922;--bad:#f85149;--accent:#58a6ff}` +
    `*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);` +
    `font:14px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}` +
    `header{padding:20px 24px;border-bottom:1px solid var(--line)}h1{margin:0 0 4px;font-size:20px}` +
    `.sub{color:var(--muted)}main{padding:24px;display:grid;gap:24px}` +
    `.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}` +
    `.card{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:12px}` +
    `.card b{display:block;font-size:22px}` +
    `section{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:16px;overflow:auto}` +
    `h2{margin:0 0 12px;font-size:15px}table{border-collapse:collapse;width:100%}` +
    `th,td{border-bottom:1px solid var(--line);padding:8px;text-align:left;vertical-align:top}` +
    `th{color:var(--muted);font-weight:600}code{font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace}` +
    `ul{margin:0;padding-left:16px}.parser{color:var(--accent);font-size:12px}` +
    `.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid}` +
    `.topology-only{color:var(--warn);border-color:var(--warn)}` +
    `.source-only{color:var(--ok);border-color:var(--ok)}` +
    `.kind-mismatch{color:var(--bad);border-color:var(--bad)}` +
    `button{background:var(--panel);color:var(--fg);border:1px solid var(--line);border-radius:6px;` +
    `padding:4px 10px;margin-right:6px;cursor:pointer}button[aria-pressed="true"]{border-color:var(--accent);color:var(--accent)}` +
    `</style></head><body>` +
    `<header><h1>${escapeHtml(title)}</h1>` +
    `<div class="sub">Two independent fact sources: the traced topology and the checkout's own markers</div></header>` +
    `<main><div class="cards">` +
    `<div class="card"><b>${String(differential.topologyFacts)}</b>topology facts</div>` +
    `<div class="card"><b>${String(differential.derivedFacts)}</b>derived from sources</div>` +
    `<div class="card"><b>${(differential.corroborationRate * 100).toFixed(1)}%</b>corroborated</div>` +
    `<div class="card"><b>${String(differential.queueLength)}</b>queue entries</div>` +
    `</div>` +
    `<section><h2>Conflict queue</h2><div id="filters">` +
    `<button type="button" data-filter="all" aria-pressed="true">All</button>` +
    `<button type="button" data-filter="topology-only" aria-pressed="false">topology-only</button>` +
    `<button type="button" data-filter="source-only" aria-pressed="false">source-only</button>` +
    `<button type="button" data-filter="kind-mismatch" aria-pressed="false">kind-mismatch</button></div>` +
    `<table><thead><tr><th>Class</th><th>Consumer</th><th>Provider</th><th>Kind</th><th>Source markers</th></tr></thead>` +
    `<tbody id="queue">${queueRows === '' ? '<tr><td colspan="5"><em>No discrepancies</em></td></tr>' : queueRows}</tbody></table>` +
    `</section>` +
    `<section><h2>Corroborated facts</h2><table><thead><tr><th>Consumer</th><th>Provider</th><th>Kind</th>` +
    `<th>Corroborating markers</th></tr></thead><tbody>${agreementRows === '' ? '<tr><td colspan="4"><em>No corroborated facts</em></td></tr>' : agreementRows}</tbody></table>` +
    `</section></main>` +
    `<script>const DIFF=${payload};` +
    `document.getElementById('filters').addEventListener('click',function(event){` +
    `var button=event.target.closest('button');if(!button)return;` +
    `var filter=button.getAttribute('data-filter');` +
    `document.querySelectorAll('#filters button').forEach(function(other){other.setAttribute('aria-pressed',String(other===button));});` +
    `document.querySelectorAll('#queue tr').forEach(function(row){` +
    `var cls=row.getAttribute('data-classification');row.style.display=(filter==='all'||cls===filter)?'':'none';});});` +
    `void DIFF;</script></body></html>\n`
  );
}
