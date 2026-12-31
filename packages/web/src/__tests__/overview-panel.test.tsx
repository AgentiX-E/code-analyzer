// @code-analyzer/web — Overview panel tests
// Story: a reader opens the product and lands on one screen that says what the engine does (six user-story lanes),
// what the server currently holds (live numbers from its own store and health route), how an answer travels, and
// one click to every tab that does the work. Nothing is invented: the numbers on the tiles are the hook payloads'
// own, and a value that has not arrived reads `—` with its reason rather than `0`.
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import OverviewPanel from '../components/OverviewPanel';
import { CAPABILITY_LANES, PIPELINE_STAGES, QUICK_ACTIONS } from '../overview';
import { formatCount, formatUptime, serverState, type ServerState } from '../overview';
import { TAB_LABELS, TAB_ORDER, type Tab } from '../tabs';

import type { HealthResponse, ToolInfo } from '../api/client';
import type { UseApiHealthResult } from '../hooks/useApiHealth';
import type { UseGraphStatsResult } from '../hooks/useGraphStats';
import type { UseToolListResult } from '../hooks/useToolList';

const { useApiHealthMock, useGraphStatsMock, useToolListMock } = vi.hoisted(() => ({
  useApiHealthMock: vi.fn(),
  useGraphStatsMock: vi.fn(),
  useToolListMock: vi.fn(),
}));

vi.mock('../hooks', () => ({
  useApiHealth: useApiHealthMock,
  useGraphStats: useGraphStatsMock,
  useToolList: useToolListMock,
}));

function health(overrides: Partial<HealthResponse> = {}): HealthResponse {
  return {
    status: 'ok',
    timestamp: '2026-12-29T00:00:00Z',
    uptime: 65000,
    version: '0.1.0',
    name: 'code-analyzer',
    environment: 'production',
    checks: {
      server: { status: 'ok', uptime: 65000 },
      memory: { status: 'ok', heapUsedMB: 64, heapTotalMB: 512, rssMB: 128 },
    },
    ...overrides,
  };
}

const HEALTH_OK: UseApiHealthResult = {
  data: health(),
  loading: false,
  error: null,
  refetch: vi.fn(),
};

const STATS_OK: UseGraphStatsResult = {
  data: { nodes: 1234, edges: 5678, files: 10, projects: ['alpha'] },
  loading: false,
  error: null,
  refetch: vi.fn(),
};

const TOOLS: ToolInfo[] = [
  { name: 'analyze_repository', description: 'Index a checkout', category: 'analysis' },
  { name: 'ask_codebase', description: 'Ask the graph', category: 'analysis' },
  { name: 'index_status', description: 'Index status', category: 'all' },
];

const TOOLS_OK: UseToolListResult = {
  data: TOOLS,
  loading: false,
  error: null,
  byCategory: { analysis: TOOLS.slice(0, 2), all: TOOLS.slice(2) },
  refetch: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  useApiHealthMock.mockReturnValue(HEALTH_OK);
  useGraphStatsMock.mockReturnValue(STATS_OK);
  useToolListMock.mockReturnValue(TOOLS_OK);
});

function renderPanel(): { navigated: Tab[]; onNavigate: (tab: Tab) => void } {
  const navigated: Tab[] = [];
  const onNavigate = (tab: Tab): void => {
    navigated.push(tab);
  };
  render(<OverviewPanel onNavigate={onNavigate} />);
  return { navigated, onNavigate };
}

describe('the Overview first screen', () => {
  it('draws the six lanes with their asks, capabilities and open button', () => {
    renderPanel();
    expect(
      screen.getByRole('heading', { name: 'Six things you can ask it to do' }),
    ).toBeInTheDocument();
    expect(CAPABILITY_LANES).toHaveLength(6);
    for (const lane of CAPABILITY_LANES) {
      expect(screen.getByText(lane.ask)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: lane.title })).toBeInTheDocument();
      for (const capability of lane.capabilities) {
        expect(screen.getByText(capability)).toBeInTheDocument();
      }
    }
  });

  it('opens each lane’s tab from its own button', () => {
    const { navigated } = renderPanel();
    for (const lane of CAPABILITY_LANES) {
      fireEvent.click(screen.getByText(`${lane.action} →`));
    }
    expect(navigated).toEqual(CAPABILITY_LANES.map((lane) => lane.tab));
  });

  it('reaches every other tab from the screen, with no dead end among the thirteen', () => {
    // **The screen is a map of the product**, so every tab but itself is one click away from it: a lane, a quick
    // action, a related chip or a pipeline stage. Collecting what the buttons actually call proves the map is closed.
    const { navigated } = renderPanel();
    const buttons = screen.getAllByRole('button');
    for (const button of buttons) fireEvent.click(button);
    const reached = new Set(navigated);
    const expected = TAB_ORDER.filter((tab) => tab !== 'overview');
    for (const tab of expected) {
      expect(reached.has(tab)).toBe(true);
    }
    // And every tab the screen draws is a real tab with a label.
    for (const tab of reached) expect(TAB_LABELS[tab]).toBeTruthy();
  });

  it('draws each quick action and sends the click to its tab', () => {
    const { navigated } = renderPanel();
    for (const action of QUICK_ACTIONS) {
      fireEvent.click(screen.getByText(action.label));
    }
    expect(navigated).toEqual(QUICK_ACTIONS.map((action) => action.tab));
  });

  it('draws the pipeline in order and opens the tab each stage names', () => {
    const { navigated } = renderPanel();
    expect(screen.getByRole('heading', { name: 'How an answer travels' })).toBeInTheDocument();
    for (const stage of PIPELINE_STAGES) {
      fireEvent.click(screen.getByText(stage.detail));
    }
    expect(navigated).toEqual(PIPELINE_STAGES.map((stage) => stage.tab));
  });

  it('reads the server’s own numbers onto the tiles', () => {
    renderPanel();
    expect(screen.getByText('Server online')).toBeInTheDocument();
    expect(screen.getByText('code-analyzer 0.1.0 · production')).toBeInTheDocument();
    // The tiles are read inside the live-numbers list, because the pipeline's step badges also say 1..7.
    const tiles = within(screen.getByLabelText('Live server numbers'));
    expect(tiles.getByText('1,234')).toBeInTheDocument();
    expect(tiles.getByText('5,678')).toBeInTheDocument();
    expect(tiles.getByText('10')).toBeInTheDocument();
    expect(tiles.getByText('3')).toBeInTheDocument();
    expect(tiles.getByText('2')).toBeInTheDocument();
    expect(tiles.getByText('1m')).toBeInTheDocument();
    expect(useApiHealthMock).toHaveBeenCalledWith(15_000);
  });

  it('says a value has not arrived rather than drawing a zero', () => {
    useApiHealthMock.mockReturnValue({
      data: null,
      loading: true,
      error: null,
      refetch: vi.fn(),
    });
    useGraphStatsMock.mockReturnValue({
      data: null,
      loading: true,
      error: null,
      refetch: vi.fn(),
    });
    useToolListMock.mockReturnValue({
      data: [],
      loading: true,
      error: null,
      byCategory: {},
      refetch: vi.fn(),
    });
    renderPanel();
    expect(screen.getByText('Checking the server')).toBeInTheDocument();
    expect(screen.queryByText('Server online')).not.toBeInTheDocument();
    // Six tiles, each a dash while its source is still being read.
    expect(screen.getAllByText('—')).toHaveLength(6);
    expect(screen.getAllByText('reading the index…')).toHaveLength(3);
    expect(screen.getAllByText('reading the registry…')).toHaveLength(2);
  });

  it('reports a degraded server and an unreachable one differently', () => {
    useApiHealthMock.mockReturnValue({
      data: health({ status: 'degraded' }),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const { unmount } = render(<OverviewPanel onNavigate={vi.fn()} />);
    expect(screen.getByText('Server degraded')).toBeInTheDocument();
    unmount();

    useApiHealthMock.mockReturnValue({
      data: health(),
      loading: false,
      error: 'fetch failed',
      refetch: vi.fn(),
    });
    render(<OverviewPanel onNavigate={vi.fn()} />);
    // **A failed poll outranks the stale payload the hook still holds.**
    expect(screen.getByText('Server unreachable')).toBeInTheDocument();
    expect(screen.getByText('health unavailable')).toBeInTheDocument();
  });

  it('names an unavailable index and tool list without hiding the screen', () => {
    useGraphStatsMock.mockReturnValue({
      data: null,
      loading: false,
      error: 'No graph store available',
      refetch: vi.fn(),
    });
    useToolListMock.mockReturnValue({
      data: [],
      loading: false,
      error: 'tools unavailable',
      byCategory: {},
      refetch: vi.fn(),
    });
    renderPanel();
    expect(screen.getAllByText('index unavailable')).toHaveLength(3);
    expect(screen.getAllByText('tool list unavailable')).toHaveLength(2);
    expect(screen.getAllByText('—')).toHaveLength(5);
    // The lanes stay clickable when the server is not answering.
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
  });
});

describe('the Overview helpers', () => {
  it('formats uptime at the largest two units that fit', () => {
    expect(formatUptime(0)).toBe('0s');
    expect(formatUptime(-500)).toBe('0s');
    expect(formatUptime(59_999)).toBe('59s');
    expect(formatUptime(60_000)).toBe('1m');
    expect(formatUptime(3_599_000)).toBe('59m');
    expect(formatUptime(3_600_000)).toBe('1h 0m');
    expect(formatUptime(3_600_000 + 5 * 60_000)).toBe('1h 5m');
    expect(formatUptime(86_400_000 + 2 * 3_600_000)).toBe('1d 2h');
  });

  it('groups counts by threes without reading the host locale', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(1000)).toBe('1,000');
    expect(formatCount(1234567)).toBe('1,234,567');
    expect(formatCount(1234.6)).toBe('1,235');
    expect(formatCount(-12345)).toBe('-12,345');
    expect(formatCount(-0.4)).toBe('0');
  });

  it.each<[string, HealthResponse | null, boolean, string | null, ServerState]>([
    ['checking', null, true, null, 'checking'],
    ['online', health(), false, null, 'online'],
    ['degraded', health({ status: 'degraded' }), false, null, 'degraded'],
    ['unhealthy is offline', health({ status: 'unhealthy' }), false, null, 'offline'],
    ['error outranks a payload', health(), false, 'down', 'offline'],
    ['no payload and not loading', null, false, null, 'offline'],
  ])('maps %s', (_name, data, loading, error, expected) => {
    expect(serverState(data, loading, error)).toBe(expected);
  });

  it('keeps the tab table ordered from the first screen and labels every tab', () => {
    expect(TAB_ORDER[0]).toBe('overview');
    expect(new Set(TAB_ORDER).size).toBe(TAB_ORDER.length);
    expect([...TAB_ORDER].sort()).toEqual(Object.keys(TAB_LABELS).sort());
  });
});
