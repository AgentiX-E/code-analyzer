// @code-analyzer/mcp — Tools Index
// Registers all 63 MCP tools into the ToolRegistry.

import { exploreArchitectureTool } from './architecture-explorer.js';
// **The question-answering surface**, first in the local group because that is where its path sorts.
import { askCodebaseSchema, askCodebaseTool } from './ask.js';
import { runBenchmark, runBenchmarkSchema } from './benchmark.js';
import {
  detectChanges,
  detectChangesSchema,
  impactAnalysis,
  impactAnalysisSchema,
  routeMap,
  routeMapSchema,
  checkCycles,
  checkCyclesSchema,
  testsFor,
  testsForSchema,
} from './change-impact.js';
import {
  reviewDiff,
  reviewDiffSchema,
  reviewFile,
  reviewFileSchema,
  reviewTaskAnnotate,
  reviewTaskAnnotateSchema,
  reviewTaskFeedback,
  reviewTaskFeedbackSchema,
  reviewTaskOpen,
  reviewTaskOpenSchema,
} from './code-review.js';
import { codeSuggestionTool } from './code-suggestion.js';
import {
  crossRepoSearch,
  crossRepoSearchSchema,
  crossRepoTrace,
  crossRepoTraceSchema,
  crossRepoImpact,
  crossRepoImpactSchema,
  manageRepoGroup,
  manageRepoGroupSchema,
  syncContracts,
  syncContractsSchema,
  discoverRelatedRepos,
  discoverRelatedReposSchema,
  crossRepoReviewPR,
  crossRepoReviewPRSchema,
} from './cross-repo.js';
import { deadCodeDetectionTool } from './dead-code-detection.js';
import { docGenerationTool } from './doc-generation.js';
import { verifyFsmTool } from './formal-verify.js';
import { hallucinationDetectionTool } from './hallucination-detection.js';
import { hotspotDetectionTool } from './hotspot-detection.js';
import {
  analyzeRepository,
  analyzeRepositorySchema,
  listProjects,
  listProjectsSchema,
  deleteProject,
  deleteProjectSchema,
  indexStatus,
  indexStatusSchema,
} from './indexing-lifecycle.js';
import { codeLessonTool, explainNodeTool, learnTourTool } from './learn.js';
import {
  pdgQuery,
  pdgQuerySchema,
  taintAnalysis,
  taintAnalysisSchema,
  explainTaint,
  explainTaintSchema,
} from './pdg.js';
import {
  coordinateCrossRepoPrsTool,
  coordinatePrsTool,
  reviewPrecedentTool,
} from './pr-coordination.js';
import { reviewPR, reviewPRSchema, checkStandards, checkStandardsSchema } from './pr-review.js';
import {
  searchGraph,
  searchGraphSchema,
  searchCode,
  searchCodeSchema,
  semanticSearch,
  semanticSearchSchema,
  traceCallPath,
  traceCallPathSchema,
  queryGraph,
  queryGraphSchema,
  getCodeSnippet,
  getCodeSnippetSchema,
  getArchitecture,
  getArchitectureSchema,
  getGraphSchema as getGraphSchemaHandler,
  getGraphSchemaSchema,
  exploreSymbol,
  exploreSymbolSchema,
  findImplementations,
  findImplementationsSchema,
} from './querying-exploration.js';
import { refactorSuggestionTool } from './refactor-suggestion.js';
import { ToolRegistry } from './registry.js';
import { reportGenerationTool } from './report-generation.js';
import {
  generateReport,
  generateReportSchema,
  exportReport,
  exportReportSchema,
  getRecommendations,
  getRecommendationsSchema,
} from './reports.js';
import { sessionMemoryTool } from './session-memory.js';
import {
  listStandards,
  listStandardsSchema,
  createStandard,
  createStandardSchema,
  manageADR,
  manageADRSchema,
  installSkills,
  installSkillsSchema,
} from './standards-adr-agent.js';
import { testGenerationTool } from './test-generation.js';
import { trendAnalysisTool } from './trend-analysis.js';

export { ToolRegistry };
export type { ToolHandler, RegisteredTool, ToolResult } from './registry.js';
export { ToolContextImpl } from './tool-context.js';
export type { ToolContext, GraphStats, DependencyTreeNode } from './tool-context.js';

// ---------------------------------------------------------------------------
// Register All Tools
// ---------------------------------------------------------------------------

/** Create and configure a ToolRegistry with all 63 tools. */
export function createToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();

  // Indexing & Lifecycle (4)
  registry.register(
    'analyze_repository',
    'Analyze and index a code repository',
    analyzeRepositorySchema,
    analyzeRepository,
    'analysis',
    'write',
  );
  registry.register(
    'list_projects',
    'List all indexed projects',
    listProjectsSchema,
    listProjects,
    'all',
    'read',
  );
  registry.register(
    'delete_project',
    'Delete an indexed project and its data',
    deleteProjectSchema,
    deleteProject,
    'analysis',
    'destroy',
  );
  registry.register(
    'index_status',
    'Get indexing status for a project',
    indexStatusSchema,
    indexStatus,
    'all',
    'read',
  );

  // Querying & Exploration (10)
  registry.register(
    'search_graph',
    'Search the knowledge graph by keyword',
    searchGraphSchema,
    searchGraph,
    'all',
    'read',
  );
  registry.register(
    'search_code',
    'Search source code using full-text search',
    searchCodeSchema,
    searchCode,
    'all',
    'read',
  );
  registry.register(
    'semantic_search',
    'Semantic search using embeddings',
    semanticSearchSchema,
    semanticSearch,
    'analysis',
    'read',
  );
  registry.register(
    'trace_call_path',
    'Trace call paths between symbols',
    traceCallPathSchema,
    traceCallPath,
    'analysis',
    'read',
  );
  registry.register(
    'query_graph',
    'Execute a Cypher query against the graph',
    queryGraphSchema,
    queryGraph,
    'analysis',
    'read',
  );
  registry.register(
    'get_code_snippet',
    'Retrieve a code snippet by file and line range',
    getCodeSnippetSchema,
    getCodeSnippet,
    'all',
    'read',
  );
  registry.register(
    'get_architecture',
    'Get architectural overview of a project',
    getArchitectureSchema,
    getArchitecture,
    'analysis',
    'read',
  );
  registry.register(
    'get_graph_schema',
    'Get graph schema information',
    getGraphSchemaSchema,
    getGraphSchemaHandler,
    'all',
    'read',
  );
  registry.register(
    'explore_symbol',
    'Explore a symbol and its relationships',
    exploreSymbolSchema,
    exploreSymbol,
    'all',
    'read',
  );
  registry.register(
    'find_implementations',
    'Find implementations of an interface',
    findImplementationsSchema,
    findImplementations,
    'analysis',
    'read',
  );

  // **R-280: the explorer's model, view and renderer over the agent surface.** Read-only and pure over an inline
  // topology, so a client with the `all` profile is never granted a filesystem read; `scout` keeps its nine tools.
  registry.register(
    exploreArchitectureTool.name,
    exploreArchitectureTool.description,
    exploreArchitectureTool.inputSchema,
    exploreArchitectureTool.handler,
    'analysis',
    'read',
  );

  // Change & Impact (4)
  registry.register(
    'detect_changes',
    'Detect code changes between references',
    detectChangesSchema,
    detectChanges,
    'analysis',
    'read',
  );
  // **The surface the arena ships as `tests_for`.** Its `EDGE_TESTS` edges have been produced and read all along -
  // by `structure-lens` and `impact-analyzer` - **and there was no way for an agent to ask**, which is the fifth
  // time this stretch has found a fact that existed and was one surface short of being usable.
  registry.register(
    'tests_for',
    'Find the tests that cover a symbol',
    testsForSchema,
    testsFor,
    'analysis',
    'read',
  );
  registry.register(
    'impact_analysis',
    'Analyze impact of code changes',
    impactAnalysisSchema,
    impactAnalysis,
    'analysis',
    'read',
  );
  registry.register(
    'route_map',
    'Get route map for a project',
    routeMapSchema,
    routeMap,
    'analysis',
    'read',
  );
  registry.register(
    'check_cycles',
    'Check for circular dependencies',
    checkCyclesSchema,
    checkCycles,
    'analysis',
    'read',
  );

  // Code Review (2)
  registry.register(
    'review_diff',
    'Review a git diff for issues',
    reviewDiffSchema,
    reviewDiff,
    'analysis',
    'read',
  );
  registry.register(
    'review_file',
    'Review a single file for issues',
    reviewFileSchema,
    reviewFile,
    'analysis',
    'read',
  );

  // PR Review (2)
  registry.register(
    'review_pr',
    'Review a pull request',
    reviewPRSchema,
    reviewPR,
    'analysis',
    'read',
  );

  // HITL Review Tasks (3) — the agent-facing half of the single HITL task model
  registry.register(
    'review_task_open',
    'Open a durable HITL review task with a revision snapshot for human review',
    reviewTaskOpenSchema,
    reviewTaskOpen,
    'analysis',
    'write',
  );
  registry.register(
    'review_task_annotate',
    'Attach an external annotation to an open HITL review task',
    reviewTaskAnnotateSchema,
    reviewTaskAnnotate,
    'analysis',
    'write',
  );
  registry.register(
    'review_task_feedback',
    'Read a HITL review task, its annotations and its deterministic regeneration request',
    reviewTaskFeedbackSchema,
    reviewTaskFeedback,
    'analysis',
    'read',
  );
  registry.register(
    'check_standards',
    'Check code against project standards',
    checkStandardsSchema,
    checkStandards,
    'analysis',
    'read',
  );

  // Reports (3)
  registry.register(
    'generate_report',
    'Generate an analysis report',
    generateReportSchema,
    generateReport,
    'analysis',
    'read',
  );
  registry.register(
    'export_report',
    'Export a report in specified format',
    exportReportSchema,
    exportReport,
    'analysis',
    'write',
  );
  registry.register(
    'get_recommendations',
    'Get code improvement recommendations',
    getRecommendationsSchema,
    getRecommendations,
    'analysis',
    'read',
  );

  // Cross-Repo (7)
  registry.register(
    'cross_repo_search',
    'Search across multiple repositories',
    crossRepoSearchSchema,
    crossRepoSearch,
    'analysis',
    'read',
  );
  registry.register(
    'cross_repo_trace',
    'Trace call paths across repositories',
    crossRepoTraceSchema,
    crossRepoTrace,
    'analysis',
    'read',
  );
  registry.register(
    'cross_repo_impact',
    'Analyze cross-repo impact of changes',
    crossRepoImpactSchema,
    crossRepoImpact,
    'analysis',
    'read',
  );
  registry.register(
    'manage_repo_group',
    'Manage repository groups',
    manageRepoGroupSchema,
    manageRepoGroup,
    'analysis',
    'write',
  );
  registry.register(
    'sync_contracts',
    'Synchronize contracts across repos',
    syncContractsSchema,
    syncContracts,
    'analysis',
    'read',
  );
  registry.register(
    'discover_related_repos',
    'Discover related repositories',
    discoverRelatedReposSchema,
    discoverRelatedRepos,
    'scout',
    'read',
  );
  registry.register(
    'cross_repo_review_pr',
    'Review a pull request with cross-repo context',
    crossRepoReviewPRSchema,
    crossRepoReviewPR,
    'analysis',
    'read',
  );

  // PDG (3)
  registry.register(
    'pdg_query',
    'Query the program dependence graph',
    pdgQuerySchema,
    pdgQuery,
    'analysis',
    'read',
  );
  registry.register(
    'taint_analysis',
    'Perform taint analysis for security',
    taintAnalysisSchema,
    taintAnalysis,
    'analysis',
    'read',
  );
  registry.register(
    'explain_taint',
    'Explain a taint analysis path',
    explainTaintSchema,
    explainTaint,
    'analysis',
    'read',
  );

  // Standards (2)
  registry.register(
    'list_standards',
    'List project standards',
    listStandardsSchema,
    listStandards,
    'all',
    'read',
  );
  registry.register(
    'create_standard',
    'Create a new project standard',
    createStandardSchema,
    createStandard,
    'analysis',
    'write',
  );

  // ADR (1)
  registry.register(
    'manage_adr',
    'Manage Architecture Decision Records',
    manageADRSchema,
    manageADR,
    'analysis',
    'write',
  );

  // Agent (1)
  registry.register(
    'install_skills',
    'Install agent skills for the project',
    installSkillsSchema,
    installSkills,
    'analysis',
    'write',
  );

  // Benchmark (1)
  registry.register(
    'run_benchmark',
    'Run the review quality benchmark suite to measure precision, recall, and F1 score',
    runBenchmarkSchema,
    runBenchmark,
    'analysis',
    'read',
  );

  // Intelligence Tools (5) — Iteration 15
  registry.register(
    'trend_analysis',
    trendAnalysisTool.description,
    trendAnalysisTool.inputSchema,
    trendAnalysisTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    'hotspot_detection',
    hotspotDetectionTool.description,
    hotspotDetectionTool.inputSchema,
    hotspotDetectionTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    'refactor_suggestion',
    refactorSuggestionTool.description,
    refactorSuggestionTool.inputSchema,
    refactorSuggestionTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    'test_generation',
    testGenerationTool.description,
    testGenerationTool.inputSchema,
    testGenerationTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    'doc_generation',
    docGenerationTool.description,
    docGenerationTool.inputSchema,
    docGenerationTool.handler,
    'analysis',
    'read',
  );

  // These three were implemented and covered by their own suites but never
  // imported here, so the registry never saw them and no client could invoke
  // them. Their definitions are the source of truth for the registered name --
  // `register()` takes the name as a separate argument, so reading it off the
  // definition is what keeps the two from drifting apart.
  registry.register(
    codeSuggestionTool.name,
    codeSuggestionTool.description,
    codeSuggestionTool.inputSchema,
    codeSuggestionTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    hallucinationDetectionTool.name,
    hallucinationDetectionTool.description,
    hallucinationDetectionTool.inputSchema,
    hallucinationDetectionTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    reportGenerationTool.name,
    reportGenerationTool.description,
    reportGenerationTool.inputSchema,
    reportGenerationTool.handler,
    'analysis',
    'read',
  );

  // **The question-answering surface, registered last because it composes the others.**
  registry.register(
    'ask_codebase',
    'Ask a natural-language question about the indexed code and get an answer with the code blocks each claim came from',
    askCodebaseSchema,
    askCodebaseTool,
    'analysis',
    'read',
  );

  // **The cross-session memory surface: past chats, pull requests and code notes behind one corpus.**
  registry.register(
    sessionMemoryTool.name,
    sessionMemoryTool.description,
    sessionMemoryTool.inputSchema,
    sessionMemoryTool.handler,
    'analysis',
    'write',
  );

  // **R-272/R-273: concurrent pull requests, cross-repository change sets and the standards learned from settled
  // review threads.** All are read-mostly analysis surfaces; the precedent tool is a write because `learn`
  // persists rows.
  registry.register(
    coordinateCrossRepoPrsTool.name,
    coordinateCrossRepoPrsTool.description,
    coordinateCrossRepoPrsTool.inputSchema,
    coordinateCrossRepoPrsTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    coordinatePrsTool.name,
    coordinatePrsTool.description,
    coordinatePrsTool.inputSchema,
    coordinatePrsTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    reviewPrecedentTool.name,
    reviewPrecedentTool.description,
    reviewPrecedentTool.inputSchema,
    reviewPrecedentTool.handler,
    'analysis',
    'write',
  );

  // **Story 10: what can never run.** Registered after the answering surface because it reads the graph the same way,
  // and it is the only tool whose findings are a statement about absence — so its input carries the two escape hatches
  // (`entryPoints`, `ignoreNames`) that make an absence claim checkable.
  registry.register(
    deadCodeDetectionTool.name,
    deadCodeDetectionTool.description,
    deadCodeDetectionTool.inputSchema,
    deadCodeDetectionTool.handler,
    'analysis',
    'read',
  );

  // **R-214: the grounded formal verdict, registered last because it composes the R-198/R-200 gate.**
  // The 52nd tool and the first that lets an agent verify a state machine against caller-declared
  // rules from inside its tool surface. It wraps `deliverFormalVerdict` — no second analysis — so
  // a refusal the gate made cannot be promoted into a finding by the surface.
  registry.register(
    verifyFsmTool.name,
    verifyFsmTool.description,
    verifyFsmTool.inputSchema,
    verifyFsmTool.handler,
    'analysis',
    'read',
  );

  // **R-393: the teaching surface - a cited tour, a node explained and a file lesson, all deterministic.** They are
  // read-only and declared beside the question-answering surface they extend. Registered with literal names, because
  // the doc-code sync gate counts literal registrations and a loop over descriptors would be invisible to it.
  registry.register(
    'learn_tour',
    learnTourTool.description,
    learnTourTool.inputSchema,
    learnTourTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    'explain_node',
    explainNodeTool.description,
    explainNodeTool.inputSchema,
    explainNodeTool.handler,
    'analysis',
    'read',
  );
  registry.register(
    'code_lesson',
    codeLessonTool.description,
    codeLessonTool.inputSchema,
    codeLessonTool.handler,
    'analysis',
    'read',
  );

  return registry;
}
