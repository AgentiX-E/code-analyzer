// @code-analyzer/web — App Integration Tests
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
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
  useProjectList: vi.fn(() => ({
    data: [],
    loading: false,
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

import { useApiHealth, useGraphStats, useProjectList, useToolList } from '../hooks';

beforeEach(() => {
  vi.clearAllMocks();
  // The shell reads the address bar on mount, and jsdom keeps one URL across the tests in this file.
  window.history.replaceState(null, '', '/');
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

  it('opens the command palette with Ctrl+K or ⌘K, closes it on a second press, and leaves other keys alone', async () => {
    const { default: App } = await import('../App');
    render(<App />);
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();

    fireEvent.keyDown(window, { key: 'x', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'K', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Open the command palette' }));
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  });

  it('runs a question from the palette and lands in Ask with the question already written', async () => {
    const { default: App } = await import('../App');
    const { container } = render(<App />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = screen.getByLabelText('Search commands');
    fireEvent.change(input, { target: { value: 'session token' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
    expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Ask');
    expect(screen.getByLabelText('Question')).toHaveValue(
      'How is the session token parsed and where is it used?',
    );
  });

  it('runs a tab from the palette and closes it', async () => {
    const { default: App } = await import('../App');
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the command palette' }));
    fireEvent.click(screen.getByRole('button', { name: /^Graph\s*Open the tab$/u }));
    expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Graph');
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
  });

  it('closes the palette on a backdrop click and removes its key listener when the shell unmounts', async () => {
    const { default: App } = await import('../App');
    const { container, unmount } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the command palette' }));
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
    const backdrop = container.querySelector('.command-palette__backdrop');
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop!);
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
    unmount();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
  });

  it('opens the tab the address bar names and titles the browser tab with it', async () => {
    window.history.replaceState(null, '', '/#/dead-code');
    const { default: App } = await import('../App');
    const { container } = render(<App />);
    expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Dead Code');
    expect(container.querySelector('.dead-code-panel')).not.toBeNull();
    expect(document.title).toBe('Dead Code · Code Analyzer');
  });

  it('writes a deep-linked Ask question into the composer', async () => {
    window.history.replaceState(null, '', '/#/ask?q=How+is+the+session+token+parsed%3F');
    const { default: App } = await import('../App');
    render(<App />);
    expect(screen.getByLabelText('Question')).toHaveValue('How is the session token parsed?');
  });

  it('writes each tab click to the address bar, marks the open tab current and skips a repeated entry', async () => {
    const { default: App } = await import('../App');
    render(<App />);
    expect(window.location.hash).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Dead Code' }));
    expect(window.location.hash).toBe('#/dead-code');
    expect(screen.getByRole('button', { name: 'Dead Code' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      screen.getByRole('button', { name: 'Overview' }).getAttribute('aria-current'),
    ).toBeNull();
    const push = vi.spyOn(window.history, 'pushState');
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Dead Code' }));
      expect(push).not.toHaveBeenCalled();
    } finally {
      push.mockRestore();
    }
  });

  it('follows Back and Forward through the address bar without a click', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    try {
      const { default: App } = await import('../App');
      const { container } = render(<App />);
      act(() => {
        window.history.replaceState(null, '', '/#/search');
        window.dispatchEvent(new Event('popstate'));
      });
      expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Search');
      expect(screen.getByPlaceholderText('Search symbols, files, or types...')).toBeInTheDocument();
      act(() => {
        window.history.replaceState(null, '', '/#/ask?q=Back+to+the+question');
        window.dispatchEvent(new Event('hashchange'));
      });
      expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Ask');
      expect(screen.getByLabelText('Question')).toHaveValue('Back to the question');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('removes its route listeners when the shell unmounts', async () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    try {
      const { default: App } = await import('../App');
      const { unmount } = render(<App />);
      unmount();
      const removed = remove.mock.calls.map(([type]) => type);
      expect(removed).toContain('hashchange');
      expect(removed).toContain('popstate');
    } finally {
      remove.mockRestore();
    }
  });

  it('opens the Telemetry panel from the shell', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    try {
      const { default: App } = await import('../App');
      const { container } = render(<App />);
      fireEvent.click(screen.getByText('Telemetry'));
      await waitFor(() => {
        expect(container.querySelector('.telemetry-panel')).not.toBeNull();
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens Search with the query and type filter a deep link names', async () => {
    window.history.replaceState(null, '', '/#/search?q=order&type=function');
    const { default: App } = await import('../App');
    const { container } = render(<App />);
    expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Search');
    expect(screen.getByPlaceholderText('Search symbols, files, or types...')).toHaveValue('order');
    expect(screen.getByRole('combobox')).toHaveValue('function');
    expect(document.title).toBe('Search · Code Analyzer');
  });

  it('writes a search query and type filter into the address bar in place without pushing history', async () => {
    window.history.replaceState(null, '', '/#/search');
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    try {
      const { default: App } = await import('../App');
      render(<App />);
      const input = screen.getByPlaceholderText('Search symbols, files, or types...');
      fireEvent.change(input, { target: { value: 'order' } });
      expect(window.location.hash).toBe('#/search?q=order');
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'class' } });
      expect(window.location.hash).toBe('#/search?q=order&type=class');
      fireEvent.change(input, { target: { value: '   ' } });
      expect(window.location.hash).toBe('#/search?type=class');
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'all' } });
      expect(window.location.hash).toBe('#/search');
      expect(push).not.toHaveBeenCalled();
      expect(replace).toHaveBeenCalled();
    } finally {
      replace.mockRestore();
      push.mockRestore();
    }
  });

  it('runs an unmatched palette query as a code search and lands in Search with the text written', async () => {
    const { default: App } = await import('../App');
    const { container } = render(<App />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = screen.getByLabelText('Search commands');
    fireEvent.change(input, { target: { value: 'createOrder' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
    expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Search');
    expect(screen.getByPlaceholderText('Search symbols, files, or types...')).toHaveValue(
      'createOrder',
    );
    expect(window.location.hash).toBe('#/search?q=createOrder');
  });

  it('writes a dead-code language pick into the address bar and reads one from a link', async () => {
    const record = {
      available: true,
      reason: 'served',
      measuredAt: null,
      languages: ['java', 'python'],
      assertionLoad: null,
      rows: [
        {
          repo: 'JodaOrg/joda-time',
          language: 'java',
          package: 'src/main/java',
          findings: 0,
          published: 40,
          oracleUniverse: 187,
          oracleDead: 0,
          precision: null,
          recall: null,
          competitor: 'pmd',
          competitorFindings: 2,
          competitorPrecision: 1,
          competitorRecall: null,
        },
        {
          repo: 'pallets/flask',
          language: 'python',
          package: 'src/flask',
          findings: 2,
          published: 5,
          oracleUniverse: 100,
          oracleDead: 2,
          precision: 1,
          recall: 1,
          competitor: 'vulture',
          competitorFindings: 12,
          competitorPrecision: 0.5,
          competitorRecall: 1,
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => record })),
    );
    try {
      window.history.replaceState(null, '', '/#/dead-code?lang=java');
      const replace = vi.spyOn(window.history, 'replaceState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        expect(await screen.findByText('JodaOrg/joda-time')).toBeInTheDocument();
        expect(screen.queryByText('pallets/flask')).not.toBeInTheDocument();
        // Picking the language the link already names rewrites nothing.
        fireEvent.click(screen.getByRole('button', { name: 'java' }));
        expect(replace).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'python' }));
        expect(window.location.hash).toBe('#/dead-code?lang=python');
        expect(screen.getByText('pallets/flask')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'All languages' }));
        expect(window.location.hash).toBe('#/dead-code');
        expect(screen.getByText('JodaOrg/joda-time')).toBeInTheDocument();
      } finally {
        replace.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads a telemetry filter row from a link and writes every change back in place', async () => {
    const snapshot = {
      enabled: true,
      recording: true,
      attributes: { tool: 'inspect_file' },
      diagnostics: null,
      limit: 500,
      totals: { spans: 0, points: 0, events: 0 },
      evicted: { spans: 0, points: 0, events: 0 },
      spans: [],
      points: [],
      events: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => snapshot })),
    );
    try {
      window.history.replaceState(null, '', '/#/telemetry?name=alpha&attr=tool&value=ok');
      const replace = vi.spyOn(window.history, 'replaceState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        const nameInput = (await screen.findByLabelText('Filter by name')) as HTMLInputElement;
        expect(nameInput.value).toBe('alpha');
        expect(screen.getByLabelText('Attribute key')).toHaveValue('tool');
        expect(screen.getByLabelText('Attribute value')).toHaveValue('ok');
        fireEvent.change(nameInput, { target: { value: 'beta' } });
        expect(window.location.hash).toBe('#/telemetry?name=beta&attr=tool&value=ok');
        fireEvent.change(screen.getByLabelText('Attribute value'), { target: { value: '   ' } });
        expect(window.location.hash).toBe('#/telemetry?name=beta&attr=tool');
        fireEvent.change(screen.getByLabelText('Filter by name'), { target: { value: '' } });
        expect(window.location.hash).toBe('#/telemetry?attr=tool');
        expect(replace).toHaveBeenCalled();
      } finally {
        replace.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads a PR Review severity from a link and writes a chip pick back in place', async () => {
    const review = {
      projectId: 'shop-api',
      prNumber: 'N/A',
      summary: {
        overallScore: 55,
        riskLevel: 'high',
        totalFindings: 2,
        criticalFindings: 0,
        highFindings: 1,
        mediumFindings: 1,
        lowFindings: 0,
        mergeRecommendation: 'approve',
      },
      findings: [
        { title: 'High thing', description: 'a', filePath: 'a.ts', severity: 'high' },
        { title: 'Medium thing', description: 'b', filePath: 'b.ts', severity: 'medium' },
      ],
      recommendations: [],
      reviewMethod: 'Graph review',
    };
    const reply = (payload: unknown) => ({
      ok: true,
      json: async () => ({
        tool: 'x',
        success: true,
        content: [{ type: 'text', text: JSON.stringify(payload) }],
      }),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { tool?: string };
        if (body.tool === 'list_projects') {
          return reply({ items: [{ projectId: 'shop-api' }] });
        }
        if (body.tool === 'review_pr') return reply(review);
        return { ok: false, status: 404, json: async () => ({}) };
      }),
    );
    try {
      window.history.replaceState(null, '', '/#/pr-review?severity=high');
      const replace = vi.spyOn(window.history, 'replaceState');
      const push = vi.spyOn(window.history, 'pushState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        expect(await screen.findByText('High thing')).toBeInTheDocument();
        expect(screen.queryByText('Medium thing')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'High' }).className).toContain('active');
        // Picking the chip the link already names rewrites nothing.
        fireEvent.click(screen.getByRole('button', { name: 'High' }));
        expect(replace).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Medium' }));
        expect(window.location.hash).toBe('#/pr-review?severity=medium');
        expect(screen.getByText('Medium thing')).toBeInTheDocument();
        expect(screen.queryByText('High thing')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'All' }));
        expect(window.location.hash).toBe('#/pr-review');
        expect(screen.getByText('High thing')).toBeInTheDocument();
        expect(push).not.toHaveBeenCalled();
      } finally {
        replace.mockRestore();
        push.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads a HITL task from a link and writes a picked task back in place', async () => {
    const task = (id: string, title: string) => ({
      id,
      kind: 'artifact-review',
      title,
      status: 'answered',
      revision: 1,
      subjectDigest: null,
      binding: {},
      prompt: { instruction: 'Review the change' },
      assignment: {},
      decisionSchema: {
        allowed: ['approve', 'reject'],
        reasonRequiredFor: ['reject'],
        annotationsRequiredFor: [],
        approvalVerdicts: ['approve'],
      },
      requestedBy: 'agent:planner',
      createdAt: 100,
      expiresAt: null,
      approvals: [],
      answer: null,
      cancelReason: null,
    });
    const reviewFor = (id: string) => ({
      reviewId: `review-${id}`,
      changeSetId: null,
      revision: 1,
      taskId: id,
      at: 100,
      files: [
        {
          path: 'src/order.ts',
          before: 'export const total = 1;\n',
          after: 'export const total = 2;\n',
          diff: '--- a/src/order.ts\n+++ b/src/order.ts\n@@ -1 +1 @@\n-export const total = 1;\n+export const total = 2;\n',
        },
      ],
      annotations: [],
      decisions: [],
    });
    const tasks: Record<string, ReturnType<typeof task>> = {
      'task-1': task('task-1', 'First review'),
      'task-2': task('task-2', 'Second review'),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const path = String(url);
        if (path === '/api/v1/hitl/tasks') {
          return { ok: true, json: async () => ({ tasks: Object.values(tasks) }) };
        }
        const review = /^\/api\/v1\/hitl\/tasks\/([^/]+)\/review$/.exec(path);
        if (review) {
          return {
            ok: true,
            json: async () => ({ review: reviewFor(decodeURIComponent(review[1]!)) }),
          };
        }
        const one = /^\/api\/v1\/hitl\/tasks\/([^/]+)$/.exec(path);
        if (one) {
          return { ok: true, json: async () => ({ task: tasks[decodeURIComponent(one[1]!)] }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      }),
    );
    try {
      window.history.replaceState(null, '', '/#/hitl-review?task=task-2');
      const replace = vi.spyOn(window.history, 'replaceState');
      const push = vi.spyOn(window.history, 'pushState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        expect(await screen.findByRole('heading', { name: 'Second review' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /First review/ }));
        expect(await screen.findByRole('heading', { name: 'First review' })).toBeInTheDocument();
        expect(window.location.hash).toBe('#/hitl-review?task=task-1');
        expect(replace).toHaveBeenCalled();
        expect(push).not.toHaveBeenCalled();
      } finally {
        replace.mockRestore();
        push.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads the Ask switches from a link and writes a typed question and switch changes in place', async () => {
    window.history.replaceState(
      null,
      '',
      '/#/ask?q=How+is+the+token+parsed%3F&scope=workspace&evidence=1',
    );
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    try {
      const { default: App } = await import('../App');
      render(<App />);
      expect(screen.getByLabelText('Question')).toHaveValue('How is the token parsed?');
      expect(screen.getByLabelText('Search every repository')).toBeChecked();
      expect(screen.getByLabelText('Evidence only')).toBeChecked();

      fireEvent.change(screen.getByLabelText('Question'), {
        target: { value: 'Which module owns the token?' },
      });
      expect(window.location.hash).toBe(
        '#/ask?q=Which+module+owns+the+token%3F&scope=workspace&evidence=1',
      );
      fireEvent.click(screen.getByLabelText('Evidence only'));
      expect(window.location.hash).toBe('#/ask?q=Which+module+owns+the+token%3F&scope=workspace');
      fireEvent.click(screen.getByLabelText('Search every repository'));
      expect(window.location.hash).toBe('#/ask?q=Which+module+owns+the+token%3F');
      expect(replace).toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    } finally {
      replace.mockRestore();
      push.mockRestore();
    }
  });

  it('reads the pinned Ask repository from a link and writes a picked repository in place', async () => {
    const fetchMock = vi.fn(async (url: unknown) => {
      if (String(url) === '/api/v1/tools/call') {
        return {
          ok: true,
          json: async () => ({
            tool: 'list_projects',
            success: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  items: [
                    {
                      projectId: 'landing',
                      nodeCount: 1,
                      edgeCount: 0,
                      fileCount: 1,
                      status: 'ready',
                    },
                    {
                      projectId: 'shop',
                      nodeCount: 2,
                      edgeCount: 1,
                      fileCount: 2,
                      status: 'ready',
                    },
                  ],
                }),
              },
            ],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/#/ask?q=Where+is+the+token%3F&project=landing');
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    try {
      const { default: App } = await import('../App');
      render(<App />);
      expect(screen.getByLabelText('Question')).toHaveValue('Where is the token?');
      expect(screen.getByLabelText('Repository')).toHaveValue('landing');
      expect(screen.getByLabelText('Search every repository')).toBeDisabled();
      await waitFor(() => {
        expect(screen.getByRole('option', { name: 'shop' })).toBeInTheDocument();
      });

      fireEvent.change(screen.getByLabelText('Repository'), { target: { value: 'shop' } });
      expect(window.location.hash).toBe('#/ask?q=Where+is+the+token%3F&project=shop');
      expect(replace).toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Repository')).toHaveValue('shop');

      fireEvent.change(screen.getByLabelText('Repository'), { target: { value: '' } });
      expect(window.location.hash).toBe('#/ask?q=Where+is+the+token%3F');
      expect(screen.getByLabelText('Search every repository')).toBeEnabled();
    } finally {
      replace.mockRestore();
      push.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('opens a cited symbol in Search from the Ask answer', async () => {
    const answer = {
      question: 'how is the token parsed?',
      answer: 'The token is parsed in parseSession.',
      abstained: null,
      citations: [{ id: 1, filePath: 'src/auth/session.ts', startLine: 42, name: 'parseSession' }],
      files: ['src/auth/session.ts'],
      scope: null,
      grounding: { unknownIds: [], uncited: [], allCitationsResolve: true },
      context: [],
      notes: [],
      rankedPool: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        if (String(url) === '/api/v1/tools/call') {
          return {
            ok: true,
            json: async () => ({
              tool: 'ask_codebase',
              success: true,
              content: [{ type: 'text', text: JSON.stringify(answer) }],
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      }),
    );
    try {
      window.history.replaceState(null, '', '/#/ask');
      const { default: App } = await import('../App');
      const { container } = render(<App />);
      fireEvent.change(screen.getByLabelText('Question'), {
        target: { value: 'how is the token parsed?' },
      });
      const askButton = container.querySelector('.ask-panel .btn-primary');
      expect(askButton).not.toBeNull();
      fireEvent.click(askButton!);
      const citation = await screen.findByRole('button', { name: 'Search for parseSession' });
      fireEvent.click(citation);
      expect(window.location.hash).toBe('#/search?q=parseSession');
      expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Search');
      expect(container.querySelector('.search-input')).toHaveValue('parseSession');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads the selected tool from a link and writes a picked tool back in place', async () => {
    const tools = [
      { name: 'search_code', description: 'Search code', category: 'search' },
      { name: 'trace_call_path', description: 'Trace calls', category: 'graph' },
      { name: 'verify_fsm', description: 'Verify a machine', category: 'formal' },
    ];
    vi.mocked(useToolList).mockReturnValue({
      data: tools,
      loading: false,
      error: null,
      byCategory: { search: [tools[0]!], graph: [tools[1]!], formal: [tools[2]!] },
      refetch: vi.fn(),
    });
    try {
      window.history.replaceState(null, '', '/#/tools?tool=trace_call_path');
      const replace = vi.spyOn(window.history, 'replaceState');
      const push = vi.spyOn(window.history, 'pushState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        expect(screen.getByRole('heading', { name: 'trace_call_path' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^trace_call_path/ })).toHaveClass(
          'tool-workbench__tool--active',
        );
        fireEvent.click(screen.getByRole('button', { name: /^verify_fsm/ }));
        expect(window.location.hash).toBe('#/tools?tool=verify_fsm');
        expect(screen.getByRole('heading', { name: 'verify_fsm' })).toBeInTheDocument();
        expect(replace).toHaveBeenCalled();
        expect(push).not.toHaveBeenCalled();
      } finally {
        replace.mockRestore();
        push.mockRestore();
      }
    } finally {
      vi.mocked(useToolList).mockReturnValue({
        data: [],
        loading: false,
        error: null,
        byCategory: {},
        refetch: vi.fn(),
      });
    }
  });
  it('opens the Graph scoped to a repository from its Overview row and clears the scope in place', async () => {
    vi.mocked(useProjectList).mockReturnValueOnce({
      data: [
        {
          id: 'landing',
          name: 'landing',
          path: '/landing',
          status: 'ready',
          nodeCount: 12,
          edgeCount: 19,
          fileCount: 3,
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const { default: App } = await import('../App');
    const { container } = render(<App />);
    const door = screen.getByRole('button', { name: /Open in Graph/u });
    expect(door).toHaveTextContent('landing');
    fireEvent.click(door);
    expect(window.location.hash).toBe('#/graph?project=landing');
    expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Graph');
    expect(container.querySelector('.graph-scope__project')?.textContent).toBe('landing');
    expect(vi.mocked(useGraphStats)).toHaveBeenLastCalledWith('landing');

    const replace = vi.spyOn(window.history, 'replaceState');
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Whole graph' }));
      expect(window.location.hash).toBe('#/graph');
      expect(container.querySelector('.graph-scope')).toBeNull();
      expect(replace).toHaveBeenCalled();
      expect(vi.mocked(useGraphStats)).toHaveBeenLastCalledWith(undefined);
    } finally {
      replace.mockRestore();
    }
  });

  it('opens the Graph scoped to the repository its link names', async () => {
    window.history.replaceState(null, '', '/#/graph?project=landing');
    const { default: App } = await import('../App');
    const { container } = render(<App />);
    expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Graph');
    expect(container.querySelector('.graph-scope__project')?.textContent).toBe('landing');
    expect(vi.mocked(useGraphStats)).toHaveBeenCalledWith('landing');
    expect(document.title).toBe('Graph · Code Analyzer');
  });

  it('reads a cross-repo question from a link and writes a typed one in place', async () => {
    const reply = (payload: unknown) => ({
      ok: true,
      json: async () => ({
        tool: 'x',
        success: true,
        content: [{ type: 'text', text: JSON.stringify(payload) }],
      }),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { tool?: string };
        if (body.tool === 'list_projects') {
          return reply({
            items: [
              { projectId: 'landing', nodeCount: 3, edgeCount: 1, fileCount: 1, status: 'ready' },
            ],
          });
        }
        if (body.tool === 'manage_repo_group') return reply({ groups: [] });
        if (body.tool === 'discover_related_repos') return reply({ relatedRepos: [] });
        if (body.tool === 'list_standards') {
          return reply({
            projectId: 'landing',
            standards: [],
            total: 0,
            builtInCount: 0,
            customCount: 0,
          });
        }
        return { ok: false, status: 404, json: async () => ({}) };
      }),
    );
    try {
      window.history.replaceState(null, '', '/#/cross-repo?q=order');
      const replace = vi.spyOn(window.history, 'replaceState');
      const push = vi.spyOn(window.history, 'pushState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        const input = await screen.findByLabelText('Cross-repo search query');
        expect(input).toHaveValue('order');
        expect(document.title).toBe('Cross-Repo · Code Analyzer');
        fireEvent.change(input, { target: { value: 'create order' } });
        expect(window.location.hash).toBe('#/cross-repo?q=create+order');
        expect(replace).toHaveBeenCalled();
        expect(push).not.toHaveBeenCalled();
      } finally {
        replace.mockRestore();
        push.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads a repository group from a link and writes a picked group in place', async () => {
    const groups = [
      { groupId: 'g1', name: 'platform', description: 'Core', repos: ['org/api'], repoCount: 1 },
      { groupId: 'g2', name: 'tools', description: '', repos: [], repoCount: 0 },
    ];
    const reply = (payload: unknown) => ({
      ok: true,
      json: async () => ({
        tool: 'manage_repo_group',
        success: true,
        content: [{ type: 'text', text: JSON.stringify(payload) }],
      }),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          tool?: string;
          args?: Record<string, unknown>;
        };
        if (body.tool === 'manage_repo_group' && body.args?.['action'] === 'list') {
          return reply({ groups });
        }
        return { ok: false, status: 404, json: async () => ({}) };
      }),
    );
    try {
      window.history.replaceState(null, '', '/#/repo-groups?group=g2');
      const replace = vi.spyOn(window.history, 'replaceState');
      const push = vi.spyOn(window.history, 'pushState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        expect(await screen.findByRole('heading', { name: 'tools' })).toBeInTheDocument();
        expect(document.title).toBe('Repo Groups · Code Analyzer');
        const platform = [...document.querySelectorAll('.group-item')].find((item) =>
          item.textContent?.includes('platform'),
        );
        fireEvent.click(platform!);
        expect(window.location.hash).toBe('#/repo-groups?group=g1');
        expect(screen.getByRole('heading', { name: 'platform' })).toBeInTheDocument();
        expect(replace).toHaveBeenCalled();
        expect(push).not.toHaveBeenCalled();
      } finally {
        replace.mockRestore();
        push.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads the Overview filter from a link and writes every change in place', async () => {
    window.history.replaceState(null, '', '/#/overview?filter=kotlin');
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    try {
      const { default: App } = await import('../App');
      render(<App />);
      const input = screen.getByLabelText('Filter capabilities');
      expect(input).toHaveValue('kotlin');
      expect(screen.getByRole('heading', { name: 'Right about my language' })).toBeInTheDocument();
      expect(document.title).toBe('Overview · Code Analyzer');

      fireEvent.change(input, { target: { value: 'java' } });
      expect(window.location.hash).toBe('#/overview?filter=java');
      expect(replace).toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();

      fireEvent.change(input, { target: { value: 'zzzz' } });
      expect(window.location.hash).toBe('#/overview?filter=zzzz');
      fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
      expect(window.location.hash).toBe('#/overview');
      expect(input).toHaveValue('');
      expect(push).not.toHaveBeenCalled();
    } finally {
      replace.mockRestore();
      push.mockRestore();
    }
  });

  it('reads a linked Overview language, keeps the capability filter, and writes changes in place', async () => {
    vi.mocked(useProjectList).mockReturnValue({
      data: [
        {
          id: 'alpha',
          name: 'Alpha',
          path: '',
          status: 'ready',
          languages: [{ language: 'typescript', nodeCount: 8 }],
        },
        {
          id: 'beta',
          name: 'Beta',
          path: '',
          status: 'ready',
          languages: [{ language: 'kotlin', nodeCount: 4 }],
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    window.history.replaceState(null, '', '/#/overview?filter=kotlin&lang=java');
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    try {
      const { default: App } = await import('../App');
      render(<App />);
      expect(screen.getByLabelText('Filter capabilities')).toHaveValue('kotlin');
      expect(document.querySelectorAll('.overview-project')).toHaveLength(0);
      expect(
        screen.getByText(/No indexed repository contains language “java”/i),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Clear the language filter' }));
      expect(window.location.hash).toBe('#/overview?filter=kotlin');
      expect(document.querySelectorAll('.overview-project')).toHaveLength(2);

      fireEvent.click(screen.getByRole('button', { name: 'Filter repositories by kotlin' }));
      expect(window.location.hash).toBe('#/overview?filter=kotlin&lang=kotlin');
      expect(document.querySelectorAll('.overview-project')).toHaveLength(1);
      expect(replace).toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText('Filter capabilities'), { target: { value: '' } });
      expect(window.location.hash).toBe('#/overview?lang=kotlin');

      fireEvent.click(screen.getByRole('button', { name: 'Clear language' }));
      expect(window.location.hash).toBe('#/overview');
      expect(push).not.toHaveBeenCalled();
    } finally {
      replace.mockRestore();
      push.mockRestore();
    }
  });

  it('reads a Tools filter from a link and keeps both the picked tool and the filter', async () => {
    const tools = [
      { name: 'search_code', description: 'Search code', category: 'search' },
      { name: 'trace_call_path', description: 'Trace calls', category: 'graph' },
      { name: 'verify_fsm', description: 'Verify a machine', category: 'formal' },
    ];
    vi.mocked(useToolList).mockReturnValue({
      data: tools,
      loading: false,
      error: null,
      byCategory: { search: [tools[0]!], graph: [tools[1]!], formal: [tools[2]!] },
      refetch: vi.fn(),
    });
    try {
      window.history.replaceState(null, '', '/#/tools?tool=trace_call_path&filter=trace');
      const replace = vi.spyOn(window.history, 'replaceState');
      const push = vi.spyOn(window.history, 'pushState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        const search = screen.getByLabelText('Search tools');
        expect(search).toHaveValue('trace');
        expect(screen.getByRole('heading', { name: 'trace_call_path' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'search_code' })).not.toBeInTheDocument();
        expect(document.title).toBe('Tools · Code Analyzer');

        fireEvent.change(search, { target: { value: 'verify' } });
        expect(window.location.hash).toBe('#/tools?tool=trace_call_path&filter=verify');
        expect(screen.getByRole('heading', { name: 'verify_fsm' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /^verify_fsm/ }));
        expect(window.location.hash).toBe('#/tools?tool=verify_fsm&filter=verify');
        expect(replace).toHaveBeenCalledTimes(2);
        expect(push).not.toHaveBeenCalled();
      } finally {
        replace.mockRestore();
        push.mockRestore();
      }
    } finally {
      vi.mocked(useToolList).mockReturnValue({
        data: [],
        loading: false,
        error: null,
        byCategory: {},
        refetch: vi.fn(),
      });
    }
  });

  it('reads a linked tool recipe, keeps the other keys on every edit and writes in place', async () => {
    const tools = [
      { name: 'search_code', description: 'Search code', category: 'search' },
      { name: 'trace_call_path', description: 'Trace calls', category: 'graph' },
      { name: 'verify_fsm', description: 'Verify a machine', category: 'formal' },
    ];
    vi.mocked(useToolList).mockReturnValue({
      data: tools,
      loading: false,
      error: null,
      byCategory: { search: [tools[0]!], graph: [tools[1]!], formal: [tools[2]!] },
      refetch: vi.fn(),
    });
    try {
      window.history.replaceState(
        null,
        '',
        '/#/tools?tool=search_code&filter=search&args=%7B%22query%22%3A%22order%22%7D',
      );
      const replace = vi.spyOn(window.history, 'replaceState');
      const push = vi.spyOn(window.history, 'pushState');
      try {
        const { default: App } = await import('../App');
        render(<App />);
        const args = screen.getByLabelText('Tool arguments (JSON)');
        expect(args).toHaveValue('{"query":"order"}');
        expect(screen.getByRole('heading', { name: 'search_code' })).toBeInTheDocument();
        expect(screen.getByLabelText('Search tools')).toHaveValue('search');
        expect(screen.queryByTestId('tool-result')).not.toBeInTheDocument();

        fireEvent.change(args, { target: { value: '{"query":"billing"}' } });
        expect(window.location.hash).toBe(
          '#/tools?tool=search_code&filter=search&args=%7B%22query%22%3A%22billing%22%7D',
        );
        expect(args).toHaveValue('{"query":"billing"}');

        fireEvent.change(screen.getByLabelText('Search tools'), { target: { value: '' } });
        expect(window.location.hash).toBe(
          '#/tools?tool=search_code&args=%7B%22query%22%3A%22billing%22%7D',
        );

        fireEvent.click(screen.getByRole('button', { name: /^verify_fsm/ }));
        expect(window.location.hash).toBe('#/tools?tool=verify_fsm');
        expect(args).toHaveValue('{}');

        fireEvent.change(args, { target: { value: '{"depth":2}' } });
        expect(window.location.hash).toBe('#/tools?tool=verify_fsm&args=%7B%22depth%22%3A2%7D');
        fireEvent.click(screen.getByRole('button', { name: 'Reset arguments' }));
        expect(window.location.hash).toBe('#/tools?tool=verify_fsm');
        expect(args).toHaveValue('{}');
        expect(push).not.toHaveBeenCalled();
        expect(replace).toHaveBeenCalledTimes(5);
      } finally {
        replace.mockRestore();
        push.mockRestore();
      }
    } finally {
      vi.mocked(useToolList).mockReturnValue({
        data: [],
        loading: false,
        error: null,
        byCategory: {},
        refetch: vi.fn(),
      });
    }
  });

  it('reads a linked graph node, keeps the scope when the selection changes and writes in place', async () => {
    vi.mocked(useGraphStats).mockReturnValue({
      data: { nodes: 0, edges: 0, files: 0 },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    window.history.replaceState(null, '', '/#/graph?project=landing&node=1');
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    try {
      const { default: App } = await import('../App');
      const { container } = render(<App />);
      expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Graph');
      expect(container.querySelector('.graph-scope__project')?.textContent).toBe('landing');
      expect(container.querySelector('.graph-selection__name')?.textContent).toBe('App');
      expect(document.title).toBe('Graph · Code Analyzer');

      const secondNode = container.querySelectorAll('.graph-node')[1]!;
      fireEvent.click(secondNode);
      expect(window.location.hash).toBe('#/graph?project=landing&node=2');
      expect(container.querySelector('.graph-selection__name')?.textContent).toBe('Router');

      fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
      expect(window.location.hash).toBe('#/graph?project=landing');
      expect(container.querySelector('.graph-selection')).toBeNull();
      expect(replace).toHaveBeenCalledTimes(2);
      expect(push).not.toHaveBeenCalled();
    } finally {
      replace.mockRestore();
      push.mockRestore();
    }
  });

  it('turns a selected graph node into an Ask question or a Search query without running either', async () => {
    vi.mocked(useGraphStats).mockReturnValue({
      data: { nodes: 0, edges: 0, files: 0 },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      window.history.replaceState(null, '', '/#/graph?node=1');
      const { default: App } = await import('../App');
      const first = render(<App />);
      fireEvent.click(screen.getByRole('button', { name: 'Ask about App' }));
      expect(window.location.hash).toBe('#/ask?q=Explain+App');
      expect(screen.getByLabelText('Question')).toHaveValue('Explain App');
      // The Ask panel reads the repository catalog to draw its picker; what the link must not do is ask the question.
      const asked = fetchMock.mock.calls.map((call) => String((call[1] as RequestInit).body));
      expect(asked.some((body) => body.includes('ask_codebase'))).toBe(false);
      first.unmount();

      const callsAfterAsk = fetchMock.mock.calls.length;
      window.history.replaceState(null, '', '/#/graph?node=1');
      const second = render(<App />);
      fireEvent.click(screen.getByRole('button', { name: 'Find App in Search' }));
      expect(window.location.hash).toBe('#/search?q=App');
      expect(document.querySelector<HTMLInputElement>('.search-input')?.value).toBe('App');
      expect(fetchMock.mock.calls.length).toBe(callsAfterAsk);
      second.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens the Learn tab from a deep link and writes the learn view parameters back', async () => {
    localStorage.removeItem('code-analyzer.onboarded');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    try {
      window.history.replaceState(null, '', '/#/learn?project=p1&persona=lead&step=2');
      const { default: App } = await import('../App');
      const { container, unmount } = render(<App />);
      expect(
        await screen.findByRole('heading', { name: 'Learn this codebase' }),
      ).toBeInTheDocument();
      expect(container.querySelector('.tab-nav button.active')?.textContent).toBe('Learn');
      expect(screen.getByLabelText('Persona')).toHaveValue('lead');
      expect(document.title).toBe('Learn · Code Analyzer');
      expect(await screen.findByRole('alert')).toHaveTextContent('offline');
      unmount();
    } finally {
      localStorage.removeItem('code-analyzer.onboarded');
      vi.unstubAllGlobals();
    }
  });

  it('writes a Learn step in place and opens a citation in the Graph', async () => {
    localStorage.setItem('code-analyzer.onboarded', '1');
    const jsonReply = (tool: string, payload: unknown) => ({
      ok: true,
      json: async () => ({
        tool,
        success: true,
        content: [{ type: 'text', text: JSON.stringify(payload) }],
      }),
    });
    const fetchMock = vi.fn(async (url: unknown, init?: { body?: string }) => {
      if (String(url) === '/api/v1/tools/call') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { tool?: string };
        if (body.tool === 'list_projects') {
          return jsonReply('list_projects', {
            items: [{ projectId: 'p1', nodeCount: 2, edgeCount: 1, fileCount: 1, status: 'ready' }],
          });
        }
        if (body.tool === 'learn_tour') {
          return jsonReply('learn_tour', {
            tour: {
              id: 'tour:p1:junior',
              projectId: 'p1',
              persona: 'junior',
              graphVersion: '0123456789abcdef',
              steps: [
                {
                  order: 1,
                  title: 'Function: index',
                  goal: 'Start here.',
                  nodeIds: [1],
                  facts: [{ filePath: 'src/index.ts', line: 1, symbol: 'index' }],
                  whyHere: 'entry point',
                  estimateSeconds: 60,
                },
                {
                  order: 2,
                  title: 'Function: createOrder',
                  goal: 'Read the order path.',
                  nodeIds: [2],
                  facts: [{ filePath: 'src/orders.ts', line: 5, symbol: 'createOrder' }],
                  whyHere: 'fan-in 1',
                  estimateSeconds: 55,
                },
              ],
            },
          });
        }
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/#/learn?project=p1');
    try {
      const { default: App } = await import('../App');
      const { container } = render(<App />);
      await screen.findByText(/Function: index/u);
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      expect(await screen.findByText(/Function: createOrder/u)).toBeInTheDocument();
      expect(window.location.hash).toBe('#/learn?project=p1&step=2');
      fireEvent.click(container.querySelector<HTMLButtonElement>('.learn-citation')!);
      expect(window.location.hash).toBe('#/graph?project=p1&node=2');
      expect(container.querySelector('.graph-explorer')).not.toBeNull();
    } finally {
      localStorage.removeItem('code-analyzer.onboarded');
      vi.unstubAllGlobals();
    }
  });

  it('shows the onboarding overlay for ?onboard=force, closes it on Skip, strips the query and starts the tour', async () => {
    localStorage.removeItem('code-analyzer.onboarded');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    try {
      window.history.replaceState(null, '', '/?onboard=force');
      window.history.replaceState(null, '', '/?onboard=force#/overview');
      const { default: App } = await import('../App');
      const first = render(<App />);
      expect(screen.getByRole('dialog', { name: 'Welcome to Code Analyzer' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
      expect(
        screen.queryByRole('dialog', { name: 'Welcome to Code Analyzer' }),
      ).not.toBeInTheDocument();
      expect(localStorage.getItem('code-analyzer.onboarded')).toBe('1');
      expect(window.location.search).toBe('');
      first.unmount();

      // A dismissed overlay stays hidden on a plain visit, and the last slide's button opens Learn.
      localStorage.removeItem('code-analyzer.onboarded');
      window.history.replaceState(null, '', '/?onboard=force#/overview');
      const second = render(<App />);
      expect(screen.getByRole('dialog', { name: 'Welcome to Code Analyzer' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      fireEvent.click(screen.getByRole('button', { name: 'Take the cited tour' }));
      expect(window.location.hash).toBe('#/learn');
      expect(window.location.search).toBe('');
      expect(screen.getByRole('heading', { name: 'Learn this codebase' })).toBeInTheDocument();
      second.unmount();

      window.history.replaceState(null, '', '/?onboard=off#/overview');
      const third = render(<App />);
      expect(
        screen.queryByRole('dialog', { name: 'Welcome to Code Analyzer' }),
      ).not.toBeInTheDocument();
      third.unmount();
    } finally {
      localStorage.removeItem('code-analyzer.onboarded');
      vi.unstubAllGlobals();
    }
  });
});
