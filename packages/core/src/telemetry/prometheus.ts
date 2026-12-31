// @code-analyzer/core — Prometheus text sink for the telemetry port
//
// **The optional bridge for a deployment without a collector.** A host that already runs an OpenTelemetry SDK
// uses `createOtelTelemetry`; a host that would rather be scraped exposes this sink through its own `/metrics`
// route. It is a `TelemetrySink`, not a second port: every point it sees has already been validated by the port's
// attribute rules, so this file only aggregates and renders.
//
// **A histogram without bucket boundaries is rendered as a histogram with one bucket.** The port records samples,
// not bucket counts; emission with `le="+Inf"`, `_sum` and `_count` is a valid exposition that preserves the total
// and the sample count without inventing boundaries the caller never declared.

import type { MetricPoint, TelemetryAttributes, TelemetrySink } from './types.js';

/** Default bound on distinct label sets kept per metric family; later sets are counted as dropped. */
export const PROMETHEUS_MAX_SERIES_PER_FAMILY = 2000;

/** Options for `PrometheusTelemetrySink`. */
export interface PrometheusTelemetrySinkOptions {
  /** Namespace prefix. Default `code_analyzer_`, the prefix the port already applies. */
  namespace?: string;
  /** Per-family series ceiling. Default `PROMETHEUS_MAX_SERIES_PER_FAMILY`. */
  maxSeriesPerFamily?: number;
}

type FamilyType = 'counter' | 'gauge' | 'histogram';

interface Series {
  readonly labels: string;
  readonly pairs: ReadonlyArray<readonly [string, string]>;
  type: FamilyType;
  /** Counter/gauge: the value. Histogram: the running sum. */
  value: number;
  /** Histogram only. */
  count: number;
}

interface Family {
  readonly metric: string;
  readonly type: FamilyType;
  readonly help: string;
  readonly series: Map<string, Series>;
}

const LABEL_KEY_PATTERN = /[^a-zA-Z0-9_]/g;

/** A label key safe for the exposition format: invalid characters become `_`, a leading digit gets a `k`. */
export function prometheusLabelKey(key: string): string {
  const cleaned = key.replace(LABEL_KEY_PATTERN, '_');
  return /^[0-9]/.test(cleaned) ? `k_${cleaned}` : cleaned;
}

/** A label value escaped for a quoted exposition label: `\`, `"` and newline only, in that order. */
export function prometheusLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

/** Metric name in exposition form: dots to underscores, with `_total` for a counter. */
export function prometheusMetricName(name: string, type: FamilyType): string {
  const base = name.replace(/[^a-zA-Z0-9_:]/g, '_').replace(/^([0-9])/, '_$1');
  return type === 'counter' ? `${base}_total` : base;
}

function renderLabels(labels: ReadonlyArray<readonly [string, string]>): string {
  if (labels.length === 0) return '';
  return `{${labels.map(([key, value]) => `${key}="${value}"`).join(',')}}`;
}

/**
 * An in-memory Prometheus exposition sink.
 *
 * **Counters and histograms aggregate; gauges keep the last value.** Keys are sorted in the rendering, so two
 * scrapes of the same state are byte-identical and a diff of two scrapes is a diff of the numbers.
 */
export class PrometheusTelemetrySink implements TelemetrySink {
  private readonly families = new Map<string, Family>();
  private readonly namespace: string;
  private readonly maxSeriesPerFamily: number;
  /** Label sets refused at the ceiling, so a dropped series is a number rather than a silence. */
  droppedSeries = 0;

  constructor(options: PrometheusTelemetrySinkOptions = {}) {
    this.namespace = options.namespace ?? 'code_analyzer_';
    this.maxSeriesPerFamily = options.maxSeriesPerFamily ?? PROMETHEUS_MAX_SERIES_PER_FAMILY;
  }

  metric(point: MetricPoint): void {
    if (!Number.isFinite(point.value)) return;
    const familyKey = `${point.kind}:${point.name}`;
    let family = this.families.get(familyKey);
    if (family === undefined) {
      const base = this.namespace + point.name.replace(/^code_analyzer\./, '');
      family = {
        metric: base.replace(/\./g, '_'),
        type: point.kind,
        help: `${point.kind} ${point.name}`,
        series: new Map(),
      };
      this.families.set(familyKey, family);
    }
    const pairs = this.labelPairs(point.attributes);
    const labels = renderLabels(pairs);
    const existing = family.series.get(labels);
    if (existing === undefined) {
      if (family.series.size >= this.maxSeriesPerFamily) {
        this.droppedSeries += 1;
        return;
      }
      family.series.set(labels, {
        labels,
        pairs,
        type: point.kind,
        value: point.value,
        count: point.kind === 'histogram' ? 1 : 0,
      });
      return;
    }
    if (point.kind === 'counter') {
      existing.value += point.value;
    } else if (point.kind === 'histogram') {
      existing.value += point.value;
      existing.count += 1;
    } else {
      existing.value = point.value;
    }
  }

  /** Drop every accumulated series. Diagnostics keep counting. */
  reset(): void {
    this.families.clear();
  }

  /** Render the Prometheus text exposition. Empty when nothing has been recorded. */
  render(): string {
    const blocks: string[] = [];
    const families = [...this.families.values()].sort((left, right) =>
      left.metric.localeCompare(right.metric),
    );
    for (const family of families) {
      const lines: string[] = [`# HELP ${family.metric} ${family.help}`];
      const series = [...family.series.values()].sort((left, right) =>
        left.labels.localeCompare(right.labels),
      );
      if (family.type === 'histogram') {
        lines.push(`# TYPE ${family.metric} histogram`);
        for (const entry of series) {
          const inf = renderLabels([['le', '+Inf'], ...entry.pairs]);
          lines.push(`${family.metric}_bucket${inf} ${String(entry.count)}`);
          lines.push(`${family.metric}_sum${entry.labels} ${formatValue(entry.value)}`);
          lines.push(`${family.metric}_count${entry.labels} ${String(entry.count)}`);
        }
      } else {
        const name = prometheusMetricName(family.metric, family.type);
        lines.push(`# TYPE ${name} ${family.type}`);
        for (const entry of series) {
          lines.push(`${name}${entry.labels} ${formatValue(entry.value)}`);
        }
      }
      blocks.push(lines.join('\n'));
    }
    return blocks.length === 0 ? '' : `${blocks.join('\n')}\n`;
  }

  private labelPairs(attributes: TelemetryAttributes): ReadonlyArray<readonly [string, string]> {
    const keys = Object.keys(attributes).sort();
    const pairs: Array<readonly [string, string]> = [];
    for (const key of keys) {
      const value = attributes[key];
      if (value === undefined) continue;
      pairs.push([prometheusLabelKey(key), prometheusLabelValue(String(value))]);
    }
    return pairs;
  }
}

function formatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}
