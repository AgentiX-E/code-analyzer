// @code-analyzer/shared — Constants & Lookup Tables
// Pre-computed mappings used by all packages in the monorepo.

import type { NodeLabel, RelationshipType, SupportedLanguage } from '../types/graph.js';

// ---------------------------------------------------------------------------
// NODE_TABLES — SQL table name per node label
// ---------------------------------------------------------------------------

export const NODE_TABLES: Map<NodeLabel, string> = new Map([
  ['Project', 'projects'],
  ['Package', 'packages'],
  ['Folder', 'folders'],
  ['File', 'files'],
  ['Module', 'modules'],
  ['Class', 'classes'],
  ['Interface', 'interfaces'],
  ['Function', 'functions'],
  ['Method', 'methods'],
  ['Constructor', 'constructors'],
  ['Property', 'properties'],
  ['Enum', 'enums'],
  ['TypeAlias', 'type_aliases'],
  ['Struct', 'structs'],
  ['Trait', 'traits'],
  ['Variable', 'variables'],
  ['Route', 'routes'],
  ['Tool', 'tools'],
  ['Component', 'components'],
  ['Test', 'tests'],
  ['Community', 'communities'],
  ['Process', 'processes'],
  ['Config', 'configs'],
  ['ADR', 'adrs'],
  ['BasicBlock', 'basic_blocks'],
  ['InfraResource', 'infra_resources'],
  ['CrossRepoFunction', 'cross_repo_functions'],
  ['CrossRepoInterface', 'cross_repo_interfaces'],
  ['CrossRepoModule', 'cross_repo_modules'],
  ['Contract', 'contracts'],
  ['Event', 'events'],
  ['DataSource', 'data_sources'],
  ['Sink', 'sinks'],
  ['DockerImage', 'docker_images'],
  ['K8sResource', 'k8s_resources'],
  ['TerraformResource', 'terraform_resources'],
]);

// ---------------------------------------------------------------------------
// REL_INVERSES — inverse relationship type for each relationship type
// ---------------------------------------------------------------------------

export const REL_INVERSES: Map<RelationshipType, RelationshipType> = new Map([
  // Structural — directional inverses
  ['CONTAINS', 'BELONGS_TO'],
  ['BELONGS_TO', 'CONTAINS'],
  ['DEFINES', 'MEMBER_OF'],
  ['MEMBER_OF', 'DEFINES'],
  ['HAS_METHOD', 'BELONGS_TO'],
  ['HAS_PROPERTY', 'BELONGS_TO'],

  // Inheritance — same type, direction reversed
  ['EXTENDS', 'EXTENDS'],
  ['IMPLEMENTS', 'IMPLEMENTS'],
  ['METHOD_OVERRIDES', 'METHOD_OVERRIDES'],
  ['METHOD_IMPLEMENTS', 'METHOD_IMPLEMENTS'],

  // Data & Control Flow — same type, direction reversed
  ['CALLS', 'CALLS'],
  ['IMPORTS', 'IMPORTS'],
  ['ACCESSES', 'ACCESSES'],
  ['INSTANTIATES', 'INSTANTIATES'],
  ['USES_TYPE', 'USES_TYPE'],

  // Architectural — same type, direction reversed
  ['HANDLES_ROUTE', 'HANDLES_ROUTE'],
  ['HANDLES_TOOL', 'HANDLES_TOOL'],
  ['EXPOSES', 'EXPOSES'],
  ['INJECTS', 'INJECTS'],

  // Analytical — same type, direction reversed
  ['SIMILAR_TO', 'SIMILAR_TO'],
  ['SEMANTICALLY_RELATED', 'SEMANTICALLY_RELATED'],
  ['TESTS', 'TESTS'],
  ['CHANGES_WITH', 'CHANGES_WITH'],
  ['DATA_FLOWS', 'DATA_FLOWS'],
  ['STEP_IN_PROCESS', 'STEP_IN_PROCESS'],

  // PDG — same type, direction reversed
  ['CFG', 'CFG'],
  ['REACHING_DEF', 'REACHING_DEF'],
  ['TAINTED', 'TAINTED'],
  ['SANITIZES', 'SANITIZES'],
  ['TAINT_PATH', 'TAINT_PATH'],

  // Event — directional inverses
  ['EMITS', 'LISTENS_ON'],
  ['LISTENS_ON', 'EMITS'],

  // Config — same type, direction reversed
  ['CONFIGURES', 'CONFIGURES'],

  // Cross-Repo — directional inverses
  ['CROSS_REPO_DEPENDS', 'CROSS_REPO_DEPENDS'],
  ['CROSS_REPO_CALLS', 'CROSS_REPO_CALLS'],
  ['CROSS_REPO_IMPLEMENTS', 'CROSS_REPO_IMPLEMENTS'],
  ['CROSS_REPO_IMPORTS', 'CROSS_REPO_EXPOSES'],
  ['CROSS_REPO_EXPOSES', 'CROSS_REPO_IMPORTS'],
  ['CROSS_REPO_CONTRACT', 'CROSS_REPO_CONTRACT'],
  // IaC
  ['BUILDS_FROM', 'BUILDS_FROM'],
  ['DEPLOYS_TO', 'DEPLOYS_TO'],
  ['PROVISIONS', 'PROVISIONS'],
]);

// ---------------------------------------------------------------------------
// LANGUAGE_EXTENSIONS — file extensions per supported language
// ---------------------------------------------------------------------------

export const LANGUAGE_EXTENSIONS: Record<SupportedLanguage, string[]> = {
  typescript: ['.ts', '.tsx', '.mts', '.cts'],
  javascript: ['.js', '.jsx', '.mjs', '.cjs'],
  python: ['.py', '.pyi', '.pyx', '.pxd'],
  go: ['.go'],
  java: ['.java'],
  kotlin: ['.kt', '.kts'],
  csharp: ['.cs', '.csx'],
  rust: ['.rs'],
  c: ['.c', '.h'],
  cpp: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx', '.c++', '.h++'],
  php: ['.php', '.phtml', '.php3', '.php4', '.php5', '.phps'],
  ruby: ['.rb', '.rake', '.gemspec'],
  swift: ['.swift'],
  dart: ['.dart'],
  lua: ['.lua'],
  scala: ['.scala', '.sc'],
  zig: ['.zig'],
  elixir: ['.ex', '.exs'],
  hcl: ['.hcl', '.tf', '.tfvars'],
  dockerfile: [],
  yaml: ['.yaml', '.yml'],
  json: ['.json', '.jsonc'],
  toml: ['.toml'],
  sql: ['.sql', '.psql'],
  bash: ['.sh', '.bash', '.zsh'],
  markdown: ['.md', '.mdx', '.markdown'],
  // **The member the exhaustive map was missing**, and the reason the CI build failed: **this is a
  // `Record<SupportedLanguage, string[]>`**, so **adding `pdf` to the union made every map that enumerates it
  // incomplete** - and **`tsc` said so at this line rather than at the place the member was added.** That is the
  // exhaustive-record trade: **a new member is a compile error in every map, which is exactly what it should be.**
  pdf: ['.pdf'],
  // **The extensions the scanner now admits**, so this table and `getLanguageFromFilename` name the same set: a
  // language the scanner can produce but this table does not know is a language whose files have no glob.
  xml: ['.xml', '.xsd', '.xsl', '.xslt'],
  html: ['.html', '.htm'],
  css: ['.css', '.scss', '.less'],
  r: ['.r', '.R'],
  groovy: ['.groovy', '.gvy', '.gy', '.gsh'],
  svelte: ['.svelte'],
  // ArkTS (HarmonyOS): the extension and glob `ArkTSProvider` declares. Named here so the scanner admits `.ets` and
  // `EXTENSION_TO_LANGUAGE` round-trips it back to the provider the pipeline can now load.
  arkts: ['.ets'],
};

// ---------------------------------------------------------------------------
// EXTENSION_TO_LANGUAGE — map a single extension to its language
// ---------------------------------------------------------------------------

export const EXTENSION_TO_LANGUAGE: Map<string, SupportedLanguage> = new Map(
  Object.entries(LANGUAGE_EXTENSIONS).flatMap(([lang, exts]) =>
    exts.map((ext): [string, SupportedLanguage] => [ext, lang as SupportedLanguage]),
  ),
);

// ext → language helpers for extensions missing from LANGUAGE_EXTENSIONS
// but needed for getLanguageFromFilename round-tripping
EXTENSION_TO_LANGUAGE.set('.mjs', 'javascript');
EXTENSION_TO_LANGUAGE.set('.cjs', 'javascript');

// ---------------------------------------------------------------------------
// COMPATIBLE_EDGES — which (sourceLabel, targetLabel) pairs are valid per edge
// ---------------------------------------------------------------------------

export const COMPATIBLE_EDGES: Map<RelationshipType, [NodeLabel, NodeLabel][]> = new Map();

// Structural
COMPATIBLE_EDGES.set('CONTAINS', [
  ['Project', 'Package'],
  ['Package', 'Folder'],
  ['Package', 'Module'],
  ['Folder', 'Folder'],
  ['Folder', 'File'],
  ['Module', 'File'],
  ['Module', 'Class'],
  ['Module', 'Function'],
]);

COMPATIBLE_EDGES.set('DEFINES', [
  ['File', 'Class'],
  ['File', 'Function'],
  ['File', 'Interface'],
  ['File', 'Enum'],
  ['File', 'TypeAlias'],
  ['File', 'Variable'],
  ['File', 'Struct'],
  ['File', 'Trait'],
  ['Class', 'Method'],
  ['Class', 'Property'],
  ['Class', 'Constructor'],
  ['Interface', 'Method'],
  ['Interface', 'Property'],
  ['Enum', 'Property'],
  ['Struct', 'Method'],
  ['Struct', 'Property'],
  ['Trait', 'Method'],
  ['Trait', 'Property'],
  ['Module', 'Class'],
  ['Module', 'Function'],
  ['Module', 'Interface'],
  ['Module', 'Enum'],
  ['Module', 'TypeAlias'],
  ['Module', 'Variable'],
]);

COMPATIBLE_EDGES.set('HAS_METHOD', [
  ['Class', 'Method'],
  ['Interface', 'Method'],
  ['Struct', 'Method'],
  ['Trait', 'Method'],
]);

COMPATIBLE_EDGES.set('HAS_PROPERTY', [
  ['Class', 'Property'],
  ['Interface', 'Property'],
  ['Enum', 'Property'],
  ['Struct', 'Property'],
  ['Trait', 'Property'],
]);

COMPATIBLE_EDGES.set('MEMBER_OF', [
  ['Method', 'Class'],
  ['Property', 'Class'],
  ['Constructor', 'Class'],
  ['Method', 'Interface'],
  ['Method', 'Struct'],
  ['Method', 'Trait'],
  ['Function', 'File'],
  ['Function', 'Module'],
  ['Variable', 'Module'],
  ['Variable', 'File'],
  ['Class', 'File'],
  ['Class', 'Module'],
  ['Interface', 'File'],
  ['Interface', 'Module'],
  ['Enum', 'File'],
  ['TypeAlias', 'File'],
]);

COMPATIBLE_EDGES.set('BELONGS_TO', [
  ['File', 'Folder'],
  ['File', 'Package'],
  ['Module', 'Package'],
  ['Folder', 'Package'],
  ['Method', 'Class'],
  ['Property', 'Class'],
  ['Constructor', 'Class'],
  ['Method', 'Interface'],
  ['Class', 'Module'],
  ['Function', 'Module'],
  ['Variable', 'Module'],
]);

// Inheritance & Implementation
COMPATIBLE_EDGES.set('EXTENDS', [
  ['Class', 'Class'],
  ['Interface', 'Interface'],
  ['Struct', 'Struct'],
]);

COMPATIBLE_EDGES.set('IMPLEMENTS', [
  ['Class', 'Interface'],
  ['Trait', 'Interface'],
]);

COMPATIBLE_EDGES.set('METHOD_OVERRIDES', [['Method', 'Method']]);

COMPATIBLE_EDGES.set('METHOD_IMPLEMENTS', [['Method', 'Method']]);

// Data & Control Flow
COMPATIBLE_EDGES.set('CALLS', [
  ['Function', 'Function'],
  ['Method', 'Method'],
  ['Method', 'Function'],
  ['Function', 'Method'],
  ['Constructor', 'Constructor'],
  ['Method', 'Constructor'],
]);

COMPATIBLE_EDGES.set('IMPORTS', [
  ['File', 'Module'],
  ['File', 'File'],
  ['Module', 'Module'],
  ['File', 'Package'],
]);

COMPATIBLE_EDGES.set('ACCESSES', [
  ['Function', 'Variable'],
  ['Method', 'Property'],
  ['Function', 'Property'],
  ['Method', 'Variable'],
  ['Function', 'Function'],
  ['Method', 'Method'],
]);

COMPATIBLE_EDGES.set('INSTANTIATES', [
  ['Function', 'Class'],
  ['Method', 'Class'],
  ['Constructor', 'Class'],
]);

COMPATIBLE_EDGES.set('USES_TYPE', [
  ['Function', 'TypeAlias'],
  ['Function', 'Interface'],
  ['Function', 'Enum'],
  ['Class', 'TypeAlias'],
  ['Class', 'Interface'],
  ['Variable', 'TypeAlias'],
  ['Variable', 'Interface'],
  ['Method', 'TypeAlias'],
  ['Method', 'Interface'],
  ['Property', 'TypeAlias'],
]);

// Architectural
COMPATIBLE_EDGES.set('HANDLES', [
  ['Function', 'Route'],
  ['Method', 'Route'],
  ['Class', 'Route'],
]);

COMPATIBLE_EDGES.set('HANDLES_ROUTE', [
  ['File', 'Route'],
  ['Class', 'Route'],
  ['Method', 'Route'],
  ['Function', 'Route'],
]);

COMPATIBLE_EDGES.set('HANDLES_TOOL', [
  ['File', 'Tool'],
  ['Class', 'Tool'],
  ['Function', 'Tool'],
]);

COMPATIBLE_EDGES.set('EXPOSES', [
  ['Package', 'Module'],
  ['Module', 'Class'],
  ['Module', 'Function'],
  ['Module', 'Interface'],
  ['Module', 'Enum'],
  ['Module', 'TypeAlias'],
]);

COMPATIBLE_EDGES.set('INJECTS', [
  ['Constructor', 'Class'],
  ['Class', 'Interface'],
  ['Function', 'Class'],
]);

// Analytical
COMPATIBLE_EDGES.set('SIMILAR_TO', [
  ['Class', 'Class'],
  ['Function', 'Function'],
  ['Method', 'Method'],
  ['Module', 'Module'],
  ['File', 'File'],
]);

COMPATIBLE_EDGES.set('SEMANTICALLY_RELATED', [
  ['Class', 'Class'],
  ['Function', 'Function'],
  ['Module', 'Module'],
  ['File', 'File'],
  ['Property', 'Property'],
  ['Method', 'Method'],
]);

COMPATIBLE_EDGES.set('TESTS', [
  ['Test', 'Function'],
  ['Test', 'Class'],
  ['Test', 'Module'],
  ['Test', 'Method'],
  ['File', 'File'],
  ['Module', 'Module'],
]);

COMPATIBLE_EDGES.set('CHANGES_WITH', [
  ['File', 'File'],
  ['Class', 'Class'],
  ['Function', 'Function'],
  ['Method', 'Method'],
]);

COMPATIBLE_EDGES.set('DATA_FLOWS', [
  ['Function', 'Function'],
  ['Function', 'Variable'],
  ['Method', 'Variable'],
  ['Method', 'Method'],
  ['Variable', 'Variable'],
]);

COMPATIBLE_EDGES.set('STEP_IN_PROCESS', [
  ['Function', 'Process'],
  ['Method', 'Process'],
  ['Class', 'Process'],
  ['File', 'Process'],
]);

// PDG
COMPATIBLE_EDGES.set('CFG', [['BasicBlock', 'BasicBlock']]);

COMPATIBLE_EDGES.set('REACHING_DEF', [
  ['Function', 'Variable'],
  ['Method', 'Variable'],
]);

COMPATIBLE_EDGES.set('TAINTED', [
  ['Function', 'Variable'],
  ['Function', 'Function'],
  ['Method', 'Variable'],
  ['Variable', 'Variable'],
]);

COMPATIBLE_EDGES.set('SANITIZES', [
  ['Function', 'Function'],
  ['Method', 'Function'],
  ['Variable', 'Function'],
]);

COMPATIBLE_EDGES.set('TAINT_PATH', [
  ['Function', 'Function'],
  ['Method', 'Method'],
  ['Function', 'Sink'],
  ['Variable', 'Sink'],
]);

// Event
COMPATIBLE_EDGES.set('EMITS', [
  ['Function', 'Event'],
  ['Class', 'Event'],
  ['Module', 'Event'],
  ['Method', 'Event'],
]);

COMPATIBLE_EDGES.set('LISTENS_ON', [
  ['Function', 'Event'],
  ['Class', 'Event'],
  ['Method', 'Event'],
]);

// Config
COMPATIBLE_EDGES.set('CONFIGURES', [
  ['Config', 'File'],
  ['Config', 'Module'],
  ['Config', 'Class'],
  ['Config', 'Function'],
  ['Config', 'InfraResource'],
]);

// Cross-Repo
COMPATIBLE_EDGES.set('CROSS_REPO_DEPENDS', [
  ['CrossRepoModule', 'CrossRepoModule'],
  ['CrossRepoFunction', 'CrossRepoFunction'],
  ['Module', 'CrossRepoModule'],
  ['Function', 'CrossRepoFunction'],
]);

COMPATIBLE_EDGES.set('CROSS_REPO_CALLS', [
  ['CrossRepoFunction', 'CrossRepoFunction'],
  ['CrossRepoFunction', 'Function'],
  ['Function', 'CrossRepoFunction'],
]);

COMPATIBLE_EDGES.set('CROSS_REPO_IMPLEMENTS', [
  ['CrossRepoInterface', 'Interface'],
  ['Class', 'CrossRepoInterface'],
]);

COMPATIBLE_EDGES.set('CROSS_REPO_IMPORTS', [
  ['CrossRepoModule', 'Module'],
  ['CrossRepoFunction', 'Function'],
  ['CrossRepoModule', 'File'],
  ['File', 'CrossRepoModule'],
]);

COMPATIBLE_EDGES.set('CROSS_REPO_EXPOSES', [
  ['Module', 'CrossRepoModule'],
  ['Function', 'CrossRepoFunction'],
  ['Interface', 'CrossRepoInterface'],
]);

COMPATIBLE_EDGES.set('CROSS_REPO_CONTRACT', [
  ['Contract', 'Contract'],
  ['Contract', 'CrossRepoInterface'],
  ['Contract', 'File'],
]);

// IaC
COMPATIBLE_EDGES.set('BUILDS_FROM', [
  ['DockerImage', 'DockerImage'],
  ['DockerImage', 'File'],
  ['File', 'DockerImage'],
]);

COMPATIBLE_EDGES.set('DEPLOYS_TO', [
  ['File', 'K8sResource'],
  ['DockerImage', 'K8sResource'],
  ['Module', 'K8sResource'],
]);

COMPATIBLE_EDGES.set('PROVISIONS', [
  ['TerraformResource', 'TerraformResource'],
  ['TerraformResource', 'K8sResource'],
  ['File', 'TerraformResource'],
]);

// ---------------------------------------------------------------------------
// DECLARATION_LABELS — the labels whose identity is a declaration, not a name
// ---------------------------------------------------------------------------

/**
 * The labels that name a **declaration**, as opposed to a name that merely occurs.
 *
 * **The distinction is what the graph was missing, and it cost it two hundred declarations per checkout.** A node is
 * created per symbol, and the builder used to collapse a second symbol into the first node whenever the two shared a
 * qualified name. That is the right answer for a *name* — three YAML keys called `with` are one fact about the file —
 * and the wrong answer for a *declaration*, because two declarations with one name are two things a reader can open
 * and a call can reach. Measured on `pallets/flask@3.0.3`: **317 callable declarations were merged away**, including
 * `locate_app` (three overloads), `__init__` of three classes in `cli.py`, and the getter and setter of
 * `Response.status` in werkzeug — where the surviving node was a *parameter* of the same name, so every call written
 * in the setter was recorded as a call made by the parameter.
 */
// Widened to `string` on purpose: callers hold labels from providers, symbol tables and stored graphs, where the type
// is `string` or `NodeLabel` interchangeably, and a narrowing cast at every call site would be noise around a set
// lookup.
export const DECLARATION_LABELS: ReadonlySet<string> = new Set<string>([
  'Class',
  'Interface',
  'Function',
  'Method',
  'Constructor',
  'Enum',
  'TypeAlias',
  'Struct',
  'Trait',
  // **A field is a declaration too.** `ZodError` declares `formErrors` as a getter and a *local variable* of the same
  // name inside another method; the local is a name and the getter is a declaration, and only one of them survives a
  // merge by name.
  'Property',
]);

/** Whether a label names a declaration, and therefore has an identity of its own. */
export function isDeclarationLabel(label: string): boolean {
  return DECLARATION_LABELS.has(label);
}
