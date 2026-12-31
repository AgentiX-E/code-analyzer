// The optional Prometheus exposition of the telemetry port's metric points.
//
// **The sink is a projection, not a second port.** Points arrive already qualified and validated; these tests hold
// the exposition contract: counters sum with `_total`, histograms emit `_bucket{le="+Inf"}`/`_sum`/`_count`, gauges
// keep the last value, label keys and values are escaped, and the output is deterministic.

import { describe, expect, it } from 'vitest';

import { createTelemetry } from '../factory.js';
import {
  PROMETHEUS_MAX_SERIES_PER_FAMILY,
  PrometheusTelemetrySink,
  prometheusLabelKey,
  prometheusLabelValue,
  prometheusMetricName,
} from '../prometheus.js';

import type { MetricPoint } from '../types.js';

function point(
  kind: MetricPoint['kind'],
  name: string,
  value: number,
  attributes: Record<string, string | number> = {},
): MetricPoint {
  return {
    kind,
    name,
    value,
    attributes,
    time: 1,
  };
}

describe('prometheus exposition helpers', () => {
  it('sanitises label keys and escapes label values in the documented order', () => {
    expect(prometheusLabelKey('code_analyzer.review.scope')).toBe('code_analyzer_review_scope');
    expect(prometheusLabelKey('1st')).toBe('k_1st');
    expect(prometheusLabelValue('a\\b"c\nd')).toBe('a\\\\b\\"c\\nd');
  });

  it('names counters with _total and leaves histograms and gauges unqualified', () => {
    expect(prometheusMetricName('code_analyzer_llm_calls', 'counter')).toBe(
      'code_analyzer_llm_calls_total',
    );
    expect(prometheusMetricName('code_analyzer_llm_duration', 'histogram')).toBe(
      'code_analyzer_llm_duration',
    );
    expect(prometheusMetricName('code_analyzer_queue', 'gauge')).toBe('code_analyzer_queue');
  });
});

describe('PrometheusTelemetrySink', () => {
  it('renders nothing before the first point', () => {
    expect(new PrometheusTelemetrySink().render()).toBe('');
  });

  it('sums counters per label set and sorts series and families', () => {
    const sink = new PrometheusTelemetrySink();
    sink.metric(point('counter', 'code_analyzer.llm.calls', 1, { model: 'b' }));
    sink.metric(point('counter', 'code_analyzer.llm.calls', 2, { model: 'a' }));
    sink.metric(point('counter', 'code_analyzer.llm.calls', 3, { model: 'b' }));
    expect(sink.render()).toBe(
      [
        '# HELP code_analyzer_llm_calls counter code_analyzer.llm.calls',
        '# TYPE code_analyzer_llm_calls_total counter',
        'code_analyzer_llm_calls_total{model="a"} 2',
        'code_analyzer_llm_calls_total{model="b"} 4',
        '',
      ].join('\n'),
    );
  });

  it('emits an open-bucket histogram with sum and count', () => {
    const sink = new PrometheusTelemetrySink();
    sink.metric(point('histogram', 'code_analyzer.llm.duration', 0.25, { model: 'm' }));
    sink.metric(point('histogram', 'code_analyzer.llm.duration', 0.5, { model: 'm' }));
    expect(sink.render()).toBe(
      [
        '# HELP code_analyzer_llm_duration histogram code_analyzer.llm.duration',
        '# TYPE code_analyzer_llm_duration histogram',
        'code_analyzer_llm_duration_bucket{le="+Inf",model="m"} 2',
        'code_analyzer_llm_duration_sum{model="m"} 0.75',
        'code_analyzer_llm_duration_count{model="m"} 2',
        '',
      ].join('\n'),
    );
  });

  it('keeps the last value of a gauge', () => {
    const sink = new PrometheusTelemetrySink();
    sink.metric(point('gauge', 'code_analyzer.queue', 5));
    sink.metric(point('gauge', 'code_analyzer.queue', 3));
    const text = sink.render();
    expect(text).toContain('# TYPE code_analyzer_queue gauge');
    expect(text).toContain('code_analyzer_queue 3');
    expect(text).not.toContain('code_analyzer_queue 5');
  });

  it('escapes label values that carry quotes, backslashes or newlines', () => {
    const sink = new PrometheusTelemetrySink();
    sink.metric(point('counter', 'code_analyzer.llm.calls', 1, { note: 'a"b\\c\nd' }));
    expect(sink.render()).toContain('note="a\\"b\\\\c\\nd"');
  });

  it('drops series past the per-family ceiling and counts them, and ignores non-finite values', () => {
    const sink = new PrometheusTelemetrySink({ maxSeriesPerFamily: 1 });
    sink.metric(point('counter', 'code_analyzer.llm.calls', 1, { model: 'a' }));
    sink.metric(point('counter', 'code_analyzer.llm.calls', 1, { model: 'b' }));
    sink.metric(point('counter', 'code_analyzer.llm.calls', Number.NaN, { model: 'a' }));
    expect(sink.droppedSeries).toBe(1);
    expect(sink.render()).toContain('code_analyzer_llm_calls_total{model="a"} 1');
    expect(sink.render()).not.toContain('model="b"');
    expect(PROMETHEUS_MAX_SERIES_PER_FAMILY).toBe(2000);
  });

  it('can be reset and receives the port qualified names end to end', async () => {
    const sink = new PrometheusTelemetrySink();
    const telemetry = createTelemetry({ mode: 'metrics', sink });
    telemetry.counter('llm.calls', 1, { provider: 'p', model: 'm' });
    const rendered = sink.render();
    expect(rendered).toContain('# TYPE code_analyzer_llm_calls_total counter');
    expect(rendered).toContain('code_analyzer_llm_calls_total{model="m",provider="p"} 1');
    sink.reset();
    expect(sink.render()).toBe('');
    await telemetry.flush();
  });
});
