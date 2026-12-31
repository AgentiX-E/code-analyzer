// @code-analyzer/core — OpenTelemetry bridge
//
// The bridge accepts structural objects (the subset of the OTel API this repository calls), so no
// `@opentelemetry/*` package is imported or depended on. A host passes `trace.getTracer('code-analyzer')`,
// `metrics.getMeter('code-analyzer')` and optionally `logs.getLogger('code-analyzer')`; the host owns the
// SDK, sampler, processors, exporters and transport.

import { normaliseHostAttributes, normaliseMetricDimensions } from './attributes.js';
import { NOOP_TELEMETRY } from './noop.js';
import { CoreTelemetry } from './port.js';
import { createDiagnostics, isTelemetryMode, signalFlagsFor } from './types.js';

import type { SpanInit, TelemetryBackend } from './port.js';
import type {
  DiagnosticsState,
  MetricPoint,
  RecordedEvent,
  SignalFlags,
  SpanKind,
  Telemetry,
  TelemetryAttributeValue,
  TelemetryAttributes,
  TelemetryMode,
  TelemetrySpan,
  TelemetryStatus,
} from './types.js';

/** Structural OTel span context. */
export interface OtelSpanContextLike {
  traceId: string;
  spanId: string;
}

/** Structural OTel span (the half this repository calls). */
export interface OtelSpanLike {
  setAttribute(key: string, value: TelemetryAttributeValue): void;
  addEvent(name: string, attributes?: TelemetryAttributes): void;
  recordException(error: unknown): void;
  setStatus(status: { code: number; message?: string }): void;
  end(): void;
  spanContext?(): OtelSpanContextLike;
}

/** Structural OTel tracer. */
export interface OtelTracerLike {
  startSpan(
    name: string,
    options?: { kind?: number; attributes?: TelemetryAttributes },
    context?: unknown,
  ): OtelSpanLike;
}

/** Structural OTel counter. */
export interface OtelCounterLike {
  add(value: number, attributes?: TelemetryAttributes): void;
}

/** Structural OTel histogram. */
export interface OtelHistogramLike {
  record(value: number, attributes?: TelemetryAttributes): void;
}

/** The result object handed to an observable gauge callback. */
export interface OtelObservableResultLike {
  observe(value: number, attributes?: TelemetryAttributes): void;
}

/** Structural OTel observable gauge. */
export interface OtelObservableGaugeLike {
  addCallback(callback: (result: OtelObservableResultLike) => void): void;
}

/** Structural OTel meter. */
export interface OtelMeterLike {
  createCounter(name: string, options?: { unit?: string }): OtelCounterLike;
  createHistogram(name: string, options?: { unit?: string }): OtelHistogramLike;
  createObservableGauge(name: string, options?: { unit?: string }): OtelObservableGaugeLike;
}

/** Structural OTel logger. */
export interface OtelLoggerLike {
  emit(record: { severityText?: string; body?: string; attributes?: TelemetryAttributes }): void;
}

/**
 * The host SDK objects plus two thin glue callbacks that need the host's own OTel API:
 * `contextFromTraceparent` builds a parent context from a W3C header, and `activeSpan` reports the
 * currently active span so events can attach to it when no logger is supplied.
 */
export interface OtelTelemetryBridge {
  tracer?: OtelTracerLike;
  meter?: OtelMeterLike;
  logger?: OtelLoggerLike;
  contextFromTraceparent?: (traceparent: string) => unknown;
  activeSpan?: () => OtelSpanLike | undefined;
  forceFlush?: () => Promise<void> | void;
}

/** Options for `createOtelTelemetry`. */
export interface OtelTelemetryOptions {
  /** Default `all`; capabilities the bridge cannot serve are dropped. */
  mode?: TelemetryMode;
  attributes?: Record<string, string>;
  metricDimensions?: readonly string[];
  /** Emit `gen_ai.*` attributes alongside `code_analyzer.*` (development semconv names). Default false. */
  genAiSemconv?: boolean;
  /** Carry prompt/completion content on spans. Default false. */
  captureContent?: boolean;
  redact?: (text: string) => string;
}

/** OTel `SpanKind` numeric values. */
const OTEL_SPAN_KIND: Readonly<Record<SpanKind, number>> = {
  internal: 0,
  server: 1,
  client: 2,
  producer: 3,
  consumer: 4,
};

/** OTel `SpanStatusCode` values. */
const OTEL_STATUS_ERROR = 1;
const OTEL_STATUS_OK = 2;

function attributeSetKey(attributes: TelemetryAttributes): string {
  const entries = Object.entries(attributes).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return JSON.stringify(entries);
}

/** Wraps an OTel span so ids come from the host SDK and `gen_ai.*` can be filtered. */
class OtelSpanAdapter implements TelemetrySpan {
  readonly traceId: string;
  readonly spanId: string;

  constructor(
    private readonly raw: OtelSpanLike,
    init: SpanInit,
    private readonly genAiSemconv: boolean,
  ) {
    const context = raw.spanContext?.();
    this.traceId = context?.traceId ?? init.traceId;
    this.spanId = context?.spanId ?? init.spanId;
  }

  private filtered(key: string): boolean {
    return !this.genAiSemconv && key.startsWith('gen_ai.');
  }

  setAttribute(key: string, value: TelemetryAttributeValue): void {
    if (this.filtered(key)) return;
    this.raw.setAttribute(key, value);
  }

  setAttributes(attributes: TelemetryAttributes): void {
    for (const [key, value] of Object.entries(attributes)) this.setAttribute(key, value);
  }

  addEvent(name: string, attributes?: TelemetryAttributes): void {
    this.raw.addEvent(name, attributes);
  }

  recordError(error: unknown): void {
    this.raw.recordException(error);
    this.raw.setStatus({ code: OTEL_STATUS_ERROR });
  }

  setStatus(status: TelemetryStatus, message?: string): void {
    if (status === 'error') {
      this.raw.setStatus({
        code: OTEL_STATUS_ERROR,
        ...(message !== undefined ? { message } : {}),
      });
    } else {
      this.raw.setStatus({ code: OTEL_STATUS_OK });
    }
  }

  end(): void {
    this.raw.end();
  }
}

interface GaugeEntry {
  readonly instrument: OtelObservableGaugeLike;
  readonly values: Map<string, { value: number; attributes: TelemetryAttributes }>;
}

/** The OTel implementation of `TelemetryBackend`. */
class OtelBackend implements TelemetryBackend {
  private readonly counters = new Map<string, OtelCounterLike>();
  private readonly histograms = new Map<string, OtelHistogramLike>();
  private readonly gauges = new Map<string, GaugeEntry>();

  constructor(
    private readonly bridge: OtelTelemetryBridge,
    private readonly genAiSemconv: boolean,
  ) {}

  private spanAttributes(attributes: TelemetryAttributes): TelemetryAttributes {
    if (this.genAiSemconv) return attributes;
    const out: Record<string, TelemetryAttributeValue> = {};
    for (const [key, value] of Object.entries(attributes)) {
      if (!key.startsWith('gen_ai.')) out[key] = value;
    }
    return Object.freeze(out);
  }

  startSpan(init: SpanInit): TelemetrySpan {
    // Capabilities were checked before the backend was created.
    const tracer = this.bridge.tracer!;
    const options = {
      kind: OTEL_SPAN_KIND[init.kind],
      attributes: this.spanAttributes(init.attributes),
    };
    const parent = init.parent;
    const context =
      parent && this.bridge.contextFromTraceparent
        ? this.bridge.contextFromTraceparent(
            `00-${parent.traceId}-${parent.spanId}-${parent.flags}`,
          )
        : undefined;
    const raw =
      context !== undefined
        ? tracer.startSpan(init.name, options, context)
        : tracer.startSpan(init.name, options);
    return new OtelSpanAdapter(raw, init, this.genAiSemconv);
  }

  metric(point: MetricPoint): void {
    const meter = this.bridge.meter!;
    if (point.kind === 'counter') {
      const key = `${point.name}|${point.unit ?? ''}`;
      let counter = this.counters.get(key);
      if (!counter) {
        counter = meter.createCounter(point.name, {
          ...(point.unit !== undefined ? { unit: point.unit } : {}),
        });
        this.counters.set(key, counter);
      }
      counter.add(point.value, point.attributes);
      return;
    }
    if (point.kind === 'histogram') {
      const key = `${point.name}|${point.unit ?? ''}`;
      let histogram = this.histograms.get(key);
      if (!histogram) {
        histogram = meter.createHistogram(point.name, {
          ...(point.unit !== undefined ? { unit: point.unit } : {}),
        });
        this.histograms.set(key, histogram);
      }
      histogram.record(point.value, point.attributes);
      return;
    }
    this.recordGauge(meter, point);
  }

  private recordGauge(meter: OtelMeterLike, point: MetricPoint): void {
    const key = `${point.name}|${point.unit ?? ''}`;
    let entry = this.gauges.get(key);
    if (!entry) {
      const instrument = meter.createObservableGauge(point.name, {
        ...(point.unit !== undefined ? { unit: point.unit } : {}),
      });
      const values = new Map<string, { value: number; attributes: TelemetryAttributes }>();
      instrument.addCallback((result) => {
        for (const sample of values.values()) {
          result.observe(sample.value, sample.attributes);
        }
      });
      entry = { instrument, values };
      this.gauges.set(key, entry);
    }
    entry.values.set(attributeSetKey(point.attributes), {
      value: point.value,
      attributes: point.attributes,
    });
  }

  event(record: RecordedEvent): void {
    const active = this.bridge.activeSpan?.();
    const attributes: Record<string, TelemetryAttributeValue> = { ...record.attributes };
    const context = active?.spanContext?.();
    if (context) {
      attributes['trace_id'] = context.traceId;
      attributes['span_id'] = context.spanId;
    }
    if (active && record.name.startsWith('llm.validation.')) {
      active.addEvent('validation', record.attributes);
    }
    if (this.bridge.logger) {
      this.bridge.logger.emit({
        severityText: record.level.toUpperCase(),
        body: record.name,
        attributes,
      });
      return;
    }
    if (active) active.addEvent(record.name, attributes);
  }

  async flush(): Promise<void> {
    await this.bridge.forceFlush?.();
  }
}

/**
 * Build a `Telemetry` that forwards to the host's OpenTelemetry SDK. Returns the no-op singleton when the
 * bridge is not an object or serves none of the requested signals.
 */
export function createOtelTelemetry(
  bridge: OtelTelemetryBridge,
  options: OtelTelemetryOptions = {},
): Telemetry {
  if (bridge === null || typeof bridge !== 'object') return NOOP_TELEMETRY;

  const requested: TelemetryMode =
    options.mode !== undefined ? (isTelemetryMode(options.mode) ? options.mode : 'off') : 'all';
  const requestedFlags = signalFlagsFor(requested);
  const flags: SignalFlags = {
    traces: requestedFlags.traces && typeof bridge.tracer?.startSpan === 'function',
    metrics: requestedFlags.metrics && typeof bridge.meter?.createCounter === 'function',
    logs:
      requestedFlags.logs &&
      (typeof bridge.logger?.emit === 'function' || typeof bridge.activeSpan === 'function'),
  };
  if (!flags.traces && !flags.metrics && !flags.logs) return NOOP_TELEMETRY;

  const diagnostics: DiagnosticsState = createDiagnostics();
  const hostAttributes = normaliseHostAttributes(
    options.attributes,
    diagnostics,
    options.captureContent,
    options.redact,
  );
  const metricDimensions = normaliseMetricDimensions(options.metricDimensions);
  const backend = new OtelBackend(bridge, options.genAiSemconv === true);

  return new CoreTelemetry({
    hostAttributes,
    metricDimensions,
    flags,
    backend: {
      ...(flags.traces ? { startSpan: (init: SpanInit) => backend.startSpan(init) } : {}),
      ...(flags.metrics ? { metric: (point: MetricPoint) => backend.metric(point) } : {}),
      ...(flags.logs ? { event: (event: RecordedEvent) => backend.event(event) } : {}),
      flush: () => backend.flush(),
    },
    diagnostics,
    captureContent: options.captureContent,
    redact: options.redact,
  });
}
