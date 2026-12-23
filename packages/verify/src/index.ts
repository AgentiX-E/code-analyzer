// @code-analyzer/verify — Verification Obligation Runtime: obligation bus, capability registry,
// evidence gates, cache/provision/maintenance helpers and projection-only visual surfaces.
//
// The package is intentionally separate from `@code-analyzer/intelligence`: the formal decision
// engine stays untouched, and this layer decides what may be claimed about it.

export {
  assumptionsFromSource,
  AssumptionsRegister,
  type AssumptionDecl,
  type RegisteredAssumption,
} from './vir/assumptions.js';
export {
  buildCapabilityCards,
  capabilityCard,
  capabilityCoverage,
  CapabilityRegistry,
  CHECKED_LANGUAGES,
  FORMAT_LANGUAGES,
  type CapabilityCard,
  type CapabilityInput,
  type TrustClass,
} from './vir/capability.js';
export {
  makeObligation,
  obligationId,
  type MakeObligationInput,
  type ObligationProperty,
  type ObligationSubject,
  type PropertyKind,
  type SourceRef,
  type VerificationObligation,
} from './vir/obligation.js';
export {
  discoverInvariantCandidates,
  resolveCandidates,
  type CandidateDecision,
  type DiscoverInput,
  type InvariantCandidate,
  type ResolvedCandidates,
} from './vir/spec-discovery.js';
export {
  BackendRegistry,
  verifyWithRegistry,
  type BackendDescriptor,
  type BackendKind,
  type BackendRegistration,
  type RegisteredRoute,
} from './vir/registry.js';
export {
  DEFAULT_TOOL_NAME,
  DEFAULT_TOOL_VERSION,
  type AdapterResult,
  type BackendAdapter,
  type VerificationContext,
} from './backends/contract.js';
export {
  createInRepoFormalAdapter,
  FORMAL_LANGUAGES,
  IN_REPO_FORMAL_DIGEST,
  IN_REPO_FORMAL_ID,
  mapFormalDelivery,
  runInRepoFormal,
} from './backends/in-repo-formal.js';
export {
  createProcessBackendAdapter,
  parseProcessResponse,
  PROCESS_PROTOCOL,
  processBackendDigest,
  type ProcessBackendConfig,
} from './backends/process.js';
export {
  CBMC_BACKEND_PROTOCOL,
  CBMC_DEFAULT_MAX_STATES,
  CBMC_DEFAULT_TIMEOUT_MS,
  CBMC_FAILURE_MARKER,
  CBMC_LANGUAGES,
  CBMC_SUCCESS_MARKER,
  cbmcFsmDigest,
  createCbmcFsmAdapter,
  extractFsmForLanguage,
  interpretCbmcRun,
  translateFsmToC,
  type CbmcFsmConfig,
  type CbmcHarness,
  type CbmcProcessRun,
} from './backends/cbmc.js';
export { trustGate, type TrustGateInput, type TrustGateVerdict } from './evidence/trust-gate.js';
export { VerdictLedger, type LedgerRow, type LedgerStatus } from './evidence/ledger.js';
export {
  fourLabel,
  fourLabelReport,
  type FourLabel,
  type FourLabelReport,
  type SoundnessOptions,
} from './evidence/four-label.js';
export { claimGate } from './evidence/claim-gate.js';
export {
  clusterPurity,
  METRIC_DECIMALS,
  mrr,
  ndcgAtK,
  pairwiseMetrics,
  precisionAtK,
  recallAtK,
  roundMetric,
  type PairwiseMetrics,
} from './evidence/metrics.js';
export {
  buildEvidenceReport,
  canonicalJson,
  digestOf,
  EVIDENCE_SCHEMA,
  evaluateThresholds,
  parseProbeSet,
  PROBE_SCHEMA,
  probeSetProblems,
  type EvidenceGroup,
  type EvidenceInput,
  type EvidenceReport,
  type ProbeCase,
  type ProbeDecision,
  type ProbeSet,
  type ThresholdDecision,
  type ThresholdReport,
  type ThresholdRule,
  type ThresholdTable,
} from './evidence/probes.js';
export {
  decisionTrace,
  runDecisionMatrix,
  traceLogJson,
  type DecisionCase,
  type DecisionGate,
  type DecisionInput,
  type DecisionMatrixResult,
  type DecisionMismatch,
  type DecisionTrace,
  type GateOutcome,
} from './evidence/decision-trace.js';
export {
  buildReceipt,
  verifyReceipt,
  type ReceiptInput,
  type VerificationReceipt,
} from './evidence/receipt.js';
export { cacheHit, cacheKey } from './cache/incremental.js';
export {
  EMPTY_VERIFY_CACHE,
  formatVerifyCache,
  lookupCached,
  parseVerifyCache,
  storeCached,
  VERIFY_CACHE_SCHEMA,
  type VerifyCache,
  type VerifyCacheEntry,
} from './cache/verdict-cache.js';
export { withinBudget } from './cache/budget.js';
export { verifyChecksums, type ProvisionReport } from './provision/checksums.js';
export {
  BACKEND_MANIFEST_SCHEMA,
  parseBackendManifest,
  registerPinnedBackends,
  verifyBackendManifest,
  type BackendManifest,
  type BackendManifestEntry,
  type PinnedRefusal,
  type PinnedRegistration,
} from './provision/manifest.js';
export {
  BACKEND_RELEASE_SCHEMA,
  backendReleasePins,
  parseBackendRelease,
  registerBackendRelease,
  verifyBackendRelease,
  type BackendRelease,
  type BackendReleaseAdapter,
  type BackendReleaseAsset,
  type BackendReleaseExecutable,
  type BackendReleaseRoute,
  type RegisterReleaseOptions,
  type ReleasePresence,
} from './provision/release.js';
export {
  maintain,
  nextSyncMarker,
  type MaintainStatus,
  type MaintainVerdict,
  type SourceAnchorLike,
} from './maintain/scan.js';
export {
  countEdges,
  applyView,
  type ViewOptions,
  type ViewResult,
  type ViewableVerdict,
  type ViewViolation,
} from './view/apply-view.js';
export {
  fromProjectedGraph,
  parseStateChart,
  type ParsedStateChart,
  type ParsedTransition,
  type ProjectedEdge,
  type ProjectedGraph,
  type ProjectionTrust,
} from './view/projected-graph.js';
export { fromChart } from './view/from-chart.js';
export { applyTheme, type ThemeName } from './view/theme.js';
export { against, type AgainstReport, type SarifShape, type SpecSnapshot } from './view/against.js';
export { fixed, type FixedInput, type FixedReport } from './view/fixed.js';
export { renderVerifyDashboard, type VerifyDashboardInput } from './view/dashboard.js';
