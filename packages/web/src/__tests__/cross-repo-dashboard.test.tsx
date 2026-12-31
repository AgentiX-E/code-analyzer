// @code-analyzer/web — Cross-Repo dashboard tests
// Story: the Cross-Repo tab reads the real tools the catalog publishes (`list_projects`, `manage_repo_group`,
// `sync_contracts`, `discover_related_repos`, `list_standards`, and `cross_repo_search` from the search card), draws
// their numbers and never calls a tool name the product does not register.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import CrossRepoDashboard, {
  buildRelatedGraph,
  graphToDot,
} from '../components/CrossRepoDashboard';

const PROJECTS = {
  items: [
    { projectId: 'landing', nodeCount: 12, edgeCount: 19, fileCount: 3, status: 'ready' },
    { projectId: 'cross-repo:g1', nodeCount: 4, edgeCount: 1, fileCount: 0, status: 'ready' },
  ],
  total: 2,
};

const GROUPS = [
  {
    groupId: 'g1',
    name: 'platform',
    description: 'Core services',
    repos: ['org/api', 'org/lib'],
    repoCount: 2,
  },
];

const RELATED = [
  {
    repo: 'lib',
    relationType: 'strong',
    sharedSymbols: ['parseConfig', 'formatDate'],
    relevance: 0.9,
  },
  { repo: 'tooling-super-long-name', relationType: 'weak', sharedSymbols: ['x'], relevance: 0.2 },
  {
    repo: 'org/api',
    relationType: 'group_member',
    sharedSymbols: ['(group: platform)'],
    relevance: 0.8,
  },
];

const SYNC = {
  groupId: 'g1',
  direction: 'bidirectional',
  synced: 1,
  conflicts: 0,
  syncDetails: [{ contract: 'org/api:GET:/items ↔ org/lib:GET:/items', status: 'synced' }],
  status: 'success',
};

const STANDARDS = {
  projectId: 'landing',
  standards: [
    {
      standardId: 'builtin_security',
      name: 'Security Baseline',
      category: 'security',
      rules: [{}, {}],
    },
    { standardId: 'builtin_style', name: 'Code Style Guide', category: 'code-style', rules: [{}] },
    {
      name: 'Architecture Standards',
      category: 'architecture',
      rules: [],
    },
    {
      standardId: 'builtin_perf',
      name: 'Performance Standards',
      category: 'performance',
      rules: [],
    },
    { standardId: 'builtin_test', name: 'Testing Standards', category: 'testing', rules: [] },
    { name: 'House Rules', category: 'custom' },
  ],
  total: 6,
  builtInCount: 5,
  customCount: 1,
};

const SEARCH = {
  query: 'parse',
  totalResults: 2,
  items: [
    {
      repo: 'landing',
      symbol: 'parseConfig',
      qualifiedName: 'src/config::parseConfig',
      filePath: 'src/config.ts',
      startLine: 10,
      relevance: 0.9,
    },
    {
      repo: 'lib',
      symbol: 'parseConfig',
      qualifiedName: 'src/lib.ts::parseConfig',
      filePath: 'src/lib.ts',
      startLine: 3,
      relevance: 0.8,
    },
  ],
  reposSearched: ['landing', 'lib'],
};

interface RequestRecord {
  tool: string;
  args: Record<string, unknown>;
}

const requests: RequestRecord[] = [];

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    json: async () => body,
  } as Response;
}

function reply(payload: unknown): Response {
  return jsonResponse({
    tool: 'x',
    success: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  });
}

type Handler = (tool: string, args: Record<string, unknown>) => Response | Promise<Response>;

function stubFetch(handler: Handler): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        tool?: string;
        args?: Record<string, unknown>;
      };
      const tool = body.tool ?? '';
      const args = body.args ?? {};
      requests.push({ tool, args });
      return handler(tool, args);
    }),
  );
}

function fullHandler(overrides: Record<string, Handler> = {}): Handler {
  return (tool, args) => {
    const override = overrides[tool];
    if (override !== undefined) return override(tool, args);
    if (tool === 'manage_repo_group' && args['action'] === 'list') {
      return reply({ groups: GROUPS, total: 1 });
    }
    if (tool === 'list_projects') return reply(PROJECTS);
    if (tool === 'discover_related_repos') return reply({ relatedRepos: RELATED, total: 3 });
    if (tool === 'sync_contracts') return reply(SYNC);
    if (tool === 'list_standards') return reply(STANDARDS);
    if (tool === 'cross_repo_search') return reply(SEARCH);
    return jsonResponse({ message: 'Tool not found' }, false, 404);
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  requests.length = 0;
});

describe('the Cross-Repo dashboard', () => {
  it('draws every card from the tools the catalog publishes', async () => {
    stubFetch(fullHandler());
    render(<CrossRepoDashboard />);

    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    const cards = [...document.querySelectorAll('.stat-card')].map((card) => card.textContent);
    expect(cards).toEqual([
      '1Indexed Repos',
      '12Symbols Indexed',
      '1Repo Groups',
      '1API Contracts',
    ]);

    const graphCard = screen.getByText('Cross-Repo Dependency Graph').closest('.card');
    expect(graphCard?.querySelector('svg')).not.toBeNull();
    expect(
      screen.queryByText(/No cross-repository relationships found yet/),
    ).not.toBeInTheDocument();
    expect(screen.getByText('strong (2)')).toBeInTheDocument();
    expect(screen.getByText('group member (1)')).toBeInTheDocument();
    expect(screen.getByText('weak (1)')).toBeInTheDocument();
    expect(screen.getByText('tooling-su..')).toBeInTheDocument();

    const dot = screen.getByText('Export DOT');
    expect(dot.getAttribute('download')).toBe('cross-repo.dot');
    const href = dot.getAttribute('href') ?? '';
    const dotText = decodeURIComponent(href.slice(href.indexOf(',') + 1));
    expect(dotText).toContain('"landing" -> "lib" [label="strong (2)"];');
    expect(dotText).toContain('"landing";');

    const edgeCard = screen.getByText('Edge Type Breakdown').closest('.card');
    expect(edgeCard?.textContent).toContain('STRONG');
    expect(edgeCard?.textContent).toContain('GROUP_MEMBER');
    expect(edgeCard?.textContent).toContain('WEAK');

    expect(screen.getByText('org/api:GET:/items ↔ org/lib:GET:/items')).toBeInTheDocument();
    expect(screen.getByText('1 synced')).toBeInTheDocument();
    expect(screen.queryByText(/conflicts/)).not.toBeInTheDocument();

    expect(screen.getByText(/6 standards · 5 built-in · 1 custom/)).toBeInTheDocument();
    expect(screen.getByText(/Security Baseline/)).toBeInTheDocument();
    expect(screen.getByText(/Architecture Standards/)).toBeInTheDocument();
    expect(screen.queryByText(/House Rules/)).not.toBeInTheDocument();
    expect(screen.getByText('and 1 more')).toBeInTheDocument();

    const called = new Set(requests.map((entry) => entry.tool));
    expect([...called].sort()).toEqual([
      'discover_related_repos',
      'list_projects',
      'list_standards',
      'manage_repo_group',
      'sync_contracts',
    ]);
    expect(requests).toContainEqual({
      tool: 'discover_related_repos',
      args: { projectId: 'landing' },
    });
    expect(requests).toContainEqual({ tool: 'sync_contracts', args: { groupId: 'g1' } });
    expect(requests).toContainEqual({ tool: 'list_standards', args: { projectId: 'landing' } });
  });

  it('searches across repositories and draws each hit with its file and line', async () => {
    stubFetch(fullHandler());
    const { container } = render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });

    const input = screen.getByLabelText('Cross-repo search query');
    const button = screen.getByRole('button', { name: 'Search' });
    expect(button).toBeDisabled();

    fireEvent.change(input, { target: { value: 'parse' } });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByText('2 results in 2 repositories')).toBeInTheDocument();
    });
    expect(container.textContent).toContain('src/config.ts:10');
    expect(container.textContent).toContain('src/lib.ts:3');
    expect(requests).toContainEqual({ tool: 'cross_repo_search', args: { query: 'parse' } });
  });

  it('shows Searching... while the search is in flight', async () => {
    let resolveSearch: (response: Response) => void = () => {};
    stubFetch((tool, args) => {
      if (tool === 'cross_repo_search') {
        return new Promise<Response>((resolve) => {
          resolveSearch = resolve;
        });
      }
      return fullHandler()(tool, args);
    });
    render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Cross-repo search query'), {
      target: { value: 'parse' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Searching...' })).toBeDisabled();
    });
    resolveSearch(reply(SEARCH));
    await waitFor(() => {
      expect(screen.getByText('2 results in 2 repositories')).toBeInTheDocument();
    });
  });

  it('names an empty search result and a refused search', async () => {
    stubFetch(
      fullHandler({
        cross_repo_search: () =>
          reply({ query: 'zzz', totalResults: 0, items: [], reposSearched: [] }),
      }),
    );
    const { container } = render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Cross-repo search query'), {
      target: { value: 'zzz' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(screen.getByText('No symbols matched "zzz".')).toBeInTheDocument();
    });

    vi.unstubAllGlobals();
    stubFetch(
      fullHandler({
        cross_repo_search: () => jsonResponse({ message: 'down' }, false, 500),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(screen.getByText('The cross-repo search did not answer.')).toBeInTheDocument();
    });
    expect(container.querySelector('.search-results')).toBeNull();
  });

  it('submits nothing when the query is only spaces', async () => {
    stubFetch(fullHandler());
    const { container } = render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Cross-repo search query'), {
      target: { value: '   ' },
    });
    const form = container.querySelector('.cross-repo-search');
    expect(form).not.toBeNull();
    fireEvent.submit(form!);
    expect(requests.some((entry) => entry.tool === 'cross_repo_search')).toBe(false);
  });

  it('reads the question a link names, reports every change, and never runs the link by itself', async () => {
    const onQueryChange = vi.fn();
    stubFetch(fullHandler());
    const { rerender } = render(
      <CrossRepoDashboard initialQuery="parse" onQueryChange={onQueryChange} />,
    );
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    const input = screen.getByLabelText('Cross-repo search query');
    expect(input).toHaveValue('parse');
    // A link writes the box; the reader is the one who asks.
    expect(requests.some((entry) => entry.tool === 'cross_repo_search')).toBe(false);

    fireEvent.change(input, { target: { value: 'order' } });
    expect(onQueryChange).toHaveBeenCalledWith('order');
    expect(input).toHaveValue('order');

    // A second link replaces the box without a keystroke.
    rerender(<CrossRepoDashboard initialQuery="session" onQueryChange={onQueryChange} />);
    expect(screen.getByLabelText('Cross-repo search query')).toHaveValue('session');
  });

  it('submits the question a link names once the reader asks', async () => {
    stubFetch(fullHandler());
    render(<CrossRepoDashboard initialQuery="parse" />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    expect(requests.some((entry) => entry.tool === 'cross_repo_search')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(screen.getByText('2 results in 2 repositories')).toBeInTheDocument();
    });
    expect(requests).toContainEqual({ tool: 'cross_repo_search', args: { query: 'parse' } });
  });

  it('navigates to the Repo Groups tab from the group card', async () => {
    const onNavigate = vi.fn();
    stubFetch(fullHandler());
    render(<CrossRepoDashboard onNavigate={onNavigate} />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('+ Create Group'));
    fireEvent.click(screen.getByText('Manage Groups'));
    expect(onNavigate).toHaveBeenCalledWith('repo-groups');
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });

  it('refreshes every card when Refresh Graph is pressed', async () => {
    stubFetch(fullHandler());
    render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    const before = requests.filter((entry) => entry.tool === 'list_projects').length;
    fireEvent.click(screen.getByText('Refresh Graph'));
    await waitFor(() => {
      const after = requests.filter((entry) => entry.tool === 'list_projects').length;
      expect(after).toBe(before + 1);
    });
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
  });

  it('renders empty states when nothing is indexed or grouped', async () => {
    stubFetch((tool, args) => {
      if (tool === 'list_projects') return reply({ items: [], total: 0 });
      if (tool === 'manage_repo_group') return reply({ groups: [], total: 0 });
      return fullHandler()(tool, args);
    });
    render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    const cards = [...document.querySelectorAll('.stat-value')].map((card) => card.textContent);
    expect(cards).toEqual(['0', '0', '0', '0']);
    expect(screen.getByText(/No cross-repository relationships found yet/)).toBeInTheDocument();
    expect(screen.getByText('Export DOT').closest('button')).toBeDisabled();
    expect(
      screen.getByText(
        'No repo groups yet. Create a repo group to sync contracts across repositories.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'No repo groups yet. Create a group to relate repositories for cross-repo analysis.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('No related repositories detected yet.')).toBeInTheDocument();
    expect(screen.getByText('Index a repository to read its standards.')).toBeInTheDocument();
    expect(requests.some((entry) => entry.tool === 'discover_related_repos')).toBe(false);
    expect(requests.some((entry) => entry.tool === 'list_standards')).toBe(false);
    expect(requests.some((entry) => entry.tool === 'sync_contracts')).toBe(false);
  });

  it('says what is empty for a project with no related repos, no standards and no shared route', async () => {
    stubFetch(
      fullHandler({
        list_projects: () =>
          reply({ items: [{ projectId: 'solo', nodeCount: 3, status: 'ready' }], total: 1 }),
        discover_related_repos: () => reply({ relatedRepos: [], total: 0 }),
        sync_contracts: () =>
          reply({
            groupId: 'g1',
            direction: 'bidirectional',
            synced: 0,
            conflicts: 2,
            syncDetails: [],
            status: 'no-changes',
          }),
        list_standards: () =>
          reply({ projectId: 'solo', standards: [], total: 0, builtInCount: 0, customCount: 0 }),
      }),
    );
    render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    expect(screen.getByText('2 conflicts')).toBeInTheDocument();
    expect(screen.getByText('0 synced')).toBeInTheDocument();
    expect(
      screen.getByText(/No shared routes across the group's repositories yet\./),
    ).toBeInTheDocument();
    expect(screen.getByText('No standards recorded for this project.')).toBeInTheDocument();
    expect(screen.getByText(/0 standards · 0 built-in · 0 custom/)).toBeInTheDocument();
    expect(screen.getByText('No related repositories detected yet.')).toBeInTheDocument();
  });

  it('keeps the other cards when the group list is refused', async () => {
    stubFetch(
      fullHandler({
        manage_repo_group: () => jsonResponse({ message: 'groups down' }, false, 500),
      }),
    );
    render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    const cards = [...document.querySelectorAll('.stat-card')].map((card) => card.textContent);
    expect(cards).toEqual([
      '1Indexed Repos',
      '12Symbols Indexed',
      '0Repo Groups',
      '0API Contracts',
    ]);
    expect(
      screen.getByText(
        'No repo groups yet. Create a repo group to sync contracts across repositories.',
      ),
    ).toBeInTheDocument();
  });

  it('counts a project with no node count as zero symbols and a standard with no rules as zero', async () => {
    stubFetch((tool, args) => {
      if (tool === 'list_projects') return reply({ items: [{ projectId: 'bare' }], total: 1 });
      if (tool === 'manage_repo_group') return reply({ groups: [], total: 0 });
      if (tool === 'discover_related_repos') return reply({ relatedRepos: [], total: 0 });
      if (tool === 'list_standards') {
        return reply({
          projectId: 'bare',
          standards: [{ name: 'No Rules', category: 'custom' }],
          total: 1,
          builtInCount: 0,
          customCount: 1,
        });
      }
      return fullHandler()(tool, args);
    });
    render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    const cards = [...document.querySelectorAll('.stat-value')].map((card) => card.textContent);
    expect(cards).toEqual(['1', '0', '0', '0']);
    const standardsText = document.querySelector('.standard-list')?.textContent ?? '';
    expect(standardsText).toContain('No Rules');
    expect(standardsText).toContain('0 rules');
  });

  it('reports a load failure and recovers on Retry', async () => {
    let fail = true;
    stubFetch((tool, args) => {
      if (tool === 'list_projects' && fail) {
        return jsonResponse({ message: 'store offline' }, false, 500);
      }
      return fullHandler()(tool, args);
    });
    render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('store offline')).toBeInTheDocument();
    });
    fail = false;
    fireEvent.click(screen.getByText('Retry'));
    await waitFor(() => {
      expect(screen.getByText('Indexed Repos')).toBeInTheDocument();
    });
    expect(screen.queryByText('store offline')).not.toBeInTheDocument();
  });
});

describe('the related-repository graph helpers', () => {
  it('returns no graph without a project or related repositories', () => {
    expect(buildRelatedGraph(null, RELATED)).toBeNull();
    expect(buildRelatedGraph('landing', [])).toBeNull();
  });

  it('names every relation the tool reported in the DOT export', () => {
    const graph = buildRelatedGraph('landing', [RELATED[0]!]);
    expect(graph).not.toBeNull();
    const dot = graphToDot(graph!);
    expect(dot).toBe(
      [
        'digraph cross_repo {',
        '  rankdir=LR;',
        '  "landing";',
        '  "lib";',
        '  "landing" -> "lib" [label="strong (2)"];',
        '}',
      ].join('\n'),
    );
  });
});
