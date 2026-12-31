// @code-analyzer/core — Public API
// Foundation layer: config, logging, errors, i18n, metrics, lifecycle

// Configuration
export type { CodeAnalyzerConfig } from '@code-analyzer/shared';
export {
  getDefaultConfig,
  loadConfig,
  loadConfigWithDiagnostics,
  deepMerge,
  validateConfig,
  canonicalProjectConfigPath,
  legacyProjectConfigPath,
  globalConfigPath,
} from './config/index.js';
export type {
  ConfigLayer,
  ConfigLayerName,
  IgnoredSetting,
  LoadConfigOptions,
  LoadedConfig,
  ValidationError,
} from './config/index.js';

// Logging
export {
  createLogger,
  createNoopLogger,
  LoggerImpl,
  formatJson,
  formatPretty,
  createLevelFilter,
} from './logging/index.js';
export type {
  Logger,
  LoggerOptions,
  LogTransport,
  LogLevel,
  LogEntry,
  LogFilter,
} from './logging/index.js';

// Errors
export {
  CodeAnalyzerError,
  ConfigError,
  IOError,
  ParseError,
  UnsupportedLanguageError,
  ResolutionError,
  GraphIntegrityError,
  EmbeddingError,
  LLMProviderError,
  MCPProtocolError,
  RateLimitError,
  TimeoutError,
} from './errors/index.js';

// Timeouts
// **The bound and the code that names it travel together.** A host bounds a call with `withTimeout` and receives a
// `TimeoutError` (`CA_TIMEOUT_ERROR`) when the budget runs out, so the class that reports the failure and the helper
// that raises it are exported from the same place.
export { withTimeout } from './utils/with-timeout.js';

// Internationalization
export {
  DEFAULT_MESSAGES,
  DefaultTranslator,
  getTranslator,
  setTranslator,
  resetTranslator,
} from './i18n/index.js';
export type { Translator } from './i18n/index.js';

// Metrics
export { DefaultMetricsCollector, NoopMetricsCollector, createMetrics } from './metrics/index.js';
export type { MetricsCollector } from './metrics/index.js';

// Telemetry
export {
  ATTRIBUTE_KEY_PATTERN,
  CONTENT_ATTRIBUTE_KEYS,
  CONTENT_TRUNCATION_MARKER,
  EVENT_NAMES,
  FORBIDDEN_METRIC_KEYS,
  MAX_CONTENT_LENGTH,
  MAX_METRIC_ATTRIBUTES,
  MAX_METRIC_VALUE_LENGTH,
  MAX_SPAN_ATTRIBUTES,
  MAX_SPAN_VALUE_LENGTH,
  METRIC_NAMES,
  NOOP_SPAN,
  NOOP_TELEMETRY,
  NoopTelemetry,
  RECORDED_RING_DEFAULTS,
  RESERVED_ATTRIBUTE_PREFIXES,
  RecordingTelemetry,
  SPAN_NAMES,
  createDiagnostics,
  createOtelTelemetry,
  createTelemetry,
  isAttributeKey,
  isReservedAttributeKey,
  isTelemetryMode,
  PROMETHEUS_MAX_SERIES_PER_FAMILY,
  PrometheusTelemetrySink,
  prometheusLabelKey,
  prometheusLabelValue,
  prometheusMetricName,
  qualifyMetricName,
  signalFlagsFor,
  telemetryConfigFromEnv,
} from './telemetry/index.js';
export type {
  CreateTelemetryOptions,
  DiagnosticsState,
  MetricPoint,
  OtelCounterLike,
  OtelHistogramLike,
  OtelLoggerLike,
  OtelMeterLike,
  OtelObservableGaugeLike,
  OtelObservableResultLike,
  OtelSpanContextLike,
  OtelSpanLike,
  OtelTelemetryBridge,
  OtelTelemetryOptions,
  OtelTracerLike,
  PrometheusTelemetrySinkOptions,
  RecordedEvictions,
  RecordedEvent,
  RecordedSpan,
  RecordedSpanEvent,
  RecordingTelemetryOptions,
  SignalFlags,
  SpanKind,
  Telemetry,
  TelemetryAttributes,
  TelemetryAttributeValue,
  TelemetryConfig,
  TelemetryDiagnostics,
  TelemetryEnvironment,
  TelemetryEventLevel,
  TelemetryMode,
  TelemetrySink,
  TelemetrySnapshot,
  TelemetrySpan,
  TelemetrySpanOptions,
  TelemetryStatus,
  TelemetryValidationOutcome,
  ValidationRecord,
} from './telemetry/index.js';

// Host context & feedback ports
export {
  CONFORMANCE_PROBE_PREFIX,
  DEFAULT_CONFORMANCE_TIMEOUT_MS,
  DEFAULT_HOST_CONTEXT_BUDGET_CHARS,
  DEFAULT_HOST_CONTEXT_TIMEOUT_MS,
  EMPTY_CONTEXT,
  NOOP_CONTEXT_PROVIDER,
  NOOP_EXPERIENCE,
  NOOP_FEEDBACK_SINK,
  checkContextProvider,
  checkFeedbackSink,
  renderHostContextBlock,
  resolveHostContext,
} from './context/index.js';
export type {
  ConformanceCheck,
  ConformanceOptions,
  ConformanceReport,
  ContextProvider,
  ContextRequest,
  ContextResult,
  ExperiencePort,
  FeedbackEvent,
  FeedbackKind,
  FeedbackSink,
  HostContextBlock,
  HostContextOutcome,
  HostContextReceipt,
  ResolvedHostContext,
  ResolveHostContextOptions,
} from './context/index.js';

// Lifecycle
export { LifecycleManager } from './lifecycle/index.js';
export type {
  Component,
  HealthStatus,
  HealthCheckResult,
  ComponentDescriptor,
  LifecycleOptions,
} from './lifecycle/index.js';

// Operations (Health Check, Graceful Shutdown, Resilience)
// NOTE: HealthStatus from operations (interface) overrides lifecycle's (string type).
// Use operations' HealthStatus for health check reports.
export { HealthCheckRegistry } from './operations/health-check.js';
export type {
  HealthStatus as HealthReport,
  HealthCheckResult as HealthCheckItem,
  HealthCheck,
  HealthCheckRegistryOptions,
} from './operations/health-check.js';
export { GracefulShutdown } from './operations/graceful-shutdown.js';
export type {
  ShutdownSignal,
  ShutdownHandler,
  ShutdownResult,
  GracefulShutdownOptions,
} from './operations/graceful-shutdown.js';
export { RetryPolicy, DeadLetterQueue } from './operations/resilience.js';
export type {
  RetryConfig,
  DeadLetterEntry,
  DeadLetterQueueOptions,
  RetryResult,
} from './operations/resilience.js';

// AI Agent Auto-Detection
export {
  detectAllAgents,
  detectAgentById,
  getSupportedAgents,
  getAgentMetadata,
  getAgentRegistry,
} from './agents/detector.js';
export { getMcpTemplate, getAgentSetupGuide, getQuickSetup } from './agents/templates.js';
export type {
  AgentId,
  AgentMetadata,
  AgentDetection,
  AgentDetectionResult,
  DetectionSignal,
  DetectionConfidence,
  McpConfigTemplate,
} from './agents/types.js';

// Plugins
export type {
  CodeAnalyzerPlugin,
  PluginRule,
  PluginRuleResult,
  PluginLens,
  PluginLensFinding,
  PluginStandard,
  PluginMCPTool,
} from './plugins/index.js';
export {
  PluginLoader,
  PluginRegistry,
  getPluginRegistry,
  resetPluginRegistry,
} from './plugins/index.js';

// Security
export { RBACEngine } from './security/rbac.js';
export type { Permission, Role, RoleName, RoleDefinition, UserIdentity } from './security/rbac.js';
export {
  IntegrityVerifier,
  scanForSecrets,
  isRestrictedLicense,
  SECRET_PATTERNS,
} from './security/supply-chain-integrity.js';
export type {
  IntegrityManifest,
  AuditResult,
  SecurityViolation,
  DependencyIntegrity,
} from './security/supply-chain-integrity.js';

// Community detection
export { leiden } from './community/leiden.js';
export type {
  LeidenCommunityResult,
  LeidenInput,
  LeidenConfig,
  LeidenGraphSource,
} from './community/leiden.js';
export { mulberry32, shuffleWith, DEFAULT_SEED } from './community/rng.js';
