// @code-analyzer/intelligence — the published host boundary
//
// A host imports only this entry point: the versioned shapes, the availability handshake, the deterministic decision
// mapping, the real engine provider, the fixture-driven reference provider and the schema validator.

export {
  HOST_BATCH_ERROR_CODES,
  HOST_CONTRACT_VERSION,
  HOST_DETECTION_CODES,
  HOST_DETECTION_REASONS,
  HOST_ENGINE_UPSTREAM,
  HOST_REFERENCE_UPSTREAM,
  HOST_REQUIRED_PACKAGES,
  HostContractError,
  VOLATILE_FIELDS,
  analyzeBatch,
  describeHost,
  digestOf,
  detectHostInstallation,
  hostDecisionOf,
  resolveHostRoot,
  stableJson,
} from './contract.js';
export type {
  CanonicalOptions,
  HostBatchFailure,
  HostBatchKind,
  HostBatchOptions,
  HostBatchOutcome,
  HostBatchTask,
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
} from './contract.js';
export {
  MAX_LOCALIZE_FILES,
  createCodeAnalyzerProvider,
  createReferenceProvider,
} from './provider.js';
export type { CodeAnalyzerProviderOptions, ReferenceFixtures, ReferenceValue } from './provider.js';
export { HOST_CONTRACT_SCHEMA, validateHostContract } from './schema.js';
export type { HostContractTarget, HostContractValidation } from './schema.js';
