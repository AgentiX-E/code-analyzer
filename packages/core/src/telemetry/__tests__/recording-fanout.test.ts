// RecordingTelemetry's two additions for the diagnostics panel: an optional fan-out sink so one port can both keep
// a bounded snapshot and feed a scrape, and eviction counters so a reader can tell "nothing happened" from
// "the ring is full". A sink that throws is counted, never surfaced.

import { describe, expect, it } from 'vitest';

import { PrometheusTelemetrySink } from '../prometheus.js';
import { RecordingTelemetry } from '../recording.js';

import type { MetricPoint, RecordedEvent, RecordedSpan, TelemetrySink } from '../types.js';

describe('RecordingTelemetry fan-out and eviction accounting', () => {
  it('forwards every recorded span, point and event to the sink it was given', () => {
    const spans: RecordedSpan[] = [];
    const points: MetricPoint[] = [];
    const events: RecordedEvent[] = [];
    const sink: TelemetrySink = {
      span: (span) => spans.push(span),
      metric: (point) => points.push(point),
      event: (event) => events.push(event),
    };
    const telemetry = new RecordingTelemetry({ sink, attributes: { 'tenant.id': 'acme' } });
    const span = telemetry.startSpan('probe.span');
    span.end();
    telemetry.counter('probe.counter', 2);
    telemetry.event('probe.event');

    expect(spans).toEqual(telemetry.spans);
    expect(points).toEqual(telemetry.points);
    expect(events).toEqual(telemetry.events);
    expect(snapshotOf(telemetry).evicted).toEqual({ spans: 0, points: 0, events: 0 });
  });

  it('counts a throwing sink in sinkErrors and keeps the recorded copy', () => {
    const failing: TelemetrySink = {
      span: () => {
        throw new Error('span sink down');
      },
      metric: () => {
        throw new Error('metric sink down');
      },
      event: () => {
        throw new Error('event sink down');
      },
    };
    const telemetry = new RecordingTelemetry({ sink: failing });
    telemetry.startSpan('probe.span').end();
    telemetry.counter('probe.counter', 1);
    telemetry.event('probe.event');
    expect(telemetry.spans).toHaveLength(1);
    expect(telemetry.points).toHaveLength(1);
    expect(telemetry.events).toHaveLength(1);
    expect(telemetry.diagnostics().sinkErrors).toBe(3);
  });

  it('accepts a sink with only some callbacks and ignores a non-object sink', () => {
    const partial: TelemetrySink = {};
    const partialTelemetry = new RecordingTelemetry({ sink: partial });
    partialTelemetry.startSpan('probe.span').end();
    partialTelemetry.counter('probe.counter', 1);
    partialTelemetry.event('probe.event');
    expect(partialTelemetry.diagnostics().sinkErrors).toBe(0);

    const nullSink = new RecordingTelemetry({ sink: null as unknown as TelemetrySink });
    nullSink.counter('probe.counter', 1);
    expect(nullSink.points).toHaveLength(1);
    expect(nullSink.diagnostics().sinkErrors).toBe(0);
  });

  it('counts evictions per family and keeps the counts across reset', () => {
    const telemetry = new RecordingTelemetry({ maxSpans: 1, maxPoints: 1, maxEvents: 1 });
    for (let index = 0; index < 3; index += 1) {
      telemetry.startSpan(`probe.span.${String(index)}`).end();
      telemetry.counter('probe.counter', index + 1);
      telemetry.event(`probe.event.${String(index)}`);
    }
    expect(telemetry.spans).toHaveLength(1);
    expect(snapshotOf(telemetry).evicted).toEqual({ spans: 2, points: 2, events: 2 });

    telemetry.reset();
    expect(telemetry.spans).toHaveLength(0);
    expect(snapshotOf(telemetry).evicted).toEqual({ spans: 2, points: 2, events: 2 });
  });

  it('feeds a Prometheus sink from the same recorder whose snapshot it exposes', () => {
    const prometheus = new PrometheusTelemetrySink();
    const telemetry = new RecordingTelemetry({ sink: prometheus });
    telemetry.counter('probe.calls', 1, { tool: 'inspect_file' });
    telemetry.counter('probe.calls', 1, { tool: 'inspect_file' });
    expect(telemetry.points).toHaveLength(2);
    expect(prometheus.render()).toContain('code_analyzer_probe_calls_total{tool="inspect_file"} 2');
  });
});

function snapshotOf(telemetry: RecordingTelemetry): ReturnType<RecordingTelemetry['snapshot']> {
  return telemetry.snapshot();
}
