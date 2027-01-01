// @code-analyzer/web — Overview panel tests
// Story: a reader opens the product and lands on one screen that says what the engine does (six user-story lanes),
// what the server currently holds (live numbers from its own store and health route), how an answer travels, and
// one click to every tab that does the work. Nothing is invented: the numbers on the tiles are the hook payloads'
// own, and a value that has not arrived reads `—` with its reason rather than `0`.
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import OverviewPanel from '../components/OverviewPanel';
import { CAPABILITY_LANES, PIPELINE_STAGES, QUICK_ACTIONS } from '../overview';
import {
  filterCapabilityLanes,
  filterProjectRows,
  formatCount,
  formatUptime,
  projectRows,
  serverState,
  type ServerState,
} from '../overview';
import { TAB_LABELS, TAB_ORDER, type Tab } from '../tabs';

import type { HealthResponse, ProjectInfo, ToolInfo } from '../api/client';
import type { UseApiHealthResult } from '../hooks/useApiHealth';
import type { UseGraphStatsResult } from '../hooks/useGraphStats';
import type { UseProjectListResult } from '../hooks/useProjectList';
import type { UseToolListResult } from '../hooks/useToolList';

const { useApiHealthMock, useGraphStatsMock, useProjectListMock, useToolListMock } = vi.hoisted(
  () => ({
    useApiHealthMock: vi.fn(),
    useGraphStatsMock: vi.fn(),
    useProjectListMock: vi.fn(),
    useToolListMock: vi.fn(),
  }),
);

vi.mock('../hooks', () => ({
  useApiHealth: useApiHealthMock,
  useGraphStats: useGraphStatsMock,
  useProjectList: useProjectListMock,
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

const PROJECTS: ProjectInfo[] = [
  {
    id: 'alpha',
    name: 'Alpha',
    path: '/repos/alpha',
    status: 'ready',
    nodeCount: 300,
    edgeCount: 450,
    fileCount: 30,
    languages: [
      { language: 'typescript', nodeCount: 250 },
      { language: 'kotlin', nodeCount: 50 },
    ],
  },
  {
    id: 'beta',
    name: 'Beta',
    path: '/repos/beta',
    status: 'ready',
    nodeCount: 100,
    edgeCount: 150,
    fileCount: 10,
    languages: [
      { language: 'python', nodeCount: 80 },
      { language: 'java', nodeCount: 20 },
    ],
  },
];

const PROJECTS_OK: UseProjectListResult = {
  data: PROJECTS,
  loading: false,
  error: null,
  refetch: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  useApiHealthMock.mockReturnValue(HEALTH_OK);
  useGraphStatsMock.mockReturnValue(STATS_OK);
  useProjectListMock.mockReturnValue(PROJECTS_OK);
  useToolListMock.mockReturnValue(TOOLS_OK);
});

function renderPanel(): { navigated: Tab[]; opened: string[] } {
  const navigated: Tab[] = [];
  const opened: string[] = [];
  render(
    <OverviewPanel
      onNavigate={(tab) => navigated.push(tab)}
      onOpenProject={(projectId) => opened.push(projectId)}
    />,
  );
  return { navigated, opened };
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

  it('reaches every other tab from the screen, with no dead end among the fourteen', () => {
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
    const { unmount } = render(<OverviewPanel onNavigate={vi.fn()} onOpenProject={vi.fn()} />);
    expect(screen.getByText('Server degraded')).toBeInTheDocument();
    unmount();

    useApiHealthMock.mockReturnValue({
      data: health(),
      loading: false,
      error: 'fetch failed',
      refetch: vi.fn(),
    });
    render(<OverviewPanel onNavigate={vi.fn()} onOpenProject={vi.fn()} />);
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

  it('narrows the six lanes to the capabilities that match, and clears back to all six', () => {
    renderPanel();
    const input = screen.getByLabelText('Filter capabilities');
    expect(screen.getByText('6 of 6 lanes · 24 of 24 promises')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'kotlin' } });
    expect(screen.getByRole('heading', { name: 'Right about my language' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Review a pull request' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('A name in a type position is a dependency (Java, Python, Kotlin)'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('A Kotlin parameter type resolves the call across files'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('A Groovy property access or a GString interpolation is a real call edge'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('1 of 6 lanes · 2 of 24 promises')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(6);
    expect(screen.getByText('6 of 6 lanes · 24 of 24 promises')).toBeInTheDocument();
  });

  it('says when no capability matches and clears the filter from the empty state', () => {
    renderPanel();
    const input = screen.getByLabelText('Filter capabilities');
    fireEvent.change(input, { target: { value: '  zzzz  ' } });
    expect(screen.queryAllByRole('heading', { level: 4 })).toHaveLength(0);
    expect(screen.getByText('No capability in the six lanes matches “zzzz”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(6);
    expect(input).toHaveValue('');
  });

  it('reads the filter a link names, reports every change and follows a new link', () => {
    const onFilterChange = vi.fn();
    const { rerender } = render(
      <OverviewPanel
        onNavigate={vi.fn()}
        onOpenProject={vi.fn()}
        initialFilter="kotlin"
        onFilterChange={onFilterChange}
      />,
    );
    const input = screen.getByLabelText('Filter capabilities');
    expect(input).toHaveValue('kotlin');
    expect(screen.getByRole('heading', { name: 'Right about my language' })).toBeInTheDocument();
    expect(screen.getByText('1 of 6 lanes · 2 of 24 promises')).toBeInTheDocument();
    expect(onFilterChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'groovy' } });
    expect(onFilterChange).toHaveBeenCalledTimes(1);
    expect(onFilterChange).toHaveBeenCalledWith('groovy');
    expect(
      screen.getByText('A Groovy property access or a GString interpolation is a real call edge'),
    ).toBeInTheDocument();

    rerender(
      <OverviewPanel
        onNavigate={vi.fn()}
        onOpenProject={vi.fn()}
        initialFilter="zzzz"
        onFilterChange={onFilterChange}
      />,
    );
    expect(input).toHaveValue('zzzz');
    expect(screen.getByText('No capability in the six lanes matches “zzzz”.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(onFilterChange).toHaveBeenCalledTimes(2);
    expect(onFilterChange).toHaveBeenLastCalledWith('');
    expect(input).toHaveValue('');
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(6);
  });

  it('lists the indexed repositories with counts and a bar that is their share of the largest index', () => {
    renderPanel();
    expect(screen.getByRole('heading', { name: 'Indexed repositories' })).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    const alphaBar = screen.getByRole('img', { name: 'Alpha: 300 nodes' });
    const betaBar = screen.getByRole('img', { name: 'Beta: 100 nodes' });
    expect((alphaBar.firstElementChild as HTMLElement).style.width).toBe('100%');
    expect((betaBar.firstElementChild as HTMLElement).style.width).toBe('33%');
    expect(screen.getByText('300 nodes')).toBeInTheDocument();
    expect(screen.getByText('450 call edges')).toBeInTheDocument();
    expect(screen.getByText('30 files')).toBeInTheDocument();
    expect(screen.getByText('100 nodes')).toBeInTheDocument();
    expect(screen.getByText('10 files')).toBeInTheDocument();
  });

  it('opens a repository row as the Graph scoped to that project', () => {
    const { opened } = renderPanel();
    const doors = screen.getAllByRole('button', { name: /Open in Graph/u });
    expect(doors).toHaveLength(2);
    expect(doors[0]).toHaveTextContent('Alpha');
    expect(doors[1]).toHaveTextContent('Beta');
    fireEvent.click(doors[0]!);
    expect(opened).toEqual(['alpha']);
    fireEvent.click(doors[1]!);
    expect(opened).toEqual(['alpha', 'beta']);
  });

  it('shows each repository’s real language counts and reports a chip click as a link', () => {
    const onLangChange = vi.fn();
    render(
      <OverviewPanel onNavigate={vi.fn()} onOpenProject={vi.fn()} onLangChange={onLangChange} />,
    );
    expect(screen.getByText('typescript · 250 nodes')).toBeInTheDocument();
    expect(screen.getByText('kotlin · 50 nodes')).toBeInTheDocument();
    expect(screen.getByText('python · 80 nodes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Filter repositories by kotlin' }));
    expect(onLangChange).toHaveBeenCalledWith('kotlin');
  });

  it('narrows indexed repositories from a linked language, names an unknown one, and clears it', () => {
    const onLangChange = vi.fn();
    const { rerender } = render(
      <OverviewPanel
        onNavigate={vi.fn()}
        onOpenProject={vi.fn()}
        initialLang="python"
        onLangChange={onLangChange}
      />,
    );
    expect(document.querySelectorAll('.overview-project')).toHaveLength(1);
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    expect(screen.getByText(/Language: python/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear language' }));
    expect(onLangChange).toHaveBeenCalledWith('');

    rerender(
      <OverviewPanel
        onNavigate={vi.fn()}
        onOpenProject={vi.fn()}
        initialLang="swift"
        onLangChange={onLangChange}
      />,
    );
    expect(document.querySelectorAll('.overview-project')).toHaveLength(0);
    expect(
      screen.getByText(/No indexed repository contains language “swift”/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the language filter' }));
    expect(onLangChange).toHaveBeenLastCalledWith('');
  });

  it('says the project list is still reading, unavailable, or empty rather than drawing a zero', () => {
    useProjectListMock.mockReturnValue({
      data: [],
      loading: true,
      error: null,
      refetch: vi.fn(),
    });
    const first = render(<OverviewPanel onNavigate={vi.fn()} onOpenProject={vi.fn()} />);
    expect(screen.getByText('Reading the indexed projects…')).toBeInTheDocument();
    first.unmount();

    useProjectListMock.mockReturnValue({
      data: [],
      loading: false,
      error: 'list_projects failed',
      refetch: vi.fn(),
    });
    const second = render(<OverviewPanel onNavigate={vi.fn()} onOpenProject={vi.fn()} />);
    expect(screen.getByText('The project list is unavailable right now.')).toBeInTheDocument();
    second.unmount();

    const navigated: Tab[] = [];
    useProjectListMock.mockReturnValue({
      data: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<OverviewPanel onNavigate={(tab) => navigated.push(tab)} onOpenProject={vi.fn()} />);
    expect(screen.getByText('No repository is indexed yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open Dashboard →' }));
    expect(navigated).toEqual(['dashboard']);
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

  it('filters capability lanes by capability text, keeping declaration order', () => {
    expect(filterCapabilityLanes('')).toHaveLength(6);
    expect(filterCapabilityLanes('   ')).toHaveLength(6);
    const kotlin = filterCapabilityLanes('KOTLIN');
    expect(kotlin).toHaveLength(1);
    expect(kotlin[0]?.lane.title).toBe('Right about my language');
    expect(kotlin[0]?.capabilities).toHaveLength(2);
    expect(filterCapabilityLanes('nothing-at-all')).toEqual([]);
  });

  it('sizes each project bar against the largest index and tolerates a project without counts', () => {
    expect(projectRows([])).toEqual([]);
    const rows = projectRows([
      { id: 'a', name: 'A', path: '', status: 'ready', nodeCount: 300 },
      { id: 'b', name: 'B', path: '', status: 'ready', nodeCount: 100 },
      { id: 'c', name: 'C', path: '', status: 'ready' },
    ]);
    expect(rows.map((row) => row.share)).toEqual([100, 33, 0]);
    expect(rows[2]).toEqual({
      id: 'c',
      name: 'C',
      status: 'ready',
      nodes: 0,
      edges: 0,
      files: 0,
      languages: [],
      languageLabel: '',
      share: 0,
    });
    // Nothing counted yet: no project claims a share of zero nodes.
    expect(projectRows([{ id: 'z', name: 'Z', path: '', status: 'ready' }])[0]?.share).toBe(0);
  });

  it('carries real language counts and narrows project rows by one language', () => {
    const rows = projectRows(PROJECTS);
    expect(rows[0]?.languages).toEqual([
      { language: 'typescript', nodeCount: 250 },
      { language: 'kotlin', nodeCount: 50 },
    ]);
    expect(rows[0]?.languageLabel).toBe('typescript 250 · kotlin 50');
    expect(filterProjectRows(rows, '')).toHaveLength(2);
    expect(filterProjectRows(rows, '   ')).toHaveLength(2);
    expect(filterProjectRows(rows, 'KOTLIN').map((row) => row.id)).toEqual(['alpha']);
    expect(filterProjectRows(rows, 'python').map((row) => row.id)).toEqual(['beta']);
    expect(filterProjectRows(rows, 'swift')).toEqual([]);
  });

  it('keeps the tab table ordered from the first screen and labels every tab', () => {
    expect(TAB_ORDER[0]).toBe('overview');
    expect(new Set(TAB_ORDER).size).toBe(TAB_ORDER.length);
    expect([...TAB_ORDER].sort()).toEqual(Object.keys(TAB_LABELS).sort());
  });
});
