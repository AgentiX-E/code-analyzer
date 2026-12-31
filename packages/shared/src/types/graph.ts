// @code-analyzer/shared — Core Graph Types
// These types form the foundation of the entire platform.
// All other packages depend on these type definitions.

import type { Telemetry, TelemetryConfig } from './telemetry.js';

// ---------------------------------------------------------------------------
// Node Labels — Every entity in the knowledge graph has exactly one label
// ---------------------------------------------------------------------------

/**
 * All valid node labels in the knowledge graph.
 * Each label represents a distinct type of code entity.
 */
export const NODE_LABELS = [
  'Project',
  'Package',
  'Folder',
  'File',
  'Module',
  'Class',
  'Interface',
  'Function',
  'Method',
  'Constructor',
  'Property',
  'Enum',
  'TypeAlias',
  'Struct',
  'Trait',
  'Variable',
  'Route',
  'Tool',
  'Component',
  'Test',
  'Community',
  'Process',
  'Config',
  'ADR',
  'BasicBlock',
  'InfraResource',
  'CrossRepoFunction',
  'CrossRepoInterface',
  'CrossRepoModule',
  'Contract',
  'Event',
  'DataSource',
  'Sink',
  'DockerImage',
  'K8sResource',
  'TerraformResource',
] as const;

/** A node label — determines the type of code entity */
export type NodeLabel = (typeof NODE_LABELS)[number];

// ---------------------------------------------------------------------------
// Relationship Types — Every edge has exactly one type defining its semantics
// ---------------------------------------------------------------------------

export const RELATIONSHIP_TYPES = [
  // Structural
  'CONTAINS',
  'DEFINES',
  'HAS_METHOD',
  'HAS_PROPERTY',
  'MEMBER_OF',
  'BELONGS_TO',
  // Inheritance & Implementation
  'EXTENDS',
  'IMPLEMENTS',
  'METHOD_OVERRIDES',
  'METHOD_IMPLEMENTS',
  // Data & Control Flow
  'CALLS',
  'IMPORTS',
  'ACCESSES',
  'INSTANTIATES',
  'USES_TYPE',
  // Architectural
  'HANDLES',
  'HANDLES_ROUTE',
  'HANDLES_TOOL',
  'EXPOSES',
  'INJECTS',
  // Analytical
  'SIMILAR_TO',
  'SEMANTICALLY_RELATED',
  'TESTS',
  'CHANGES_WITH',
  'DATA_FLOWS',
  'STEP_IN_PROCESS',
  // PDG
  'CFG',
  'REACHING_DEF',
  'TAINTED',
  'SANITIZES',
  'TAINT_PATH',
  // Event
  'EMITS',
  'LISTENS_ON',
  // Config
  'CONFIGURES',
  // Cross-Repo
  'CROSS_REPO_DEPENDS',
  'CROSS_REPO_CALLS',
  'CROSS_REPO_IMPLEMENTS',
  'CROSS_REPO_IMPORTS',
  'CROSS_REPO_EXPOSES',
  'CROSS_REPO_CONTRACT',
  // IaC
  'BUILDS_FROM',
  'DEPLOYS_TO',
  'PROVISIONS',
] as const;

/** A relationship type — defines the semantic meaning of an edge in the graph */
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

// ---------------------------------------------------------------------------
// Graph Primitives
// ---------------------------------------------------------------------------

/** Properties attached to a graph node — varies by node label */
export interface NodeProperties {
  /**
   * Optional because it duplicates `GraphNode.name`, which every node already carries, and because
   * nothing reads it from here: the language providers build `properties` without a `name`, and the
   * only readers are two store tests asserting a round-trip. Requiring it made every fixture that
   * wrote a partial `properties` object a type error — 35 of them — for a field no consumer used.
   */
  name?: string;
  filePath?: string;
  startLine?: number;
  endLine?: number;
  language?: string;
  isExported?: boolean;
  signature?: string;
  returnType?: string;
  docstring?: string;
  complexity?: number;
  cognitiveComplexity?: number;
  parameterCount?: number;
  isAsync?: boolean;
  visibility?: 'public' | 'internal' | 'private' | 'protected';
  isAbstract?: boolean;
  isStatic?: boolean;
  isConst?: boolean;
  routePath?: string;
  routeMethod?: string;
  decorators?: string[];
  baseClasses?: string[];
  implementedInterfaces?: string[];
  [key: string]: unknown; // Allow language-specific extensions
}

/** A node in the knowledge graph */
export interface GraphNode {
  id: number;
  projectId: string;
  label: NodeLabel;
  name: string;
  qualifiedName: string;
  filePath: string | null;
  startLine: number | null;
  endLine: number | null;
  language: string | null;
  properties: NodeProperties;
  signature: string | null;
  docstring: string | null;
  complexity: number | null;
  isExported: boolean;
  fingerprint: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Properties attached to a graph edge */
export interface EdgeProperties {
  lineNumber?: number;
  calleeName?: string;
  args?: string[];
  isAsync?: boolean;
  isConditional?: boolean;
  confidence?: number;
  [key: string]: unknown;
}

/** An edge in the knowledge graph */
export interface GraphEdge {
  id: number;
  projectId: string;
  sourceId: number;
  targetId: number;
  type: RelationshipType;
  properties: EdgeProperties;
  weight: number;
  createdAt: string;
}

/** The complete knowledge graph for a project */
export interface KnowledgeGraph {
  projectId: string;
  /**
   * The directory the analysis was rooted at, when the paths in this graph are absolute.
   *
   * **Every rule that reads a path is a rule about a repository**, and a repository does not know where it was unpacked.
   * Without this field a rule that asks "does an ancestor of this file look like `benchmarks/`" answers about the
   * machine: a checkout under `/home/runner/work/<repo>/benchmarks/corpora/zod-3.23.8/src/index.ts` publishes nothing,
   * and the whole public API of the library is reported as dead code. Measured on the dead-code workflow's first run —
   * 164 of 164 exported symbols on `zod` came back as findings, against 0 locally.
   */
  rootPath?: string;
  nodes: Map<number, GraphNode>;
  edges: Map<number, GraphEdge>;
  /** Qualified name → node ID index */
  qnameIndex: Map<string, number>;
  /** File path → node ID index (for File nodes) */
  fileIndex: Map<string, number>;
}

// ---------------------------------------------------------------------------
// Pipeline Types
// ---------------------------------------------------------------------------

/** Identifiers for all pipeline phases */
export const PIPELINE_PHASE_IDS = [
  'scan',
  'structure',
  'parse',
  'markdown',
  // **A document rather than a language**, and the reason it is in this union is that **the scan phase's job is to
  // produce indexable text**, and a PDF is indexable text that arrives in a container. **It is enumerated here so
  // that the extraction has a name to dispatch on** rather than being a special case inside the walk.
  'pdf',
  'config',
  'crossFile',
  'scopeResolution',
  'typeResolution',
  'routes',
  'tools',
  'di',
  'pruneLocalSymbols',
  'communities',
  'processes',
  'tests',
  'dump',
  'similarity',
  'semantic',
  'embed',
] as const;

export type PipelinePhaseId = (typeof PIPELINE_PHASE_IDS)[number];

/** A pipeline phase — a unit of work in the indexing pipeline */
export interface PipelinePhase {
  id: PipelinePhaseId;
  dependencies: PipelinePhaseId[];
  description: string;
  parallelizable: boolean;
}

/** Project metadata tracked during indexing */
export interface ProjectMetadata {
  id: string;
  rootPath: string;
  name: string;
  language: string | null;
  indexedAt: string | null;
  lastCommit: string | null;
  nodeCount: number;
  edgeCount: number;
  status: 'idle' | 'indexing' | 'ready' | 'error';
  config: Record<string, unknown>;
}

/** Shared context object threaded through pipeline phases */
export interface PipelineContext {
  projectId: string;
  rootPath: string;
  phaseData: Map<string, unknown>;
  config: CodeAnalyzerConfig;
  graph?: KnowledgeGraph;
  metadata?: ProjectMetadata;
  typeRegistry?: unknown;
  /** Run-scoped telemetry set by the pipeline orchestrator; absent when telemetry is off. */
  telemetry?: Telemetry;
}

// ---------------------------------------------------------------------------
// File Discovery & Parsing Types
// ---------------------------------------------------------------------------

/** A file discovered during the scan phase */
export interface DiscoveredFile {
  filePath: string;
  language: SupportedLanguage | null;
  content: string;
  hash: string;
  size: number;
}

/** A file after parsing — holds extracted symbols and scopes */
export interface ParsedFile {
  filePath: string;
  language: SupportedLanguage;
  symbols: SymbolDefinition[];
  references: ReferenceSite[];
  scopeTree: ScopeTree;
  ast: unknown;
}

/** A symbol definition extracted during parsing */
export interface SymbolDefinition {
  name: string;
  kind: NodeLabel;
  qualifiedName: string;
  startLine: number;
  endLine: number;
  signature?: string;
  returnType?: string;
  docstring?: string;
  containerName?: string;
  isExported: boolean;
  visibility?: 'public' | 'internal' | 'private' | 'protected';
  properties: Record<string, unknown>;
}

/** A reference site — where a symbol is referenced in source code */
export interface ReferenceSite {
  sourceFile: string;
  sourceLine: number;
  sourceColumn: number;
  targetName: string;
  targetQname?: string;
  referenceKind: 'call' | 'import' | 'access' | 'type' | 'inherit';
  /**
   * What stood before the last `.` in a method call, verbatim — `self` in `self.get(key)`.
   *
   * **A call site writes the receiver and a graph stores the declaration, and the two disagree about which
   * declaration a name means.** Without the receiver, `self.get(key)` and `request.args.get(key)` look identical, so
   * resolving a name to a declaration in the calling file's own scope produced an edge for both — measured on
   * `pallets/flask` 3.0.3, **18 % of the same-file `CALLS` edges pointed at a name as common as `get`, `load` or
   * `close`**, and a call graph that wrong cannot be the basis of a reachability pass. A provider that does not
   * record the callee leaves this absent, which is read as "a bare call" — the case where a same-scope declaration
   * is the right answer.
   */
  receiver?: string;
  /**
   * How many arguments the call site passes, when the grammar states it.
   *
   * **A name is not a signature, and a class that overloads a name declares several signatures under one.** `format(x)`
   * written in a class that declares `format(Object, StringBuffer, FieldPosition)` names a method of the *base* class,
   * and a resolver that answers by name alone hands back the three-parameter declaration that is not what runs. The
   * count is the one fact that decides overloads without a type system, and it is recorded rather than inferred from
   * the callee's text because the argument list is a node of its own.
   *
   * Absent when the grammar does not state it — a call being edited, or one splatting an argument list whose length is
   * only known at runtime (`f(*args)`), which is the same "unknown" a declaration with no parameters is not.
   */
  argumentCount?: number;
  /**
   * The names the call passes, in order, with an empty string where the argument is not a name.
   *
   * **A count chooses between two declarations of different arity and nothing else.** `accept(dir, attributes)` and
   * `accept(file, name)` are both two arguments, and they are different methods in different classes; what separates
   * them is the type each name holds, and the name is the only handle a resolver has on that - the declarations of the
   * calling file state what `dir` and `file` are, and the call states which of them it passes.
   *
   * Absent when the call passes no name at all: a literal, an expression and a construction state no binding, and an
   * empty entry marks the position rather than guessing a type for it.
   */
  argumentNames?: readonly string[];
  /**
   * The argument labels the call writes, in order, empty string where a position has no label.
   *
   * **A label is what decides an overload in a language that names its parameters at the call site.** Swift's
   * `UInt16(truncatingIfNeeded: x)` and `UInt16(bytes: x)` pass one argument each; only the label says which
   * initializer runs, and a scientific dead-code pass needs the declaration to tell a live body from an unused one.
   * Absent when the grammar writes no argument list at all (a trailing closure) or the provider does not record labels.
   */
  argumentLabels?: readonly string[];
}

/** A hierarchical scope tree for a parsed file */
export interface ScopeTree {
  name: string;
  kind: NodeLabel;
  startLine: number;
  endLine: number;
  parent?: ScopeTree;
  children: ScopeTree[];
  symbols: string[];
}

/** The full semantic model for a project */
export interface SemanticModel {
  projectId: string;
  files: Map<string, ParsedFile>;
  symbolTable: Map<string, GraphNode>;
  symbolToDefinitions: Map<string, SymbolDefinition[]>;
  unresolvedReferences: ReferenceSite[];
}

/** A resolved cross-file reference */
export interface ResolvedReference {
  reference: ReferenceSite;
  targetNodeId: number;
  targetLabel: NodeLabel;
  targetQname: string;
  confidence: number;
}

/** A resolved function or method call */
export interface ResolvedCall {
  callerQname: string;
  calleeQname: string;
  calleeNodeId: number;
  lineNumber: number;
  isAsync: boolean;
  args: string[];
  confidence: number;
}

/** A resolved import statement */
export interface ResolvedImport {
  sourceFile: string;
  importPath: string;
  importedSymbols: string[];
  resolvedFiles: string[];
  semantics: ImportSemantics;
  /**
   * Whether the statement publishes another file's names rather than binding them here.
   *
   * **`export * from "./types"` binds nothing in the file that writes it.** A bare call in a barrel cannot reach the
   * names of the module it re-exports, so an entry marked here must be kept out of the map the module's own calls
   * resolve against - while a *consumer* of the barrel reaches exactly those names. One statement, two directions,
   * and a flag is the only honest way to say which one a record describes.
   */
  reexport?: boolean;
  /**
   * The name the target declares, when the statement publishes it under a different one.
   *
   * `export { parse as go } from "./types"` is one name on each side of the arrow, and a consumer importing `go` is
   * asking the target for `parse`. Absent when the two names are the same.
   */
  alias?: string;
}

// ---------------------------------------------------------------------------
// Language Types
// ---------------------------------------------------------------------------

/** Import resolution strategies per language */
export type ImportSemantics =
  'named' | 'wildcard-leaf' | 'wildcard-transitive' | 'namespace' | 'none';

/** Method resolution order strategy */
export type MroStrategy = 'c3-linearization' | 'ruby-mixin' | 'first-wins';

/** Supported languages (ordered by implementation priority) */
export const SUPPORTED_LANGUAGES = [
  'typescript',
  'javascript',
  'python',
  'go',
  'java',
  'kotlin',
  'csharp',
  'rust',
  'c',
  'cpp',
  'php',
  'ruby',
  'swift',
  'dart',
  'lua',
  'scala',
  'zig',
  'elixir',
  'hcl',
  'dockerfile',
  'yaml',
  'json',
  'toml',
  'sql',
  'bash',
  'markdown',
  // **A document rather than a language**, but **the scan phase's job is to produce indexable text**, and a PDF is
  // indexable text in a container. **It is enumerated here so the extraction has a name to dispatch on** rather than
  // being a special case inside the walk. **The first attempt at this edited a different array that also contains
  // `markdown`** - see the commit message.
  'pdf',
  'html',
  // **`xml` is its own language here because `XmlProvider` is its own provider** - it extends the HTML one, whose
  // grammar reads XML, and it names itself `xml`. Without this entry **no file could ever carry that name**, so the
  // provider could not be reached from the pipeline at all.
  'xml',
  'css',
  'r',
  'groovy',
  'svelte',
  // **The provider existed, its grammar parsed real HarmonyOS pages, and no filename could ever name it**: `.ets` was
  // absent from the extension map, so the scan phase's `if (!language) continue` dropped every ArkUI page before a
  // provider was asked, and `getOrLoadProvider('arkts')` had no loader. A provider the pipeline cannot reach is no
  // provider at all. Adding the union member is the compile-time forcing function: every `Record<SupportedLanguage, …>`
  // that enumerates languages must now name it or fail `tsc`.
  'arkts',
] as const;

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

// ---------------------------------------------------------------------------
// Review Types
// ---------------------------------------------------------------------------

/** Categories for review comments */
export const REVIEW_CATEGORIES = [
  'bug',
  'security',
  'performance',
  'maintainability',
  'test',
  'style',
  'documentation',
  'architecture',
  'api',
  'other',
] as const;

export type ReviewCategory = (typeof REVIEW_CATEGORIES)[number];

/** Severity levels for review comments */
export const SEVERITY_LEVELS = ['critical', 'high', 'medium', 'low', 'info'] as const;

export type Severity = (typeof SEVERITY_LEVELS)[number];

/** Risk levels for change impact */
export const RISK_LEVELS = ['critical', 'high', 'medium', 'low'] as const;

export type RiskLevel = (typeof RISK_LEVELS)[number];

/** A review comment produced by the code review engine */
export interface ReviewComment {
  path: string;
  content: string;
  suggestionCode?: string;
  existingCode: string;
  startLine: number;
  endLine: number;
  thinking?: string;
  category: ReviewCategory;
  severity: Severity;
  filtered: boolean;
  id: string;
  createdAt: string;
  /**
   * **How many independent findings this comment absorbed at the same site** (R-313), so an emission policy can keep
   * only comments two producers reached. Absent means one producer - the field is written only when something was
   * absorbed, and a comment a reviewer filed once carries no number at all.
   */
  agreement?: number;
  /**
   * **How many findings this comment carries after a per-file fold** (R-328): absent means one, and the field is
   * written only when a comment absorbed another. A consumer reading the comment list can tell a folded comment from a
   * single finding without parsing its text.
   */
  foldedConcerns?: number;
}

// ---------------------------------------------------------------------------
// Error Types
// ---------------------------------------------------------------------------

/** Categories for typed errors */
export const ERROR_CATEGORIES = [
  'CONFIG',
  'IO',
  'PARSE',
  'LANGUAGE',
  'RESOLVE',
  'GRAPH',
  'EMBED',
  'LLM',
  'MCP',
  'RATE_LIMIT',
  'TIMEOUT',
  'INTERNAL',
] as const;

export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

// ---------------------------------------------------------------------------
// MCP Types
// ---------------------------------------------------------------------------

/** Tool profiles for MCP server — controls which tools are exposed */
export type ToolProfile = 'all' | 'analysis' | 'scout';

/**
 * What calling a tool does to the world, on the axis `ToolProfile` does not have.
 *
 * **A profile answers "may this client see it", and that question is orthogonal to "does it change anything".**
 * `delete_project` was registered under `all`, the widest profile, so a client named `scout` — the narrow one, the one
 * that exists to be least privileged — could destroy an index. Restricting visibility had hidden the problem rather
 * than solved it, because a narrow profile whose only tool in `all` is a deletion is still a deletion.
 *
 * - `read` computes an answer and stores nothing.
 * - `write` changes state the server owns: the graph, a report on disk, an ADR, a skill file. Reversible in principle,
 *   and a reader of the code cannot tell from the call alone what it overwrote.
 * - `destroy` removes data, and `delete_project` is the only one today.
 *
 * `unclassified` is what a tool gets when its registration did not say, and it is refused to a read-only client rather
 * than assumed harmless. A gate asserts that none of the shipped tools is in it.
 */
export type ToolEffect = 'read' | 'write' | 'destroy' | 'unclassified';

/** MCP tool definition */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** MCP resource definition */
export interface ResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType?: string;
}

/** MCP prompt definition */
export interface PromptDefinition {
  name: string;
  description: string;
  arguments?: Array<{ name: string; description: string; required?: boolean }>;
}

// ---------------------------------------------------------------------------
// Search Types
// ---------------------------------------------------------------------------

/** Options for searching the knowledge graph */
export interface SearchOptions {
  query: string;
  labels?: NodeLabel[];
  projectId?: string;
  /**
   * **Several repositories, because a cross-repository question is asked of a set of them and rarely of one.**
   *
   * `projectId` is a single project and stays what it was; this is the plural form a federated scope resolves to, and
   * it is a filter on the index rather than a filter on a page of results - the difference between "this repository
   * holds no match" and "this repository's match was eleventh in a list of four".
   */
  projectIds?: string[];
  filePath?: string;
  limit?: number;
  offset?: number;
  /**
   * **How much a semantic rank counts against a lexical one, when the caller knows better than the question does.**
   *
   * Absent is the normal case: `HybridSearchEngine.search` derives it from the question and the lexical answer
   * (`deriveVectorWeight`), because the fusion weight a doc-comment lookup wants is a tenth of the one a paraphrase
   * wants. **It is settable because a measurement has to be able to ask for a weight the product would not choose** -
   * the sweeps that set the bounds dispatch it explicitly, and a sweep whose override was quietly ignored would report
   * the product's column under a candidate's name.
   */
  vectorWeight?: number;
}

/** A single search result from the knowledge graph */
export interface SearchResult {
  node: GraphNode;
  score: number;
  matchedField: string;
  matchedValue: string;
}

// ---------------------------------------------------------------------------
// Impact Analysis Types
// ---------------------------------------------------------------------------

/** Result of an impact analysis over a set of changes */
export interface ImpactResult {
  changedFiles: string[];
  changedSymbols: ChangedSymbol[];
  impactTree: ImpactNode[];
  riskLevel: RiskLevel;
  processesAffected: ProcessImpact[];
  estimatedEffort: 'low' | 'medium' | 'high';
}

/** A symbol that has changed between revisions */
export interface ChangedSymbol {
  symbolQname: string;
  filePath: string;
  changeType: 'added' | 'modified' | 'deleted' | 'renamed';
  oldSignature?: string;
  newSignature?: string;
  startLine: number;
  endLine: number;
}

/** A node in the impact analysis dependency tree */
export interface ImpactNode {
  symbolQname: string;
  label: NodeLabel;
  filePath: string;
  impactType: 'direct' | 'indirect' | 'transitive';
  depth: number;
  children: ImpactNode[];
}

/** The impact of a code change on a business process */
export interface ProcessImpact {
  processName: string;
  processId: number;
  severity: RiskLevel;
  affectedSteps: number[];
  description: string;
}

// ---------------------------------------------------------------------------
// Git Integration Types
// ---------------------------------------------------------------------------

/** A git diff for a single file */
export interface GitDiff {
  filePath: string;
  oldHash: string;
  newHash: string;
  ranges: DiffRange[];
  changeType: 'added' | 'modified' | 'deleted' | 'renamed';
  oldPath?: string;
}

/** Result of checking whether a graph node is stale */
export interface StalenessResult {
  nodeId: number;
  nodeQname: string;
  isStale: boolean;
  reason?: string;
  diff?: GitDiff;
}

/** A line range in a git diff */
export interface DiffRange {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
  changeType: 'added' | 'removed' | 'modified';
}

// ---------------------------------------------------------------------------
// Configuration Types
// ---------------------------------------------------------------------------

/** Configuration for the MCP server instance */
export interface MCPServerConfig {
  name: string;
  version: string;
  toolProfile: ToolProfile;
  /**
   * Refuse every `write` and `destroy` call, whatever the profile allows.
   *
   * **This is the role the product did not have.** A reviewer or a question-answering agent needs to read the whole
   * graph and must never mutate it, and before this flag the only way to give it read access was to give it `analysis`,
   * which also carries `delete_project`. Absent means `false`, so a configuration written before this field behaved the
   * same way it always did.
   */
  readOnly?: boolean;
  maxResults: number;
  enableStreaming: boolean;
  enableResources: boolean;
  enablePrompts: boolean;
  /**
   * Optional telemetry port. When enabled, every `tools/call` that reaches the registry starts an `mcp.tool` span
   * and records `mcp.tool.calls` / `mcp.tool.duration`; off by default and never required.
   */
  telemetry?: Telemetry;
}

/** Full configuration schema for Code Analyzer */
export interface CodeAnalyzerConfig {
  projectId: string;
  rootPath: string;
  language?: SupportedLanguage;
  excludePatterns: string[];
  includePatterns: string[];
  maxFileSize: number;
  maxFiles: number;
  parseWorkers: number;
  cacheDir?: string;
  ignorePaths: string[];
  mcp?: MCPServerConfig;
  review?: {
    enabled: boolean;
    maxComments: number;
    severityFilter: Severity[];
    categoryFilter: ReviewCategory[];
  };
  embed?: {
    enabled: boolean;
    model: string;
    batchSize: number;
    dimensions: number;
  };
  pruner?: {
    enabled: boolean;
    keepTests: boolean;
    keepInternal: boolean;
  };
  /** Opt-in observability configuration; defaults to off when absent. */
  telemetry?: TelemetryConfig;
}

// ---------------------------------------------------------------------------
// Utility Helpers
// ---------------------------------------------------------------------------

/** Validate that a string is a valid NodeLabel */
export function isNodeLabel(value: string): value is NodeLabel {
  return (NODE_LABELS as readonly string[]).includes(value);
}

/** Validate that a string is a valid RelationshipType */
export function isRelationshipType(value: string): value is RelationshipType {
  return (RELATIONSHIP_TYPES as readonly string[]).includes(value);
}

/** Map a file extension or filename to a SupportedLanguage */
export const EXTENSION_LANGUAGE_MAP: Readonly<Record<string, SupportedLanguage>> = {
  '.ts': 'typescript',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.pyi': 'python',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.cs': 'csharp',
  '.rs': 'rust',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.php': 'php',
  '.phtml': 'php',
  '.rb': 'ruby',
  '.swift': 'swift',
  '.dart': 'dart',
  '.lua': 'lua',
  '.scala': 'scala',
  '.sc': 'scala',
  '.zig': 'zig',
  '.ex': 'elixir',
  '.exs': 'elixir',
  '.hcl': 'hcl',
  '.tf': 'hcl',
  '.tfvars': 'hcl',
  '.svelte': 'svelte',
  // **Six providers had no extension here at all**, so a repository's templates, manifests, configuration and build
  // scripts were skipped by the scanner and **the providers that exist for them were never called by the pipeline**.
  // `pallets/flask` has 83 Python files and 12 HTML templates; the index contained only the Python.
  '.html': 'html',
  '.htm': 'html',
  '.xml': 'xml',
  '.xsd': 'xml',
  '.xsl': 'xml',
  '.xslt': 'xml',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.css': 'css',
  '.groovy': 'groovy',
  '.gradle': 'groovy',
  '.md': 'markdown',
  '.markdown': 'markdown',
  // **Anchored on the map's own closing line**, because the two previous attempts at this row used a token that
  // appears in more than one list - `'markdown'` - and **edited the wrong array twice.** **A single-token anchor is
  // not an anchor when the token is not unique**, and the third attempt is the one that reads the file first.
  '.pdf': 'pdf',
  // **Four languages were in the union and had no extension**, so nothing could ever carry their name and the
  // provider for each was unreachable from the pipeline - the same defect as the six above, found the same way: by
  // asking which language a real file maps to. `**/*.sh`, `*.sql`, `*.toml` and `*.r` are ordinary repository contents.
  '.sh': 'bash',
  '.bash': 'bash',
  '.sql': 'sql',
  '.toml': 'toml',
  '.r': 'r',
  // HarmonyOS ArkTS: the `.ets` page is the unit of an ArkUI application. Without this entry an application's every
  // page was silently skipped by the scan, which is the whole language support claim for priority 14.
  '.ets': 'arkts',
  // **And these extensions name languages that were already mapped**, but only under their most common spelling:
  // `.mts`/`.cts` are TypeScript in the Node ESM era, `.jsonc` is what tsconfig actually is, `.pyw` is Python on
  // Windows. A file whose extension is missing is a file no provider sees.
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.jsonc': 'json',
  '.pyw': 'python',
};

export function getLanguageFromFilename(filePath: string): SupportedLanguage | null {
  const parts = filePath.split('/');
  const base = parts[parts.length - 1]!;

  // Dockerfile: detected by filename, not extension
  const nameLower = base.toLowerCase();
  if (nameLower === 'dockerfile' || nameLower.endsWith('.dockerfile')) {
    return 'dockerfile';
  }

  const dotIndex = base.lastIndexOf('.');
  if (dotIndex === -1) return null;

  const ext = base.slice(dotIndex).toLowerCase();

  // Compound-extension fast paths: .d.ts, .tsx, .jsx
  if (base.toLowerCase().endsWith('.d.ts')) return 'typescript';
  if (ext === '.tsx') return 'typescript';
  if (ext === '.jsx') return 'javascript';

  return EXTENSION_LANGUAGE_MAP[ext] ?? null;
}

/** Paginated result wrapper */
export interface PaginatedResult<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

// ---------------------------------------------------------------------------
// PDG Types — Program Dependence Graph
// ---------------------------------------------------------------------------

export interface BasicBlockNode {
  functionId: number;
  blockIndex: number;
  instructions: string[];
  isEntry: boolean;
  isExit: boolean;
}

export interface TaintSource {
  kind: 'user_input' | 'network' | 'file_system' | 'database' | 'environment';
  location: { filePath: string; lineNumber: number };
  variable: string;
}

export interface TaintSink {
  kind: 'sql_query' | 'command_exec' | 'file_write' | 'network_send' | 'eval' | 'dom_write';
  location: { filePath: string; lineNumber: number };
  function: string;
}

export interface TaintSanitizer {
  kind: 'validation' | 'escaping' | 'encoding' | 'authentication' | 'authorization';
  location: { filePath: string; lineNumber: number };
  function: string;
}

export interface TaintPath {
  source: TaintSource;
  sinks: TaintSink[];
  sanitizers: TaintSanitizer[];
  path: Array<{ filePath: string; lineNumber: number }>;
  isVulnerable: boolean;
  severity: Severity;
  cweId?: string;
}

// ---------------------------------------------------------------------------
// Standards Types
// ---------------------------------------------------------------------------

export type StandardCategory =
  | 'code-style'
  | 'architecture'
  | 'security'
  | 'performance'
  | 'testing'
  | 'api-design'
  | 'error-handling'
  | 'documentation'
  | 'dependency'
  | 'custom';

export interface ProjectStandard {
  id: string;
  name: string;
  version: string;
  category: StandardCategory;
  description: string;
  rules: StandardRule[];
  examples: StandardExample[];
  config?: StandardConfig;
}

export interface StandardRule {
  id: string;
  description: string;
  checkType: 'ast-pattern' | 'regex' | 'graph-query' | 'llm-check' | 'metric';
  checkConfig: Record<string, unknown>;
  severity: Severity;
  autoFixable: boolean;
  fixSuggestion?: string;
}

export interface StandardConfig {
  includePaths: string[];
  excludePaths: string[];
  severityOverrides: Record<string, Severity>;
  disabledRules: string[];
  ruleParams: Record<string, Record<string, unknown>>;
}

export interface StandardExample {
  description: string;
  compliant: boolean;
  code: string;
  explanation?: string;
}

export interface ComplianceResult {
  standardId: string;
  ruleId: string;
  filePath: string;
  lineNumber?: number;
  compliant: boolean;
  severity: Severity;
  message: string;
  suggestion?: string;
  autoFix?: string;
}

export interface StandardsCheckResult {
  standardId: string;
  ruleResults: RuleCheckResult[];
  complianceScore: number;
  filesChecked: number;
  summary: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    info: number;
    passed: number;
  };
  duration: number;
}

export interface RuleCheckResult {
  ruleId: string;
  ruleDescription: string;
  passed: boolean;
  severity: Severity;
  violations: Violation[];
  autoFixable: boolean;
}

export interface Violation {
  filePath: string;
  lineNumber: number;
  columnNumber?: number;
  message: string;
  codeSnippet: string;
  suggestion?: string;
  autoFix?: string;
  standardRef: string;
}

// ---------------------------------------------------------------------------
// Report Types
// ---------------------------------------------------------------------------

export interface AnalysisReport {
  id: string;
  type:
    | 'pr-review'
    | 'codebase-audit'
    | 'impact-analysis'
    | 'architecture-review'
    | 'standards-compliance';
  title: string;
  createdAt: string;
  scope: ReportScope;
  summary: ReportSummary;
  findings: Finding[];
  recommendations: Recommendation[];
  metrics: ReportMetrics;
  metadata: ReportMetadata;
}

export interface ReportScope {
  type: 'project' | 'repo-group' | 'pr';
  projectId?: string;
  groupId?: string;
  prNumber?: number;
  baseRef?: string;
  headRef?: string;
}

export interface ReportSummary {
  overallScore: number;
  riskLevel: RiskLevel;
  totalFindings: number;
  criticalFindings: number;
  highFindings: number;
  mediumFindings: number;
  lowFindings: number;
  keyTakeaways: string[];
  mergeRecommendation: 'approve' | 'approve-with-comments' | 'request-changes' | 'block';
  mergeRationale: string;
}

export interface Finding {
  id: string;
  category: ReviewCategory;
  severity: Severity;
  title: string;
  description: string;
  filePath: string;
  lineRange: [number, number] | null;
  standardRef?: string;
  ruleRef?: string;
  evidence: string;
  relatedFindings: string[];
}

export interface Recommendation {
  id: string;
  priority: 1 | 2 | 3;
  title: string;
  description: string;
  estimatedEffort: 'trivial' | 'small' | 'medium' | 'large' | 'xlarge';
  affectedFiles: string[];
  actionItems: ActionItem[];
  risksAddressed: string[];
  references: Reference[];
  beforeCode?: string;
  afterCode?: string;
}

export interface ActionItem {
  description: string;
  file?: string;
  lineRange?: [number, number];
  command?: string;
  verifiedBy?: string;
}

export interface Reference {
  type: 'url' | 'file' | 'symbol' | 'standard';
  label: string;
  value: string;
}

export interface ReportMetrics {
  linesChanged: number;
  filesChanged: number;
  symbolsAffected: number;
  routesAffected: number;
  testsImpacted: number;
  complexityDelta: number;
  coverageDelta: number;
  complianceScore: number;
  reviewDuration: number;
  tokenUsage: number;
}

export interface ReportMetadata {
  repository: string;
  branch: string;
  baseBranch: string;
  commitSha: string;
  author: string;
  reviewer: string;
  standardsApplied: string[];
  rulesApplied: string[];
  generatorVersion: string;
}

// ---------------------------------------------------------------------------
// Cross-Repo Types
// ---------------------------------------------------------------------------

export interface CrossRepoCallEdge {
  sourceRepo: string;
  sourceSymbol: string;
  targetRepo: string;
  targetSymbol: string;
  resolutionType: 'function_call' | 'interface_impl' | 'module_import' | 'api_consumer';
  confidence: number;
}

export interface Contract {
  id: string;
  name: string;
  description: string;
  uri: string;
  version: string;
  definition: Record<string, unknown>;
  dependencies: string[];
}

export interface RepoGroup {
  id: string;
  name: string;
  description: string;
  repos: GroupRepo[];
  contracts: Contract[];
  indexedAt: string | null;
}

export interface GroupRepo {
  owner: string;
  repo: string;
  fullName: string;
  localPath: string;
  projectId: string | null;
  role: 'primary' | 'dependency' | 'consumer';
  autoIndex: boolean;
}

export interface GitHubRepo {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  cloneUrl: string;
  language: string | null;
  topics: string[];
  isPrivate: boolean;
  description: string | null;
}

export interface PullRequest {
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed' | 'merged';
  base: { ref: string; sha: string; repo: GitHubRepo };
  head: { ref: string; sha: string; repo: GitHubRepo };
  user: { login: string };
  labels: string[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Cypher Types
// ---------------------------------------------------------------------------

export interface CypherToken {
  type: 'KEYWORD' | 'IDENTIFIER' | 'STRING' | 'NUMBER' | 'OPERATOR' | 'PUNCTUATION';
  value: string;
  position: number;
}

export type CypherAST = MatchClause | ReturnClause | WhereClause;

export interface MatchClause {
  type: 'match';
  patterns: NodePattern[];
}

export interface NodePattern {
  variable: string;
  labels: string[];
  properties: Record<string, unknown>;
  relationships?: RelationshipPattern[];
}

export interface RelationshipPattern {
  variable?: string;
  types: string[];
  direction: 'left' | 'right' | 'both';
  minHops?: number;
  maxHops?: number;
  target: NodePattern;
}

export interface WhereClause {
  type: 'where';
  condition: CypherExpression;
}

export interface ReturnClause {
  type: 'return';
  items: ReturnItem[];
  distinct: boolean;
  orderBy?: OrderByItem[];
  limit?: number;
  skip?: number;
}

export interface ReturnItem {
  expression: CypherExpression;
  alias?: string;
}

export interface OrderByItem {
  expression: CypherExpression;
  direction: 'asc' | 'desc';
}

export type CypherExpression =
  | { type: 'property'; object: string; property: string }
  | { type: 'variable'; name: string }
  // A literal can hold a scalar, a NULL marker, or a list literal. The parser
  // emits all four shapes; the narrow `string | number | boolean` union was a
  // type-lie that forced `as unknown as` casts in the parser's NULL and array
  // branches.
  | { type: 'literal'; value: string | number | boolean | null | unknown[] }
  | { type: 'function'; name: string; args: CypherExpression[] }
  | { type: 'binary'; operator: string; left: CypherExpression; right: CypherExpression }
  | { type: 'unary'; operator: string; operand: CypherExpression };

// ---------------------------------------------------------------------------
// Session Types
// ---------------------------------------------------------------------------

export interface ReviewSession {
  id: string;
  projectId: string;
  mode: 'diff' | 'scan';
  fromRef?: string;
  toRef?: string;
  status: 'running' | 'completed' | 'failed';
  createdAt: string;
  completedAt?: string;
  filesReviewed: number;
  commentsGenerated: number;
}

// ---------------------------------------------------------------------------
// Agent Skill Types
// ---------------------------------------------------------------------------

export interface AgentSkill {
  name: string;
  description: string;
  category:
    | 'exploration'
    | 'debugging'
    | 'review'
    | 'refactoring'
    | 'impact'
    | 'architecture'
    | 'security'
    | 'reference';
  content: string;
  tools: string[];
}

export interface DetectedAgent {
  name: string;
  type:
    'claude-code' | 'cursor' | 'codex' | 'windsurf' | 'codebuddy' | 'aider' | 'continue' | 'custom';
  installPath: string;
  skillFormat: 'markdown' | 'yaml';
}

// ---------------------------------------------------------------------------
// Supervisor Types
// ---------------------------------------------------------------------------

export interface SupervisorResult {
  status: 'complete' | 'partial' | 'crashed' | 'timeout';
  filesProcessed: number;
  filesFailed: number;
  quarantinedFiles: QuarantinedFile[];
  crashReports: CrashReport[];
  duration: number;
  peakMemory: number;
}

export interface QuarantinedFile {
  filePath: string;
  error: string;
  quarantinedAt: string;
}

export interface CrashReport {
  filePath: string;
  error: string;
  signal?: string;
  stackTrace?: string;
  attemptNumber: number;
}

/**
 * A call made inside a function, with what an inter-procedural analysis needs from it.
 *
 * Lives here rather than in the CFG package because two packages need it and neither depends on the other: the
 * analyser builds these from its resolved calls, and the CFG type in `intelligence` carries them.
 */
export interface CallSite {
  /** Block containing the call. */
  readonly blockIndex: number;
  /** Statement index within that block. */
  readonly stmtIndex: number;
  /** Line of the call. */
  readonly line: number;
  /** Callee name as written at the call site; resolution to a qualified name happens later. */
  readonly calleeName: string;
  /**
   * Binding index passed at each argument position, or -1 where the argument is not a simple binding.
   *
   * The position matters: taint entering argument 2 reaches the callee's second parameter. An empty array means the
   * positions are not known — which is different from knowing they are all -1, and callers must not treat them the
   * same.
   */
  readonly argBindings: readonly number[];
  /**
   * The argument each binding in `argBindings` sits in, by the same index.
   *
   * **`argBindings` aligns positions with parameters, and one argument can hold several bindings.** A template
   * literal with two substitutions is one argument - `runCommand(`\u0060${prefix} ${term}\u0060`)` - and a taint on the
   * second of them has to be found at argument 0 rather than at the position it would take in a flat list.
   */
  readonly argArguments?: readonly number[];
  /** Binding index the return value is assigned to, or -1 when the result is discarded. */
  readonly resultBinding: number;
}
