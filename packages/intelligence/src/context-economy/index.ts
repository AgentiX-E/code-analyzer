// @code-analyzer/intelligence — the context-economy layer
export {
  PROJECTION_VERSION,
  admitCheckpoint,
  admitRuleProposal,
  approximateTokens,
  copiedSpansMatch,
  projectContext,
  recallOf,
  utf8Bytes,
} from './projection.js';
export type {
  Compression,
  Compressor,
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
} from './projection.js';
export { CONTEXT_ECONOMY_INVARIANTS } from './invariants.js';
export { diffContextCompressor } from './diff-context.js';
export type { ContextEconomyInvariant } from './invariants.js';
