// @code-analyzer/web — App Integration Tests
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock hooks used by child components
vi.mock('../hooks', () => ({
  useApiHealth: vi.fn(() => ({
    data: null,
    loading: true,
    error: null,
    refetch: vi.fn(),
  })),
  useToolList: vi.fn(() => ({
    data: [],
    loading: false,
    error: null,
    byCategory: {},
    refetch: vi.fn(),
  })),
  useSearch: vi.fn(() => ({
    results: [],
    total: 0,
    loading: false,
    error: null,
    hasSearched: false,
  })),
  useGraphStats: vi.fn(() => ({
    data: null,
    loading: true,
    error: null,
    refetch: vi.fn(),
  })),
  useAnalyze: vi.fn(() => ({
    data: null,
    loading: false,
    error: null,
    analyze: vi.fn(),
  })),
}));

import { useApiHealth, useGraphStats } from '../hooks';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('App Integration', () => {
  it('should render all three tabs', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    // Find tab buttons by their text content (nav buttons)
    expect(screen.getByText('Graph')).toBeInTheDocument();
    expect(screen.getByText('Search')).toBeInTheDocument();
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
  });

  it('should have active class on selected tab', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    const overviewTab = screen.getByText('Overview');
    expect(overviewTab.className).toContain('active');

    fireEvent.click(screen.getByText('Search'));
    expect(screen.getByText('Search').className).toContain('active');
    expect(screen.getByText('Overview').className).not.toContain('active');
  });

  it('should render the Overview first screen by default', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    expect(screen.getByRole('heading', { name: 'One graph, every answer.' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Six things you can ask it to do' }),
    ).toBeInTheDocument();
    // The graph is one click away and was not the first screen.
    expect(screen.queryByText('Legend')).not.toBeInTheDocument();
  });

  it('opens a tab from the Overview lane button', async () => {
    const { default: App } = await import('../App');
    const { container } = render(<App />);

    fireEvent.click(screen.getByText(/Open PR Review/u));

    // The nav marks the lane's tab active — the panel heading shares the name, so the active class is read on the nav.
    expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('PR Review');
    expect(screen.getByText('Overview').className).not.toContain('active');
  });

  it('renders Graph content when the Graph tab is clicked', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    fireEvent.click(screen.getByText('Graph'));
    // GraphExplorer always shows Legend
    expect(screen.getByText('Legend')).toBeInTheDocument();
  });

  it('should render Search content when tab clicked', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    fireEvent.click(screen.getByText('Search'));

    expect(screen.getByPlaceholderText('Search symbols, files, or types...')).toBeInTheDocument();
    // Graph legend should not be visible
    expect(screen.queryByText('Legend')).not.toBeInTheDocument();
  });

  it('should render Dashboard content when tab clicked', async () => {
    vi.mocked(useApiHealth).mockReturnValue({
      data: {
        status: 'ok',
        timestamp: '',
        uptime: 0,
        version: '',
        name: '',
        environment: '',
        checks: {
          server: { status: 'ok', uptime: 0 },
          memory: { status: 'ok', heapUsedMB: 0, heapTotalMB: 0, rssMB: 0 },
        },
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    vi.mocked(useGraphStats).mockReturnValue({
      data: { nodes: 10, edges: 20, files: 5 },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    const { default: App } = await import('../App');
    render(<App />);

    fireEvent.click(screen.getByText('Dashboard'));

    await waitFor(() => {
      expect(screen.getByText('Server Status')).toBeInTheDocument();
    });
  });

  it('should render the Architecture explorer tab on click', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    fireEvent.click(screen.getByText('Architecture'));

    expect(screen.getByText('Architecture explorer')).toBeInTheDocument();
    expect(screen.getByLabelText('Topology JSON')).toBeInTheDocument();
  });

  it('should render the Ask console tab on click', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    fireEvent.click(screen.getByText('Ask'));

    expect(screen.getByText('Ask the codebase')).toBeInTheDocument();
    expect(screen.getByLabelText('Question')).toBeInTheDocument();
  });

  it('should render the Dead Code panel tab on click', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    fireEvent.click(screen.getByText('Dead Code'));

    expect(screen.getByRole('heading', { name: 'Dead code' })).toBeInTheDocument();
    expect(screen.getByLabelText('Project ID')).toBeInTheDocument();
  });

  it('should render the Tools workbench tab on click', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    fireEvent.click(screen.getByText('Tools'));

    expect(screen.getByText('Tool Workbench')).toBeInTheDocument();
    expect(screen.getByLabelText('Search tools')).toBeInTheDocument();
  });

  it('renders the Cross-Repo, Repo Groups and HITL Review panels on click', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    try {
      const { default: App } = await import('../App');
      const { container } = render(<App />);
      const navButtons = [...container.querySelectorAll<HTMLButtonElement>('.tab-nav button')];
      const open = (label: string): void => {
        const button = navButtons.find((candidate) => candidate.textContent === label);
        expect(button).toBeDefined();
        fireEvent.click(button!);
      };
      open('Cross-Repo');
      await waitFor(() => {
        expect(container.querySelector('.cross-repo-dashboard')).not.toBeNull();
      });
      open('Repo Groups');
      await waitFor(() => {
        expect(container.querySelector('.repo-group-manager')).not.toBeNull();
      });
      open('HITL Review');
      await waitFor(() => {
        expect(container.querySelector('.hitl-review-panel')).not.toBeNull();
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('should toggle between tabs correctly', async () => {
    const { default: App } = await import('../App');
    render(<App />);

    // Start at the Overview
    expect(screen.getByRole('heading', { name: 'One graph, every answer.' })).toBeInTheDocument();

    // Go to Search
    fireEvent.click(screen.getByText('Search'));
    expect(screen.getByPlaceholderText('Search symbols, files, or types...')).toBeInTheDocument();

    // Go to Graph
    fireEvent.click(screen.getByText('Graph'));
    expect(screen.getByText('Legend')).toBeInTheDocument();

    // And back to the Overview
    fireEvent.click(screen.getByText('Overview'));
    expect(screen.getByRole('heading', { name: 'One graph, every answer.' })).toBeInTheDocument();
  });
});
