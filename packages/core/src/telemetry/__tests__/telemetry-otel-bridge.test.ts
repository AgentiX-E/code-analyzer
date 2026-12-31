import { describe, it, expect, vi } from 'vitest';

import { NOOP_TELEMETRY } from '../noop.js';
import { createOtelTelemetry } from '../otel.js';

import type {
  OtelCounterLike,
  OtelHistogramLike,
  OtelLoggerLike,
  OtelMeterLike,
  OtelObservableGaugeLike,
  OtelObservableResultLike,
  OtelSpanLike,
  OtelTelemetryBridge,
  OtelTracerLike,
} from '../otel.js';
import type { TelemetryAttributeValue, TelemetryAttributes } from '../types.js';

class FakeSpan implements OtelSpanLike {
  readonly attributes: Record<string, TelemetryAttributeValue> = {};
  readonly events: Array<{ name: string; attributes?: TelemetryAttributes }> = [];
  readonly exceptions: unknown[] = [];
  readonly statuses: Array<{ code: number; message?: string }> = [];
  ended = 0;
  spanContext?: () => { traceId: string; spanId: string };

  constructor(context?: { traceId: string; spanId: string }) {
    if (context) this.spanContext = () => context;
  }

  setAttribute(key: string, value: TelemetryAttributeValue): void {
    this.attributes[key] = value;
  }
  addEvent(name: string, attributes?: TelemetryAttributes): void {
    this.events.push({ name, attributes });
  }
  recordException(error: unknown): void {
    this.exceptions.push(error);
  }
  setStatus(status: { code: number; message?: string }): void {
    this.statuses.push(status);
  }
  end(): void {
    this.ended += 1;
  }
}

function tracerFixture(options: { throwOnStart?: boolean; bare?: boolean } = {}) {
  const calls: Array<{
    name: string;
    options?: { kind?: number; attributes?: TelemetryAttributes };
    context?: unknown;
    argc: number;
  }> = [];
  const spans: FakeSpan[] = [];
  const tracer: OtelTracerLike = {
    startSpan(name, spanOptions, context) {
      calls.push({ name, options: spanOptions, context, argc: arguments.length });
      if (options.throwOnStart) throw new Error('tracer down');
      const span = options.bare
        ? new FakeSpan()
        : new FakeSpan({ traceId: 'otel-trace-id', spanId: 'otel-span-id' });
      // A real OTel tracer applies the start options' attributes to the span it returns.
      for (const [key, value] of Object.entries(spanOptions?.attributes ?? {})) {
        span.setAttribute(key, value);
      }
      spans.push(span);
      return span;
    },
  };
  return { tracer, calls, spans };
}

function meterFixture() {
  type MetricSample = { value: number; attributes?: TelemetryAttributes };
  type CounterEntry = { name: string; options?: { unit?: string }; adds: MetricSample[] };
  type HistogramEntry = { name: string; options?: { unit?: string }; records: MetricSample[] };
  type GaugeEntry = {
    name: string;
    options?: { unit?: string };
    callbacks: Array<(result: OtelObservableResultLike) => void>;
  };
  const counters: CounterEntry[] = [];
  const histograms: HistogramEntry[] = [];
  const gauges: GaugeEntry[] = [];
  const meter: OtelMeterLike = {
    createCounter(name, meterOptions): OtelCounterLike {
      const entry: CounterEntry = { name, options: meterOptions, adds: [] };
      counters.push(entry);
      return {
        add(value, attributes) {
          entry.adds.push({ value, attributes });
        },
      };
    },
    createHistogram(name, meterOptions): OtelHistogramLike {
      const entry: HistogramEntry = { name, options: meterOptions, records: [] };
      histograms.push(entry);
      return {
        record(value, attributes) {
          entry.records.push({ value, attributes });
        },
      };
    },
    createObservableGauge(name, meterOptions): OtelObservableGaugeLike {
      const entry: GaugeEntry = { name, options: meterOptions, callbacks: [] };
      gauges.push(entry);
      return {
        addCallback(callback) {
          entry.callbacks.push(callback);
        },
      };
    },
  };
  return { meter, counters, histograms, gauges };
}

function loggerFixture() {
  const emitted: Array<{
    severityText?: string;
    body?: string;
    attributes?: TelemetryAttributes;
  }> = [];
  const logger: OtelLoggerLike = {
    emit(record) {
      emitted.push(record);
    },
  };
  return { logger, emitted };
}

function observeGauge(gauge: {
  callbacks: Array<(result: OtelObservableResultLike) => void>;
}): Array<{ value: number; attributes?: TelemetryAttributes }> {
  const observed: Array<{ value: number; attributes?: TelemetryAttributes }> = [];
  for (const callback of gauge.callbacks) {
    callback({
      observe(value, attributes) {
        observed.push({ value, attributes });
      },
    });
  }
  return observed;
}

describe('createOtelTelemetry capability detection', () => {
  it('returns the no-op singleton for a missing bridge or no usable signal', () => {
    expect(createOtelTelemetry(null as unknown as OtelTelemetryBridge)).toBe(NOOP_TELEMETRY);
    expect(createOtelTelemetry('x' as unknown as OtelTelemetryBridge)).toBe(NOOP_TELEMETRY);
    expect(createOtelTelemetry({})).toBe(NOOP_TELEMETRY);
    expect(createOtelTelemetry({ forceFlush: () => undefined })).toBe(NOOP_TELEMETRY);
    const { tracer } = tracerFixture();
    expect(createOtelTelemetry({ tracer }, { mode: 'bogus' as never })).toBe(NOOP_TELEMETRY);
    expect(createOtelTelemetry({ tracer }, { mode: 'off' })).toBe(NOOP_TELEMETRY);
  });

  it('enables only the families the bridge can actually serve', () => {
    const { tracer } = tracerFixture();
    const { meter, counters } = meterFixture();
    const { logger, emitted } = loggerFixture();

    const tracesOnly = createOtelTelemetry({ tracer }, { mode: 'traces' });
    expect(tracesOnly.enabled).toBe(true);
    tracesOnly.counter('c', 1);
    expect(counters).toHaveLength(0);

    const metricsOnly = createOtelTelemetry({ meter }, { mode: 'metrics' });
    expect(metricsOnly.startSpan('s').traceId).toBe('');
    metricsOnly.counter('c', 1);
    expect(counters).toHaveLength(1);

    const logsOnly = createOtelTelemetry({ logger }, { mode: 'logs' });
    logsOnly.startSpan('s');
    logsOnly.event('e');
    expect(emitted).toHaveLength(1);

    expect(createOtelTelemetry({ logger: {} as OtelLoggerLike })).toBe(NOOP_TELEMETRY);
    expect(createOtelTelemetry({ meter: {} as OtelMeterLike })).toBe(NOOP_TELEMETRY);
  });
});

describe('OTel bridge spans', () => {
  it('maps span kinds, attributes and lifecycle calls onto the fake tracer span', () => {
    const { tracer, calls, spans } = tracerFixture();
    const telemetry = createOtelTelemetry(
      { tracer },
      { attributes: { 'tenant.id': 'acme' }, genAiSemconv: true },
    );
    const span = telemetry.startSpan('review.pass', {
      kind: 'client',
      attributes: { 'gen_ai.request.model': 'deepseek-chat', phase: 'review' },
    });
    expect(calls[0]).toMatchObject({
      name: 'review.pass',
      options: {
        kind: 2,
        attributes: {
          'gen_ai.request.model': 'deepseek-chat',
          phase: 'review',
          'tenant.id': 'acme',
        },
      },
      argc: 2,
    });
    expect(span.traceId).toBe('otel-trace-id');
    expect(span.spanId).toBe('otel-span-id');

    span.setAttribute('gen_ai.response.model', 'deepseek-chat');
    span.setAttributes({ outcome: 'ok' });
    span.addEvent('note', { detail: 'x' });
    span.addEvent('bare');
    expect(spans[0]!.attributes).toEqual({
      'gen_ai.request.model': 'deepseek-chat',
      phase: 'review',
      'tenant.id': 'acme',
      'gen_ai.response.model': 'deepseek-chat',
      outcome: 'ok',
    });
    expect(spans[0]!.events).toEqual([
      { name: 'note', attributes: { detail: 'x' } },
      { name: 'bare', attributes: undefined },
    ]);

    const error = new Error('boom');
    span.recordError(error);
    expect(spans[0]!.exceptions).toEqual([error]);
    expect(spans[0]!.statuses).toContainEqual({ code: 1 });

    span.setStatus('error', 'bad');
    span.setStatus('error');
    span.setStatus('ok');
    expect(spans[0]!.statuses.slice(1)).toEqual([
      { code: 1, message: 'bad' },
      { code: 1 },
      { code: 2 },
    ]);
    span.end();
    expect(spans[0]!.ended).toBe(1);
  });

  it('filters gen_ai attributes unless the host opts in', () => {
    const { tracer, spans } = tracerFixture();
    const telemetry = createOtelTelemetry({ tracer });
    const span = telemetry.startSpan('llm.complete', {
      kind: 'client',
      attributes: { 'gen_ai.request.model': 'm', 'code_analyzer.llm.tag': 'review' },
    });
    span.setAttribute('gen_ai.usage.input_tokens', 5);
    span.setAttribute('kept', true);
    span.end();
    expect(spans[0]!.attributes).toEqual({
      'code_analyzer.llm.tag': 'review',
      kept: true,
    });
  });

  it('falls back to generated ids when the raw span exposes no context', () => {
    const { tracer } = tracerFixture({ bare: true });
    const telemetry = createOtelTelemetry({ tracer });
    const span = telemetry.startSpan('s');
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
  });

  it('builds a parent context from a traceparent through the host glue', () => {
    const { tracer, calls } = tracerFixture();
    const contextFromTraceparent = vi.fn((header: string) => ({ header }));
    const telemetry = createOtelTelemetry({ tracer, contextFromTraceparent });
    const span = telemetry.startSpan('server.child', {
      parent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    });
    span.end();
    expect(contextFromTraceparent).toHaveBeenCalledWith(
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    );
    expect(calls[0]!.argc).toBe(3);
    expect(calls[0]!.context).toEqual({
      header: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    });
  });

  it('keeps the two-argument call when a parent arrives without host glue', () => {
    const { tracer, calls } = tracerFixture();
    const telemetry = createOtelTelemetry({ tracer });
    const span = telemetry.startSpan('child', {
      parent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    });
    span.end();
    expect(calls[0]!.argc).toBe(2);
  });

  it('returns the no-op span and counts a sink error when the tracer throws', () => {
    const { tracer } = tracerFixture({ throwOnStart: true });
    const telemetry = createOtelTelemetry({ tracer });
    const span = telemetry.startSpan('s');
    expect(span.traceId).toBe('');
    expect(telemetry.diagnostics?.().sinkErrors).toBe(1);
  });
});

describe('OTel bridge metrics', () => {
  it('caches counter and histogram instruments by name and unit', () => {
    const { meter, counters, histograms } = meterFixture();
    const telemetry = createOtelTelemetry(
      { meter },
      { attributes: { 'tenant.id': 'acme', env: 'prod' }, metricDimensions: ['tenant.id'] },
    );
    telemetry.counter('llm.calls', 1, { outcome: 'ok' }, '{call}');
    telemetry.counter('llm.calls', 2, { outcome: 'error' }, '{call}');
    telemetry.counter('llm.calls', 1);
    telemetry.histogram('llm.duration', 0.5, { outcome: 'ok' }, 's');
    telemetry.histogram('llm.duration', 0.25, { outcome: 'ok' }, 's');
    telemetry.histogram('llm.duration', 1);

    expect(counters.map((c) => [c.name, c.options])).toEqual([
      ['code_analyzer.llm.calls', { unit: '{call}' }],
      ['code_analyzer.llm.calls', {}],
    ]);
    expect(counters[0]!.adds).toEqual([
      { value: 1, attributes: { outcome: 'ok', 'tenant.id': 'acme' } },
      { value: 2, attributes: { outcome: 'error', 'tenant.id': 'acme' } },
    ]);
    expect(histograms.map((h) => [h.name, h.options])).toEqual([
      ['code_analyzer.llm.duration', { unit: 's' }],
      ['code_analyzer.llm.duration', {}],
    ]);
    expect(histograms[0]!.records).toEqual([
      { value: 0.5, attributes: { outcome: 'ok', 'tenant.id': 'acme' } },
      { value: 0.25, attributes: { outcome: 'ok', 'tenant.id': 'acme' } },
    ]);
  });

  it('observes gauge last-values per attribute set through one callback', () => {
    const { meter, gauges } = meterFixture();
    const telemetry = createOtelTelemetry(
      { meter },
      { attributes: { 'tenant.id': 'acme' }, metricDimensions: ['tenant.id'] },
    );
    telemetry.gauge('pipeline.graph.nodes', 10, { phase: 'parse' }, '{node}');
    telemetry.gauge('pipeline.graph.nodes', 12, { phase: 'parse' }, '{node}');
    telemetry.gauge('pipeline.graph.nodes', 7, { phase: 'scan', 'tenant.id': 'other' }, '{node}');
    telemetry.gauge('queue.depth', 1);
    telemetry.gauge('queue.depth', 2);

    expect(gauges.map((g) => [g.name, g.options])).toEqual([
      ['code_analyzer.pipeline.graph.nodes', { unit: '{node}' }],
      ['code_analyzer.queue.depth', {}],
    ]);
    expect(observeGauge(gauges[0]!)).toEqual([
      {
        value: 12,
        attributes: { phase: 'parse', 'tenant.id': 'acme' },
      },
      {
        value: 7,
        attributes: { phase: 'scan', 'tenant.id': 'other' },
      },
    ]);
    expect(observeGauge(gauges[1]!)).toEqual([{ value: 2, attributes: { 'tenant.id': 'acme' } }]);
  });

  it('records metric points even when traces are off', () => {
    const { meter, counters } = meterFixture();
    const { tracer } = tracerFixture();
    const telemetry = createOtelTelemetry({ tracer, meter }, { mode: 'metrics' });
    telemetry.counter('c', 1);
    expect(counters).toHaveLength(1);
  });
});

describe('OTel bridge logs and events', () => {
  it('emits structured log records correlated to the active span', () => {
    const { tracer } = tracerFixture();
    const { logger, emitted } = loggerFixture();
    const active = new FakeSpan({ traceId: 'trace-1', spanId: 'span-1' });
    const telemetry = createOtelTelemetry(
      { tracer, logger, activeSpan: () => active },
      { attributes: { 'tenant.id': 'acme' }, metricDimensions: ['tenant.id'] },
    );
    telemetry.event('hook.failed', { hook: 'audit' }, 'warn');
    telemetry.validation({
      feature: 'review.lane',
      stage: 'parse',
      validator: 'json',
      outcome: 'rejected',
      reason: 'invalid-json',
    });

    expect(emitted[0]).toEqual({
      severityText: 'WARN',
      body: 'hook.failed',
      attributes: {
        hook: 'audit',
        'tenant.id': 'acme',
        trace_id: 'trace-1',
        span_id: 'span-1',
      },
    });
    expect(emitted[1]).toMatchObject({
      severityText: 'WARN',
      body: 'llm.validation.failed',
      attributes: {
        feature: 'review.lane',
        validator: 'json',
        reason: 'invalid-json',
        trace_id: 'trace-1',
        span_id: 'span-1',
      },
    });
    expect(active.events.map((e) => e.name)).toEqual(['validation']);
  });

  it('falls back to a span event on the active span when no logger is supplied', () => {
    const active = new FakeSpan({ traceId: 'trace-2', spanId: 'span-2' });
    const telemetry = createOtelTelemetry({ activeSpan: () => active });
    telemetry.event('phase.done', { phase: 'parse' }, 'debug');
    expect(active.events).toEqual([
      {
        name: 'phase.done',
        attributes: {
          phase: 'parse',
          trace_id: 'trace-2',
          span_id: 'span-2',
        },
      },
    ]);
  });

  it('emits events through the logger without an active span and drops them silently without either', () => {
    const { logger, emitted } = loggerFixture();
    const telemetry = createOtelTelemetry({ logger, activeSpan: () => undefined });
    telemetry.event('bare.event', { k: 'v' });
    expect(emitted[0]).toEqual({
      severityText: 'INFO',
      body: 'bare.event',
      attributes: { k: 'v' },
    });

    const activeWithoutContext = new FakeSpan();
    const fallback = createOtelTelemetry({ activeSpan: () => activeWithoutContext });
    fallback.event('no.context');
    expect(activeWithoutContext.events[0]!.attributes).toEqual({});
  });
});

describe('OTel bridge flush', () => {
  it('calls the host forceFlush and isolates a rejection', async () => {
    const { tracer } = tracerFixture();
    let flushed = 0;
    const ok = createOtelTelemetry({
      tracer,
      forceFlush: () => {
        flushed += 1;
      },
    });
    await ok.flush();
    expect(flushed).toBe(1);

    const failing = createOtelTelemetry({
      tracer,
      forceFlush: async () => {
        await Promise.resolve();
        throw new Error('flush failed');
      },
    });
    await failing.flush();
    expect(failing.diagnostics?.().sinkErrors).toBe(1);
  });
});
