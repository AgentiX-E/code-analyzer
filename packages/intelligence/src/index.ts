// @code-analyzer/intelligence — Public API
// Search, Embeddings, Similarity, Review, and Impact Analysis

// Context economy (R-267): the byte-level projection contract borrowed from TokenWise's eight invariants, with
// conservative fallback to the original on every disabled, observe or failing path.
export {
  PROJECTION_VERSION,
  admitCheckpoint,
  admitRuleProposal,
  approximateTokens,
  copiedSpansMatch,
  projectContext,
  recallOf,
  utf8Bytes,
  CONTEXT_ECONOMY_INVARIANTS,
  diffContextCompressor,
} from './context-economy/index.js';
export type {
  Compression,
  Compressor,
  ContextEconomyInvariant,
  CopiedSpan,
  ProjectionMode,
  ProjectionOptions,
  ProjectionReceipt,
  ProjectionReason,
  ProjectionResult,
  RecallResult,
  RuleObservation,
  RuleProposalReason,
  RuleProposalVerdict,
} from './context-economy/index.js';

// Search
export { HybridSearchEngine, tokenize, cosineSimilarity } from './search/hybrid-search.js';
export {
  deriveVectorWeight,
  // **The two-sided candidate**, exported because a measurement has to be able to run it: the corpora publish its
  // column beside the one-sided rule's (`EVAL-CONTRACT.md` §39), and a rule that only its own test could call would be
  // a rule nobody measured.
  evidenceRatioWeight,
  channelEvidence,
  selfEvidence,
  EVIDENCE_DEPTH,
  EVIDENCE_SMOOTHING,
  FUSION_WEIGHT_BOUNDS,
  SELF_EVIDENCE_CONFIDENT,
  SELF_EVIDENCE_GUESSING,
} from './search/fusion-weight.js';
export type { RankedResult, HybridSearchResult } from './search/hybrid-search.js';
// **The fusion mechanisms, so a surface can offer them rather than only a harness being able to run them.** §40
// measured eight and retired four; the four that remain are a product option now, and the names are exported so a CLI
// can refuse a name it does not have instead of silently fusing with the default.
export { FUSION_RULE_NAMES, fuseByRule } from './search/fusion-rules.js';
export type { FusionRuleName } from './search/fusion-rules.js';
// **The engine belongs to the store.** Every surface that answers a question — the CLI, the MCP tools, the GraphQL
// resolver — asks this for the ranking, so they are one retrieval rather than four similar ones.
export { searchEngineFor } from './search/engine-for-store.js';
// **Whether two rank lists differ by more than the questions they were measured on.** Every comparison before this
// module subtracted two averages, which is a description of the instrument; these are the paired tests.
export {
  compareArms,
  decodeRanks,
  encodeRanks,
  foundWithin,
  mcnemarExact,
  reciprocalRank,
  MRR_CUT,
  BOOTSTRAP_RESAMPLES,
  BOOTSTRAP_SEED,
} from './search/paired-stats.js';
export type { PairedComparison, RankList } from './search/paired-stats.js';
export { FILE_AGGREGATION, FILE_AGGREGATIONS, rankFiles } from './search/file-ranking.js';
export type { FileAggregation, PoolEntry, RankedFile } from './search/file-ranking.js';
export {
  MAX_SOURCE_FILES,
  SKIPPED_DIRECTORIES,
  SOURCE_EXTENSIONS,
  walkSourceFiles,
} from './search/file-tree.js';
export type { FileTree, FileTreeOptions } from './search/file-tree.js';
export { locateFiles, FUSION_DEPTH } from './search/locate.js';
export type { LocateOptions, LocateResult } from './search/locate.js';
export { RRF_K, reciprocalRankFusion } from './search/fusion.js';
export type { FusedRanking, FusedScore, FusionOptions, RankedArm } from './search/fusion.js';
export {
  buildPathImportsIndex,
  extractImports,
  pathImportsRanking,
  rankByPathImports,
} from './search/path-imports.js';
export type {
  PathDocument,
  PathImportsIndex,
  PathImportsOptions,
  PathImportsResult,
} from './search/path-imports.js';
export {
  compareCodeUnits,
  compareNodeIdentity,
  sortByScoreThenIdentity,
  sortByScoreThenKey,
} from './search/ranking.js';
// **Query expansion is a public capability of the semantic half**, not a detail of one measurement: `search_code` will
// use it behind a flag, and a caller that supplies its own provider gets the same prompt and the same mean.
export {
  createLLMProvider,
  isLLMProviderName,
  knownLLMProviders,
} from './review/llm/provider-factory.js';
export type { LLMProviderName } from './review/llm/provider-factory.js';
export {
  MIN_HYPOTHESIS_CHARS,
  cleanHypothesis,
  expandQuestion,
  expandToVector,
  hydePrompt,
  meanVector,
} from './search/query-expansion.js';
export type { ExpandedQuery, ExpansionOptions } from './search/query-expansion.js';
// **Listwise reranking**: the stage that can fix the order a fused list arrives in - the same reason every
// codebase-QA competitor ships one.
export {
  applyOrder,
  describeFailure,
  parseRerankAnswer,
  rerankCandidates,
  rerankPrompt,
} from './search/rerank.js';
export type { RerankCandidate, RerankResult } from './search/rerank.js';

// Dataflow Search (5th Search Dimension)
export { DataflowSearchEngine } from './search/dataflow-search.js';
export type {
  DataflowNode,
  DataflowPath,
  ReachableSink,
  TaintReport,
} from './search/dataflow-search.js';

// Embeddings
export { EmbeddingEngine } from './embeddings/embedder.js';
export type { EmbeddingConfig, EmbeddingBackend } from './embeddings/embedder.js';
export {
  EmbeddingWorkerPool,
  getEmbeddingWorkerPool,
  shutdownEmbeddingPool,
} from './embeddings/worker-pool.js';
export type {
  EmbeddingTask,
  EmbeddingResult,
  EmbeddingError,
  WorkerPoolStats,
} from './embeddings/worker-pool.js';

// Similarity
export { MinHashSimilarity } from './similarity/minhash.js';
export { LSHSearcher } from './similarity/lsh.js';
export type { SimilarityEdge } from './similarity/lsh.js';

// Review Engine
export { CodeReviewEngine } from './review/review-engine.js';
export type { ReviewConfig, ReviewContext } from './review/review-engine.js';

// PR Review
export { PRReviewEngine } from './review/pr-review.js';
export type { PRReviewResult, PRReviewSummary, EnrichedDiff } from './review/pr-review.js';

// Review Swarm (8-Lens Multi-Agent Review)
export { ReviewSwarm } from './review/review-swarm.js';
export type {
  SwarmConfig,
  SwarmResult,
  SwarmSummary,
  SwarmDecision,
  ActionItem,
} from './review/review-swarm.js';

// Review Lenses
export {
  LENS_PROFILES,
  getLensProfiles,
  getLensProfile,
  SECURITY_PATTERNS,
  PERFORMANCE_PATTERNS,
  TESTING_PATTERNS,
  KNOWN_CVE_ADVISORIES,
  createLensFinding,
  lensFindingToReviewComment,
  reviewDependencyHealth,
  reviewApiContract,
} from './review/review-lenses.js';
export type {
  LensId,
  LensProfile,
  LensFinding,
  LensReport,
  EvidenceAnchor,
  CveAdvisory,
  ApiContractFinding,
} from './review/review-lenses.js';

// Session Store
export { SessionStore, computeFileFingerprint, generateSessionId } from './review/session-store.js';
export type {
  SessionMetadata,
  ReviewItemResult,
  ReviewItemError,
  ResumeState,
  SessionSummary,
} from './review/session-store.js';

// Review Dashboard Aggregator
export { ReviewDashboardAggregator } from './review/dashboard-aggregator.js';
export type {
  ReviewEntry,
  DashboardMetrics,
  CodeHealthScore,
  TeamInsights,
  DashboardReport,
  DashboardOptions,
} from './review/dashboard-aggregator.js';

// Heuristics
export { analyzeFileHeuristics, toReviewComment } from './review/heuristics.js';
export type {
  HeuristicRuleResult,
  HeuristicResult,
  GraphAnalysisData,
} from './review/heuristics.js';

// File Bundler
export { FileBundler } from './review/file-bundler.js';
export type { FileBundle, BundleCategory } from './review/file-bundler.js';

// Memory Compression
export { MemoryCompressor, countTokens } from './compression/memory-compressor.js';
export type { CompressionConfig } from './compression/memory-compressor.js';

// Standards Engine
export { StandardsEngine } from './standards/engine.js';
export type { AutoFix, CheckViolation, ComplianceReport } from './standards/engine.js';
// **The default rule set is public**, because `code-analyzer init` writes it into a project and `standards check`
// judges that project against it: a private constant here and a copy there would be two answers to "what are our
// defaults".
export { DEFAULT_STANDARDS } from './review/standards-defaults.js';
export { STANDARD_TEMPLATES, getTemplate, listTemplates } from './standards/templates.js';
export type { StandardTemplate } from './standards/templates.js';

export { CustomRuleEditor } from './standards/rule-editor.js';
export type {
  CreateRuleInput,
  UpdateRuleInput,
  RuleValidationResult,
  RuleTemplate,
} from './standards/rule-editor.js';

// Report Generator
export { ReportGenerator } from './report/generator.js';
export type {
  PRReportOptions,
  AuditReportOptions,
  StandardsReportOptions,
  ArchitectureReportOptions,
} from './report/generator.js';

// Recommendation Engine
export { RecommendationEngine } from './report/recommend.js';
export type { RecommendationOptions } from './report/recommend.js';

// Report Formatters
export { MarkdownFormatter, JsonFormatter, HtmlFormatter } from './report/formatters.js';
export type { ReportFormatter } from './report/formatters.js';

// Trend Analyzer
export { TrendAnalyzer } from './report/trends.js';
export type { TrendData, ReportComparison } from './report/trends.js';

// Change Detection
export { ChangeDetector } from './impact/change-detector.js';
export type {
  ChangeDetectionResult,
  ChangedSymbol,
  SymbolWithChanges,
} from './impact/change-detector.js';

// Impact Analysis
export { ImpactAnalyzer } from './impact/impact-analyzer.js';
export type {
  ImpactAnalysisOptions,
  ImpactNode,
  TestImpact,
  RouteImpact,
  ProcessImpact,
} from './impact/impact-analyzer.js';

// IoU Overlap Detection
export { IoUOverlapDetector } from './impact/iou-overlap.js';
// **Story 10: whether a symbol can ever run.** Exported here rather than kept internal because two surfaces ask it —
// the `find_dead_code` tool and the dead-code benchmark — and a second copy of the rule in either would be a second
// answer to the same question.
export { computeReachability, publishedRoots } from './impact/reachability.js';
export type {
  DeadSymbol,
  Liveness,
  ReachabilityOptions,
  ReachabilityReport,
  ReachRoot,
  RootKind,
} from './impact/reachability.js';
export type { CommentRegion } from './impact/iou-overlap.js';

// GitHub PR Webhook
export { GitHubPRWebhook } from './review/github-webhook.js';
export type {
  GitHubPREvent,
  WebhookResult,
  PRFile,
  InlineComment,
} from './review/github-webhook.js';

// The review agent — a review that can read the code it is reviewing
export {
  AGENT_ARM_DIVERGENCE,
  BASELINE_AGENT_OPTIONS,
  DEFAULT_REVIEW_TEMPERATURE,
  ReviewAgent,
  SHIPPED_AGENT_OPTIONS,
  groupChangedFiles,
} from './review/agent/review-agent.js';
export type {
  AgentReviewOutcome,
  DropRecord,
  FileAccount,
  FileStatus,
  FilterEvidenceRecord,
  FilterReport,
  ReviewAgentOptions,
} from './review/agent/review-agent.js';
export {
  DEFAULT_SEARCH_FILES,
  DirectoryRepository,
  MappedRepository,
} from './review/agent/repository.js';
export { deletedPaths, splitPatchByPath } from './review/agent/patch.js';
export type {
  RepositoryFile,
  RepositoryLimits,
  ReviewRepository,
  SearchHit,
  SearchOptions,
  SearchOutcome,
} from './review/agent/repository.js';
export { locateInDiff, locateInFile, locateSnippetLines } from './review/agent/grounding.js';
export type { LocatedSpan, LocationQuality } from './review/agent/grounding.js';
export { AgentBudget, DEFAULT_AGENT_LIMITS } from './review/agent/budget.js';
export type { AgentLedger, AgentLimits } from './review/agent/budget.js';
export {
  DEFAULT_CALL_SCAN_CHARS,
  DEFAULT_CALL_SCAN_FILES,
  MAX_CALL_HITS,
  findCalleesIn,
  findCallersIn,
  formatCalleeLookup,
  formatCallerLookup,
  isCallSymbol,
} from './review/agent/call-graph.js';
export type {
  CalleeFailure,
  CalleeHit,
  CalleeLookup,
  CalleeLookupResult,
  CalleeScope,
  CallerHit,
  CallerLookup,
  CallLookupLimits,
  CallReferenceKind,
  CallScanCoverage,
  CallScanReason,
} from './review/agent/call-graph.js';
export {
  AGENT_TOOLS,
  dispatchTool,
  parseDeclaration,
  parseDraftComments,
} from './review/agent/tools.js';
export type { DraftComment, ReviewDeclaration, ToolOutcome } from './review/agent/tools.js';

// Diff Parser
export { DiffParser } from './review/diff-parser.js';
export type {
  ParsedLine,
  FileAddition,
  FileDeletion,
  DiffStats,
  FileRename,
} from './review/diff-parser.js';

// Review Pipeline
export { ReviewPipeline } from './review/review-pipeline.js';
export type { PipelineReviewConfig } from './review/review-pipeline.js';

// LLM Provider & Review Engine
export {
  DeepSeekProvider,
  LLMError,
  LLMAuthError,
  LLMTimeoutError,
  LLMRateLimitError,
} from './review/llm/provider.js';
export type {
  LLMProvider,
  CompletionOptions,
  CompletionResult,
  ToolDefinition,
} from './review/llm/provider.js';

// **The cost instrument is public**, because the figure a run spent has to be readable by the harness that publishes it,
// by the CLI that reports it, and by a test that has to hold a ceiling - and **a figure only one package can read is a
// figure the other packages re-derive, differently.**
export {
  CostBudget,
  CostLedger,
  LLMBudgetError,
  LLM_PRICE_TABLE,
  OFF_PEAK_FACTOR,
  costUsdOf,
  isPeakHour,
  priceFor,
} from './review/llm/cost.js';
export type { CostEntry, CostTotals, LLMPriceRow, LLMTokenUsage } from './review/llm/cost.js';

export {
  LANE_PROMPTS,
  LANE_LABELS,
  LANE_PRIORITIES,
  parseLLMResponse,
  SECURITY_REVIEW_PROMPT,
  PERFORMANCE_REVIEW_PROMPT,
  MAINTAINABILITY_REVIEW_PROMPT,
  TESTING_REVIEW_PROMPT,
  ARCHITECTURE_REVIEW_PROMPT,
} from './review/llm/prompts.js';
export { describeTarget, selectionContract } from './review/llm/prompts.js';
// **The checklist and its selection rules are public**, because a caller that wants to know which language rules a
// review was given should be able to ask rather than read the prompt - and because the benchmark's artifact records
// the selection it paid for.
export {
  defectChecklist,
  languageOf,
  languagesOf,
  extensionOf,
  LANGUAGES,
  MAX_LANGUAGES_PER_CALL,
} from './review/llm/language-rules.js';
export type {
  LanguageDefinition,
  LanguageRule,
  RuleLanguage,
} from './review/llm/language-rules.js';
export type { LLMFinding, PromptContext, PromptOrder, ReviewLane } from './review/llm/prompts.js';
export { composeLanePrompt, sharedPrefix } from './review/llm/prompts.js';

export { LLMReviewEngine, planLaneWaves } from './review/llm/llm-review-engine.js';
export type {
  DiffSection,
  LLMReviewOptions,
  LLMReviewResult,
  PullRequestReviewOptions,
} from './review/llm/llm-review-engine.js';

// Claim adjudication — the pass that decides whether a finding's sentence is true of the code before it is filed.
// **Exported rather than private to the engine** because the pieces are the parts that can be argued with: the narration
// rules are a measurement table, the verdict parser is what stands between a refutation and a filed invention, and the
// patch walk is the only coordinate system in this exchange that cannot be off by a constant. A caller that wants to
// score the adjudicator's decisions without filing anything needs all three.
export { ClaimAdjudicator, oneLine } from './review/adjudication/adjudicator.js';
export type {
  AdjudicationCandidate,
  AdjudicationReport,
  RefusedClaim,
} from './review/adjudication/adjudicator.js';
export {
  ADJUDICATION_LINE_WINDOW,
  buildAdjudicationPrompt,
  clipCode,
  renderAddedLines,
} from './review/adjudication/prompt.js';
export type { AdjudicationRequest } from './review/adjudication/prompt.js';
export { applyVerdict, readAdjudication, resolveAnchor } from './review/adjudication/verdict.js';
export type {
  AdjudicationVerdict,
  AdjudicationVerdictName,
  Anchor,
  AppliedVerdict,
} from './review/adjudication/verdict.js';
export { applyNarrationVeto, readNarration } from './review/adjudication/narration.js';
// ---------------------------------------------------------------------------
// §167 — the two-sided verifier over the comments the arm already posts
// ---------------------------------------------------------------------------
//
// **It is a public surface rather than a harness detail**, because the pass is what makes the claim §166 measured
// actionable and because an export is what makes the module reachable from the package's declared entry - the
// reachability suite records an unreachable module as unmeasured as product, which is the correct verdict for a pass
// nothing ships.
//
// `applyVerdict` and `Verdict` are aliased because the adjudicator already owns those names for a different verdict: one
// decides whether a sentence is true, the other decides whether a symbol's two sides agree. **Two verdicts under one name
// would be a caller that compiles while reading the wrong one.**
export {
  AGREEMENTS,
  CROSSCHECK_CONTRACT,
  RELATED_NAMES_CONTRACT,
  SymbolCrosscheck,
  anchorAmongSides,
  applyRelationVerdict,
  applyVerdict as applyTwoSidedVerdict,
  buildCrosscheckPrompt,
  buildRelationPrompt,
  namesSymbol,
  numberedLine,
  parseRelationVerdict,
  parseVerdict,
  relatedPairs,
  symbolsInComment,
  verifyQuotes,
} from './review/symbol-crosscheck.js';
export type {
  Agreement,
  AppliedVerdict as TwoSidedApplied,
  CrosscheckContract,
  CrosscheckOptions,
  CrosscheckReport,
  EvidenceOf,
  KeepReason,
  Pair,
  RelationVerdict,
  Side,
  TwoSidedFinding,
  Verdict as TwoSidedVerdict,
} from './review/symbol-crosscheck.js';

export type {
  DescribedFinding,
  NarrationReason,
  NarrationVetoReport,
} from './review/adjudication/narration.js';
export { addedLinesOf, numberedAddedLines } from './review/adjudication/patch-lines.js';
export type { NumberedAddedLine } from './review/adjudication/patch-lines.js';
// Change shape — what a hunk did, decided from the diff rather than from a reader. §79.
export {
  classifyChange,
  classifyPatch,
  mayCarryFinding,
} from './review/adjudication/change-shape.js';
export type {
  ChangeShape,
  ChangeShapeInput,
  ShapedHunk,
  ShapedHunkSpan,
  ShapedPatch,
} from './review/adjudication/change-shape.js';
// File index — the structure a claim stands in, so a reader can be shown a contract instead of a window. §80.
export {
  buildSymbolIndex,
  selectIndexedContext,
  INDEXED_CONTEXT_BUDGET,
} from './review/index/symbols.js';
export type {
  DeclaredSymbol,
  FileSymbolIndex,
  IndexedContext,
  IndexedContextRequest,
  MemberSymbol,
  SymbolKind,
} from './review/index/symbols.js';
// The repository index — which file an import names, and which names cross a file boundary. §95.
export { buildRepoIndex, impactOf } from './review/index/repo-index.js';
export type {
  CrossReference,
  ImpactSet,
  RepoFile,
  RepoIndex,
  RepoIndexStats,
  ResolvedImport,
  UnresolvedImport,
} from './review/index/repo-index.js';
// What a file's names reach, in the shape a prompt carries — the index placed before the sentence rather than after
// it, which is the one thing the four null selectors of §88, §91, §93 and §95 had in common. §100.
export {
  NAMES_PER_NOTE,
  SITES_PER_NAME,
  reachLine,
  reachNoteOf,
} from './review/index/cross-file.js';
export type { ReachName, ReachNote } from './review/index/cross-file.js';
export { readRepoFiles } from './review/index/repo-files.js';
export type { RepoFileLimits, RepoTree, RepoTreeStats } from './review/index/repo-files.js';
export { parseCognitionIndex, renderCognitionEntry } from './review/index/cognition.js';
export type { CognitionEntry, CognitionProblem } from './review/index/cognition.js';
// The index queried by a finding's own words - `aoci-code`'s `Search`, whole rows, no embedding. §82.
export {
  COGNITION_SEARCH_LIMIT,
  queryWords,
  renderCognitionHits,
  searchCognitionIndex,
} from './review/index/cognition-search.js';
export type { CognitionHit } from './review/index/cognition-search.js';

// Actionability ranking — the order a reader should meet the findings in.
export {
  ACTIONABILITY_WEIGHTS,
  collectDiffFacts,
  coversAddedLine,
  matchedGoldenIndices,
  maximumMatchingCount,
  point,
  RANKING_POLICY,
  rankFindings,
  scoreSubset,
  topKCurve,
  weighFinding,
} from './review/actionability.js';
export type {
  ActionabilityFeatures,
  ActionabilityScore,
  DiffFacts,
  LocatedFinding,
  RankedFinding,
  TopKPoint,
} from './review/actionability.js';

// Evidence anchoring — the lines a finding is about, resolved from the diff and traceable to a revision.
export { EVIDENCE_EXTRACTOR, addedTextAt, attachEvidence, evidenceFor } from './review/evidence.js';
export type { EvidenceOrigin, LocatedFindingLike } from './review/evidence.js';

// Category prior — what a category of finding is worth, measured rather than assumed
export {
  applyEmissionProfile,
  CATEGORY_ACCEPTANCE,
  categoryVerdict,
  DEFECT_FLOOR,
} from './review/category-prior.js';
export type {
  CategoryAcceptance,
  CategoryVerdict,
  EmissionProfile,
  ProfileOutcome,
} from './review/category-prior.js';

// Emission policy — the cut the product ships, priced by the table that chose it (§54, §106)
export {
  applyEmissionPolicy,
  CORROBORATED_EMISSION_STEPS,
  DEFECT_CATEGORIES,
  DEFECT_EMISSION_STEPS,
  describeEmissionSteps,
  EMISSION_BUDGET_MAX,
  EMISSION_BUDGET_MIN,
  EMISSION_PROFILES,
  EMISSION_PROFILE_NAMES,
  emissionProfileOf,
  emissionStepsWithBudget,
  FOCUSED_EMISSION_STEPS,
  LOCAL_EMISSION_STEPS,
  PREVIOUS_EMISSION_STEPS,
  REVIEW_PATH_CLASSES,
  reviewPathClass,
  SHIPPED_EMISSION_STEPS,
} from './review/emission-policy.js';
export type {
  EmissionOutcome,
  EmissionProfileName,
  EmissionStep,
  EmissionSubject,
  ReviewPathClass,
} from './review/emission-policy.js';

// Grounding — the drops that need no model, and the coverage rule that decides whether they may drop (§132)
export { decideGrounding, describeGrounding } from './review/grounding-gate.js';
export type {
  GroundableFinding,
  GroundingCoverage,
  GroundingDecision,
  GroundingWithheldReason,
} from './review/grounding-gate.js';

// Merging two reviewers — the second field of view, at the comment budget one review may spend (§56)
export {
  MERGE_BUDGET_PER_PULL_REQUEST,
  mergeCandidates,
  mergePrompt,
  mergeReviewers,
  parseMergeAnswer,
} from './review/merge-reviewers.js';
export type {
  MergeAnswer,
  MergeCandidate,
  MergeDropped,
  MergeDropReason,
  MergeOutcome,
  MergeRequest,
} from './review/merge-reviewers.js';

// Synthesising the n lanes' findings into one filtered set by a single further call (§183, R-180, SWR-Bench)
export {
  SYNTHESIS_BUDGET_PER_PULL_REQUEST,
  parseSynthesisAnswer,
  synthesizeByRule,
  synthesizeReviews,
  synthesisPrompt,
} from './review/synthesize-reviews.js';
export type {
  SynthesisAnswer,
  SynthesisCandidate,
  SynthesisDropped,
  SynthesisDropReason,
  SynthesisOutcome,
  SynthesisRequest,
} from './review/synthesize-reviews.js';

// Idiom rules — the remarks a reviewer makes that are not about a defect, each derived from a golden
export { detectIdioms, IDIOM_RULES } from './review/idiom-rules.js';
export type { IdiomInput } from './review/idiom-rules.js';

// Comment Positioner
export { CommentPositioner } from './review/comment-positioner.js';
export type { PositionedComment, PositionResult } from './review/comment-positioner.js';

// Delegation Mode
export { DelegationManager } from './review/delegation-mode.js';
export type { DelegatePreview, ResolvedRule } from './review/delegation-mode.js';

// Cross-turn defect state tracking (R-181, MCR-Bench)
export { CrossTurnStateTracker } from './review/cross-turn-state-tracker.js';
export type {
  CrossTurnAction,
  CrossTurnDecision,
  CrossTurnReport,
  ContinuityReport,
  DefectCard,
  DefectLocation,
  DefectState,
  PriorDefectState,
} from './review/cross-turn-state-tracker.js';

// Multi-round review session (R-181b, MCR-Bench)
export { MultiRoundReviewSession } from './review/multi-round-review-session.js';
export type {
  ReviewSessionDigest,
  SessionRoundDigest,
} from './review/multi-round-review-session.js';

// Cross-PR coordination and review precedent reuse (R-272)
export {
  codeTokens,
  detectCrossPrConflicts,
  parsePrFilePatches,
} from './review/pr-coordination.js';
export type { ParsedAddedLine, ParsedHunk, ParsedPrFile } from './review/pr-coordination.js';
export {
  applyReviewPrecedents,
  extractReviewPrecedent,
  learnReviewPrecedents,
} from './review/review-precedent.js';
export type { ApplyPrecedentsInput, PrecedentCommentInput } from './review/review-precedent.js';

export {
  analyzeCrossRepoChangeSet,
  buildCrossRepoTopologyFromGraph,
} from './review/cross-repo-change-set.js';
export type { CrossRepoGraphReader } from './review/cross-repo-change-set.js';

// Cross-repository coordination ingestion and notification delivery (R-274)
export {
  GitHubCoordinationClient,
  GitHubCoordinationError,
  crossRepoNotificationMarker,
  formatCrossRepoNotification,
  ingestCrossRepoPullRequests,
  parsePullRequestReference,
  publishCrossRepoNotifications,
  pullRequestChangeFromGitHub,
} from './review/cross-repo-coordination-ingest.js';
export type {
  CommentDeliveryClient,
  CrossRepoDeliverySummary,
  GitHubCoordinationClientOptions,
  GitHubIssueComment,
  GitHubPullRequestFile,
  GitHubPullRequestPayload,
  PullRequestReader,
  PullRequestReference,
} from './review/cross-repo-coordination-ingest.js';

// Rules Engine
export { RulesEngine, getFileLanguage, runRules, DEFAULT_RULES } from './rules/rule-runner.js';
export type {
  CodeRule,
  RuleContext,
  RuleViolation,
  AnalyzeOptions,
  RulesResult,
} from './rules/rule-runner.js';
export { EMPTY_GRAPH_DATA } from './rules/rule-runner.js';

// Rule Definitions
export type { RuleDefinition, RuleCategory, RuleSeverity } from './rules/rule-definitions.js';
export {
  ALL_RULE_DEFINITIONS,
  NO_UNDEF,
  NO_DUPLICATE_IMPORTS,
  NO_UNREACHABLE_CODE,
  NO_CONSTANT_CONDITION,
  NO_EMPTY_CATCH,
  NO_UNUSED_VARS,
  NO_UNSAFE_OPTIONAL_CHAINING,
  NO_ARRAY_INDEX_KEY,
  NO_EVAL,
  NO_SQL_INJECTION,
  NO_XSS,
  NO_HARDCODED_SECRETS,
  NO_COMMAND_INJECTION,
  NO_PATH_TRAVERSAL,
  NO_OPEN_REDIRECT,
  NO_UNSAFE_DESERIALIZATION,
  NO_WEAK_CRYPTO,
  NO_INSECURE_RANDOM,
  NO_HTTP_URL,
  NO_DEBUG_STATEMENT,
  NO_SYNC_FS,
  NO_LARGE_ARRAY_COPY,
  NO_INEFFICIENT_REGEX,
  NO_LOOP_AWAIT,
  NO_REDUNDANT_COMPUTATION,
  AVOID_BLOCKING_OPERATIONS,
  PREFER_LAZY_LOADING,
  NO_N_PLUS_ONE,
  MAX_FUNCTION_LINES,
  MAX_PARAMS,
  MAX_NESTING_DEPTH,
  MAX_CYCLOMATIC_COMPLEXITY,
  NO_MAGIC_NUMBERS,
  NO_TODO_FIXME,
  CONSISTENT_NAMING,
  NO_DEAD_CODE,
  NO_GOD_CLASS,
  PREFER_EARLY_RETURN,
  TRAILING_WHITESPACE,
  NO_CONSOLE,
  CONSISTENT_QUOTES,
  NO_LONG_LINES,
  SPACING_CONSISTENCY,
  FILE_HEADER,
  NO_CIRCULAR_DEPS,
  NO_LAYER_VIOLATION,
  NO_BARREL_EXPORT,
  MAX_MODULE_SIZE,
  NO_CROSS_BOUNDARY_ACCESS,
  MISSING_ABSTRACTION,
} from './rules/rule-definitions.js';

// Rule Executor Types & Checker Map
export type { RuleCheckResult, RuleChecker } from './rules/rule-runner.js';
export { CHECKER_MAP } from './rules/rule-runner.js';

// Rules Registry
export { RulesRegistry } from './rules/rules-registry.js';
export type { RegisteredRule } from './rules/rules-registry.js';

// Cross-Repo Analysis
export { RepoGroupManager } from './cross-repo/repo-group-manager.js';

export { CrossRepoIndexer, levenshteinDistance } from './cross-repo/cross-repo-indexer.js';
export type {
  IndexOptions,
  IndexResult,
  CrossRepoSymbolMatch,
  CrossRepoGraphReport,
  TypeCompatResult,
  CrossRepoImpactResult,
  SymbolDependencyTrace,
} from './cross-repo/cross-repo-indexer.js';

export { mergePipelineGraph, toRepoPath } from './cross-repo/group-graph.js';
export type { MergeDrops, MergeScope, MergedEdge, MergedGraph } from './cross-repo/group-graph.js';

export { FederatedSearchEngine } from './cross-repo/federated-search.js';
export type {
  FederatedSearchOptions,
  FederatedSearchResult,
  FederatedSearchItem,
  FederatedSymbolResult,
  DuplicateReport,
  DuplicateGroup,
  UsageReport,
} from './cross-repo/federated-search.js';

export { CrossRepoPRReviewEngine } from './cross-repo/cross-repo-pr-review.js';
export type {
  CrossRepoReviewResult,
  CrossRepoImpactEntry,
  APIBreakingReport,
  APIBreakingChange,
  TestImpactReport,
  TestImpactPrediction,
  CrossRepoReviewSummary,
  VersionCompatibilityReport,
} from './cross-repo/cross-repo-pr-review.js';

export { VersionCompatibilityMatrix } from './cross-repo/version-matrix.js';
export type {
  CompatibilityMatrix,
  VersionConflict,
  VersionAlignment,
  UpgradeSafetyReport,
} from './cross-repo/version-matrix.js';

export { CrossRepoGraphVisualizer } from './cross-repo/graph-visualizer.js';
export type {
  CrossRepoEdgeRecord,
  JsonGraphRepoNode,
  JsonGraphEdge,
  JsonGraph,
  RepoMetrics,
} from './cross-repo/graph-visualizer.js';

export { IncrementalCrossRepoIndexer } from './cross-repo/incremental-indexer.js';
export type { ChangeSet, IncrementalIndexResult } from './cross-repo/incremental-indexer.js';

export { IncrementalReindexer } from './cross-repo/incremental-reindexer.js';
export type { ChangedFiles, ReindexResult } from './cross-repo/incremental-reindexer.js';

export { GraphCompressor } from './cross-repo/graph-compressor.js';
export type { ArtifactMetadata } from './cross-repo/graph-compressor.js';

// Cross-Service HTTP Taint — the join that composes a single-service taint finding with an HTTP hop into another
// service, so a value tainted in one service and reaching a sink in another is one reportable cross-service finding.
export { findCrossServiceHttpTaint } from './cross-service/http-taint.js';
export type {
  HttpTaintHop,
  HttpTaintInput,
  HttpTaintCategory,
  HttpTaintSeverity,
  CrossServiceHttpTaintFinding,
  CrossServiceHttpTaintReport,
} from './cross-service/http-taint.js';

// GitHub Integration
export {
  GitHubApiClient,
  GitHubApiError,
  GitHubRateLimitError,
  GitHubRepoSync,
  GitHubCheckRunManager,
  CrossRepoWebhookBridge,
} from './github/index.js';
export type {
  GitHubAuth,
  GitHubRepo,
  GitHubPR,
  GitHubPRFile,
  GitHubCheckRun,
  GitHubAnnotation,
  GitHubBranch,
  GitHubWebhook,
  RateLimitInfo,
  GraphQLResponse,
  RepoSearchResult,
  CreateCheckRunParams,
  UpdateCheckRunParams,
  SyncOptions,
  SyncResult,
  SyncError,
  CheckRunOptions,
  CheckRunResult,
  WebhookPayload,
  BridgeResult,
} from './github/index.js';

// Benchmark
export { BenchmarkRunner } from './benchmark/benchmark-runner.js';
export type {
  SingleCaseResult,
  AggregateMetrics,
  BenchmarkResult,
} from './benchmark/benchmark-runner.js';
export { ALL_BENCHMARK_CASES, lines } from './benchmark/benchmark-data.js';
export type { BenchmarkCase, FileContent, GroundTruthIssue } from './benchmark/benchmark-data.js';
// **The two conversions a public corpus needs**, exported because the measurement and the acceptance test have to make
// them the same way: the product reports absolute paths and every corpus records repository-relative ones, and a
// conversion written twice is a conversion that disagrees with itself once.
export {
  CONFIG_EXTENSION,
  LCA_CONFIGS,
  corpusFiles,
  isTestPath,
  lcaQualityMetrics,
  outsideUniverse,
  restrictToUniverse,
  toCorpusPath,
} from './benchmark/lca-instrument.js';
export type { LcaConfigName } from './benchmark/lca-instrument.js';

// Community Rule Registry
export { RuleRegistry } from './rules/rule-registry.js';
export type {
  RegistryTemplate,
  TemplateRule,
  RegistryImportResult,
} from './rules/rule-registry.js';

// Taint analysis, from the analyser's output to a result. `mcp` calls these after a pipeline run.
export { analyzeInterproceduralTaint, resolveCallSites } from './security/interprocedural-entry.js';
export type { InterprocTaintFinding, InterprocTaintResult } from './security/interproc-solver.js';

// Question answering — retrieval, a bounded graph-aware context, a provider-agnostic answer, and a citation check.
// **The composition is the feature**: every stage existed and nothing asked a question end to end.
export {
  ABSTAIN_REASONS,
  DEFAULT_CONTEXT_OPTIONS,
  DEFAULT_EXPANSION_RELATIONS,
  GENERIC_REPOSITORY_NAMES,
  LANGUAGE_SUFFIXES,
  askCodebase,
  answerPrompt,
  assembleContext,
  blockCost,
  contextChars,
  excerpt,
  filesOf,
  hasGroundedClaim,
  headWord,
  indexOfWords,
  isDistinctiveName,
  namedProjects,
  neighboursOf,
  nodeBody,
  nodesForFiles,
  parseCitationIds,
  projectName,
  rankCandidates,
  renderBlock,
  resolveScope,
  retrieveContext,
  sentences,
  verifyCitations,
} from './qa/index.js';
export type {
  AbstainReason,
  AnswerResult,
  AskInput,
  AskOptions,
  Citation,
  ContextBlock,
  ContextOptions,
  GroundingReport,
  NamedProject,
  RetrievedCandidate,
  ScopeReport,
} from './qa/index.js';

// Formal cross-check (R-198, register row 39): a state-machine verdict is emitted only when two
// independent reachability engines agree on it rule by rule. Pure decision layer — no model, no
// WASM, no source extraction — exported so a surface can offer it rather than only a test call it.
export {
  crossCheck,
  DEFAULT_STATE_BUDGET,
  reachableByBfs,
  reachableByFixpoint,
  reconcile,
} from './formal/cross-check.js';
export type {
  CrossCheckOutcome,
  Disagreement,
  EngineResult,
  FsmInvariant,
  FsmIr,
  FsmTransition,
  Violation,
} from './formal/cross-check.js';

// F2 (R-200): a state machine extracted from real source is only spoken when a replay oracle
// grounds every counterexample hop in the bytes still on disk. `replaySource` is the verification-
// time read-back; a drift there downgrades to model-false-positive instead of a stale finding.
export {
  extractFsm,
  replayCounterexample,
  verifyExtractedFsm,
  verifySourceFsm,
} from './formal/fsm-extract.js';
export type {
  ExtractedFsm,
  GroundedHop,
  GroundedViolation,
  ReplayOutcome,
  SourceAnchor,
  SourceFsmVerdict,
  VerifySourceInput,
} from './formal/fsm-extract.js';

// R-206: the second extraction class — a Java enum/switch reducer read into the same language-
// neutral oracle the TypeScript reader uses. Only the reader differs; replay and trust do not.
export {
  extractJavaFsm,
  replayJavaCounterexample,
  verifyJavaSourceFsm,
} from './formal/java-fsm-extract.js';

// R-207: the third extraction class — a Python 3.10+ match/case reducer read into the same language-
// neutral oracle. Its anchors carry an optional `guard` for the separate `case` line; the shared
// replay oracle re-reads both lines, so a drifted label is refused just like a drifted assignment.
export {
  extractPythonFsm,
  replayPythonCounterexample,
  verifyPythonSourceFsm,
} from './formal/python-fsm-extract.js';

// R-208: the fourth extraction class — a Groovy switch reducer with double-quoted string labels on
// a separate line, read into the same language-neutral oracle. It reuses the R-207 `guard` unchanged
// (a second language proving the guard is language-neutral): a drifted case label is refused just
// like a drifted assignment. Only the reader differs; replay and trust do not.
export {
  extractGroovyFsm,
  replayGroovyCounterexample,
  verifyGroovySourceFsm,
} from './formal/groovy-fsm-extract.js';

// R-209: the fifth extraction class — a Kotlin `when` reducer whose branches are ARROW clauses
// (`PayState.IDLE ->`) with no `case` keyword, read into the same language-neutral oracle. A
// third language (after Python, Groovy) reuses the R-207 `guard` unchanged, proving the guard is a
// language-neutral "separate label line" primitive, not tied to the `case …:` spelling. The single
// oracle is untouched; only the reader differs.
export {
  extractKotlinFsm,
  replayKotlinCounterexample,
  verifyKotlinSourceFsm,
} from './formal/kotlin-fsm-extract.js';

// R-210: the sixth extraction class — a Swift `switch` reducer whose labels are dot-prefixed
// lowerCamelCase enum cases (`case .idle:` / `state = .paying`), read into the same language-neutral
// oracle. A fourth language (after Python, Groovy, Kotlin) reuses the R-207 `guard` unchanged, and
// the first with lowercase state names — proving the R-200 oracle never assumed uppercase states.
// The single oracle is untouched; only the reader differs.
export {
  extractSwiftFsm,
  replaySwiftCounterexample,
  verifySwiftSourceFsm,
} from './formal/swift-fsm-extract.js';

// R-211: the seventh extraction class — a JavaScript `switch` reducer with quoted string labels on
// a separate line and a terminating semicolon on the assignment (`case 'idle':` / `state =
// 'paying';`), read into the same language-neutral oracle. A fifth language (after Python, Groovy,
// Kotlin, Swift) reuses the R-207 `guard` unchanged, now proven neutral to quote style (single here,
// double in Groovy); the first reader with a two-line quoted case and a required semicolon. The
// single oracle is untouched; only the reader differs.
export {
  extractJavaScriptFsm,
  replayJavaScriptCounterexample,
  verifyJavaScriptSourceFsm,
} from './formal/javascript-fsm-extract.js';

// R-212: the eighth extraction class — an ArkTS / ArkUI `switch` reducer whose machine variable is
// an `@State`-decorated field of an arbitrary name (`@State currentState: PayState = ...`), inferred
// from the decorator rather than hardcoded as `state`, read into the same language-neutral oracle.
// A sixth language (after Python, Groovy, Kotlin, Swift, JavaScript) reuses the R-207 `guard`
// unchanged, now proven independent of the machine variable's NAME — the field never enters the FSM
// state set — and of the dot placement (qualifier-first here, shorthand-first in Swift). The single
// oracle is untouched; only the reader differs.
export {
  extractArktsFsm,
  replayArktsCounterexample,
  verifyArktsSourceFsm,
} from './formal/arkts-fsm-extract.js';

// R-201: a grounded finding is delivered as SARIF 2.1.0 with a stable fsmTrace/v1 fingerprint,
// so GitHub code scanning and check runs can consume it. Only confirmed findings yield results.
export { fsmTraceV1, toSarifLog } from './formal/sarif.js';
export type {
  SarifLocation,
  SarifLog,
  SarifMeta,
  SarifResult,
  SarifRule,
  SarifRun,
} from './formal/sarif.js';

// R-202: the three §5.2.9 report/test-generation artefacts are rendered from one already-gated
// verdict — a reader-language report, a Mermaid state diagram and a runnable Vitest replay test.
// A suppressed verdict renders no defect in any of the three (anti-fabrication downgrade).
export { toMermaidChart, toReaderReport, toReplayTest } from './formal/report.js';
export type { ReportMeta } from './formal/report.js';

// R-203: one public entry that composes the already-gated verdict into all four §5.2.9
// delivery artefacts from ONE source, so the chart cannot be paired with a drifted IR and a
// suppressed verdict cannot be rendered as a defect in any artefact. No model, no provider.
export { deliverFormalVerdict } from './formal/deliver.js';
export type { FormalDelivery, FormalDeliveryInput, FormalLanguage } from './formal/deliver.js';

// R-215: the fifth surface of the single gated delivery — a self-contained, clickable Web view.
// It consumes an already-gated FormalDelivery and never re-derives a finding; a downgraded verdict
// renders no grounded evidence. No script src, no link href, no fetch, no clock, no model.
export { toFormalWebView } from './formal/web-view.js';
export type { WebViewMeta } from './formal/web-view.js';

// R-216: liveness over the extracted machine — a reachable state with no path to a declared
// terminal is a deadlock trap. Reuses the ONE safety oracle's two engines and replay grounding;
// terminals are caller-declared, never guessed. No model, no provider, no network, no new analysis.
export { verifyLiveness } from './formal/liveness.js';
export type { LivenessInput, LivenessVerdict } from './formal/liveness.js';

// R-205: a grounded formal finding rendered as a GitHub PR check-run annotation (workflow commands
// and Checks API objects); a suppressed finding yields none. No network, no token, no provider.
export {
  toAnnotationWorkflowCommands,
  toCheckRunAnnotations,
  toChecksAnnotationsJson,
} from './formal/annotation.js';
export type { AnnotationLevel, AnnotationMeta, CheckRunAnnotation } from './formal/annotation.js';

// R-277: progressive architecture explorer — one deterministic five-level tree (system -> repository ->
// package -> file -> symbol) compiled from the cross-repository topology, per-scope drill-down views with
// semantic upstream/downstream roles and file evidence, dependency-column layout, and a self-contained SPA.
export {
  ARCHITECTURE_EXPLORER_HTML_BUDGET,
  ARCHITECTURE_LAYOUT_NODE_HEIGHT,
  ARCHITECTURE_LAYOUT_NODE_WIDTH,
  ARCHITECTURE_LEVELS,
  ARCHITECTURE_LEVEL_LABELS,
  ARCHITECTURE_NODE_KINDS,
  ARCHITECTURE_RELATION_LABELS,
  buildArchitectureExplorer,
  decodeArchitecturePayload,
  layoutArchitectureView,
  parseArchitectureTopologyValue,
  renderArchitectureExplorerHtml,
  validateArchitectureExplorer,
  viewArchitecture,
} from './architecture/architecture-explorer.js';
export type {
  ArchitectureBuildOptions,
  ArchitectureEvidence,
  ArchitectureExplorer,
  ArchitectureExplorerPayload,
  ArchitectureIncident,
  ArchitectureIssue,
  ArchitectureIssueCode,
  ArchitectureLayout,
  ArchitectureLayoutNode,
  ArchitectureLayoutOptions,
  ArchitectureLevel,
  ArchitectureNode,
  ArchitectureNodeKind,
  ArchitectureRelation,
  ArchitectureRoleSummary,
  CrossRepoTopologyLike,
  DrillDownEdge,
  DrillDownNode,
  DrillDownView,
  ExpandedArchitecturePayload,
  RenderArchitectureHtmlOptions,
} from './architecture/architecture-explorer.js';

// R-278: architecture evidence locator (G1 full) — every evidence entry carries repo, commit pin, probe line and
// content SHA-256, and a verification pass re-opens the file and refuses any drift. Path escapes are refused.
export {
  EVIDENCE_COMMIT_PATTERN,
  createWorkspaceEvidenceReader,
  locateArchitectureEvidence,
  verifyArchitectureEvidence,
} from './architecture/evidence-locator.js';
export type {
  EvidenceGap,
  EvidenceMismatch,
  EvidenceMismatchReason,
  EvidenceReader,
  LocateEvidenceOptions,
  LocatedEvidenceResult,
  VerifyEvidenceResult,
} from './architecture/evidence-locator.js';

// R-278: architecture drift compiler (G6) — deterministic added/removed/moved nodes and added/removed relations
// between two explorers; moves are paired only when (kind, name, repository) is unique on both sides.
export {
  diffArchitectureExplorers,
  summarizeArchitectureDrift,
} from './architecture/architecture-drift.js';
export type {
  ArchitectureDrift,
  ArchitectureDriftFileClassification,
  ArchitectureDriftFileMove,
  ArchitectureDriftNodeMove,
  ArchitectureDriftNodeRef,
  ArchitectureDriftOptions,
  ArchitectureDriftRelationRef,
} from './architecture/architecture-drift.js';

// R-286: repository file inventory and lifecycle-aware drift — separates files created/deleted/renamed on disk from
// files that stayed on disk and entered or left the relation graph.
export {
  collectWorkspaceFileInventory,
  parseArchitectureFileInventory,
} from './architecture/architecture-lifecycle.js';
export type { ArchitectureFileInventory } from './architecture/architecture-lifecycle.js';

// R-285: paired-commit DriftF1 scoring — resolves drift file facts back to repository|path identities and scores
// them against independent gold facts (tree diff projected onto the modelled file universe).
export {
  fileDriftFacts,
  parseArchitectureRelationDriftGold,
  relationFactKey,
  scoreArchitectureDriftF1,
  scoreArchitectureRelationDriftF1,
} from './architecture/architecture-drift-score.js';
export type {
  ArchitectureDriftF1Reading,
  ArchitectureDriftGold,
  ArchitectureDriftMoveFact,
  ArchitectureDriftOperationScore,
  ArchitectureRelationDriftF1Reading,
  ArchitectureRelationDriftGold,
  ArchitectureRelationFact,
} from './architecture/architecture-drift-score.js';

// R-287: service-level architecture recovery for polyglot microservice workspaces — manifest bindings and source
// literals recover caller → callee service edges with file/line markers.
export {
  SERVICE_GRAPH_MARKER_KINDS,
  recoverServiceGraph,
  summarizeServiceGraph,
} from './architecture/service-graph-recovery.js';
export type {
  ServiceGraphBinding,
  ServiceGraphEdge,
  ServiceGraphMarker,
  ServiceGraphMarkerKind,
  ServiceGraphRecovery,
  ServiceGraphRecoveryOptions,
} from './architecture/service-graph-recovery.js';
// R-333: Spring/JVM service architecture recovery for the EMSE 2025 corpus — one alias index over Maven/Gradle
// modules, compose services and external actors, with Spring marker classes recovering components, connections and
// endpoints deterministically.
export {
  SPRING_RECOVERY_MARKER_KINDS,
  SPRING_RECOVERY_VERSION,
  recoverSpringArchitecture,
} from './architecture/spring-service-recovery.js';
export type {
  SpringRecoveryConnection,
  SpringRecoveryEndpoint,
  SpringRecoveryMarker,
  SpringRecoveryMarkerKind,
  SpringRecoveryOptions,
  SpringServiceComponent,
  SpringServiceRecovery,
} from './architecture/spring-service-recovery.js';

// R-288: ReviewBench contract — fail-closed corpus and golden parsers, submission validation and deterministic
// corpus summaries for the offline evaluation board.
export {
  REVIEWBENCH_PROTOCOL_VERSION,
  ReviewBenchProtocolError,
  assertReviewBenchSubmission,
  compareReviewBenchRejudge,
  composeReviewBenchMessage,
  parseReviewBenchGolden,
  parseReviewBenchOptionalPositiveInt,
  parseReviewBenchTasks,
  parseReviewBenchTasksJson,
  parseReviewBenchTemperature,
  reviewBenchFindingErrors,
  reviewBenchPathErrors,
  reviewBenchPrKey,
  reviewBenchSubmissionErrors,
  reviewBenchSubmissionFromFindings,
  splitUnifiedDiffByFile,
  summarizeReviewBenchGoldens,
  summarizeReviewBenchRepeats,
  summarizeReviewBenchTasks,
} from './review/reviewbench.js';
export type {
  ReviewBenchDiffSection,
  ReviewBenchFinding,
  ReviewBenchFindingInput,
  ReviewBenchGoldenFile,
  ReviewBenchGoldenFinding,
  ReviewBenchGoldenSummary,
  ReviewBenchPrIdentity,
  ReviewBenchRejudgeChange,
  ReviewBenchRejudgeComparison,
  ReviewBenchRepeatAggregate,
  ReviewBenchRepeatJudge,
  ReviewBenchRepeatMetrics,
  ReviewBenchRepeatStatistic,
  ReviewBenchRepeatSummary,
  ReviewBenchScoreSet,
  ReviewBenchScoreTriple,
  ReviewBenchSubmission,
  ReviewBenchTask,
  ReviewBenchTaskSummary,
  ReviewBenchUsage,
} from './review/reviewbench.js';

// R-279: architecture differential oracle (G2) — an independent checkout scanner derives cross-repository edges from
// manifests, module imports, endpoint literals and JSON Schema refs; the comparator against the traced topology
// produces corroborated facts and a deterministic, classified conflict queue. The renderer emits one self-contained
// reconciliation page with no network request.
export {
  ARCHITECTURE_DERIVATION_PARSERS,
  compareArchitectureOracle,
  formatArchitectureDifferentialQueue,
  renderArchitectureDifferentialHtml,
  scanArchitectureSources,
  summarizeArchitectureDifferential,
} from './architecture/architecture-differential.js';
export type {
  ArchitectureDerivationMarker,
  ArchitectureDerivationParser,
  ArchitectureDifferential,
  ArchitectureDifferentialAgreement,
  ArchitectureDifferentialClassification,
  ArchitectureDifferentialQueueEntry,
  ArchitectureSourceScan,
  DerivedArchitectureEdge,
  RenderArchitectureDifferentialOptions,
} from './architecture/architecture-differential.js';

// R-281: architecture recovery against a physical-boundary gold — deterministic file coupling, label-propagation
// communities, MoJoFM and Boundary-F1 with a deterministic bootstrap interval. The gold is directory/package layout,
// an objective controlled baseline rather than a human semantic gold.
export {
  a2aSimilarityFromLabels,
  adjustedRandIndexFromLabels,
  boundaryF1FromLabels,
  buildFileCouplingGraph,
  c2cCoverageFromLabels,
  classifyRecoveryFailuresFromLabels,
  fileIdentity,
  labelsInOrder,
  measureArchitectureRecovery,
  modularityFromLabels,
  mojoFmFromLabels,
  normalizedMutualInformationFromLabels,
  physicalBoundaryPartition,
  recoverCommunities,
  recoverCommunitiesByModularity,
  semanticGoldPartition,
} from './architecture/architecture-recovery.js';
export type {
  ArchitectureGoldCluster,
  ArchitectureGoldDocument,
  ArchitecturePartition,
  ArchitectureRecoveryReading,
  BoundaryReading,
  FileCoupling,
  ModularityOptions,
  RecoveryAlgorithm,
  RecoveryFailureReading,
  RecoveryMetric,
  RecoveryOptions,
} from './architecture/architecture-recovery.js';

// R-282: dual projection of the architecture explorer — LikeC4 sources and Archify JSON IR v1, both deterministic
// pure functions of the model with fail-closed structural validators mirroring the upstream contracts.
export {
  projectArchitectureToArchify,
  projectArchitectureToLikeC4,
  sanitizeLikeC4Identifier,
  validateArchifyArchitecture,
  validateLikeC4Projection,
} from './architecture/architecture-projection.js';
export type {
  ArchitectureProjectionFormat,
  ArchitectureProjectionIssue,
  ArchifyArchitectureDiagram,
  ArchifyBoundary,
  ArchifyComponent,
  ArchifyComponentType,
  ArchifyConnection,
  ArchifyProjectionOptions,
  ArchifySourceReference,
  LikeC4FileName,
  LikeC4Projection,
} from './architecture/architecture-projection.js';

// R-283: the browser viewport contract for the architecture explorer — viewport matrix, pure observation
// evaluation and the pass/skip/fail gate record (a missing browser is skipped and never a pass).
export {
  ARCHITECTURE_VIEWPORTS,
  browserGateComparable,
  evaluateViewportObservation,
  summarizeBrowserGate,
} from './architecture/architecture-viewport.js';
export type {
  ArchitectureBrowserGateRecord,
  ArchitectureViewport,
  ArchitectureViewportIssue,
  ArchitectureViewportIssueCode,
  ArchitectureViewportObservation,
  SummarizeBrowserGateInput,
} from './architecture/architecture-viewport.js';

// R-315: the published host adapter contract (issue #101) — reviewPullRequest, localizeFault, indexRepository and
// describe with a versioned schema, stable build detection codes and an always-present `degraded` flag.
export {
  HOST_BATCH_ERROR_CODES,
  HOST_CONTRACT_VERSION,
  HOST_DETECTION_CODES,
  HOST_DETECTION_REASONS,
  HOST_ENGINE_UPSTREAM,
  HOST_REFERENCE_UPSTREAM,
  HOST_REQUIRED_PACKAGES,
  HOST_CONTRACT_SCHEMA,
  HostContractError,
  MAX_LOCALIZE_FILES,
  VOLATILE_FIELDS,
  analyzeBatch,
  createCodeAnalyzerProvider,
  createReferenceProvider,
  describeHost,
  detectHostInstallation,
  digestOf,
  hostDecisionOf,
  resolveHostRoot,
  stableJson,
  validateHostContract,
} from './host-contract/index.js';
export type {
  CanonicalOptions,
  CodeAnalyzerProviderOptions,
  HostBatchFailure,
  HostBatchKind,
  HostBatchOptions,
  HostBatchOutcome,
  HostBatchTask,
  HostContractTarget,
  HostContractValidation,
  HostDecision,
  HostDescribeResult,
  HostDetectOptions,
  HostDetection,
  HostDetectionCode,
  HostDetectionResult,
  HostIndexEdge,
  HostIndexFile,
  HostIndexImport,
  HostIndexRequest,
  HostIndexResult,
  HostIndexSymbol,
  HostInputErrorCode,
  HostLocalizeRequest,
  HostLocalizeResult,
  HostMergeRecommendation,
  HostPackageName,
  HostProvider,
  HostProviderName,
  HostReviewComment,
  HostReviewRequest,
  HostReviewResult,
  HostSeverity,
  HostSourceFile,
  ReferenceFixtures,
  ReferenceValue,
} from './host-contract/index.js';

// Teaching & drawing — deterministic tour planner, line-anchored lessons, concept cards, the facts-to-prose
// verifier, and the diagram compiler / layout / motion plan / SVG renderer.
export {
  PERSONA_PLANS,
  TEACHING_LABELS,
  TRAVERSAL_RELATIONS,
  formatStep,
  graphVersion,
  learnGraphFromKnowledgeGraph,
  planTour,
} from './learn/tour.js';
export type { LearnGraph, LearnGraphEdge, LearnGraphNode, PlanTourOptions } from './learn/tour.js';

export {
  MAX_LESSON_SECTIONS,
  MIN_LESSON_SECTIONS,
  buildFileLesson,
  hashContent,
  isLessonStale,
  resolveFileLesson,
  withTourOrder,
} from './learn/lesson.js';
export type { LessonFile, LessonSymbol, ResolvedLesson } from './learn/lesson.js';

export {
  AUTHORED_CONCEPT_LANGUAGES,
  GENERATED_CONCEPT_LANGUAGES,
  cardsForRepository,
  cardsFromFile,
  conceptTemplatesFor,
  lineAtIndex,
} from './learn/concepts.js';
export type { ConceptFile, ConceptTemplate } from './learn/concepts.js';

export { GLOSSARY_LIMIT, projectGlossary } from './learn/glossary.js';
export type { GlossaryEntry } from './learn/glossary.js';

export {
  CAPABILITY_VERBS,
  MAX_CLAIM_SENTENCES,
  MAX_CLAIM_WORDS,
  buildFactPack,
  renderTemplate,
  verifyProseClaims,
} from './learn/prose.js';
export type {
  DroppedClaim,
  DropReason,
  FactPack,
  FactPackInput,
  ProseClaimInput,
  ProseFact,
  ProseResult,
  VerifiedClaim,
} from './learn/prose.js';

export { relativizePath } from './learn/paths.js';
export { tourDiagram, tourDiagramSpec } from './learn/diagram.js';
export type { TourDiagram } from './learn/diagram.js';

export {
  DIAGRAM_BUDGET,
  DIAGRAM_COLLAPSE_EDGES,
  DIAGRAM_COLLAPSE_NODES,
  MAX_DIAGRAM_STEPS,
  applyBudget,
  compileDiagram,
  deriveSteps,
  edgeId,
} from './diagram/spec.js';
export type {
  BudgetResult,
  DiagramEdge,
  DiagramEvidence,
  DiagramInput,
  DiagramNode,
  DiagramSpec,
  DiagramStep,
  DiagramType,
  MotionPreset,
} from './diagram/spec.js';

export {
  LAYOUT_COLUMN_GAP,
  LAYOUT_ROW_GAP,
  LAYOUT_SWEEP_PASSES,
  assignLayers,
  countCrossings,
  layoutDiagram,
} from './diagram/layout.js';
export type { LayoutEdge, LayoutNode, LayoutPosition, LayoutResult } from './diagram/layout.js';

export {
  MAX_MOTION_STEPS,
  MOTION_ENTER_MS,
  MOTION_KEYFRAMES,
  MOTION_MAX_DRAW_MS,
  MOTION_MAX_STAGGER_MS,
  MOTION_SETTLE_CEILING_MS,
  MOTION_STAGGER_BASE_MS,
  motionPlan,
  motionStylesheet,
  reducedMotionStylesheet,
} from './diagram/motion.js';
export type { MotionPlan } from './diagram/motion.js';

export {
  NODE_HEIGHT,
  NODE_WIDTH,
  SVG_PADDING,
  TEXT_PAIRS,
  THEMES,
  contrastRatio,
  escapeXml,
  relativeLuminance,
  renderDiagramSvg,
} from './diagram/svg.js';
export type { RenderOptions, ThemeName, ThemeTokens } from './diagram/svg.js';

export {
  VIEWER_ACTIONS,
  VIEWER_KEYS,
  VIEWER_KEY_HELP,
  VIEWER_SCRIPT_BUDGET,
  elementSteps,
  embedJson,
  renderDiagramViewer,
  viewerControlsHtml,
  viewerData,
  viewerKinds,
  viewerScript,
  viewerSideHtml,
  viewerStylesheet,
} from './diagram/viewer.js';
export type {
  ViewerData,
  ViewerEdge,
  ViewerEvidence,
  ViewerNode,
  ViewerOptions,
} from './diagram/viewer.js';

export {
  PANORAMA_CAMERA_EASE,
  PANORAMA_CAMERA_MS,
  PANORAMA_DWELL_MS,
  PANORAMA_ELEMENT_BUDGET,
  PANORAMA_NODE_BUDGET,
  PANORAMA_ROW_LIMIT,
  PANORAMA_SCRIPT_BUDGET,
  PANORAMA_STAGE_COUNT,
  PANORAMA_STAGE_LABELS,
  buildPanorama,
  panoramaScript,
  panoramaStylesheet,
  renderDiagramPanorama,
} from './diagram/panorama.js';
export type {
  PanoramaCamera,
  PanoramaData,
  PanoramaEdge,
  PanoramaNode,
  PanoramaOptions,
  PanoramaStage,
} from './diagram/panorama.js';

// R-395: the explorer's scope view compiled into the same `DiagramSpec` the viewer and panorama consume, so the
// walkthrough is one model and three presentations instead of three copies of the truth.
export { architectureDiagram } from './diagram/architecture.js';
export type { ArchitectureDiagram, ArchitectureDiagramOptions } from './diagram/architecture.js';
