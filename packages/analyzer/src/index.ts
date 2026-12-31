// @code-analyzer/analyzer — Layer 3 Analysis Engine
// Provides pipeline orchestration, language parsing, scope resolution, and knowledge graph construction.

// Pipeline
export { PipelineOrchestrator, DEFAULT_HOOK_TIMEOUT_MS } from './pipeline/orchestrator.js';
// **Writing a pipeline result into a store is not a tool's job.** It lives here so that the CLI can index a checkout
// without depending on the MCP server package, which would pull a graph server and a transport into an image whose
// whole purpose is to answer one question about one directory.
export { persistGraph } from './pipeline/persist-graph.js';
export type { PersistenceReport } from './pipeline/persist-graph.js';
export type {
  PipelineResult,
  PhaseResult,
  PhaseError,
  ValidationResult,
  ValidationError,
  PipelineOrchestratorOptions,
} from './pipeline/orchestrator.js';
export {
  createGraphView,
  freezeEdgeProjection,
  freezeNodeProjection,
  hookErrorMessage,
  invokeLifecycleHook,
} from './pipeline/hooks.js';
export type { HookInvocationResult } from './pipeline/hooks.js';
export type {
  GraphDeltaEvent,
  GraphEdgeEvent,
  GraphNodeEvent,
  GraphStats,
  GraphView,
  PhaseEndEvent,
  PhaseEvent,
  PipelineHooks,
  PipelinePhaseStatus,
  PipelineStatus,
} from '@code-analyzer/shared';

export {
  createAllPhases,
  ScanPhase,
  StructurePhase,
  ParsePhase,
  MarkdownPhase,
  ConfigPhase,
  CrossFilePhase,
  ScopeResolutionPhase,
  RoutesPhase,
  ToolsPhase,
  DependencyInjectionPhase,
  PruneLocalSymbolsPhase,
  CommunitiesPhase,
  ProcessesPhase,
  TestsPhase,
  DumpPhase,
  SimilarityPhase,
  SemanticPhase,
  EmbedPhase,
  TypeResolutionPhase,
} from './pipeline/phases/index.js';
export type { ExecutablePhase, PhaseExecutionResult } from './pipeline/phases/index.js';

// Languages
export type { LanguageProvider, ParsedImport } from './languages/provider.js';
/**
 * The taint vocabulary's own types, and the one place a language's words are declared.
 *
 * A consumer of `extractTaintSources` returns `TaintSource[]`, so the type has to be reachable from the package or
 * every caller re-declares its shape. `JAVA_TAINT_VOCABULARY` is exported for the same reason from the other side:
 * a benchmark that wants to know what Java recognises should be able to read the list rather than the source file.
 */
export type { TaintSource, TaintSink, TaintSanitizer } from './languages/tree-sitter-base.js';
export type { TaintVocabulary } from './languages/base-c-like.js';
export { C_LIKE_SANITIZERS, C_LIKE_VOCABULARY } from './languages/base-c-like.js';
export { JAVA_TAINT_VOCABULARY } from './languages/java-taint.js';
export { TypeScriptProvider } from './languages/typescript.js';
export { PythonProvider } from './languages/python.js';
export { GoProvider } from './languages/go.js';
export { JavaScriptProvider } from './languages/javascript.js';
export { JavaProvider } from './languages/java.js';
export { CSharpProvider } from './languages/csharp.js';
export { RustProvider } from './languages/rust.js';
export { KotlinProvider } from './languages/kotlin.js';
export { PhpProvider } from './languages/php.js';
export { RubyProvider } from './languages/ruby.js';
export { SwiftProvider } from './languages/swift.js';
export { CppProvider } from './languages/cpp.js';
export { CProvider } from './languages/c.js';
export { DartProvider } from './languages/dart.js';
export { LuaProvider } from './languages/lua.js';
export { ScalaProvider } from './languages/scala.js';
export { ZigProvider } from './languages/zig.js';
export { ElixirProvider } from './languages/elixir.js';
export { HclProvider } from './languages/hcl.js';
export { DockerfileProvider } from './languages/dockerfile.js';
export { YamlProvider } from './languages/yaml.js';
export { JsonProvider } from './languages/json.js';
export { SqlProvider } from './languages/sql.js';
export { BashProvider } from './languages/bash.js';
export { TomlProvider } from './languages/toml.js';
export { MarkdownProvider } from './languages/markdown.js';
export { HtmlProvider } from './languages/html.js';
export { CssProvider } from './languages/css.js';
export { RProvider } from './languages/r.js';
export { GroovyProvider } from './languages/groovy.js';
export { SvelteProvider } from './languages/svelte.js';
export { ArkTSProvider } from './languages/arkts.js';
export { XmlProvider } from './languages/xml.js';

// Parser
export { UnifiedParser } from './parser/unified-parser.js';

// Resolution
export { ScopeResolver } from './resolution/scope-resolver.js';
export type {
  ResolvedReference,
  ResolvedCall,
  ResolvedImport,
} from './resolution/scope-resolver.js';

// Graph
export { GraphBuilder } from './graph/graph-builder.js';
export type { IntegrityReport } from './graph/graph-builder.js';

// The capture grouping the parse phase uses to turn a provider's captures into symbols, references and a
// scope tree. Exported because a scan that runs the chain over real files needs the same step - without it
// the CFG has no functions and its finding count means nothing.
export { groupCaptures } from './pipeline/phase-helpers.js';

// Where a file's call sites become the per-function map the taint subsystem reads. Exported for the same
// reason as groupCaptures: a scan over real files has to run the steps the phases run.
export { buildCallSites } from './resolution/call-sites.js';
// **The backend chain, not one backend.** `loadEmbedder` tries ONNX and then the API, and **returns which one won**,
// because **the artifact has to be able to say which embedder produced its vectors** - the field whose absence let a
// lexical figure be quoted as a semantic one.
export {
  loadEmbedder,
  loadRealEmbedder,
  embedderUnavailableReason,
  // **The other half of the same invariant**: an index's vectors and a query's vector have to live in one space, so
  // the query side is built from the name the index recorded rather than from whatever backend happens to be reachable.
  createQueryEmbedder,
  defaultEmbedderLoader,
  embeddingText,
  generateEmbeddings,
  // **The question a consumer has to ask before it fuses**: a named space either has directions that mean something
  // together or it does not, and a hash of the text does not.
  hasSimilaritySpace,
} from './pipeline/phases/embed.js';
export type {
  Embedder,
  EmbeddingBackendName,
  EmbeddingTextOptions,
  NamedEmbedder,
  QueryEmbedder,
} from './pipeline/phases/embed.js';
// **The API half of the chain, exported for callers that want it on its own**: an API-only indexer does not need to
// attempt the ONNX import to discover it is absent, and a test that wants to see the wait-and-retry loop against a
// real HTTP server needs the same entry point production uses rather than a copy of it.
export {
  apiEmbedderUnavailableReason,
  loadApiEmbedder,
  resolveApiConfig,
} from './pipeline/phases/embed-api.js';
export type { EmbedApiIo } from './pipeline/phases/embed-api.js';

// **A parser by language, for callers outside this package.** The cross-repo indexer extracts symbols with its
// own regexes because it could not reach a provider; a provider is exactly what it needs.
export { getOrLoadProvider } from './pipeline/phase-helpers.js';

// **The compiler-evidence capability**, exported because **the review side consumes its output** and **a deep import
// into another package's internals is a coupling nobody can see in a dependency graph.**
export {
  parseTscOutput,
  chooseTypecheckCommand,
  collectCompileEvidence,
} from './evidence/compile-evidence.js';
export type {
  CompilerDiagnostic,
  CompileEvidence,
  CompilerRunner,
} from './evidence/compile-evidence.js';

// **Which values a file's arithmetic decides**, exported because the taint analysis asks the question and this package
// is the only one that can read a syntax tree. The fact travels; the policy stays where the analysis is.
export { evaluateConstant } from './languages/constant-expression.js';
export type {
  ConstantValue,
  ConditionalOrder,
  FoldOptions,
} from './languages/constant-expression.js';
export {
  C_FAMILY_CONSTANTS,
  FUNCTION_SCOPED_CONSTANTS,
  PYTHON_CONSTANTS,
  extractConstantFacts,
} from './languages/constant-fold.js';
export type { ConstantDialect, ConstantFacts } from './languages/constant-fold.js';

// **The lines a function hands a value back from.** The same argument as the constants above: only this package can read
// a syntax tree, so the fact travels and the policy - whether a caller may conclude anything from "no return reads this
// parameter" - stays in the analysis.
export { extractReturnLines } from './languages/return-sites.js';

// **Which statements may not run at all, which of them keep their value, which regions are a name scope, and which
// calls put a value into a container.** All of them are readings of the tree that only this package can take, and all
// are facts rather than policies: the analysis decides that a definition outside every branch is a kill, that a value
// which only ever travelled through a statement that keeps it did not vanish, that two declarations of one spelling in
// two scopes are two variables, and that a slot the model resolved is a slot it may speak for.
export {
  extractDiscardedValueRegions,
  innermostRegion,
  insideRegion,
  regionsOfType,
} from './languages/regions.js';
export type { SourceRegion } from './languages/regions.js';
export {
  CONTAINER_OPERATIONS,
  JAVA_CONTAINERS,
  MEMBER_CALLEE_CONTAINERS,
  PYTHON_CONTAINERS,
  extractContainerCalls,
} from './languages/container-calls.js';
export type {
  ContainerArgument,
  ContainerCall,
  ContainerDialect,
  ContainerOperation,
  ContainerRole,
} from './languages/container-calls.js';
