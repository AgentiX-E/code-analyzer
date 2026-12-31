// @code-analyzer/core — Telemetry port types
//
// The public port types are declared in `@code-analyzer/shared` so every layer (shared types, core plugins,
// analyzer, intelligence) can name them without an upward import; this module re-exports them and adds the
// internal record shapes the shipped backends exchange.

export type {
  SpanKind,
  Telemetry,
  TelemetryAttributes,
  TelemetryAttributeValue,
  TelemetryConfig,
  TelemetryDiagnostics,
  TelemetryEventLevel,
  TelemetryMode,
  TelemetrySpan,
  TelemetrySpanOptions,
  TelemetryStatus,
  TelemetryValidationOutcome,
  ValidationRecord,
} from '@code-analyzer/shared';

import type {
  SpanKind,
  TelemetryAttributes,
  TelemetryEventLevel,
  TelemetryMode,
} from '@code-analyzer/shared';

/** A metric sample as recorded after validation. Full name, already `code_analyzer.`-qualified. */
export interface MetricPoint {
  readonly kind: 'counter' | 'histogram' | 'gauge';
  readonly name: string;
  readonly value: number;
  readonly attributes: TelemetryAttributes;
  readonly unit?: string;
  readonly time: number;
}

/** One event inside a recorded span. */
export interface RecordedSpanEvent {
  readonly name: string;
  readonly attributes: TelemetryAttributes;
  readonly time: number;
}

/** A finished span, as handed to a sink or kept by `RecordingTelemetry`. */
export interface RecordedSpan {
  readonly name: string;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly kind: SpanKind;
  readonly attributes: TelemetryAttributes;
  readonly events: readonly RecordedSpanEvent[];
  readonly errors: readonly string[];
  readonly status?: 'ok' | 'error';
  readonly statusMessage?: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly durationMs: number;
}

/** A structured log/event as handed to a sink or kept by `RecordingTelemetry`. */
export interface RecordedEvent {
  readonly name: string;
  readonly level: TelemetryEventLevel;
  readonly attributes: TelemetryAttributes;
  readonly time: number;
}

/** Mutable counters behind `Telemetry.diagnostics()`. */
export interface DiagnosticsState {
  droppedAttributes: number;
  truncatedValues: number;
  droppedPoints: number;
  sinkErrors: number;
}

/** A fresh zeroed diagnostics counter. */
export function createDiagnostics(): DiagnosticsState {
  return { droppedAttributes: 0, truncatedValues: 0, droppedPoints: 0, sinkErrors: 0 };
}

/** Callbacks a host (or a test) supplies when it wants the generic port without an OTel SDK. */
export interface TelemetrySink {
  span?(span: RecordedSpan): void;
  metric?(point: MetricPoint): void;
  event?(event: RecordedEvent): void;
  flush?(): Promise<void> | void;
}

/** Which signal families are on. Derived from `TelemetryMode` and the backend's capabilities. */
export interface SignalFlags {
  readonly traces: boolean;
  readonly metrics: boolean;
  readonly logs: boolean;
}

/** Parsed W3C traceparent header. */
export interface ParsedTraceParent {
  readonly traceId: string;
  readonly spanId: string;
  readonly flags: string;
}

/** Options shared by every implementation that validates host dimensions. */
export interface DimensionOptions {
  /** Host default attributes (string map from config/env/options). */
  readonly attributes?: unknown;
  /** Keys allowed on metric points; host defaults/child attributes outside this list never reach metrics. */
  readonly metricDimensions?: unknown;
  /** When true, `gen_ai.input.messages` / `gen_ai.output.messages` are carried (still length-capped). */
  readonly captureContent?: boolean;
  /** Applied to captured content before truncation. */
  readonly redact?: (text: string) => string;
}

/** Host-supplied dimension map normalised for `Telemetry.attributes`. */
export type RawAttributes = Record<string, unknown>;

/** Resolved mode flags from a mode string. */
export function signalFlagsFor(mode: TelemetryMode): SignalFlags {
  switch (mode) {
    case 'metrics':
      return { traces: false, metrics: true, logs: false };
    case 'traces':
      return { traces: true, metrics: false, logs: false };
    case 'logs':
      return { traces: false, metrics: false, logs: true };
    case 'all':
      return { traces: true, metrics: true, logs: true };
    default:
      return { traces: false, metrics: false, logs: false };
  }
}

/** True when a value is one of the five accepted mode strings. */
export function isTelemetryMode(value: unknown): value is TelemetryMode {
  return (
    value === 'off' ||
    value === 'metrics' ||
    value === 'traces' ||
    value === 'logs' ||
    value === 'all'
  );
}
