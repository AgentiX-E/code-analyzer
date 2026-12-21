// @code-analyzer/server — Package Entry
// HTTP REST API + SSE MCP server for remote code analysis.

export { createServer } from './http-server.js';
export type { ServerOptions, ServerInstance } from './http-server.js';
export { resolveConfig, DEFAULT_CONFIG } from './server-config.js';
export type {
  ServerConfig,
  CorsConfig,
  AuthConfig,
  AuthIdentity,
  AuthPrincipal,
  LoggingConfig,
  ServerMetadata,
} from './server-config.js';
export { registerAuth, resolveAuthPrincipal, principalForKey } from './middleware/auth.js';
export type { ErrorResponse } from './middleware/error-handler.js';
export { registerRateLimit } from './middleware/rate-limit.js';
export type { RateLimitConfig } from './middleware/rate-limit.js';
export { registerWebhookRoutes, verifySignature } from './routes/webhook.js';
export type { WebhookHandler, WebhookConfig } from './routes/webhook.js';
export { registerGraphRoutes } from './routes/graph.js';
export {
  registerMtls,
  computeCertFingerprint,
  isMtlsAuthenticated,
  getClientFingerprint,
} from './middleware/mtls.js';
export type { MtlsConfig } from './middleware/mtls.js';
export {
  createGraphQLServer,
  mountGraphQLOnFastify,
  createGraphQLContext,
} from './graphql/index.js';
export type { GraphQLContext, GraphQLServerOptions } from './graphql/index.js';

export { HitlHub, statusForHitlCode } from './hitl/hub.js';
export type { HitlDecisionListener, HitlHubOptions } from './hitl/hub.js';
export { HitlReviewHook, unifiedDiff, MAX_LCS_CELLS } from './hitl/review.js';
export type {
  HitlExternalAnnotationInput,
  HitlMigrationOutcome,
  HitlRegenerationRequest,
  HitlRelocation,
  HitlReviewOpenInput,
} from './hitl/review.js';
export { HitlService } from './hitl/service.js';
export type {
  HitlServiceOptions,
  OpenHitlReviewTaskInput,
  OpenHitlReviewTaskResult,
} from './hitl/service.js';
export { HitlPolicy, HITL_ACTION_PERMISSIONS } from './hitl/policy.js';
export type { HitlAction } from './hitl/policy.js';
export { createAuthProxy, AUTH_PROXY_HEADER } from './proxy/auth-proxy.js';
export type { AuthProxy, AuthProxyOptions } from './proxy/auth-proxy.js';
export { registerHitlRoutes } from './routes/hitl.js';
export { HITL_ERRORS, HITL_KINDS, HitlError } from './hitl/types.js';
export type {
  HitlAnnotation,
  HitlAnswer,
  HitlAnswerBody,
  HitlAnswerResult,
  HitlApproval,
  HitlAssignment,
  HitlChangeSet,
  HitlDecisionSchema,
  HitlErrorCode,
  HitlEvent,
  HitlKind,
  HitlReviewDecision,
  HitlReviewFileInput,
  HitlReviewRecord,
  HitlReviewSnapshotFile,
  HitlStatus,
  HitlTask,
  HitlTaskOpenInput,
  StoredHitlAnnotation,
} from './hitl/types.js';
