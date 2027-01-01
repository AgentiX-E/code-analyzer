// @code-analyzer/intelligence — Progressive architecture explorer (R-277)
//
// **The story.** A reviewer lands in a multi-repository workspace and first wants the system picture: which services
// exist and which one depends on which. Only then do they drill into a repository, a module, a file, and finally a
// symbol. This module compiles a deterministic five-level architecture tree from the cross-repository topology
// (system -> repository -> package -> file -> symbol), computes per-scope drill-down views with semantic
// upstream/downstream roles and file evidence, lays each view out in dependency columns, and renders one
// self-contained HTML SPA whose embedded view table lets every click navigate without a server.
//
// **What it borrows.** The level grammar and the "emit, then validate" second pass follow LikeC4's code-to-likec4
// contract (deterministic facts, stable FQNs, fail-closed validation, MCP-style subgraph summaries with depth and
// truncation markers); Archify's evidence discipline (every view is backed by real file locations and a stable
// artifact) and its typed-IR-then-render separation; the EMSE 2025 microservice architecture-recovery evaluation
// defines correctness from an annotated dependency graph, which is why the benchmark compares recovered repository
// edges against the pinned topology rather than trusting a picture.

import { createHash } from 'node:crypto';

import { architectureDiagram } from '../diagram/architecture.js';
import { renderDiagramPanorama } from '../diagram/panorama.js';
import { THEMES } from '../diagram/svg.js';
import { renderDiagramViewer } from '../diagram/viewer.js';

import type {
  CrossRepoDependencyEdge,
  CrossRepoDependencyKind,
  CrossRepoTopology,
} from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export const ARCHITECTURE_LEVELS = ['system', 'repository', 'package', 'file', 'symbol'] as const;

/** The one box size every layout node uses, filled back by the page and by `decodeArchitecturePayload`. */
export const ARCHITECTURE_LAYOUT_NODE_WIDTH = 220;
export const ARCHITECTURE_LAYOUT_NODE_HEIGHT = 58;
export type ArchitectureLevel = (typeof ARCHITECTURE_LEVELS)[number];

export const ARCHITECTURE_LEVEL_LABELS = [
  'System',
  'Repositories / services',
  'Modules / packages',
  'Files',
  'Symbols',
] as const;

export const ARCHITECTURE_NODE_KINDS = [
  'system',
  'repository',
  'package',
  'file',
  'symbol',
] as const;
export type ArchitectureNodeKind = (typeof ARCHITECTURE_NODE_KINDS)[number];

export const ARCHITECTURE_RELATION_LABELS: Record<CrossRepoDependencyKind, string> = {
  import: 'imports',
  call: 'calls',
  http: 'HTTP request',
  event: 'subscribes to events',
  schema: 'validates schema',
};

/** A minimal structural view of the topology input, so callers can pass fixture or live documents. */
export interface CrossRepoTopologyLike {
  readonly edges: readonly CrossRepoDependencyEdge[];
}

const DEPENDENCY_KINDS: readonly CrossRepoDependencyKind[] = [
  'import',
  'call',
  'http',
  'event',
  'schema',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(record: Record<string, unknown>, key: string, where: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${where}: "${key}" must be a non-empty string`);
  }
  return value;
}

function optionalStringList(
  record: Record<string, unknown>,
  key: string,
  where: string,
): string[] | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`${where}: "${key}" must be an array of strings`);
  }
  return value as string[];
}

function parseTopologyEdge(raw: unknown, index: number): CrossRepoDependencyEdge {
  const where = `topology.edges[${String(index)}]`;
  if (!isRecord(raw)) throw new Error(`${where}: must be an object`);
  const consumerRepo = requiredString(raw, 'consumerRepo', where);
  const providerRepo = requiredString(raw, 'providerRepo', where);
  const kind = raw['kind'];
  if (typeof kind !== 'string' || !DEPENDENCY_KINDS.includes(kind as CrossRepoDependencyKind)) {
    throw new Error(`${where}: "kind" must be one of ${DEPENDENCY_KINDS.join(', ')}`);
  }
  const symbols = raw['symbols'];
  if (!Array.isArray(symbols) || symbols.some((entry) => typeof entry !== 'string')) {
    throw new Error(`${where}: "symbols" must be an array of strings`);
  }
  const consumerFiles = optionalStringList(raw, 'consumerFiles', where);
  const providerFiles = optionalStringList(raw, 'providerFiles', where);
  return {
    consumerRepo,
    providerRepo,
    kind: kind as CrossRepoDependencyKind,
    symbols: symbols as string[],
    ...(consumerFiles === undefined ? {} : { consumerFiles }),
    ...(providerFiles === undefined ? {} : { providerFiles }),
  };
}

/**
 * Validate a parsed topology document value, accepting either `{ edges }` or the fixture envelope
 * `{ topology: { edges } }`. Both the CLI and the MCP surface call this one parser, so an edge one surface refuses
 * cannot be admitted by the other.
 */
export function parseArchitectureTopologyValue(raw: unknown): CrossRepoTopology {
  if (!isRecord(raw)) throw new Error('topology document must be a JSON object');
  const holder = isRecord(raw['topology']) ? raw['topology'] : raw;
  const edges = holder['edges'];
  if (!Array.isArray(edges)) throw new Error('topology must contain an "edges" array');
  return { edges: edges.map((edge, index) => parseTopologyEdge(edge, index)) };
}

export interface ArchitectureEvidence {
  readonly repo: string;
  readonly path: string;
  /** 1-based line where the probe symbol was found; `null` for file-level evidence. Absent until located. */
  readonly line?: number | null;
  /** Full 40-hex commit the content hash was taken at. Absent until located. */
  readonly commit?: string;
  /** SHA-256 of the file content at `commit`. Absent until located. */
  readonly contentSha256?: string;
}

export interface ArchitectureNode {
  readonly id: string;
  readonly fqn: string;
  readonly name: string;
  readonly kind: ArchitectureNodeKind;
  readonly level: ArchitectureLevel;
  readonly parent: string | null;
  readonly children: readonly string[];
  readonly evidence: readonly ArchitectureEvidence[];
}

/** One leaf fact: the consumer-side symbol depends on the provider-side symbol. */
export interface ArchitectureRelation {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: CrossRepoDependencyKind;
  readonly label: string;
  readonly symbols: readonly string[];
  readonly evidence: readonly ArchitectureEvidence[];
}

export interface ArchitectureExplorer {
  readonly version: '1.0';
  readonly title: string;
  readonly root: string;
  readonly nodes: readonly ArchitectureNode[];
  readonly relations: readonly ArchitectureRelation[];
  readonly specification: {
    readonly levels: readonly ArchitectureLevel[];
    readonly nodeKinds: readonly ArchitectureNodeKind[];
    readonly relationKinds: readonly CrossRepoDependencyKind[];
  };
  readonly commit: string | null;
}

export interface ArchitectureBuildOptions {
  readonly title?: string;
  readonly systemName?: string;
  readonly commit?: string | null;
}

export interface DrillDownNode {
  readonly fqn: string;
  readonly id: string;
  readonly name: string;
  readonly kind: ArchitectureNodeKind;
  readonly level: ArchitectureLevel;
  readonly external: boolean;
  readonly expandable: boolean;
  readonly childCount: number;
  readonly dependsOn: readonly string[];
  readonly consumedBy: readonly string[];
}

export interface DrillDownEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: CrossRepoDependencyKind;
  readonly label: string;
  readonly kinds: readonly CrossRepoDependencyKind[];
  readonly count: number;
  readonly evidence: readonly ArchitectureEvidence[];
  readonly external: boolean;
}

export interface ArchitectureIncident {
  readonly direction: 'upstream' | 'downstream';
  readonly other: string;
  readonly otherName: string;
  readonly kind: CrossRepoDependencyKind;
  readonly label: string;
  readonly evidence: readonly ArchitectureEvidence[];
}

export interface ArchitectureRoleSummary {
  readonly repo: string;
  readonly kinds: readonly CrossRepoDependencyKind[];
  readonly count: number;
}

export interface DrillDownView {
  readonly scope: string;
  readonly scopeName: string;
  readonly level: number;
  readonly levelLabel: string;
  readonly nextLevelLabel: string | null;
  readonly breadcrumb: readonly {
    readonly fqn: string;
    readonly name: string;
    readonly level: number;
  }[];
  readonly nodes: readonly DrillDownNode[];
  readonly edges: readonly DrillDownEdge[];
  readonly incident: readonly ArchitectureIncident[];
  readonly upstream: readonly ArchitectureRoleSummary[];
  readonly downstream: readonly ArchitectureRoleSummary[];
  readonly stats: {
    readonly nodes: number;
    readonly edges: number;
    readonly descendants: number;
    readonly evidence: number;
  };
}

export interface ArchitectureLayoutNode {
  readonly fqn: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly column: number;
}

export interface ArchitectureLayout {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly nodes: readonly ArchitectureLayoutNode[];
}

export interface ArchitectureLayoutOptions {
  readonly nodeWidth?: number;
  readonly nodeHeight?: number;
  readonly columnGap?: number;
  readonly rowGap?: number;
  readonly padding?: number;
}

export type ArchitectureIssueCode =
  | 'invalid-fqn'
  | 'duplicate-fqn'
  | 'duplicate-id'
  | 'id-mismatch'
  | 'undeclared-kind'
  | 'dangling-parent'
  | 'containment-cycle'
  | 'invalid-level'
  | 'undeclared-relation-kind'
  | 'dangling-relation'
  | 'missing-evidence'
  | 'invalid-evidence-repo'
  | 'invalid-evidence-commit'
  | 'invalid-evidence-hash'
  | 'invalid-evidence-line';

export interface ArchitectureIssue {
  readonly code: ArchitectureIssueCode;
  readonly location: string;
  readonly message: string;
}

// ---------------------------------------------------------------------------
// Deterministic primitives
// ---------------------------------------------------------------------------

const FQN_GRAMMAR = /^[A-Za-z0-9_.-]+$/;

const KIND_FOR_LEVEL: Record<ArchitectureLevel, ArchitectureNodeKind> = {
  system: 'system',
  repository: 'repository',
  package: 'package',
  file: 'file',
  symbol: 'symbol',
};

function digest(prefix: string, value: string): string {
  return `${prefix}${createHash('sha256').update(value).digest('hex').slice(0, 16)}`;
}

function nodeId(fqn: string): string {
  return digest('n', fqn);
}

function edgeId(source: string, target: string, kind: CrossRepoDependencyKind): string {
  return digest('e', `${source}|${target}|${kind}`);
}

/** Encode one FQN segment injectively, staying inside `^[A-Za-z0-9_.-]+$`. */
function segment(value: string): string {
  if (value === '') return 'unnamed';
  let out = '';
  for (const char of value) {
    out += /[A-Za-z0-9-]/.test(char) ? char : `_${char.charCodeAt(0).toString(16)}_`;
  }
  return /^[0-9]/.test(out) ? `s${out}` : out;
}

function normalizePath(value: string): string {
  const normalized = value
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
  return normalized === '' ? 'unnamed' : normalized;
}

function normalizeList(values: readonly string[] | undefined, fallback: string): readonly string[] {
  if (values === undefined || values.length === 0) return [fallback];
  return values.map(normalizePath);
}

function dedupeEvidence(entries: readonly ArchitectureEvidence[]): ArchitectureEvidence[] {
  const seen = new Set<string>();
  const out: ArchitectureEvidence[] = [];
  for (const entry of entries) {
    const key = `${entry.repo}|${entry.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out.sort((left, right) =>
    `${left.repo}|${left.path}`.localeCompare(`${right.repo}|${right.path}`),
  );
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

interface MutableNode {
  fqn: string;
  name: string;
  kind: ArchitectureNodeKind;
  level: ArchitectureLevel;
  parent: string | null;
  children: string[];
  evidence: ArchitectureEvidence[];
}

interface MutableRelation {
  id: string;
  source: string;
  target: string;
  kind: CrossRepoDependencyKind;
  symbols: Set<string>;
  evidence: Map<string, ArchitectureEvidence>;
}

interface Builder {
  readonly nodes: Map<string, MutableNode>;
  readonly relations: Map<string, MutableRelation>;
  readonly rootFqn: string;
  ensure(
    fqn: string,
    name: string,
    level: ArchitectureLevel,
    parent: string | null,
    evidence?: ArchitectureEvidence,
  ): string;
  repo(repo: string): string;
  file(repoFqn: string, repoName: string, path: string): { fileFqn: string; packageFqn: string };
  symbol(fileFqn: string, repoName: string, path: string, symbol: string): string;
  relate(
    source: string,
    target: string,
    kind: CrossRepoDependencyKind,
    symbols: readonly string[],
    evidence: readonly ArchitectureEvidence[],
  ): void;
}

function createBuilder(rootFqn: string): Builder {
  const nodes = new Map<string, MutableNode>();
  const relations = new Map<string, MutableRelation>();

  const builder: Builder = {
    nodes,
    relations,
    rootFqn,
    ensure(fqn, name, level, parent, evidence) {
      let node = nodes.get(fqn);
      if (node === undefined) {
        node = {
          fqn,
          name,
          kind: KIND_FOR_LEVEL[level],
          level,
          parent,
          children: [],
          evidence: [],
        };
        nodes.set(fqn, node);
        if (parent !== null) {
          (nodes.get(parent) as MutableNode).children.push(fqn);
        }
      }
      if (
        evidence !== undefined &&
        !node.evidence.some((e) => e.repo === evidence.repo && e.path === evidence.path)
      ) {
        node.evidence.push(evidence);
      }
      return fqn;
    },
    repo(repo) {
      const fqn = `${rootFqn}.repo.${repo
        .split('/')
        .map((part) => segment(part))
        .join('.')}`;
      return builder.ensure(fqn, repo, 'repository', rootFqn);
    },
    file(repoFqn, repoName, rawPath) {
      const path = normalizePath(rawPath);
      const parts = path.split('/');
      const fileName = parts[parts.length - 1] as string;
      const directories = parts.slice(0, -1);
      const packageFqn =
        directories.length === 0
          ? `${repoFqn}.pkg.root`
          : `${repoFqn}.pkg.${directories.map((dir) => segment(dir)).join('.')}`;
      const packageName = directories.length === 0 ? 'root' : directories.join('/');
      builder.ensure(packageFqn, packageName, 'package', repoFqn);
      const fileFqn = `${packageFqn}.file.${segment(fileName)}`;
      builder.ensure(fileFqn, fileName, 'file', packageFqn, { repo: repoName, path });
      return { fileFqn, packageFqn };
    },
    symbol(fileFqn, repoName, path, symbol) {
      const fqn = `${fileFqn}.sym.${segment(symbol)}`;
      return builder.ensure(fqn, symbol, 'symbol', fileFqn, {
        repo: repoName,
        path: normalizePath(path),
      });
    },
    relate(source, target, kind, symbols, evidence) {
      const id = edgeId(source, target, kind);
      let relation = relations.get(id);
      if (relation === undefined) {
        relation = { id, source, target, kind, symbols: new Set(), evidence: new Map() };
        relations.set(id, relation);
      }
      for (const symbol of symbols) relation.symbols.add(symbol);
      for (const entry of evidence) relation.evidence.set(`${entry.repo}|${entry.path}`, entry);
    },
  };
  return builder;
}

/** Build the deterministic five-level architecture explorer from a cross-repository topology. */
export function buildArchitectureExplorer(
  topology: CrossRepoTopology | CrossRepoTopologyLike,
  options: ArchitectureBuildOptions = {},
): ArchitectureExplorer {
  const systemName = options.systemName ?? 'workspace';
  const rootFqn = `system.${segment(systemName)}`;
  const builder = createBuilder(rootFqn);
  builder.ensure(rootFqn, systemName, 'system', null);

  for (const edge of topology.edges) {
    const consumerRepo = builder.repo(edge.consumerRepo);
    const providerRepo = builder.repo(edge.providerRepo);
    const consumerRepoName = edge.consumerRepo;
    const providerRepoName = edge.providerRepo;
    const consumerFiles = normalizeList(edge.consumerFiles, '(unresolved)');
    const providerFiles = normalizeList(edge.providerFiles, '(unresolved)');
    const nonEmptySymbols = edge.symbols.filter((symbol) => symbol !== '');
    const symbols = nonEmptySymbols.length > 0 ? nonEmptySymbols : ['(module)'];
    for (const consumerFile of consumerFiles) {
      const consumer = builder.file(consumerRepo, consumerRepoName, consumerFile);
      for (const providerFile of providerFiles) {
        const provider = builder.file(providerRepo, providerRepoName, providerFile);
        for (const symbol of symbols) {
          const source = builder.symbol(consumer.fileFqn, consumerRepoName, consumerFile, symbol);
          const target = builder.symbol(provider.fileFqn, providerRepoName, providerFile, symbol);
          builder.relate(
            source,
            target,
            edge.kind,
            [symbol],
            [
              { repo: consumerRepoName, path: consumerFile },
              { repo: providerRepoName, path: providerFile },
            ],
          );
        }
      }
    }
  }

  const nodes: ArchitectureNode[] = [...builder.nodes.values()]
    .map((node) => ({
      id: nodeId(node.fqn),
      fqn: node.fqn,
      name: node.name,
      kind: node.kind,
      level: node.level,
      parent: node.parent,
      children: [...node.children].sort((a, b) => a.localeCompare(b)),
      evidence: dedupeEvidence(node.evidence),
    }))
    .sort((a, b) => a.fqn.localeCompare(b.fqn));

  const relations: ArchitectureRelation[] = [...builder.relations.values()]
    .map((relation) => ({
      id: relation.id,
      source: relation.source,
      target: relation.target,
      kind: relation.kind,
      label: ARCHITECTURE_RELATION_LABELS[relation.kind],
      symbols: [...relation.symbols].sort((a, b) => a.localeCompare(b)),
      evidence: dedupeEvidence([...relation.evidence.values()]),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return {
    version: '1.0',
    title: options.title ?? `${systemName} architecture`,
    root: rootFqn,
    nodes,
    relations,
    specification: {
      levels: [...ARCHITECTURE_LEVELS],
      nodeKinds: [...new Set(nodes.map((node) => node.kind))].sort(),
      relationKinds: [...new Set(relations.map((relation) => relation.kind))].sort(),
    },
    commit: options.commit ?? null,
  };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const COMMIT_HEX = /^[0-9a-f]{40}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Fail closed on malformed locator fields: a hash that cannot be reopened is worse than none. */
function validateEvidenceShapes(
  location: string,
  entries: readonly ArchitectureEvidence[],
): ArchitectureIssue[] {
  const issues: ArchitectureIssue[] = [];
  for (const entry of entries) {
    const at = `${location} · ${entry.repo}:${entry.path}`;
    if (entry.repo.trim() === '') {
      issues.push({
        code: 'invalid-evidence-repo',
        location: at,
        message: 'Evidence entry names no repository.',
      });
    }
    if (entry.commit !== undefined && !COMMIT_HEX.test(entry.commit)) {
      issues.push({
        code: 'invalid-evidence-commit',
        location: at,
        message: 'Evidence commit is not a 40-hex SHA.',
      });
    }
    if (entry.contentSha256 !== undefined && !SHA256_HEX.test(entry.contentSha256)) {
      issues.push({
        code: 'invalid-evidence-hash',
        location: at,
        message: 'Evidence content hash is not a 64-hex SHA-256.',
      });
    }
    if (
      entry.line !== undefined &&
      entry.line !== null &&
      (!Number.isInteger(entry.line) || entry.line < 1)
    ) {
      issues.push({
        code: 'invalid-evidence-line',
        location: at,
        message: 'Evidence line is not a positive integer.',
      });
    }
  }
  return issues;
}

/** Second independent pass: refuse a model with a dangling edge, a cycle, or an undeclared kind. */
export function validateArchitectureExplorer(model: ArchitectureExplorer): ArchitectureIssue[] {
  const issues: ArchitectureIssue[] = [];
  const declaredLevels = new Set(model.specification.levels);
  const declaredKinds = new Set(model.specification.nodeKinds);
  const declaredRelations = new Set(model.specification.relationKinds);
  const byFqn = new Map<string, ArchitectureNode>();
  const seenFqn = new Set<string>();
  const seenIds = new Set<string>();

  for (const node of model.nodes) {
    if (!FQN_GRAMMAR.test(node.fqn)) {
      issues.push({
        code: 'invalid-fqn',
        location: node.fqn,
        message: 'FQN is outside the id grammar.',
      });
    }
    if (seenFqn.has(node.fqn)) {
      issues.push({ code: 'duplicate-fqn', location: node.fqn, message: 'FQN is declared twice.' });
    }
    seenFqn.add(node.fqn);
    if (seenIds.has(node.id)) {
      issues.push({
        code: 'duplicate-id',
        location: node.fqn,
        message: `Id "${node.id}" is not unique.`,
      });
    }
    seenIds.add(node.id);
    if (node.id !== nodeId(node.fqn)) {
      issues.push({
        code: 'id-mismatch',
        location: node.fqn,
        message: 'Node id is not the hash of its FQN.',
      });
    }
    if (!declaredKinds.has(node.kind)) {
      issues.push({
        code: 'undeclared-kind',
        location: node.fqn,
        message: `Kind "${node.kind}" is not declared.`,
      });
    }
    if (!declaredLevels.has(node.level)) {
      issues.push({
        code: 'invalid-level',
        location: node.fqn,
        message: `Level "${node.level}" is not declared.`,
      });
    }
    issues.push(...validateEvidenceShapes(node.fqn, node.evidence));
    byFqn.set(node.fqn, node);
  }

  for (const node of model.nodes) {
    if (node.parent !== null) {
      const parent = byFqn.get(node.parent);
      if (parent === undefined) {
        issues.push({
          code: 'dangling-parent',
          location: node.fqn,
          message: `Parent "${node.parent}" is missing.`,
        });
      } else {
        const parentLevel = ARCHITECTURE_LEVELS.indexOf(parent.level);
        const childLevel = ARCHITECTURE_LEVELS.indexOf(node.level);
        if (childLevel !== parentLevel + 1) {
          issues.push({
            code: 'invalid-level',
            location: node.fqn,
            message: `Level "${node.level}" cannot sit under "${parent.level}".`,
          });
        }
      }
    }
    let cursor = node.parent;
    const walked = new Set<string>([node.fqn]);
    while (cursor !== null) {
      if (walked.has(cursor)) {
        issues.push({
          code: 'containment-cycle',
          location: node.fqn,
          message: 'Containment loops.',
        });
        break;
      }
      walked.add(cursor);
      cursor = byFqn.get(cursor)?.parent ?? null;
    }
  }

  for (const relation of model.relations) {
    if (!declaredRelations.has(relation.kind)) {
      issues.push({
        code: 'undeclared-relation-kind',
        location: relation.id,
        message: `Relation kind "${relation.kind}" is not declared.`,
      });
    }
    if (!byFqn.has(relation.source) || !byFqn.has(relation.target)) {
      issues.push({
        code: 'dangling-relation',
        location: relation.id,
        message: 'Relation names an element that is not in the model.',
      });
    }
    if (relation.id !== edgeId(relation.source, relation.target, relation.kind)) {
      issues.push({
        code: 'id-mismatch',
        location: relation.id,
        message: 'Relation id is not deterministic.',
      });
    }
    if (relation.evidence.length === 0) {
      issues.push({
        code: 'missing-evidence',
        location: relation.id,
        message: 'Relation carries no evidence.',
      });
    }
    issues.push(...validateEvidenceShapes(relation.id, relation.evidence));
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Drill-down views
// ---------------------------------------------------------------------------

interface ViewIndex {
  readonly byFqn: Map<string, ArchitectureNode>;
  readonly descendants: Map<string, Set<string>>;
  readonly repoOf: Map<string, string>;
}

function indexExplorer(model: ArchitectureExplorer): ViewIndex {
  const byFqn = new Map(model.nodes.map((node) => [node.fqn, node]));
  const descendants = new Map<string, Set<string>>();
  const repoOf = new Map<string, string>();
  const walk = (node: ArchitectureNode, repoFqn: string | null, chain: string[]): void => {
    const currentRepo = node.kind === 'repository' ? node.name : repoFqn;
    if (currentRepo !== null) repoOf.set(node.fqn, currentRepo);
    for (const fqn of chain) (descendants.get(fqn) as Set<string>).add(node.fqn);
    const nextChain = [...chain, node.fqn];
    for (const childFqn of node.children) {
      walk(byFqn.get(childFqn) as ArchitectureNode, currentRepo, nextChain);
    }
  };
  for (const node of model.nodes) descendants.set(node.fqn, new Set());
  for (const node of model.nodes) {
    if (node.parent === null) walk(node, null, []);
  }
  return { byFqn, descendants, repoOf };
}

function addRole(
  map: Map<string, { kinds: Set<CrossRepoDependencyKind>; count: number }>,
  repo: string,
  kind: CrossRepoDependencyKind,
): void {
  const existing = map.get(repo) ?? { kinds: new Set<CrossRepoDependencyKind>(), count: 0 };
  existing.kinds.add(kind);
  existing.count += 1;
  map.set(repo, existing);
}

function roleSummaries(
  map: Map<string, { kinds: Set<CrossRepoDependencyKind>; count: number }>,
): ArchitectureRoleSummary[] {
  return [...map.entries()]
    .map(([repo, value]) => ({ repo, kinds: [...value.kinds].sort(), count: value.count }))
    .sort((a, b) => a.repo.localeCompare(b.repo));
}

/** Compute the drill-down view for one scope: its direct children, rolled-up edges and boundary context. */
export function viewArchitecture(model: ArchitectureExplorer, scopeFqn?: string): DrillDownView {
  const scope = scopeFqn ?? model.root;
  const index = indexExplorer(model);
  const scopeNode = index.byFqn.get(scope);
  if (scopeNode === undefined) throw new Error(`unknown architecture scope ${scope}`);

  const scopeLevel = ARCHITECTURE_LEVELS.indexOf(scopeNode.level);
  const levelLabel = ARCHITECTURE_LEVEL_LABELS[scopeLevel] as string;
  const nextLevelLabel = ARCHITECTURE_LEVEL_LABELS[scopeLevel + 1] ?? null;

  const breadcrumb: { fqn: string; name: string; level: number }[] = [];
  let cursor: ArchitectureNode | undefined = scopeNode;
  while (cursor !== undefined) {
    breadcrumb.unshift({
      fqn: cursor.fqn,
      name: cursor.name,
      level: ARCHITECTURE_LEVELS.indexOf(cursor.level),
    });
    cursor = cursor.parent === null ? undefined : index.byFqn.get(cursor.parent);
  }

  const childFqns = new Set(scopeNode.children);
  const childOf = new Map<string, string>();
  for (const childFqn of childFqns) {
    childOf.set(childFqn, childFqn);
    for (const descendant of index.descendants.get(childFqn) as Set<string>)
      childOf.set(descendant, childFqn);
  }
  const insideScope = new Set<string>([scope, ...(index.descendants.get(scope) as Set<string>)]);
  const scopeRepo =
    scopeNode.kind === 'repository' ? scopeNode.name : (index.repoOf.get(scope) ?? null);

  interface EdgeAccumulator {
    id: string;
    source: string;
    target: string;
    kinds: Set<CrossRepoDependencyKind>;
    evidence: Map<string, ArchitectureEvidence>;
    count: number;
    external: boolean;
  }
  const edges = new Map<string, EdgeAccumulator>();
  const externalNodes = new Map<string, ArchitectureNode>();
  const incidents: {
    direction: 'upstream' | 'downstream';
    other: string;
    otherName: string;
    kind: CrossRepoDependencyKind;
    label: string;
    evidence: ArchitectureEvidence[];
  }[] = [];
  const dependsOn = new Map<string, Set<string>>();
  const consumedBy = new Map<string, Set<string>>();

  const externalNodeFor = (repo: string): ArchitectureNode => {
    const fqn = `external.${segment(repo)}`;
    const existing = externalNodes.get(fqn);
    if (existing !== undefined) return existing;
    const node: ArchitectureNode = {
      id: nodeId(fqn),
      fqn,
      name: repo,
      kind: 'repository',
      level: 'repository',
      parent: null,
      children: [],
      evidence: [],
    };
    externalNodes.set(fqn, node);
    return node;
  };

  for (const relation of model.relations) {
    const sourceInside = insideScope.has(relation.source);
    const targetInside = insideScope.has(relation.target);
    if (!sourceInside && !targetInside) continue;

    const sourceChild = childOf.get(relation.source);
    const targetChild = childOf.get(relation.target);

    const addEdge = (source: string, target: string, external: boolean): void => {
      const key = `${source}|${target}|${relation.kind}`;
      const existing = edges.get(key);
      if (existing === undefined) {
        edges.set(key, {
          id: digest('v', key),
          source,
          target,
          kinds: new Set([relation.kind]),
          evidence: new Map(
            relation.evidence.map((entry) => [`${entry.repo}|${entry.path}`, entry]),
          ),
          count: 1,
          external,
        });
        return;
      }
      existing.kinds.add(relation.kind);
      existing.count += 1;
      for (const entry of relation.evidence) {
        existing.evidence.set(`${entry.repo}|${entry.path}`, entry);
      }
    };

    if (sourceChild !== undefined && targetChild !== undefined) {
      if (sourceChild !== targetChild) addEdge(sourceChild, targetChild, false);
      continue;
    }

    if (sourceChild !== undefined || targetChild !== undefined) {
      const outsideFqn = sourceChild === undefined ? relation.source : relation.target;
      const external = externalNodeFor(index.repoOf.get(outsideFqn) as string);
      const inside = (sourceChild ?? targetChild) as string;
      addEdge(
        sourceChild === undefined ? external.fqn : inside,
        targetChild === undefined ? external.fqn : inside,
        true,
      );
      continue;
    }

    // A leaf scope: keep its incident facts as text so the UI can show what the symbol depends on.
    if (scopeNode.children.length === 0) {
      const goesUp = relation.source === scope;
      const otherFqn = goesUp ? relation.target : relation.source;
      const otherNode = index.byFqn.get(otherFqn) as ArchitectureNode;
      incidents.push({
        direction: goesUp ? 'upstream' : 'downstream',
        other: otherFqn,
        otherName: otherNode.name,
        kind: relation.kind,
        label: relation.label,
        evidence: [...relation.evidence],
      });
    }
  }

  // Repository-level roles are derived from the direct edges visible in the system view.
  if (scopeNode.kind === 'system') {
    for (const relation of model.relations) {
      const sourceRepo = index.repoOf.get(relation.source) as string;
      const targetRepo = index.repoOf.get(relation.target) as string;
      if (sourceRepo === targetRepo) continue;
      const consumers = dependsOn.get(sourceRepo) ?? new Set<string>();
      consumers.add(targetRepo);
      dependsOn.set(sourceRepo, consumers);
      const providers = consumedBy.get(targetRepo) ?? new Set<string>();
      providers.add(sourceRepo);
      consumedBy.set(targetRepo, providers);
    }
  }

  const viewNodes: DrillDownNode[] = [];
  const addViewNode = (node: ArchitectureNode, external: boolean): void => {
    viewNodes.push({
      fqn: node.fqn,
      id: node.id,
      name: node.name,
      kind: node.kind,
      level: node.level,
      external,
      expandable: !external && node.children.length > 0,
      childCount: node.children.length,
      dependsOn: [...(dependsOn.get(node.name) ?? [])].sort(),
      consumedBy: [...(consumedBy.get(node.name) ?? [])].sort(),
    });
  };
  for (const childFqn of [...childFqns].sort((a, b) => a.localeCompare(b))) {
    addViewNode(index.byFqn.get(childFqn) as ArchitectureNode, false);
  }
  for (const external of [...externalNodes.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    addViewNode(external, true);
  }
  viewNodes.sort((a, b) => {
    const externalOrder = Number(a.external) - Number(b.external);
    return externalOrder !== 0 ? externalOrder : a.fqn.localeCompare(b.fqn);
  });

  const viewEdges: DrillDownEdge[] = [...edges.values()]
    .map((edge) => {
      const kinds = [...edge.kinds].sort();
      const primary = kinds[0] as CrossRepoDependencyKind;
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        kind: primary,
        label: ARCHITECTURE_RELATION_LABELS[primary],
        kinds,
        count: edge.count,
        evidence: dedupeEvidence([...edge.evidence.values()]),
        external: edge.external,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  const incident: ArchitectureIncident[] = incidents
    .map((entry) => ({
      direction: entry.direction,
      other: entry.other,
      otherName: entry.otherName,
      kind: entry.kind,
      label: entry.label,
      evidence: dedupeEvidence(entry.evidence),
    }))
    .sort((a, b) =>
      `${a.direction}|${a.other}|${a.kind}`.localeCompare(`${b.direction}|${b.other}|${b.kind}`),
    );

  const evidenceCount =
    viewEdges.reduce((total, edge) => total + edge.evidence.length, 0) +
    incident.reduce((total, entry) => total + entry.evidence.length, 0);

  // Upstream and downstream roles for a scoped repository describe cross-repository relationships of that scope.
  const scopedUpstream = new Map<string, { kinds: Set<CrossRepoDependencyKind>; count: number }>();
  const scopedDownstream = new Map<
    string,
    { kinds: Set<CrossRepoDependencyKind>; count: number }
  >();
  for (const relation of model.relations) {
    const sourceInside = insideScope.has(relation.source);
    const targetInside = insideScope.has(relation.target);
    const sourceRepo = index.repoOf.get(relation.source) as string;
    const targetRepo = index.repoOf.get(relation.target) as string;
    if (sourceInside && targetRepo !== scopeRepo) {
      addRole(scopedUpstream, targetRepo, relation.kind);
    }
    if (targetInside && sourceRepo !== scopeRepo) {
      addRole(scopedDownstream, sourceRepo, relation.kind);
    }
  }

  return {
    scope: scopeNode.fqn,
    scopeName: scopeNode.name,
    level: scopeLevel,
    levelLabel,
    nextLevelLabel,
    breadcrumb,
    nodes: viewNodes,
    edges: viewEdges,
    incident,
    upstream: roleSummaries(scopedUpstream),
    downstream: roleSummaries(scopedDownstream),
    stats: {
      nodes: viewNodes.length,
      edges: viewEdges.length,
      descendants: (index.descendants.get(scope) as Set<string>).size,
      evidence: evidenceCount,
    },
  };
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** Deterministic layered layout: upstream providers on the left, consumers to their right. */
export function layoutArchitectureView(
  view: DrillDownView,
  options: ArchitectureLayoutOptions = {},
): ArchitectureLayout {
  const nodeWidth = options.nodeWidth ?? ARCHITECTURE_LAYOUT_NODE_WIDTH;
  const nodeHeight = options.nodeHeight ?? ARCHITECTURE_LAYOUT_NODE_HEIGHT;
  const columnGap = options.columnGap ?? 170;
  const rowGap = options.rowGap ?? 36;
  const padding = options.padding ?? 32;

  const names = view.nodes.map((node) => node.fqn);
  const rank = new Map<string, number>(names.map((fqn) => [fqn, 0]));
  const internalEdges = view.edges.filter((edge) => rank.has(edge.source) && rank.has(edge.target));

  for (let pass = 0; pass < names.length; pass += 1) {
    let changed = false;
    for (const edge of internalEdges) {
      const sourceRank = rank.get(edge.source) as number;
      const targetRank = rank.get(edge.target) as number;
      const desired = Math.min(targetRank + 1, Math.max(0, names.length - 1));
      if (sourceRank < desired) {
        rank.set(edge.source, desired);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const columns = new Map<number, string[]>();
  for (const fqn of names) {
    const columnRank = rank.get(fqn) as number;
    const list = columns.get(columnRank) ?? [];
    list.push(fqn);
    columns.set(columnRank, list);
  }
  const columnCount = columns.size === 0 ? 0 : Math.max(...columns.keys()) + 1;
  const maxRows = Math.max(0, ...[...columns.values()].map((list) => list.length));
  const width =
    columnCount === 0
      ? padding * 2
      : padding * 2 + columnCount * nodeWidth + (columnCount - 1) * columnGap;
  const height =
    maxRows === 0 ? padding * 2 : padding * 2 + maxRows * nodeHeight + (maxRows - 1) * rowGap;

  const nodes: ArchitectureLayoutNode[] = [];
  for (const [column, list] of [...columns.entries()].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => a.localeCompare(b));
    list.forEach((fqn, row) => {
      nodes.push({
        fqn,
        x: padding + column * (nodeWidth + columnGap),
        y: padding + row * (nodeHeight + rowGap),
        width: nodeWidth,
        height: nodeHeight,
        column,
      });
    });
  }
  nodes.sort((a, b) => a.fqn.localeCompare(b.fqn));

  return { width, height, columns: columnCount, nodes };
}

// ---------------------------------------------------------------------------
// Self-contained HTML SPA
// ---------------------------------------------------------------------------

/** The most bytes the self-contained explorer page may weigh, inline viewer and panorama included. */
export const ARCHITECTURE_EXPLORER_HTML_BUDGET = 400_000;

export interface RenderArchitectureHtmlOptions {
  readonly title?: string;
  /** Include the five-stage panorama and the interactive diagram viewer above the drill-down; defaults to true. */
  readonly walkthrough?: boolean;
}

/** The payload shape the page embeds: evidence is pooled so the same locator is stored once. */
export interface ArchitectureExplorerPayload {
  readonly explorer: {
    readonly title: string;
    readonly version: string;
    readonly root: string;
    readonly commit: string | null;
    readonly specification: ArchitectureExplorer['specification'];
    readonly nodeCount: number;
    readonly relationCount: number;
    readonly validationIssues: number;
    readonly issues: readonly ArchitectureIssue[];
  };
  readonly ev: readonly ArchitectureEvidence[];
  readonly views: Readonly<Record<string, { readonly view: unknown; readonly layout: unknown }>>;
}

/** A payload with every evidence index resolved back into the locator it names. */
export interface ExpandedArchitecturePayload {
  readonly explorer: ArchitectureExplorerPayload['explorer'];
  readonly views: Record<
    string,
    { readonly view: DrillDownView; readonly layout: ArchitectureLayout }
  >;
}

/** Resolve the pooled evidence indices of the embedded payload, leaving the stored payload untouched. */
export function decodeArchitecturePayload(
  payload: ArchitectureExplorerPayload,
): ExpandedArchitecturePayload {
  const evidenceAt = (indices: readonly number[]): ArchitectureEvidence[] =>
    indices
      .map((index) => payload.ev[index])
      .filter((entry): entry is ArchitectureEvidence => entry !== undefined);
  const views: Record<string, { view: DrillDownView; layout: ArchitectureLayout }> = {};
  for (const [scope, entry] of Object.entries(payload.views)) {
    const view = entry.view as DrillDownView;
    const packed = entry.layout as {
      readonly width: number;
      readonly height: number;
      readonly columns: number;
      readonly nodes: readonly {
        readonly fqn: string;
        readonly x: number;
        readonly y: number;
        readonly column: number;
      }[];
    };
    const layout: ArchitectureLayout = {
      width: packed.width,
      height: packed.height,
      columns: packed.columns,
      nodes: packed.nodes.map((node) => ({
        ...node,
        width: ARCHITECTURE_LAYOUT_NODE_WIDTH,
        height: ARCHITECTURE_LAYOUT_NODE_HEIGHT,
      })),
    };
    views[scope] = {
      layout,
      view: {
        ...view,
        edges: view.edges.map((edge) => ({
          ...edge,
          evidence: evidenceAt(edge.evidence as unknown as readonly number[]),
        })),
        incident: view.incident.map((item) => ({
          ...item,
          evidence: evidenceAt(item.evidence as unknown as readonly number[]),
        })),
      },
    };
  }
  return { explorer: payload.explorer, views };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/** Render every scope's view once, so a click in the browser is a table lookup with no server or fetch. */
export function renderArchitectureExplorerHtml(
  model: ArchitectureExplorer,
  options: RenderArchitectureHtmlOptions = {},
): string {
  const issues = validateArchitectureExplorer(model);
  const levelByFqn = new Map(
    model.nodes.map((node) => [node.fqn, ARCHITECTURE_LEVELS.indexOf(node.level)]),
  );
  const scopes = [...model.nodes]
    .map((node) => node.fqn)
    .sort((a, b) => {
      const leftLevel = levelByFqn.get(a) as number;
      const rightLevel = levelByFqn.get(b) as number;
      return leftLevel === rightLevel ? a.localeCompare(b) : leftLevel - rightLevel;
    });
  const views: Record<string, { view: DrillDownView; layout: ArchitectureLayout }> = {};
  for (const scope of scopes) {
    const view = viewArchitecture(model, scope);
    views[scope] = { view, layout: layoutArchitectureView(view) };
  }

  const title = options.title ?? model.title;

  // **Evidence is pooled, not repeated.** One locator (`repo`, `path`, `line`, `commit`, 64-hex content hash) is
  // shared by every view that folds the same relation or names the same node; storing it once as `ev` and pointing
  // at its index keeps the single-file page under the 400 KB budget while the viewer and the panorama ride inside
  // it. `decodeArchitecturePayload` expands the indices back to locators for any consumer of the JSON.
  const evidencePool: ArchitectureEvidence[] = [];
  const evidenceIndex = new Map<string, number>();
  const intern = (entry: ArchitectureEvidence): number => {
    const key = `${entry.repo}\u0000${entry.path}\u0000${typeof entry.line === 'number' ? String(entry.line) : ''}\u0000${entry.commit ?? ''}\u0000${entry.contentSha256 ?? ''}`;
    const found = evidenceIndex.get(key);
    if (found !== undefined) return found;
    const index = evidencePool.length;
    evidenceIndex.set(key, index);
    evidencePool.push(entry);
    return index;
  };
  // Layout boxes keep their position and column; the shared constants are filled back by the page and the decoder.
  const packedLayout = (layout: ArchitectureLayout): unknown => ({
    width: layout.width,
    height: layout.height,
    columns: layout.columns,
    nodes: layout.nodes.map((node) => ({
      fqn: node.fqn,
      x: node.x,
      y: node.y,
      column: node.column,
    })),
  });
  const packedViews: Record<string, { view: unknown; layout: unknown }> = {};
  for (const [scope, entry] of Object.entries(views)) {
    packedViews[scope] = {
      layout: packedLayout(entry.layout),
      view: {
        ...entry.view,
        edges: entry.view.edges.map((edge) => ({
          ...edge,
          evidence: edge.evidence.map((item) => intern(item)),
        })),
        incident: entry.view.incident.map((item) => ({
          ...item,
          evidence: item.evidence.map((entry) => intern(entry)),
        })),
      },
    };
  }
  const payload = {
    explorer: {
      title,
      version: model.version,
      root: model.root,
      commit: model.commit,
      specification: model.specification,
      nodeCount: model.nodes.length,
      relationCount: model.relations.length,
      validationIssues: issues.length,
      issues,
    },
    ev: evidencePool,
    views: packedViews,
  };

  const repositories = model.nodes.filter((node) => node.level === 'repository').length;
  const modules = model.nodes.filter((node) => node.level === 'package').length;
  const files = model.nodes.filter((node) => node.level === 'file').length;
  const symbols = model.nodes.filter((node) => node.level === 'symbol').length;

  const script = `const DATA = ${escapeJsonForScript(payload)};
const KINDS = ${escapeJsonForScript(ARCHITECTURE_LEVEL_LABELS)};
const REL = ${escapeJsonForScript(ARCHITECTURE_RELATION_LABELS)};
let current = DATA.explorer.root;
let selectedEdge = null;
const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const evOf = (list) => (list || []).map((index) => DATA.ev[index]).filter(Boolean);
function renderBreadcrumb(view) {
  const nav = document.getElementById('breadcrumb');
  nav.innerHTML = view.breadcrumb.map((crumb, index) => {
    const label = esc(crumb.name);
    const sep = index === 0 ? '' : '<span class="sep">›</span>';
    return sep + '<button class="crumb" data-scope="' + esc(crumb.fqn) + '">' + label + '</button>';
  }).join('');
  document.getElementById('up').disabled = view.breadcrumb.length <= 1;
}
function nodeMeta(node, view) {
  if (node.external) return 'external · ' + node.kind;
  if (node.kind === 'repository') {
    const up = node.dependsOn.length ? ' · depends on ' + node.dependsOn.length : '';
    return 'repository' + up;
  }
  if (node.expandable) return node.kind + ' · ' + node.childCount + ' ' + (node.kind === 'file' ? 'symbols' : 'items');
  return node.kind;
}
function renderDiagram(view, layout) {
  const svg = document.getElementById('diagram');
  const pos = new Map(layout.nodes.map((node) => [node.fqn, Object.assign({ width: ${ARCHITECTURE_LAYOUT_NODE_WIDTH}, height: ${ARCHITECTURE_LAYOUT_NODE_HEIGHT} }, node)]));
  const nodeMap = new Map(view.nodes.map((node) => [node.fqn, node]));
  const marker = '<defs><marker id="arrow" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto"><path d="M0,0 L9,4.5 L0,9 z" fill="#8b9bb4"></path></marker></defs>';
  let edges = '';
  const edgeGroups = new Map();
  for (const edge of view.edges) {
    const pair = edge.source < edge.target ? edge.source + '|' + edge.target : edge.target + '|' + edge.source;
    const list = edgeGroups.get(pair) || [];
    list.push(edge);
    edgeGroups.set(pair, list);
  }
  for (const list of edgeGroups.values()) {
    for (let index = 0; index < list.length; index += 1) {
      const edge = list[index];
      const source = pos.get(edge.source);
      const target = pos.get(edge.target);
      if (!source || !target) continue;
      const rawX1 = source.x + source.width / 2;
      const rawY1 = source.y + source.height / 2;
      const rawX2 = target.x + target.width / 2;
      const rawY2 = target.y + target.height / 2;
      const dx = rawX2 - rawX1;
      const dy = rawY2 - rawY1;
      const length = Math.sqrt(dx * dx + dy * dy) || 1;
      const shift = (index - (list.length - 1) / 2) * 24;
      const ox = (-dy / length) * shift;
      const oy = (dx / length) * shift;
      const x1 = rawX1 + ox;
      const y1 = rawY1 + oy;
      const x2 = rawX2 + ox;
      const y2 = rawY2 + oy;
      const active = selectedEdge === edge.id ? ' selected' : '';
      const external = edge.external ? ' external' : '';
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      edges += '<g class="edge' + active + external + '" data-edge="' + esc(edge.id) + '">' +
        '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" marker-end="url(#arrow)"></line>' +
        '<title>' + esc(edge.label) + ' (' + edge.count + ' facts)</title>' +
        '<rect class="edge-label-bg" x="' + (mx - 36) + '" y="' + (my - 16) + '" width="72" height="16" rx="8"></rect>' +
        '<text class="edge-label" x="' + mx + '" y="' + (my - 4) + '" text-anchor="middle">' + esc(edge.label) + '</text>' +
        '</g>';
    }
  }
  let nodes = '';
  for (const node of view.nodes) {
    const box = pos.get(node.fqn);
    if (!box) continue;
    const cls = 'node kind-' + node.kind + (node.external ? ' external' : '') + (node.expandable ? ' expandable' : '');
    const drill = node.expandable ? ' data-drill="' + esc(node.fqn) + '"' : '';
    const roleLine = node.dependsOn.length ? '↑ ' + node.dependsOn.join(', ') : (node.consumedBy.length ? '↓ ' + node.consumedBy.join(', ') : nodeMeta(node, view));
    nodes += '<g class="' + cls + '" data-fqn="' + esc(node.fqn) + '"' + drill + ' tabindex="0" role="button" aria-label="' + esc(node.name) + '">' +
      '<title>' + esc(node.name) + ' — ' + esc(node.kind) + '</title>' +
      '<rect x="' + box.x + '" y="' + box.y + '" width="' + box.width + '" height="' + box.height + '" rx="10"></rect>' +
      '<text class="node-name" x="' + (box.x + 14) + '" y="' + (box.y + 23) + '">' + esc(node.name.length > 26 ? node.name.slice(0, 24) + '…' : node.name) + '</text>' +
      '<text class="node-meta" x="' + (box.x + 14) + '" y="' + (box.y + 41) + '">' + esc((roleLine.length > 34 ? roleLine.slice(0, 32) + '…' : roleLine)) + '</text>' +
      (node.expandable ? '<text class="drill-hint" x="' + (box.x + box.width - 12) + '" y="' + (box.y + 23) + '" text-anchor="end">drill ›</text>' : '') +
      '</g>';
  }
  svg.setAttribute('viewBox', '0 0 ' + Math.max(600, layout.width) + ' ' + Math.max(240, layout.height));
  svg.setAttribute('width', Math.max(600, layout.width));
  svg.setAttribute('height', Math.max(240, layout.height));
  svg.innerHTML = marker + edges + nodes;
  for (const el of svg.querySelectorAll('[data-drill]')) {
    const go = () => { selectedEdge = null; current = el.getAttribute('data-drill'); render(); };
    el.addEventListener('click', go);
    el.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') go(); });
  }
  for (const el of svg.querySelectorAll('[data-fqn]:not([data-drill])')) {
    el.addEventListener('click', () => { selectedEdge = null; current = el.getAttribute('data-fqn'); render(); });
  }
  for (const el of svg.querySelectorAll('[data-edge]')) {
    el.addEventListener('click', (event) => { event.stopPropagation(); selectedEdge = el.getAttribute('data-edge'); render(); });
  }
}
function roleList(title, entries) {
  if (!entries || entries.length === 0) return '<div class="role-block"><h4>' + title + '</h4><p class="muted">none</p></div>';
  return '<div class="role-block"><h4>' + title + '</h4>' + entries.map((entry) =>
    '<div class="role-row"><span class="role-repo">' + esc(entry.repo) + '</span><span class="role-kinds">' + esc(entry.kinds.map((k) => REL[k] || k).join(', ')) + ' · ' + entry.count + '</span></div>'
  ).join('') + '</div>';
}
function renderInspector(view) {
  const panel = document.getElementById('inspector');
  let html = '<div class="panel-card"><div class="eyebrow">Scope</div><h3>' + esc(view.scopeName) + '</h3>' +
    '<div class="muted">Level ' + (view.level + 1) + ' of ' + KINDS.length + ' · ' + esc(view.levelLabel) + '</div>' +
    (view.nextLevelLabel ? '<div class="hint">Drill into a box to open <b>' + esc(view.nextLevelLabel) + '</b></div>' : '<div class="hint">Leaf symbol — facts are listed below.</div>') +
    '<div class="stats-row"><span>' + view.stats.nodes + ' nodes</span><span>' + view.stats.edges + ' edges</span><span>' + view.stats.descendants + ' below</span></div></div>';
  html += '<div class="panel-card">' + roleList('Upstream (providers we depend on)', view.upstream) + roleList('Downstream (consumers that depend on us)', view.downstream) + '</div>';
  const selected = selectedEdge ? view.edges.find((edge) => edge.id === selectedEdge) : null;
  if (selected) {
    html += '<div class="panel-card"><div class="eyebrow">Relationship evidence</div><h3>' + esc(selected.label) + '</h3>' +
      '<div class="muted">' + esc(selected.kind) + ' · ' + selected.count + ' fact(s)' + (selected.external ? ' · external boundary' : '') + '</div>' +
      '<ul class="evidence">' + evOf(selected.evidence).map((e) => '<li><code>' + esc(evidenceLabel(e)) + '</code></li>').join('') + '</ul></div>';
  }
  if (view.incident.length > 0) {
    html += '<div class="panel-card"><div class="eyebrow">Incident facts</div>' + view.incident.map((entry) =>
      '<div class="incident"><div><span class="badge ' + entry.direction + '">' + entry.direction + '</span> <b>' + esc(entry.label) + '</b> ' + esc(entry.otherName) + '</div>' +
      '<ul class="evidence">' + evOf(entry.evidence).slice(0, 6).map((e) => '<li><code>' + esc(evidenceLabel(e)) + '</code></li>').join('') + '</ul></div>'
    ).join('') + '</div>';
  }
  if (view.edges.length > 0) {
    html += '<div class="panel-card"><div class="eyebrow">Edges in this view</div>' + view.edges.map((edge) => {
      const source = view.nodes.find((node) => node.fqn === edge.source);
      const target = view.nodes.find((node) => node.fqn === edge.target);
      return '<button class="edge-row" data-edge-row="' + esc(edge.id) + '">' + esc(source ? source.name : edge.source) + ' <span class="arrow">→</span> ' + esc(target ? target.name : edge.target) + ' <span class="muted">' + esc(edge.label) + ' (' + edge.count + ')</span></button>';
    }).join('') + '</div>';
  }
  if (view.nodes.length > 0) {
    html += '<div class="panel-card"><div class="eyebrow">Contents</div><div class="children">' + view.nodes.map((node) =>
      '<button class="child" data-fqn-row="' + esc(node.fqn) + '"><span class="dot kind-' + node.kind + '"></span>' + esc(node.name) + '<span class="muted">' + esc(node.kind) + '</span></button>'
    ).join('') + '</div></div>';
  }
  const issues = DATA.explorer.validationIssues;
  html += '<div class="panel-card ' + (issues === 0 ? 'ok' : 'warn') + '"><div class="eyebrow">Validation</div>' + (issues === 0 ? 'Model passes G0: every kind declared, every edge resolves, every fact has evidence.' : issues + ' issue(s) found.') + '</div>';
  panel.innerHTML = html;
  for (const el of panel.querySelectorAll('[data-edge-row]')) {
    el.addEventListener('click', () => { selectedEdge = el.getAttribute('data-edge-row'); render(); });
  }
  for (const el of panel.querySelectorAll('[data-fqn-row]')) {
    el.addEventListener('click', () => { selectedEdge = null; current = el.getAttribute('data-fqn-row'); render(); });
  }
}
function evidenceLabel(e) {
  var label = e.repo + ':' + e.path;
  if (typeof e.line === 'number') label += ':' + e.line;
  if (typeof e.contentSha256 === 'string') label += ' @' + e.contentSha256.slice(0, 8);
  return label;
}

function render() {
  const entry = DATA.views[current] || DATA.views[DATA.explorer.root];
  const view = entry.view;
  renderBreadcrumb(view);
  renderDiagram(view, entry.layout);
  renderInspector(view);
  document.getElementById('level').textContent = view.levelLabel;
}
document.getElementById('up').addEventListener('click', () => {
  const entry = DATA.views[current] || DATA.views[DATA.explorer.root];
  const crumbs = entry.view.breadcrumb;
  if (crumbs.length > 1) { current = crumbs[crumbs.length - 2].fqn; selectedEdge = null; render(); }
});
document.addEventListener('click', (event) => {
  const crumb = event.target.closest && event.target.closest('[data-scope]');
  if (crumb) { current = crumb.getAttribute('data-scope'); selectedEdge = null; render(); }
});
render();`;

  // **The page carries the walkthrough**: the five-stage panorama and the interactive viewer draw the same model
  // above the drill-down, so a reader can watch the project open up level by level and then click for evidence.
  const panorama =
    options.walkthrough === false
      ? null
      : renderDiagramPanorama(model, { theme: 'ink', title: `${title} — panorama` });
  const systemDiagram =
    options.walkthrough === false
      ? null
      : architectureDiagram(model, { title: `${title} — system` });
  const viewer =
    systemDiagram === null
      ? null
      : renderDiagramViewer(systemDiagram.spec, systemDiagram.layout, {
          theme: 'ink',
          caption: `${String(systemDiagram.spec.nodes.length)} boxes and ${String(systemDiagram.spec.edges.length)} edges from the system view · step through its layers, or click a box for a passport`,
        });
  const inkTokens = (Object.keys(THEMES.ink) as (keyof typeof THEMES.ink)[])
    .map((key) => `--${key}:${THEMES.ink[key]}`)
    .join(';');
  const walkthroughCss = [panorama?.css ?? '', viewer?.css ?? '']
    .filter((chunk) => chunk !== '')
    .join('\n');
  const walkthroughHtml = [
    panorama === null
      ? ''
      : `<section class="walkthrough-section" aria-label="Panorama"><h2>Panorama — the same workspace in five stages</h2>${panorama.html}</section>`,
    viewer === null
      ? ''
      : `<section class="walkthrough-section" aria-label="Interactive diagram"><h2>The workspace as an interactive diagram</h2>${viewer.html}</section>`,
  ].join('');
  const walkthroughScripts = [
    panorama === null ? '' : `<script>${panorama.script}</script>`,
    viewer === null ? '' : `<script>${viewer.script}</script>`,
  ].join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{--bg:#0d1117;--panel:#161b22;--panel2:#1c232d;--line:#2a3441;--text:#e6edf3;--muted:#8b9bb4;--accent:#58a6ff;--ok:#3fb950;--warn:#d29922;--external:#a371f7}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
header{padding:20px 28px 14px;border-bottom:1px solid var(--line);display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end;justify-content:space-between}
h1{font-size:1.35rem;margin:0 0 4px}.sub{color:var(--muted);font-size:.85rem}
.chips{display:flex;gap:8px;flex-wrap:wrap}.chip{border:1px solid var(--line);border-radius:999px;padding:4px 10px;font-size:.78rem;color:var(--muted);background:var(--panel)}
.toolbar{display:flex;align-items:center;gap:12px;padding:12px 28px;border-bottom:1px solid var(--line);background:var(--panel)}
#up{background:var(--panel2);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:5px 12px;cursor:pointer}
#up:disabled{opacity:.35;cursor:default}
#breadcrumb{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.crumb{background:none;border:0;color:var(--accent);cursor:pointer;font:inherit;padding:2px 4px}.crumb:hover{text-decoration:underline}
.sep{color:var(--muted)}.level-pill{margin-left:auto;font-size:.78rem;color:var(--muted);border:1px solid var(--line);padding:4px 10px;border-radius:999px;background:var(--panel2)}
main{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:0;min-height:calc(100vh - 150px)}
.canvas{overflow:auto;padding:18px;background:radial-gradient(circle at 1px 1px,#1b2430 1px,transparent 0) 0 0/22px 22px}
#diagram{display:block}#inspector{border-left:1px solid var(--line);padding:14px;overflow:auto;background:var(--panel);max-height:calc(100vh - 150px)}
.panel-card{border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-bottom:12px;background:var(--panel2)}
.panel-card h3{margin:2px 0 4px;font-size:1rem}.eyebrow{font-size:.68rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.muted{color:var(--muted);font-size:.82rem}.hint{font-size:.78rem;color:var(--muted);margin-top:6px}
.stats-row{display:flex;gap:10px;margin-top:8px;font-size:.78rem;color:var(--muted)}
.role-block h4{margin:4px 0 4px;font-size:.78rem;color:var(--muted);font-weight:600}.role-row{display:flex;justify-content:space-between;gap:8px;font-size:.8rem;padding:3px 0;border-bottom:1px dashed var(--line)}
.role-repo{color:var(--text)}.role-kinds{color:var(--muted);font-size:.74rem}
.edge-row{display:block;width:100%;text-align:left;background:none;border:0;border-bottom:1px dashed var(--line);color:var(--text);padding:6px 0;cursor:pointer;font-size:.8rem}
.edge-row:hover{color:var(--accent)}.arrow{color:var(--muted)}
.child{display:flex;align-items:center;gap:8px;width:100%;text-align:left;background:none;border:0;border-bottom:1px dashed var(--line);color:var(--text);padding:6px 0;cursor:pointer;font-size:.82rem}
.child:hover{color:var(--accent)}.dot{width:8px;height:8px;border-radius:50%;background:var(--accent)}
.dot.kind-repository{background:var(--accent)}.dot.kind-package{background:var(--ok)}.dot.kind-file{background:var(--warn)}.dot.kind-symbol{background:var(--external)}
.evidence{list-style:none;padding:0;margin:6px 0 0;max-height:180px;overflow:auto}code{background:#0b0f14;border:1px solid var(--line);padding:1px 5px;border-radius:4px;font-size:.74rem;color:#a9c9ff}
.badge{display:inline-block;font-size:.65rem;padding:1px 6px;border-radius:999px;border:1px solid var(--line);color:var(--muted)}
.badge.upstream{color:#58a6ff;border-color:#1f6feb}.badge.downstream{color:#3fb950;border-color:#238636}
.incident{margin-bottom:8px}.ok{border-color:#238636}.warn{border-color:#9a6700;color:#f2cc60}
svg .edge line{stroke:#8b9bb4;stroke-width:1.6;opacity:.75}svg .edge:hover line{stroke:#58a6ff;opacity:1}svg .edge.selected line{stroke:#f2cc60;stroke-width:2.6;opacity:1}
svg .edge-label{font-size:9px;fill:#c9d4e3;pointer-events:none}svg .edge-label-bg{fill:#161b22;stroke:#2a3441;opacity:.95}
svg .node rect{fill:#161b22;stroke:#3b4859;stroke-width:1.4}svg .node.expandable{cursor:pointer}svg .node.expandable:hover rect{stroke:#58a6ff;stroke-width:2}svg .node.external rect{stroke:var(--external);stroke-dasharray:5 4;fill:#171426}
svg .node.kind-repository rect{fill:#132238;stroke:#58a6ff}svg .node.kind-package rect{fill:#13261a;stroke:#3fb950}svg .node.kind-file rect{fill:#2a2212;stroke:#d29922}svg .node.kind-symbol rect{fill:#221a33;stroke:#a371f7}
svg .node-focused{outline:0}svg .node-name{font-size:13px;fill:#e6edf3;font-weight:600}svg .node-meta{font-size:10px;fill:#8b9bb4}svg .drill-hint{font-size:9px;fill:#58a6ff}
:root{${inkTokens}}
.walkthrough{padding:18px 28px 0;display:grid;gap:18px}
.walkthrough-section h2{font-size:1rem;margin:0 0 8px;color:var(--muted);font-weight:600}
${walkthroughCss}
@media(max-width:900px){main{grid-template-columns:1fr}#inspector{border-left:0;border-top:1px solid var(--line);max-height:none}}
</style>
</head>
<body>
<header>
<div><h1>Architecture explorer</h1><div class="sub">${escapeHtml(title)} · system → repositories → modules → files → symbols, each view backed by file evidence</div></div>
<div class="chips"><span class="chip">${repositories} repositories</span><span class="chip">${modules} modules</span><span class="chip">${files} files</span><span class="chip">${symbols} symbols</span><span class="chip">${model.relations.length} facts</span><span class="chip">${issues.length === 0 ? 'G0 valid' : String(issues.length) + ' issues'}</span></div>
</header>
<div class="walkthrough">${walkthroughHtml}</div>
<div class="toolbar"><button id="up" type="button">↑ Up</button><nav id="breadcrumb" aria-label="Breadcrumb"></nav><span class="level-pill" id="level"></span></div>
<main>
<section class="canvas"><svg id="diagram" role="img" aria-label="architecture diagram"></svg></section>
<aside id="inspector" aria-label="Scope inspector"></aside>
</main>
<script>
${script}
</script>
${walkthroughScripts}
</body>
</html>
`;
}
