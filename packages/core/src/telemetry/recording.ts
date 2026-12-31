// @code-analyzer/core — RecordingTelemetry
//
// An in-memory telemetry implementation for tests, for the optional diagnostics endpoint, and for hosts
// that want the port without an SDK. Buffers are bounded by count so an enabled recorder cannot grow without
// limit.

import { normaliseHostAttributes, normaliseMetricDimensions } from './attributes.js';
import { LiveSpan } from './live-span.js';
import { CoreTelemetry } from './port.js';
import { createDiagnostics, signalFlagsFor } from './types.js';

import type { SpanInit, TelemetryBackend } from './port.js';
import type {
  DiagnosticsState,
  MetricPoint,
  RecordedEvent,
  RecordedSpan,
  Telemetry,
  TelemetryAttributes,
  TelemetryDiagnostics,
  TelemetryEventLevel,
  TelemetryMode,
  TelemetrySpan,
  TelemetrySpanOptions,
  ValidationRecord,
} from './types.js';

/** Default ring-buffer bounds: a recorder cannot grow without limit. */
export const RECORDED_RING_DEFAULTS = Object.freeze({
  maxSpans: 1000,
  maxPoints: 10000,
  maxEvents: 10000,
});

/** Options for `RecordingTelemetry`; every buffer default matches the design contract. */
export interface RecordingTelemetryOptions {
  /** Default `all`: a recorder records every family it can. */
  mode?: TelemetryMode;
  attributes?: Record<string, string>;
  metricDimensions?: readonly string[];
  captureContent?: boolean;
  redact?: (text: string) => string;
  /** Default 1 000. */
  maxSpans?: number;
  /** Default 10 000. */
  maxPoints?: number;
  /** Default 10 000. */
  maxEvents?: number;
}

/** A snapshot of what a `RecordingTelemetry` holds, copied so callers cannot mutate the buffers. */
export interface TelemetrySnapshot {
  readonly spans: readonly RecordedSpan[];
  readonly points: readonly MetricPoint[];
  readonly events: readonly RecordedEvent[];
  readonly diagnostics: TelemetryDiagnostics;
}

function pushBounded<T>(buffer: T[], item: T, max: number): void {
  buffer.push(item);
  while (buffer.length > max) buffer.shift();
}

/**
 * In-memory telemetry. `spans`, `points` and `events` hold what was recorded, oldest evicted first once
 * the configured bound is reached.
 */
export class RecordingTelemetry implements Telemetry {
  readonly spans: RecordedSpan[] = [];
  readonly points: MetricPoint[] = [];
  readonly events: RecordedEvent[] = [];
  private readonly state: DiagnosticsState = createDiagnostics();
  private readonly core: CoreTelemetry;

  constructor(options: RecordingTelemetryOptions = {}) {
    const mode = options.mode ?? 'all';
    const flags = signalFlagsFor(mode);
    const hostAttributes = normaliseHostAttributes(
      options.attributes,
      this.state,
      options.captureContent,
      options.redact,
    );
    const metricDimensions = normaliseMetricDimensions(options.metricDimensions);
    const maxSpans = options.maxSpans ?? RECORDED_RING_DEFAULTS.maxSpans;
    const maxPoints = options.maxPoints ?? RECORDED_RING_DEFAULTS.maxPoints;
    const maxEvents = options.maxEvents ?? RECORDED_RING_DEFAULTS.maxEvents;

    const backend: TelemetryBackend = {
      startSpan: (init: SpanInit) =>
        new LiveSpan(init, (span) => pushBounded(this.spans, span, maxSpans)),
      metric: (point: MetricPoint) => pushBounded(this.points, point, maxPoints),
      event: (event: RecordedEvent) => pushBounded(this.events, event, maxEvents),
    };

    this.core = new CoreTelemetry({
      hostAttributes,
      metricDimensions,
      flags,
      backend,
      diagnostics: this.state,
      captureContent: options.captureContent,
      redact: options.redact,
    });
  }

  get enabled(): boolean {
    return this.core.enabled;
  }

  get attributes(): TelemetryAttributes {
    return this.core.attributes;
  }

  get capturesContent(): boolean {
    return this.core.capturesContent;
  }

  startSpan(name: string, options?: TelemetrySpanOptions): TelemetrySpan {
    return this.core.startSpan(name, options);
  }

  counter(name: string, value: number, attributes?: TelemetryAttributes, unit?: string): void {
    this.core.counter(name, value, attributes, unit);
  }

  histogram(name: string, value: number, attributes?: TelemetryAttributes, unit?: string): void {
    this.core.histogram(name, value, attributes, unit);
  }

  gauge(name: string, value: number, attributes?: TelemetryAttributes, unit?: string): void {
    this.core.gauge(name, value, attributes, unit);
  }

  event(name: string, attributes?: TelemetryAttributes, level?: TelemetryEventLevel): void {
    this.core.event(name, attributes, level);
  }

  validation(record: ValidationRecord): void {
    this.core.validation(record);
  }

  child(attributes: TelemetryAttributes): Telemetry {
    return this.core.child(attributes);
  }

  flush(): Promise<void> {
    return this.core.flush();
  }

  diagnostics(): TelemetryDiagnostics {
    return this.core.diagnostics();
  }

  /** A copied view of everything recorded so far. */
  snapshot(): TelemetrySnapshot {
    return {
      spans: [...this.spans],
      points: [...this.points],
      events: [...this.events],
      diagnostics: this.diagnostics(),
    };
  }

  /** Empty the buffers; diagnostics keep counting. */
  reset(): void {
    this.spans.length = 0;
    this.points.length = 0;
    this.events.length = 0;
  }
}
