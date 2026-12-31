// @code-analyzer/core — Telemetry
//
// A vendor-neutral telemetry port: the library owns the vocabulary, the host owns the SDK, the exporter and
// the pipeline. Zero runtime dependencies; off by default; a telemetry failure never surfaces as a product
// error.

export {
  ATTRIBUTE_KEY_PATTERN,
  CONTENT_ATTRIBUTE_KEYS,
  CONTENT_TRUNCATION_MARKER,
  FORBIDDEN_METRIC_KEYS,
  MAX_CONTENT_LENGTH,
  MAX_METRIC_ATTRIBUTES,
  MAX_METRIC_VALUE_LENGTH,
  MAX_SPAN_ATTRIBUTES,
  MAX_SPAN_VALUE_LENGTH,
  RESERVED_ATTRIBUTE_PREFIXES,
  isAttributeKey,
  isReservedAttributeKey,
  qualifyMetricName,
} from './attributes.js';

export { NOOP_SPAN, NOOP_TELEMETRY, NoopTelemetry } from './noop.js';
export {
  RECORDED_RING_DEFAULTS,
  RecordingTelemetry,
  type RecordedEvictions,
  type RecordingTelemetryOptions,
  type TelemetrySnapshot,
} from './recording.js';
export { createTelemetry, type CreateTelemetryOptions } from './factory.js';
export {
  PROMETHEUS_MAX_SERIES_PER_FAMILY,
  PrometheusTelemetrySink,
  prometheusLabelKey,
  prometheusLabelValue,
  prometheusMetricName,
  type PrometheusTelemetrySinkOptions,
} from './prometheus.js';
export {
  createOtelTelemetry,
  type OtelCounterLike,
  type OtelHistogramLike,
  type OtelLoggerLike,
  type OtelMeterLike,
  type OtelObservableGaugeLike,
  type OtelObservableResultLike,
  type OtelSpanContextLike,
  type OtelSpanLike,
  type OtelTelemetryBridge,
  type OtelTelemetryOptions,
  type OtelTracerLike,
} from './otel.js';
export { telemetryConfigFromEnv, type TelemetryEnvironment } from './env.js';
export { EVENT_NAMES, METRIC_NAMES, SPAN_NAMES } from './semconv.js';
export { signalFlagsFor, isTelemetryMode, createDiagnostics } from './types.js';
export type {
  DiagnosticsState,
  MetricPoint,
  RecordedEvent,
  RecordedSpan,
  RecordedSpanEvent,
  SignalFlags,
  SpanKind,
  Telemetry,
  TelemetryAttributes,
  TelemetryAttributeValue,
  TelemetryConfig,
  TelemetryDiagnostics,
  TelemetryEventLevel,
  TelemetryMode,
  TelemetrySink,
  TelemetrySpan,
  TelemetrySpanOptions,
  TelemetryStatus,
  TelemetryValidationOutcome,
  ValidationRecord,
} from './types.js';
