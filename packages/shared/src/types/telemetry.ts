// @code-analyzer/shared — Telemetry Port Types
//
// **The vocabulary lives here, the implementations live in `@code-analyzer/core`.** The port is named by
// `PipelineContext` (this package) and by the core plugin API, so the types sit in the layer every package
// already depends on and the implementations are re-exported from `@code-analyzer/core`. A host imports the
// port from `@code-analyzer/core`; nothing in this file has a runtime dependency, an OpenTelemetry import,
// or a socket.

/** The only value types an attribute may carry. Arrays and objects are deliberately absent. */
export type TelemetryAttributeValue = string | number | boolean;

/** A validated attribute bag. */
export type TelemetryAttributes = Readonly<Record<string, TelemetryAttributeValue>>;

/** Span kinds, mirroring OpenTelemetry's five. */
export type SpanKind = 'internal' | 'client' | 'server' | 'producer' | 'consumer';

/** Log/event severity vocabulary. */
export type TelemetryEventLevel = 'debug' | 'info' | 'warn' | 'error';

/** Outcome of one validator run (see `ValidationRecord`). */
export type TelemetryValidationOutcome = 'accepted' | 'rejected' | 'repaired';

/** Span status, mirroring OpenTelemetry's `OK` / `ERROR`; an unset status is the absence of a call. */
export type TelemetryStatus = 'ok' | 'error';

/**
 * Which signal families a telemetry instance emits.
 *
 * - `off` — the no-op singleton; nothing is recorded.
 * - `metrics` / `traces` / `logs` — one family only.
 * - `all` — every family that the configured backend supports.
 */
export type TelemetryMode = 'off' | 'metrics' | 'traces' | 'logs' | 'all';

/** Options accepted by `Telemetry.startSpan`. */
export interface TelemetrySpanOptions {
  /** Defaults to `internal`. */
  kind?: SpanKind;
  /** Initial attributes; merged under the port's host dimensions. */
  attributes?: TelemetryAttributes;
  /**
   * W3C `traceparent` of an incoming parent span (`00-<32 hex>-<16 hex>-<2 hex>`). Used at server/HTTP
   * boundaries so code-analyzer spans join the host's trace; ignored when malformed.
   */
  parent?: string;
}

/** One in-flight span. Every method is safe to call after `end()` and never throws. */
export interface TelemetrySpan {
  readonly traceId: string;
  readonly spanId: string;
  setAttribute(key: string, value: TelemetryAttributeValue): void;
  setAttributes(attributes: TelemetryAttributes): void;
  addEvent(name: string, attributes?: TelemetryAttributes): void;
  recordError(error: unknown): void;
  setStatus(status: TelemetryStatus, message?: string): void;
  end(): void;
}

/**
 * A validator outcome — the one call that produces the validation-failure counter.
 *
 * A malformed model answer and a legitimately empty one used to be indistinguishable; every parse/validation
 * rejection is recorded here with a bounded feature/stage/validator/reason vocabulary.
 */
export interface ValidationRecord {
  /** `review.lane`, `review.adjudicate`, `review.falsifier`, `review.remarks`, `qa.ask`, … */
  feature: string;
  /** `parse`, `shape`, `field`, `quote`, `schema`. */
  stage: string;
  /** `json`, `finding-fields`, `path-in-diff`, `line-in-hunk`, `quote-grounded`, `host-schema`. */
  validator: string;
  outcome: TelemetryValidationOutcome;
  /** `invalid-json`, `missing-path`, `unknown-path`, `invalid-line`, `beyond-diff`, … */
  reason?: string;
  /** Defaults to 1. */
  count?: number;
}

/** Counters that describe the telemetry layer's own discarded work. */
export interface TelemetryDiagnostics {
  /** Attributes dropped for an invalid key, a reserved prefix, a forbidden metric key or the cap. */
  droppedAttributes: number;
  /** String values trimmed to the layer's maximum length. */
  truncatedValues: number;
  /** Metric points or events discarded (non-finite value, disabled signal, or no sink). */
  droppedPoints: number;
  /** Exceptions thrown by the host's backend, caught at the port edge. */
  sinkErrors: number;
}

/**
 * The single object every product call site receives. The `NoopTelemetry` singleton answers every call
 * without allocating; with no telemetry configured, `enabled` is `false`.
 */
export interface Telemetry {
  readonly enabled: boolean;
  /** Resolved host dimensions after validation, read-only, for diagnostics. */
  readonly attributes: TelemetryAttributes;
  /**
   * Whether this instance is allowed to carry prompt/completion content. False unless the host turned it on;
   * call sites use it to decide whether building a `gen_ai.*.messages` attribute is worth anything.
   */
  readonly capturesContent?: boolean;
  startSpan(name: string, options?: TelemetrySpanOptions): TelemetrySpan;
  counter(name: string, value: number, attributes?: TelemetryAttributes, unit?: string): void;
  histogram(name: string, value: number, attributes?: TelemetryAttributes, unit?: string): void;
  gauge(name: string, value: number, attributes?: TelemetryAttributes, unit?: string): void;
  /** Structured log/event correlated to the active span when the backend has one. */
  event(name: string, attributes?: TelemetryAttributes, level?: TelemetryEventLevel): void;
  /** Record a validator outcome; `rejected` increments `code_analyzer.llm.validation.failures`. */
  validation(record: ValidationRecord): void;
  /** Run/project-scoped child: merged attributes, same backend. */
  child(attributes: TelemetryAttributes): Telemetry;
  flush(): Promise<void>;
  /** Optional (implemented by every shipped implementation): layer self-diagnostics. */
  diagnostics?(): TelemetryDiagnostics;
}

/** Serialisable telemetry settings embedded in `CodeAnalyzerConfig.telemetry`. */
export interface TelemetryConfig {
  /** Default `off`. */
  mode?: TelemetryMode;
  /** Host default dimensions; attached to spans/logs and to metrics only when allowlisted. */
  attributes?: Record<string, string>;
  /** Keys from `attributes` that may appear on metric points. */
  metricDimensions?: string[];
}
