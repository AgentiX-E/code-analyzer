// @code-analyzer/web — Telemetry panel tests: pure helpers, the three read states, filters and trace selection
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import TelemetryPanel, {
  aggregateMetrics,
  attributeKeysOf,
  attributeValue,
  barWidth,
  formatAttributes,
  formatDuration,
  formatMetricValue,
  formatNumber,
  groupTraces,
  matchesAttributeFilter,
  matchesName,
  shortTraceId,
} from '../components/TelemetryPanel';

import type { TelemetryPoint, TelemetrySnapshot, TelemetrySpan } from '../api/telemetry';

const mockFetch = vi.fn();
global.fetch = mockFetch;

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, statusText: 'OK', json: async () => body };
}

function span(overrides: Partial<TelemetrySpan> & { spanId: string }): TelemetrySpan {
  return {
    name: 'mcp.tool',
    traceId: 'aaaa1111bbbb2222',
    kind: 'server',
    attributes: {},
    events: [],
    errors: [],
    status: 'ok',
    startTime: 1000,
    endTime: 1005,
    durationMs: 5,
    ...overrides,
  };
}

function point(overrides: Partial<TelemetryPoint> = {}): TelemetryPoint {
  return {
    kind: 'counter',
    name: 'code_analyzer.mcp.tool.calls',
    value: 1,
    attributes: {},
    time: 1,
    ...overrides,
  };
}

const SNAPSHOT: TelemetrySnapshot = {
  enabled: true,
  recording: true,
  attributes: { 'deployment.environment': 'test', 'service.name': 'code-analyzer' },
  diagnostics: { droppedAttributes: 0, truncatedValues: 0, droppedPoints: 0, sinkErrors: 2 },
  limit: 500,
  totals: { spans: 3, points: 4, events: 2 },
  evicted: { spans: 1, points: 2, events: 0 },
  spans: [
    span({
      spanId: 's1',
      name: 'mcp.tool',
      startTime: 1000,
      endTime: 1005,
      durationMs: 5,
      attributes: {
        'mcp.method.name': 'tools/call',
        tool: 'inspect_file',
        outcome: 'ok',
        'deployment.environment': 'test',
      },
      events: [{ name: 'inside.span', attributes: { note: 'x' }, time: 1001 }],
    }),
    span({
      spanId: 's2',
      name: 'pipeline.phase',
      startTime: 1000,
      endTime: 1050,
      durationMs: 50,
      status: 'error',
      attributes: { phase: 'parse' },
    }),
    span({
      spanId: 's3',
      name: 'pipeline.run',
      traceId: 'cccc3333dddd4444',
      startTime: 2000,
      endTime: 2000.4,
      durationMs: 0.4,
      status: undefined,
      attributes: {},
    }),
  ],
  points: [
    point({ value: 1, attributes: { tool: 'inspect_file', outcome: 'ok' } }),
    point({ value: 1, attributes: { tool: 'inspect_file', outcome: 'ok' } }),
    point({
      kind: 'histogram',
      name: 'code_analyzer.mcp.tool.duration',
      value: 0.005,
      unit: 's',
      attributes: { tool: 'inspect_file', outcome: 'ok' },
    }),
    point({ kind: 'gauge', name: 'code_analyzer.queue.depth', value: 3 }),
  ],
  events: [
    { name: 'pipeline.phase.failed', level: 'warn', attributes: { phase: 'parse' }, time: 123 },
    { name: 'llm.retry', level: 'info', attributes: {}, time: 124 },
  ],
};

function emptySnapshot(overrides: Partial<TelemetrySnapshot> = {}): TelemetrySnapshot {
  return {
    enabled: true,
    recording: true,
    attributes: {},
    diagnostics: null,
    limit: 500,
    totals: { spans: 0, points: 0, events: 0 },
    evicted: { spans: 0, points: 0, events: 0 },
    spans: [],
    points: [],
    events: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('telemetry helpers', () => {
  it('prints scalar attributes and key=value lists', () => {
    expect(attributeValue('text')).toBe('text');
    expect(attributeValue(7)).toBe('7');
    expect(formatAttributes({})).toBe('—');
    expect(formatAttributes({ b: 2, a: 'x' })).toBe('a=x, b=2');
  });

  it('matches names case-insensitively and treats a blank needle as everything', () => {
    expect(matchesName('mcp.tool', '')).toBe(true);
    expect(matchesName('mcp.tool', '  ')).toBe(true);
    expect(matchesName('mcp.tool', 'MCP')).toBe(true);
    expect(matchesName('mcp.tool', 'review')).toBe(false);
  });

  it('filters attributes by key and optional value', () => {
    const attributes = { tool: 'inspect_file', outcome: 'ok', count: 3 };
    expect(matchesAttributeFilter(attributes, '', 'anything')).toBe(true);
    expect(matchesAttributeFilter(attributes, 'missing', '')).toBe(false);
    expect(matchesAttributeFilter(attributes, 'tool', '')).toBe(true);
    expect(matchesAttributeFilter(attributes, 'tool', 'inspect_file')).toBe(true);
    expect(matchesAttributeFilter(attributes, 'tool', 'other')).toBe(false);
    expect(matchesAttributeFilter(attributes, 'count', '3')).toBe(true);
  });

  it('formats durations at three scales and numbers to two places', () => {
    expect(formatDuration(0.4)).toBe('400 µs');
    expect(formatDuration(5)).toBe('5.0 ms');
    expect(formatDuration(1250)).toBe('1.25 s');
    expect(formatNumber(3)).toBe('3');
    expect(formatNumber(1.234)).toBe('1.23');
    expect(shortTraceId('aaaa1111bbbb2222')).toBe('aaaa1111');
  });

  it('draws a bar relative to the trace, full when the trace has no width, floored at 2 %', () => {
    expect(barWidth(5, 0)).toBe(100);
    expect(barWidth(5, 50)).toBe(10);
    expect(barWidth(0.1, 50)).toBe(2);
    expect(barWidth(60, 50)).toBe(100);
  });

  it('names every attribute key anywhere in the snapshot, sorted', () => {
    expect(attributeKeysOf(SNAPSHOT)).toEqual([
      'deployment.environment',
      'mcp.method.name',
      'note',
      'outcome',
      'phase',
      'service.name',
      'tool',
    ]);
  });

  it('aggregates metric points per kind, unit and label set', () => {
    const rows = aggregateMetrics(SNAPSHOT.points);
    expect(rows.map((row) => [row.name, row.kind, row.count, row.sum, row.last])).toEqual([
      ['code_analyzer.mcp.tool.calls', 'counter', 2, 2, 1],
      ['code_analyzer.mcp.tool.duration', 'histogram', 1, 0.005, 0.005],
      ['code_analyzer.queue.depth', 'gauge', 1, 3, 3],
    ]);
    expect(rows[0]?.attributes).toEqual([
      ['outcome', 'ok'],
      ['tool', 'inspect_file'],
    ]);
    expect(rows[0]?.unit).toBeNull();
    expect(rows[1]?.unit).toBe('s');
    expect(rows[2]?.attributes).toEqual([]);
    expect(rows[2]?.mean).toBe(3);
    expect(rows.map(formatMetricValue)).toEqual(['2', '0.01 avg', '3']);
  });

  it('orders two rows of the same metric by their label set', () => {
    const rows = aggregateMetrics([
      point({ value: 1, attributes: { tool: 'zeta' } }),
      point({ value: 2, attributes: { tool: 'alpha' } }),
    ]);
    expect(rows.map((row) => row.attributes)).toEqual([[['tool', 'alpha']], [['tool', 'zeta']]]);
    expect(rows.map((row) => row.sum)).toEqual([2, 1]);
  });

  it('groups spans into traces, newest first, each in start order with its error flag', () => {
    const traces = groupTraces(SNAPSHOT.spans);
    expect(traces.map((trace) => trace.traceId)).toEqual(['cccc3333dddd4444', 'aaaa1111bbbb2222']);
    const first = traces[1]!;
    expect(first.spans.map((entry) => entry.spanId)).toEqual(['s1', 's2']);
    expect(first.durationMs).toBe(50);
    expect(first.hasError).toBe(true);
    expect(traces[0]?.hasError).toBe(false);
    expect(traces[0]?.durationMs).toBeCloseTo(0.4);
  });

  it('sorts spans by start time when a later span was recorded first', () => {
    const traces = groupTraces([
      span({ spanId: 'late', traceId: 't', startTime: 300, endTime: 310, durationMs: 10 }),
      span({ spanId: 'early', traceId: 't', startTime: 100, endTime: 100, durationMs: 0 }),
    ]);
    expect(traces[0]?.spans.map((entry) => entry.spanId)).toEqual(['early', 'late']);
    expect(traces[0]?.startTime).toBe(100);
    expect(traces[0]?.endTime).toBe(310);
    expect(traces[0]?.durationMs).toBe(210);
  });
});

describe('the Telemetry panel', () => {
  it('reads the snapshot on mount and draws counters, dimensions, runs, metrics and events', async () => {
    mockFetch.mockResolvedValue(jsonResponse(SNAPSHOT));
    const { container } = render(<TelemetryPanel />);
    await waitFor(() => expect(screen.getByText('Runs')).toBeInTheDocument());

    expect(mockFetch).toHaveBeenCalledWith('/api/v1/telemetry/snapshot?limit=500');
    expect(screen.getByRole('heading', { name: 'Telemetry' })).toBeInTheDocument();
    // Five counters: three totals, evictions summed across families, and sink errors from diagnostics.
    const stats = [...container.querySelectorAll('.telemetry-panel__stat dd')].map(
      (node) => node.textContent,
    );
    expect(stats).toEqual(['3', '4', '2', '3', '2']);
    const chips = [...container.querySelectorAll('.telemetry-panel__chip')].map(
      (node) => node.textContent,
    );
    expect(chips).toEqual(['deployment.environment=test', 'service.name=code-analyzer']);
    expect(screen.getByText('2 of 2 traces · 1 spans shown')).toBeInTheDocument();
    // The newest trace is selected first and shows its single span with the unset badge.
    expect(screen.getByText('pipeline.run')).toBeInTheDocument();
    expect(screen.getByText('unset')).toBeInTheDocument();
    // The metric table shows every aggregated row with its value and dimensions.
    expect(screen.getByText('code_analyzer.mcp.tool.calls')).toBeInTheDocument();
    expect(screen.getByText('0.01 avg')).toBeInTheDocument();
    expect(screen.getAllByText('outcome=ok, tool=inspect_file')).toHaveLength(2);
    expect(screen.getByText('code_analyzer.mcp.tool.duration (s)')).toBeInTheDocument();
    expect(screen.getByText('code_analyzer.queue.depth')).toBeInTheDocument();
    expect(screen.getByText('pipeline.phase.failed')).toBeInTheDocument();
    expect(screen.getByText('llm.retry')).toBeInTheDocument();
  });

  it('selects a trace, draws its spans with attributes and error badge, and refreshes', async () => {
    mockFetch.mockResolvedValue(jsonResponse(SNAPSHOT));
    render(<TelemetryPanel />);
    await waitFor(() => expect(screen.getByText('Runs')).toBeInTheDocument());

    const older = screen.getByText('aaaa1111').closest('button')!;
    fireEvent.click(older);
    expect(older.className).toContain('active');
    expect(screen.getByText('mcp.tool')).toBeInTheDocument();
    expect(screen.getByText('pipeline.phase')).toBeInTheDocument();
    expect(screen.getByText('2 of 2 traces · 2 spans shown')).toBeInTheDocument();
    // The trace chip and the span badge both carry the error state.
    expect(screen.getAllByText('error')).toHaveLength(2);
    expect(
      screen.getByText(
        'deployment.environment=test, mcp.method.name=tools/call, outcome=ok, tool=inspect_file',
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  });

  it('filters runs, metrics and events by name and by an attribute key and value', async () => {
    mockFetch.mockResolvedValue(jsonResponse(SNAPSHOT));
    render(<TelemetryPanel />);
    await waitFor(() => expect(screen.getByText('Runs')).toBeInTheDocument());

    const nameInput = screen.getByLabelText('Filter by name');
    fireEvent.change(nameInput, { target: { value: 'mcp.tool' } });
    // Only the mcp.tool span/trace and the two mcp.tool metric rows survive; the gauge and events do not match.
    expect(screen.getByText('mcp.tool')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 traces · 1 spans shown')).toBeInTheDocument();
    expect(screen.getByText('No events match.')).toBeInTheDocument();
    expect(screen.getByText('code_analyzer.mcp.tool.calls')).toBeInTheDocument();
    expect(screen.queryByText('code_analyzer.queue.depth')).not.toBeInTheDocument();

    fireEvent.change(nameInput, { target: { value: 'nothing-matches' } });
    expect(screen.getByText('No metric points match.')).toBeInTheDocument();
    expect(screen.getByText('No span matches the filters.')).toBeInTheDocument();

    fireEvent.change(nameInput, { target: { value: '' } });
    const attributeSelect = screen.getByLabelText('Attribute key');
    fireEvent.change(attributeSelect, { target: { value: 'tool' } });
    const valueInput = screen.getByLabelText('Attribute value');
    fireEvent.change(valueInput, { target: { value: 'inspect_file' } });
    expect(screen.getByText('mcp.tool')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 traces · 1 spans shown')).toBeInTheDocument();

    fireEvent.change(valueInput, { target: { value: 'other' } });
    expect(screen.getByText('No span matches the filters.')).toBeInTheDocument();
    expect(screen.getByText('No metric points match.')).toBeInTheDocument();
  });

  it('shows the empty states of an empty recording, with zero sink errors and no dimensions', async () => {
    mockFetch.mockResolvedValue(jsonResponse(emptySnapshot()));
    const { container } = render(<TelemetryPanel />);
    await waitFor(() => expect(screen.getByText('Nothing recorded yet.')).toBeInTheDocument());
    expect(screen.getByText('No host dimensions were set.')).toBeInTheDocument();
    expect(screen.getByText('No metric points match.')).toBeInTheDocument();
    expect(screen.getByText('No events match.')).toBeInTheDocument();
    const stats = [...container.querySelectorAll('.telemetry-panel__stat dd')].map(
      (node) => node.textContent,
    );
    expect(stats).toEqual(['0', '0', '0', '0', '0']);
  });

  it('explains telemetry that is off, and telemetry that is on without a snapshot', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(emptySnapshot({ enabled: false, recording: false })),
    );
    const view = render(<TelemetryPanel />);
    await waitFor(() => expect(screen.getByText('Telemetry is off.')).toBeInTheDocument());
    expect(screen.getByText(/CODE_ANALYZER_TELEMETRY=all/)).toBeInTheDocument();
    expect(screen.queryByText('Runs')).not.toBeInTheDocument();
    view.unmount();

    mockFetch.mockResolvedValueOnce(
      jsonResponse(emptySnapshot({ enabled: true, recording: false })),
    );
    render(<TelemetryPanel />);
    await waitFor(() =>
      expect(
        screen.getByText('Telemetry is on, but this server keeps no snapshot.'),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/telemetry\.snapshot\.enabled/)).toBeInTheDocument();
  });

  it('shows a pending state while the first read is in flight, then draws the answer', async () => {
    let resolveFetch: (value: unknown) => void = () => undefined;
    mockFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    render(<TelemetryPanel />);
    expect(screen.getByText('Reading the snapshot…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reading…' })).toBeDisabled();
    await act(async () => {
      resolveFetch(jsonResponse(emptySnapshot()));
    });
    await waitFor(() => expect(screen.getByText('Nothing recorded yet.')).toBeInTheDocument());
  });

  it('surfaces a failed read as an alert and recovers on retry', async () => {
    mockFetch.mockRejectedValueOnce(new Error('snapshot unreachable'));
    render(<TelemetryPanel />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('snapshot unreachable'));
    mockFetch.mockResolvedValueOnce(jsonResponse(SNAPSHOT));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByText('Runs')).toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uses a plain message when the rejection is not an Error', async () => {
    mockFetch.mockRejectedValueOnce('plain rejection');
    render(<TelemetryPanel />);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('The snapshot request failed'),
    );
  });

  it('opens with the filter row a link names, reports every change and follows the link again', async () => {
    mockFetch.mockResolvedValue(jsonResponse(SNAPSHOT));
    const onFiltersChange = vi.fn();
    const view = render(
      <TelemetryPanel
        initialName="mcp.tool"
        initialAttribute="tool"
        initialValue="inspect_file"
        onFiltersChange={onFiltersChange}
      />,
    );
    await waitFor(() => expect(screen.getByText('Runs')).toBeInTheDocument());

    // The link's filters are the panel's first state: the name, the key and the value are already set and applied.
    const nameInput = screen.getByLabelText('Filter by name');
    const attributeSelect = screen.getByLabelText('Attribute key');
    const valueInput = screen.getByLabelText('Attribute value');
    expect(nameInput).toHaveValue('mcp.tool');
    expect(attributeSelect).toHaveValue('tool');
    expect(valueInput).toHaveValue('inspect_file');
    expect(screen.getByText('1 of 2 traces · 1 spans shown')).toBeInTheDocument();

    // Each field reports the whole row, so the shell writes one coherent link.
    fireEvent.change(nameInput, { target: { value: 'mcp' } });
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      name: 'mcp',
      attribute: 'tool',
      value: 'inspect_file',
    });
    fireEvent.change(attributeSelect, { target: { value: 'outcome' } });
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      name: 'mcp',
      attribute: 'outcome',
      value: 'inspect_file',
    });
    fireEvent.change(valueInput, { target: { value: 'ok' } });
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      name: 'mcp',
      attribute: 'outcome',
      value: 'ok',
    });

    // A new link (Back, Forward, a hand-edited hash) replaces the row instead of keeping the old text.
    view.rerender(
      <TelemetryPanel
        initialName=""
        initialAttribute=""
        initialValue=""
        onFiltersChange={onFiltersChange}
      />,
    );
    expect(screen.getByLabelText('Filter by name')).toHaveValue('');
    expect(screen.getByLabelText('Attribute key')).toHaveValue('');
    expect(screen.getByLabelText('Attribute value')).toHaveValue('');
    expect(screen.getByText('2 of 2 traces · 1 spans shown')).toBeInTheDocument();
  });
});
