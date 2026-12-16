// @code-analyzer/cli — `architecture explore`: compile a drill-down architecture SPA from a topology
//
// **The one command a reviewer runs to go from a multi-repository workspace to a clickable map.** It reads a
// cross-repository topology document (either `{ edges }` or the fixture envelope `{ topology: { edges } }`),
// compiles the deterministic five-level explorer, validates it with the second pass, and writes one self-contained
// HTML document plus an optional explorer JSON. It makes no network call and no model call.

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import {
  ARCHITECTURE_LEVELS,
  EVIDENCE_COMMIT_PATTERN,
  buildArchitectureExplorer,
  collectWorkspaceFileInventory,
  compareArchitectureOracle,
  createWorkspaceEvidenceReader,
  diffArchitectureExplorers,
  formatArchitectureDifferentialQueue,
  locateArchitectureEvidence,
  parseArchitectureFileInventory,
  parseArchitectureTopologyValue,
  renderArchitectureDifferentialHtml,
  renderArchitectureExplorerHtml,
  scanArchitectureSources,
  summarizeArchitectureDifferential,
  summarizeArchitectureDrift,
  validateArchitectureExplorer,
  verifyArchitectureEvidence,
  viewArchitecture,
  type ArchitectureDifferential,
  type ArchitectureDrift,
  type ArchitectureExplorer,
  type ArchitectureFileInventory,
} from '@code-analyzer/intelligence';

import { parseWorkspaceDeclaration, topologyFromWorkspace } from './coordinate-cross-repo.js';

import type { CrossRepoTopology } from '@code-analyzer/shared';

export interface ArchitectureExploreOptions {
  readonly topologyFile: string;
  readonly outputFile: string;
  readonly jsonFile?: string;
  readonly title?: string;
  readonly systemName?: string;
  readonly commit?: string;
  readonly sources?: readonly string[];
}

export interface ArchitectureWorkspaceExploreOptions {
  readonly workspace: readonly string[];
  readonly outputFile: string;
  readonly jsonFile?: string;
  readonly title?: string;
  readonly systemName?: string;
  readonly commit?: string;
  readonly sources?: readonly string[];
}

export interface ArchitectureExploreResult {
  readonly explorer: ArchitectureExplorer;
  readonly html: string;
  readonly summary: {
    readonly nodes: number;
    readonly relations: number;
    readonly scopes: number;
    readonly levels: number;
    readonly issues: number;
    readonly rootChildren: number;
  };
  readonly evidence: { readonly total: number; readonly located: number } | null;
}

/** Read a topology document, accepting either `{ edges }` or the fixture envelope `{ topology: { edges } }`. */
export function parseArchitectureTopology(text: string): CrossRepoTopology {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`topology is not valid JSON: ${String(error)}`);
  }
  return parseArchitectureTopologyValue(parsed);
}

/** Parse repeatable `--source <repo>=<directory>` options into one checkout root per repository. */
export function parseSourceRoots(values: readonly string[]): Map<string, string> {
  const roots = new Map<string, string>();
  for (const value of values) {
    const index = value.indexOf('=');
    const repo = index === -1 ? '' : value.slice(0, index).trim();
    const directory = index === -1 ? '' : value.slice(index + 1).trim();
    if (repo === '' || directory === '') {
      throw new Error(`--source must be <repo>=<directory>, received "${value}"`);
    }
    if (roots.has(repo)) throw new Error(`--source repeats repository ${repo}`);
    roots.set(repo, directory);
  }
  return roots;
}

/** Fail closed when the second validation pass reports an issue. */
export function assertValidArchitectureExplorer(explorer: ArchitectureExplorer): void {
  const issues = validateArchitectureExplorer(explorer);
  if (issues.length > 0) {
    throw new Error(
      `architecture model failed validation: ${issues.map((issue) => `${issue.code}@${issue.location}`).join(', ')}`,
    );
  }
}

interface ExplorerWriteOptions {
  readonly outputFile: string;
  readonly jsonFile?: string;
  readonly inventoryFile?: string;
  readonly title?: string;
  readonly systemName?: string;
  readonly commit?: string;
}

interface EvidencePin {
  readonly roots: Map<string, string>;
  readonly missingCommit: string;
}

/**
 * Build, validate, pin (when checkouts are supplied), render and write one explorer. Every evidence entry is
 * located against its checkout and re-opened once before anything is written; a missing path or a changed byte
 * fails closed instead of rendering an unverifiable map.
 */
function compileArchitectureExplorer(
  topology: CrossRepoTopology,
  options: ExplorerWriteOptions,
  pin: EvidencePin | null,
  checkoutRoots: ReadonlyMap<string, string> | null,
): ArchitectureExploreResult {
  let explorer = buildArchitectureExplorer(topology, {
    ...(options.title === undefined ? {} : { title: options.title }),
    ...(options.systemName === undefined ? {} : { systemName: options.systemName }),
    ...(options.commit === undefined ? {} : { commit: options.commit }),
  });
  assertValidArchitectureExplorer(explorer);

  let evidence: { total: number; located: number } | null = null;
  if (pin !== null) {
    const commit = options.commit;
    if (commit === undefined || !EVIDENCE_COMMIT_PATTERN.test(commit)) {
      throw new Error(pin.missingCommit);
    }
    const reader = createWorkspaceEvidenceReader(pin.roots);
    const located = locateArchitectureEvidence(explorer, { commit, reader });
    if (located.unresolved.length > 0) {
      const named = located.unresolved
        .slice(0, 3)
        .map((gap) => `${gap.repo}:${gap.path}`)
        .join(', ');
      const more =
        located.unresolved.length > 3 ? ` (+${String(located.unresolved.length - 3)} more)` : '';
      throw new Error(`evidence not found in the pinned checkouts: ${named}${more}`);
    }
    const verified = verifyArchitectureEvidence(located.model, { commit, reader });
    if (verified.mismatches.length > 0) {
      const first = verified.mismatches[0] as { location: string; reason: string };
      throw new Error(
        `evidence failed re-open verification (${first.reason} at ${first.location})`,
      );
    }
    explorer = located.model;
    assertValidArchitectureExplorer(explorer);
    evidence = { total: located.total, located: located.located };
  }

  let inventory: ArchitectureFileInventory | null = null;
  if (options.inventoryFile !== undefined) {
    if (checkoutRoots === null) {
      throw new Error('--inventory requires --workspace or --source checkouts');
    }
    inventory = collectWorkspaceFileInventory(checkoutRoots);
  }

  const html = renderArchitectureExplorerHtml(
    explorer,
    options.title === undefined ? {} : { title: options.title },
  );
  mkdirSync(dirname(options.outputFile), { recursive: true });
  writeFileSync(options.outputFile, html, 'utf8');
  if (options.jsonFile !== undefined) {
    mkdirSync(dirname(options.jsonFile), { recursive: true });
    writeFileSync(options.jsonFile, `${JSON.stringify(explorer, null, 2)}\n`, 'utf8');
  }
  if (options.inventoryFile !== undefined && inventory !== null) {
    mkdirSync(dirname(options.inventoryFile), { recursive: true });
    writeFileSync(options.inventoryFile, `${JSON.stringify(inventory, null, 2)}\n`, 'utf8');
  }
  return {
    explorer,
    html,
    summary: {
      nodes: explorer.nodes.length,
      relations: explorer.relations.length,
      scopes: explorer.nodes.length,
      levels: ARCHITECTURE_LEVELS.length,
      issues: 0,
      rootChildren: viewArchitecture(explorer).nodes.length,
    },
    evidence,
  };
}

/** Compile an explorer from a topology file; `--source` checkouts pin and re-open every evidence entry. */
export function runArchitectureExplore(
  options: ArchitectureExploreOptions,
): ArchitectureExploreResult {
  const topology = parseArchitectureTopology(readFileSync(options.topologyFile, 'utf8'));
  const pin: EvidencePin | null =
    options.sources !== undefined && options.sources.length > 0
      ? {
          roots: parseSourceRoots(options.sources),
          missingCommit: '--commit <40-hex sha> is required with --source',
        }
      : null;
  return compileArchitectureExplorer(topology, options, pin, pin === null ? null : pin.roots);
}

/**
 * Index the declared checkouts into one workspace topology and compile the explorer from it directly — no
 * hand-written topology document. The checkouts also serve as the evidence roots, so passing a 40-hex `--commit`
 * pins and re-opens every evidence entry in the same invocation.
 */
export async function runArchitectureWorkspaceExplore(
  options: ArchitectureWorkspaceExploreOptions,
): Promise<ArchitectureExploreResult> {
  if (options.sources !== undefined && options.sources.length > 0) {
    throw new Error('pass either --source or --workspace, not both');
  }
  if (options.workspace.length === 0) {
    throw new Error('at least one --workspace <repo>=<directory> is required');
  }
  const roots = new Map<string, string>();
  for (const declaration of options.workspace) {
    const parsed = parseWorkspaceDeclaration(declaration);
    const stat = statSync(parsed.path, { throwIfNoEntry: false });
    if (stat === undefined || !stat.isDirectory()) {
      throw new Error(`workspace checkout is not a directory: ${parsed.repo}=${parsed.path}`);
    }
    if (roots.has(parsed.repo)) throw new Error(`--workspace repeats repository ${parsed.repo}`);
    roots.set(parsed.repo, parsed.path);
  }
  const topology = await topologyFromWorkspace(options.workspace);
  const pin: EvidencePin | null =
    options.commit === undefined
      ? null
      : {
          roots,
          missingCommit: '--commit <40-hex sha> is required to pin evidence from --workspace',
        };
  return compileArchitectureExplorer(topology, options, pin, roots);
}

/** Format the one-line summary printed by the command. */
export function formatArchitectureExploreSummary(result: ArchitectureExploreResult): string {
  const base =
    `Architecture explorer: ${String(result.summary.nodes)} nodes, ` +
    `${String(result.summary.relations)} facts, ${String(result.summary.scopes)} drill-down scopes, ` +
    `${String(result.summary.rootChildren)} top-level repositories across ` +
    `${String(result.summary.levels)} levels; validation ${String(result.summary.issues)} issue(s)`;
  if (result.evidence === null) return `${base}\n`;
  return (
    `${base}; evidence ${String(result.evidence.located)}/${String(result.evidence.total)} located ` +
    `at ${String(result.explorer.commit)}\n`
  );
}

function optionString(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`--${key} must be a non-empty string`);
  }
  return value;
}

function optionStringList(raw: Record<string, unknown>, key: string): string[] | undefined {
  const value = raw[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`--${key} must be a list of strings`);
  }
  const list = value as string[];
  return list.length === 0 ? undefined : list;
}

interface ExploreWrites {
  readonly outputFile: string;
  readonly jsonFile?: string;
  readonly inventoryFile?: string;
  readonly title?: string;
  readonly systemName?: string;
  readonly commit?: string;
  readonly sources?: readonly string[];
}

/** Read the options both topology and workspace invocations share, refusing a malformed value once. */
function readExploreWrites(raw: Record<string, unknown>): ExploreWrites {
  const outputFile = optionString(raw, 'output');
  if (outputFile === undefined) throw new Error('--output <file> is required');
  const jsonFile = optionString(raw, 'json');
  const inventoryFile = optionString(raw, 'inventory');
  const title = optionString(raw, 'title');
  const systemName = optionString(raw, 'systemName');
  const commit = optionString(raw, 'commit');
  const sources = optionStringList(raw, 'source');
  return {
    outputFile,
    ...(jsonFile === undefined ? {} : { jsonFile }),
    ...(inventoryFile === undefined ? {} : { inventoryFile }),
    ...(title === undefined ? {} : { title }),
    ...(systemName === undefined ? {} : { systemName }),
    ...(commit === undefined ? {} : { commit }),
    ...(sources === undefined ? {} : { sources }),
  };
}

/** Run one parsed invocation and return streams and exit status, mirroring the other CLI commands. */
export async function executeArchitectureExploreCommand(raw: Record<string, unknown>): Promise<{
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}> {
  try {
    const topologyFile = optionString(raw, 'topology');
    const workspace = optionStringList(raw, 'workspace');
    const request =
      workspace !== undefined
        ? topologyFile !== undefined
          ? null
          : ({ kind: 'workspace', workspace } as const)
        : topologyFile !== undefined
          ? ({ kind: 'topology', topologyFile } as const)
          : null;
    if (request === null) {
      throw new Error(
        topologyFile === undefined
          ? 'one of --topology <file> or --workspace <repo>=<directory> is required'
          : 'pass either --topology or --workspace, not both',
      );
    }
    const written = readExploreWrites(raw);
    const result =
      request.kind === 'workspace'
        ? await runArchitectureWorkspaceExplore({ workspace: request.workspace, ...written })
        : runArchitectureExplore({ topologyFile: request.topologyFile, ...written });
    return {
      stdout: formatArchitectureExploreSummary(result),
      stderr: `Wrote ${written.outputFile}\n`,
      exitCode: 0,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { stdout: '', stderr: `[code-analyzer] ${message}\n`, exitCode: 2 };
  }
}

export interface ArchitectureDiffOptions {
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeInventoryFile?: string;
  readonly afterInventoryFile?: string;
  readonly jsonFile?: string;
}

function readInventory(file: string): ArchitectureFileInventory {
  return parseArchitectureFileInventory(JSON.parse(readFileSync(file, 'utf8')) as unknown);
}

/** Read two explorer JSON documents, validate both and return their deterministic drift. */
export function runArchitectureDiff(options: ArchitectureDiffOptions): ArchitectureDrift {
  const read = (file: string): ArchitectureExplorer => {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as ArchitectureExplorer;
    assertValidArchitectureExplorer(parsed);
    return parsed;
  };
  const beforeInventory =
    options.beforeInventoryFile === undefined
      ? undefined
      : readInventory(options.beforeInventoryFile);
  const afterInventory =
    options.afterInventoryFile === undefined
      ? undefined
      : readInventory(options.afterInventoryFile);
  const drift = diffArchitectureExplorers(
    read(options.beforeFile),
    read(options.afterFile),
    beforeInventory === undefined || afterInventory === undefined
      ? {}
      : { beforeInventory, afterInventory },
  );
  if (options.jsonFile !== undefined) {
    mkdirSync(dirname(options.jsonFile), { recursive: true });
    writeFileSync(options.jsonFile, `${JSON.stringify(drift, null, 2)}\n`, 'utf8');
  }
  return drift;
}

/** Run `architecture diff`: streams, exit status and the computed drift. */
export function executeArchitectureDiffCommand(raw: Record<string, unknown>): {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly drift: ArchitectureDrift | null;
} {
  try {
    const beforeFile = optionString(raw, 'before');
    if (beforeFile === undefined) throw new Error('--before <file> is required');
    const afterFile = optionString(raw, 'after');
    if (afterFile === undefined) throw new Error('--after <file> is required');
    const jsonFile = optionString(raw, 'json');
    const beforeInventoryFile = optionString(raw, 'beforeInventory');
    const afterInventoryFile = optionString(raw, 'afterInventory');
    if ((beforeInventoryFile === undefined) !== (afterInventoryFile === undefined)) {
      throw new Error('--before-inventory and --after-inventory must be supplied together');
    }
    const drift = runArchitectureDiff({
      beforeFile,
      afterFile,
      ...(beforeInventoryFile === undefined ? {} : { beforeInventoryFile }),
      ...(afterInventoryFile === undefined ? {} : { afterInventoryFile }),
      ...(jsonFile === undefined ? {} : { jsonFile }),
    });
    return {
      stdout: summarizeArchitectureDrift(drift),
      stderr: jsonFile === undefined ? '' : `Wrote ${jsonFile}\n`,
      exitCode: 0,
      drift,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { stdout: '', stderr: `[code-analyzer] ${message}\n`, exitCode: 2, drift: null };
  }
}

/** Run `architecture verify`: re-open every located evidence entry and fail closed on any mismatch. */
export function executeArchitectureVerifyCommand(raw: Record<string, unknown>): {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
} {
  try {
    const explorerFile = optionString(raw, 'explorer');
    if (explorerFile === undefined) throw new Error('--explorer <file> is required');
    const commit = optionString(raw, 'commit');
    if (commit === undefined || !EVIDENCE_COMMIT_PATTERN.test(commit)) {
      throw new Error('--commit <40-hex sha> is required');
    }
    const sources = optionStringList(raw, 'source');
    if (sources === undefined)
      throw new Error('at least one --source <repo>=<directory> is required');
    const explorer = JSON.parse(readFileSync(explorerFile, 'utf8')) as ArchitectureExplorer;
    assertValidArchitectureExplorer(explorer);
    const reader = createWorkspaceEvidenceReader(parseSourceRoots(sources));
    const verified = verifyArchitectureEvidence(explorer, { commit, reader });
    if (verified.mismatches.length > 0) {
      const first = verified.mismatches[0] as { repo: string; path: string; reason: string };
      throw new Error(
        `evidence verification failed: ${String(verified.mismatches.length)} mismatch(es), first ${first.reason} at ${first.repo}:${first.path}`,
      );
    }
    return {
      stdout: `Architecture evidence: ${String(verified.checked)} entries reopenable at ${commit}\n`,
      stderr: '',
      exitCode: 0,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { stdout: '', stderr: `[code-analyzer] ${message}\n`, exitCode: 2 };
  }
}

export interface ArchitectureReconcileOptions {
  readonly topologyFile: string;
  readonly sources: readonly string[];
  readonly jsonFile?: string;
  readonly htmlFile?: string;
  readonly title?: string;
}

/**
 * Compare a topology file with cross-repository edges derived independently from the checkouts. The topology is
 * parsed and validated with the same parser as `architecture explore`; the scanner never reads the topology.
 */
export function runArchitectureReconcile(
  options: ArchitectureReconcileOptions,
): ArchitectureDifferential {
  const topology = parseArchitectureTopology(readFileSync(options.topologyFile, 'utf8'));
  const roots = parseSourceRoots(options.sources);
  const scan = scanArchitectureSources(roots);
  const differential = compareArchitectureOracle(topology.edges, scan.edges);
  if (options.jsonFile !== undefined) {
    mkdirSync(dirname(options.jsonFile), { recursive: true });
    writeFileSync(options.jsonFile, `${JSON.stringify(differential, null, 2)}\n`, 'utf8');
  }
  if (options.htmlFile !== undefined) {
    mkdirSync(dirname(options.htmlFile), { recursive: true });
    writeFileSync(
      options.htmlFile,
      renderArchitectureDifferentialHtml(
        differential,
        options.title === undefined ? {} : { title: options.title },
      ),
      'utf8',
    );
  }
  return differential;
}

/** Run `architecture reconcile`: summary and queue on stdout, exit 2 while the queue is non-empty. */
export function executeArchitectureReconcileCommand(raw: Record<string, unknown>): {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
} {
  try {
    const topologyFile = optionString(raw, 'topology');
    if (topologyFile === undefined) throw new Error('--topology <file> is required');
    const sources = optionStringList(raw, 'source');
    if (sources === undefined) {
      throw new Error('at least one --source <repo>=<directory> is required');
    }
    const jsonFile = optionString(raw, 'json');
    const htmlFile = optionString(raw, 'html');
    const title = optionString(raw, 'title');
    const differential = runArchitectureReconcile({
      topologyFile,
      sources,
      ...(jsonFile === undefined ? {} : { jsonFile }),
      ...(htmlFile === undefined ? {} : { htmlFile }),
      ...(title === undefined ? {} : { title }),
    });
    const lines = formatArchitectureDifferentialQueue(differential).map((line) => `  ${line}`);
    const stdout = `${[summarizeArchitectureDifferential(differential), ...lines].join('\n')}\n`;
    const stderrParts: string[] = [];
    if (jsonFile !== undefined) stderrParts.push(`Wrote ${jsonFile}`);
    if (htmlFile !== undefined) stderrParts.push(`Wrote ${htmlFile}`);
    if (differential.queueLength > 0) {
      stderrParts.push(
        `[code-analyzer] differential queue holds ${String(differential.queueLength)} entrie(s) that need review`,
      );
    }
    return {
      stdout,
      stderr: stderrParts.length === 0 ? '' : `${stderrParts.join('\n')}\n`,
      exitCode: differential.queueLength > 0 ? 2 : 0,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { stdout: '', stderr: `[code-analyzer] ${message}\n`, exitCode: 2 };
  }
}
