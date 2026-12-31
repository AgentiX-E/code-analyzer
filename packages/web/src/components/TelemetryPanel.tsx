// @code-analyzer/web — the Telemetry panel: what the server recorded, read back from its own port
//
// Five things on one screen: the counters the port keeps, the host dimensions it stamps, a filter row, the runs
// grouped by trace with each span's duration drawn against the run's own span, the metrics those spans added up
// to, and the events around them. **Nothing here is a measurement of the product** — it is the traffic the server
// itself recorded, so a reader can see which tools ran, how long they took and what a metric came out as. With
// telemetry off or a server that keeps no snapshot, the page says which of the two it is instead of showing zeros.
import React, { useCallback, useEffect, useMemo, useState } from 'react';

import {
  getTelemetrySnapshot,
  type TelemetryEventRecord,
  type TelemetryPoint,
  type TelemetrySnapshot,
  type TelemetrySpan,
} from '../api/telemetry';

/* ------------------------------------------------------------------ */
/*  Pure helpers (exported for direct testing)                         */
/* ------------------------------------------------------------------ */

/** One aggregated metric row: the metric points that share a name, kind, unit and label set. */
export interface MetricRow {
  key: string;
  name: string;
  kind: TelemetryPoint['kind'];
  unit: string | null;
  attributes: Array<[string, string]>;
  count: number;
  sum: number;
  mean: number;
  last: number;
}

/** All spans of one trace, in start order, with the trace's wall-clock extent. */
export interface TraceSummary {
  traceId: string;
  spans: TelemetrySpan[];
  startTime: number;
  endTime: number;
  durationMs: number;
  hasError: boolean;
}

/** A scalar attribute as the panel prints it. Telemetry attributes are strings, numbers or booleans. */
export function attributeValue(value: unknown): string {
  return typeof value === 'string' ? value : String(value);
}

/** A `key=value` list for a map of attributes, or `—` when there are none. */
export function formatAttributes(attributes: Record<string, unknown>): string {
  const keys = Object.keys(attributes).sort();
  if (keys.length === 0) return '—';
  return keys.map((key) => `${key}=${attributeValue(attributes[key])}`).join(', ');
}

/** Case-insensitive substring match on a name; an empty or blank needle matches everything. */
export function matchesName(name: string, needle: string): boolean {
  const trimmed = needle.trim().toLowerCase();
  return trimmed.length === 0 || name.toLowerCase().includes(trimmed);
}

/** Attribute filter: an empty key matches everything, an empty value matches any value of that key. */
export function matchesAttributeFilter(
  attributes: Record<string, unknown>,
  key: string,
  value: string,
): boolean {
  if (key === '') return true;
  if (!(key in attributes)) return false;
  if (value === '') return true;
  return attributeValue(attributes[key]) === value;
}

/** A duration at three scales: sub-millisecond in µs, under a second in ms, longer in s. */
export function formatDuration(milliseconds: number): string {
  if (milliseconds < 1) return `${String(Math.round(milliseconds * 1000))} µs`;
  if (milliseconds < 1000) return `${milliseconds.toFixed(1)} ms`;
  return `${(milliseconds / 1000).toFixed(2)} s`;
}

/** A number at most two decimal places, without a trailing `.0`. */
export function formatNumber(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** The first eight characters of a trace id: enough to tell two runs apart on screen. */
export function shortTraceId(traceId: string): string {
  return traceId.slice(0, 8);
}

/** A span's bar as a share of its trace's extent, floored at 2 % so an instant span stays visible. */
export function barWidth(durationMs: number, totalMs: number): number {
  if (totalMs <= 0) return 100;
  return Math.max(2, Math.min(100, Math.round((durationMs / totalMs) * 100)));
}

/** Every attribute key the snapshot carries anywhere: host dimensions first, then spans, metrics and events. */
export function attributeKeysOf(snapshot: TelemetrySnapshot): string[] {
  const keys = new Set<string>(Object.keys(snapshot.attributes));
  for (const span of snapshot.spans) {
    for (const key of Object.keys(span.attributes)) keys.add(key);
    for (const event of span.events) for (const key of Object.keys(event.attributes)) keys.add(key);
  }
  for (const point of snapshot.points)
    for (const key of Object.keys(point.attributes)) keys.add(key);
  for (const event of snapshot.events)
    for (const key of Object.keys(event.attributes)) keys.add(key);
  return [...keys].sort();
}

/** Aggregate metric points into rows: counters and histograms sum, gauges keep the last reading. */
export function aggregateMetrics(points: readonly TelemetryPoint[]): MetricRow[] {
  const rows = new Map<string, MetricRow>();
  for (const point of points) {
    const attributes = Object.keys(point.attributes)
      .sort()
      .map((key): [string, string] => [key, attributeValue(point.attributes[key])]);
    const key = [
      point.kind,
      point.name,
      point.unit ?? '',
      attributes.map(([name, value]) => `${name}=${value}`).join(','),
    ].join('|');
    let row = rows.get(key);
    if (row === undefined) {
      row = {
        key,
        name: point.name,
        kind: point.kind,
        unit: point.unit ?? null,
        attributes,
        count: 0,
        sum: 0,
        mean: 0,
        last: 0,
      };
      rows.set(key, row);
    }
    row.count += 1;
    row.sum += point.value;
    row.mean = row.sum / row.count;
    row.last = point.value;
  }
  return [...rows.values()].sort(
    (left, right) => left.name.localeCompare(right.name) || left.key.localeCompare(right.key),
  );
}

/** The one number a metric row shows: the sum for counters, the mean for histograms, the last for gauges. */
export function formatMetricValue(row: MetricRow): string {
  if (row.kind === 'counter') return formatNumber(row.sum);
  if (row.kind === 'histogram') return `${formatNumber(row.mean)} avg`;
  return formatNumber(row.last);
}

/** Group spans into traces, newest first, with each trace's spans in start order. */
export function groupTraces(spans: readonly TelemetrySpan[]): TraceSummary[] {
  const byTrace = new Map<string, TelemetrySpan[]>();
  for (const span of spans) {
    const list = byTrace.get(span.traceId);
    if (list === undefined) byTrace.set(span.traceId, [span]);
    else list.push(span);
  }
  const traces: TraceSummary[] = [];
  for (const [traceId, list] of byTrace) {
    const ordered = [...list].sort((left, right) => left.startTime - right.startTime);
    // **Min and Max over the mapped starts/ends, not an accumulator with a first-element fallback**: the list is
    // never empty here, and a `?? 0` fallback would be a branch no test can reach.
    const startTime = Math.min(...ordered.map((span) => span.startTime));
    const endTime = Math.max(...ordered.map((span) => span.endTime));
    traces.push({
      traceId,
      spans: ordered,
      startTime,
      endTime,
      durationMs: Math.max(0, endTime - startTime),
      hasError: ordered.some((span) => span.status === 'error'),
    });
  }
  return traces.sort((left, right) => right.endTime - left.endTime);
}

/* ------------------------------------------------------------------ */
/*  Panel                                                              */
/* ------------------------------------------------------------------ */

const REFRESH_SNAPSHOT_LIMIT = 500;

/** The filter row as one value: the shell writes it into the address bar when any field changes. */
export interface TelemetryFilters {
  readonly name: string;
  readonly attribute: string;
  readonly value: string;
}

export interface TelemetryPanelProps {
  /** The name a link or the shell names; an empty string filters nothing. */
  readonly initialName?: string;
  /** The attribute key a link or the shell names; an empty string matches any key. */
  readonly initialAttribute?: string;
  /** The attribute value a link or the shell names; an empty string matches any value of the key. */
  readonly initialValue?: string;
  /** Reported when any field of the filter row changes, so the shell can write the view into the address bar. */
  readonly onFiltersChange?: (filters: TelemetryFilters) => void;
}

const TelemetryPanel: React.FC<TelemetryPanelProps> = ({
  initialName = '',
  initialAttribute = '',
  initialValue = '',
  onFiltersChange,
}) => {
  const [snapshot, setSnapshot] = useState<TelemetrySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [nameFilter, setNameFilter] = useState<string>(initialName);
  const [attributeKey, setAttributeKey] = useState<string>(initialAttribute);
  const [attributeFilterValue, setAttributeFilterValue] = useState<string>(initialValue);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const next = await getTelemetrySnapshot(REFRESH_SNAPSHOT_LIMIT);
      setSnapshot(next);
      setError(null);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'The snapshot request failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // **A new link (Back, Forward, a hand-edited hash) replaces the filter row.** The three fields follow the props
  // the shell hands down, so the address bar and the panel can never hold two different filters.
  useEffect(() => {
    setNameFilter(initialName);
  }, [initialName]);
  useEffect(() => {
    setAttributeKey(initialAttribute);
  }, [initialAttribute]);
  useEffect(() => {
    setAttributeFilterValue(initialValue);
  }, [initialValue]);

  // A change to one field reports the whole row: name, key and value travel together as one link.
  const changeName = (name: string): void => {
    setNameFilter(name);
    onFiltersChange?.({ name, attribute: attributeKey, value: attributeFilterValue });
  };
  const changeAttribute = (attribute: string): void => {
    setAttributeKey(attribute);
    onFiltersChange?.({ name: nameFilter, attribute, value: attributeFilterValue });
  };
  const changeValue = (value: string): void => {
    setAttributeFilterValue(value);
    onFiltersChange?.({ name: nameFilter, attribute: attributeKey, value });
  };

  const records = snapshot !== null && snapshot.recording;
  const spans = snapshot?.spans ?? [];
  const points = snapshot?.points ?? [];
  const events = snapshot?.events ?? [];
  const attributeKeys = useMemo(
    () => (snapshot === null ? [] : attributeKeysOf(snapshot)),
    [snapshot],
  );
  const traces = useMemo(
    () =>
      groupTraces(spans).filter((trace) =>
        trace.spans.some(
          (span) =>
            matchesName(span.name, nameFilter) &&
            matchesAttributeFilter(span.attributes, attributeKey, attributeFilterValue),
        ),
      ),
    [spans, nameFilter, attributeKey, attributeFilterValue],
  );
  const selectedTrace =
    traces.find((trace) => trace.traceId === selectedTraceId) ?? traces[0] ?? null;
  const visibleSpans =
    selectedTrace === null
      ? []
      : selectedTrace.spans.filter(
          (span) =>
            matchesName(span.name, nameFilter) &&
            matchesAttributeFilter(span.attributes, attributeKey, attributeFilterValue),
        );
  const visiblePoints = points.filter(
    (point) =>
      matchesName(point.name, nameFilter) &&
      matchesAttributeFilter(point.attributes, attributeKey, attributeFilterValue),
  );
  const metricRows = aggregateMetrics(visiblePoints);
  const visibleEvents = events.filter(
    (event: TelemetryEventRecord) =>
      matchesName(event.name, nameFilter) &&
      matchesAttributeFilter(event.attributes, attributeKey, attributeFilterValue),
  );
  const diagnostics = snapshot?.diagnostics ?? null;

  return (
    <div className="telemetry-panel" data-testid="telemetry-panel">
      <header className="telemetry-panel__header">
        <div>
          <h2>Telemetry</h2>
          <p>
            What this server recorded on its own telemetry port: the spans of its runs, the metric
            points they added up to, and the events around them. Telemetry never changes an answer.
          </p>
        </div>
        <button
          type="button"
          className="btn-primary"
          disabled={loading}
          onClick={() => {
            void load();
          }}
        >
          {loading ? 'Reading…' : 'Refresh'}
        </button>
      </header>

      {error !== null && (
        <div className="telemetry-panel__error" role="alert">
          {error}
        </div>
      )}

      {error === null && snapshot === null && (
        <div className="telemetry-panel__empty" role="status">
          Reading the snapshot…
        </div>
      )}

      {snapshot !== null && !snapshot.recording && (
        <section className="telemetry-panel__note" role="status">
          {snapshot.enabled ? (
            <>
              <p>Telemetry is on, but this server keeps no snapshot.</p>
              <p>
                Set <code>telemetry.snapshot.enabled</code> to keep recent spans, metric points and
                events here.
              </p>
            </>
          ) : (
            <>
              <p>Telemetry is off.</p>
              <p>
                Start the server with <code>CODE_ANALYZER_TELEMETRY=all</code> or set{' '}
                <code>telemetry.mode</code> to record spans, metrics and events.
              </p>
            </>
          )}
        </section>
      )}

      {snapshot !== null && records && (
        <>
          <dl className="telemetry-panel__stats" aria-label="What the recorder holds">
            <div className="telemetry-panel__stat">
              <dt>Spans</dt>
              <dd>{String(snapshot.totals.spans)}</dd>
            </div>
            <div className="telemetry-panel__stat">
              <dt>Metric points</dt>
              <dd>{String(snapshot.totals.points)}</dd>
            </div>
            <div className="telemetry-panel__stat">
              <dt>Events</dt>
              <dd>{String(snapshot.totals.events)}</dd>
            </div>
            <div className="telemetry-panel__stat">
              <dt>Evicted from the ring</dt>
              <dd>
                {String(snapshot.evicted.spans + snapshot.evicted.points + snapshot.evicted.events)}
              </dd>
            </div>
            <div className="telemetry-panel__stat">
              <dt>Sink errors</dt>
              <dd>{String(diagnostics?.sinkErrors ?? 0)}</dd>
            </div>
          </dl>

          <section className="telemetry-panel__section" aria-labelledby="telemetry-dimensions">
            <h3 id="telemetry-dimensions">Host dimensions</h3>
            {Object.keys(snapshot.attributes).length === 0 ? (
              <p className="telemetry-panel__muted">No host dimensions were set.</p>
            ) : (
              <ul className="telemetry-panel__chips">
                {Object.keys(snapshot.attributes)
                  .sort()
                  .map((key) => (
                    <li key={key} className="telemetry-panel__chip">
                      <code>{key}</code>={attributeValue(snapshot.attributes[key])}
                    </li>
                  ))}
              </ul>
            )}
          </section>

          <section className="telemetry-panel__filters" aria-label="Filters">
            <label className="telemetry-panel__filter">
              <span>Name</span>
              <input
                aria-label="Filter by name"
                placeholder="span, metric or event"
                value={nameFilter}
                onChange={(event) => changeName(event.target.value)}
              />
            </label>
            <label className="telemetry-panel__filter">
              <span>Attribute</span>
              <select
                aria-label="Attribute key"
                value={attributeKey}
                onChange={(event) => changeAttribute(event.target.value)}
              >
                <option value="">Any attribute</option>
                {attributeKeys.map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            </label>
            <label className="telemetry-panel__filter">
              <span>Value</span>
              <input
                aria-label="Attribute value"
                placeholder="any value"
                value={attributeFilterValue}
                onChange={(event) => changeValue(event.target.value)}
              />
            </label>
          </section>

          <section className="telemetry-panel__section" aria-labelledby="telemetry-runs">
            <div className="telemetry-panel__section-head">
              <h3 id="telemetry-runs">Runs</h3>
              <span className="telemetry-panel__muted">
                {String(traces.length)} of {String(groupTraces(spans).length)} traces ·{' '}
                {String(visibleSpans.length)} spans shown
              </span>
            </div>
            {traces.length === 0 ? (
              <p className="telemetry-panel__empty">
                {spans.length === 0 ? 'Nothing recorded yet.' : 'No span matches the filters.'}
              </p>
            ) : (
              <>
                <div className="telemetry-panel__trace-list" role="group" aria-label="Traces">
                  {traces.map((trace) => (
                    <button
                      key={trace.traceId}
                      type="button"
                      className={`telemetry-panel__trace${trace.traceId === selectedTrace?.traceId ? ' active' : ''}`}
                      onClick={() => setSelectedTraceId(trace.traceId)}
                    >
                      <code>{shortTraceId(trace.traceId)}</code>
                      <span>{String(trace.spans.length)} spans</span>
                      <span>{formatDuration(trace.durationMs)}</span>
                      {trace.hasError && <span className="telemetry-panel__error-mark">error</span>}
                    </button>
                  ))}
                </div>
                {selectedTrace !== null && (
                  <ol className="telemetry-panel__spans" aria-label="Spans of the selected run">
                    {visibleSpans.map((span) => (
                      <li key={span.spanId} className="telemetry-panel__span">
                        <div className="telemetry-panel__span-head">
                          <code className="telemetry-panel__span-name">{span.name}</code>
                          <span
                            className={`telemetry-panel__badge telemetry-panel__badge--${span.status ?? 'unset'}`}
                          >
                            {span.status ?? 'unset'}
                          </span>
                          <span className="telemetry-panel__muted">
                            {formatDuration(span.durationMs)}
                          </span>
                        </div>
                        <div className="telemetry-panel__bar" aria-hidden="true">
                          <span
                            style={{
                              width: `${String(barWidth(span.durationMs, selectedTrace.durationMs))}%`,
                            }}
                          />
                        </div>
                        {Object.keys(span.attributes).length > 0 && (
                          <p className="telemetry-panel__attributes">
                            {formatAttributes(span.attributes)}
                          </p>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </>
            )}
          </section>

          <section className="telemetry-panel__section" aria-labelledby="telemetry-metrics">
            <h3 id="telemetry-metrics">Metrics</h3>
            {metricRows.length === 0 ? (
              <p className="telemetry-panel__empty">No metric points match.</p>
            ) : (
              <div className="telemetry-panel__table-wrap">
                <table className="telemetry-panel__table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Kind</th>
                      <th>Dimensions</th>
                      <th>Points</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {metricRows.map((row) => (
                      <tr key={row.key}>
                        <td>
                          <code>
                            {row.name}
                            {row.unit === null ? '' : ` (${row.unit})`}
                          </code>
                        </td>
                        <td>{row.kind}</td>
                        <td>
                          {row.attributes.map(([key, value]) => `${key}=${value}`).join(', ') ||
                            '—'}
                        </td>
                        <td>{String(row.count)}</td>
                        <td>{formatMetricValue(row)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="telemetry-panel__section" aria-labelledby="telemetry-events">
            <h3 id="telemetry-events">Events</h3>
            {visibleEvents.length === 0 ? (
              <p className="telemetry-panel__empty">No events match.</p>
            ) : (
              <ul className="telemetry-panel__events">
                {visibleEvents
                  .slice(-50)
                  .reverse()
                  .map((event, index) => (
                    <li key={`${event.name}:${String(event.time)}:${String(index)}`}>
                      <span
                        className={`telemetry-panel__level telemetry-panel__level--${event.level}`}
                      >
                        {event.level}
                      </span>
                      <code>{event.name}</code>
                      <span className="telemetry-panel__muted">
                        {formatAttributes(event.attributes)}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default TelemetryPanel;
