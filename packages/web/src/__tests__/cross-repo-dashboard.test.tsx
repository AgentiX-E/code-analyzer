// @code-analyzer/web — Cross-Repo dashboard wire tests
// Story: the Cross-Repo tab reads the tool replies the server actually sends, which wrap every payload in
// `content[].text`. A reply the panel cannot read is an empty dashboard, never a render crash.
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import CrossRepoDashboard from '../components/CrossRepoDashboard';

const payloads: Record<string, unknown> = {
  cross_repo_stats: {
    totalRepos: 2,
    totalSymbols: 12,
    crossRepoEdges: 1,
    contractsCount: 0,
    conflictsCount: 0,
  },
  cross_repo_graph: {
    nodes: [
      {
        id: 'repo-a',
        label: 'repo-a',
        type: 'repo',
        stats: { totalNodes: 6, exportedSymbols: 2, crossRepoEdgesOut: 1, crossRepoEdgesIn: 0 },
      },
      {
        id: 'repo-b',
        label: 'repo-b',
        type: 'repo',
        stats: { totalNodes: 6, exportedSymbols: 2, crossRepoEdgesOut: 0, crossRepoEdgesIn: 1 },
      },
    ],
    edges: [{ source: 'repo-a', target: 'repo-b', type: 'CROSS_REPO_CALLS', count: 1, weight: 1 }],
    metadata: {
      groupId: 'landing-group',
      totalEdges: 1,
      byType: { CROSS_REPO_CALLS: 1 },
      orphanCount: 0,
      generatedAt: '2026-12-29T00:00:00Z',
    },
  },
  version_compatibility: {
    groupId: 'landing-group',
    repoVersions: [],
    incompatiblePairs: [],
    recommendations: [],
  },
};

function reply(body: unknown): Response {
  return {
    ok: true,
    json: async () => ({ content: [{ type: 'text', text: JSON.stringify(body) }] }),
  } as Response;
}

function stubFetch(handler: (tool: string) => Response): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { tool?: string };
      return handler(body.tool ?? '');
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the Cross-Repo dashboard', () => {
  it('unwraps the tool reply and draws the live statistics and dependency graph', async () => {
    stubFetch((tool) => reply(payloads[tool]));
    const { container } = render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(screen.getByText('Monitored Repos')).toBeInTheDocument();
    });
    const cards = [...container.querySelectorAll('.stat-card')].map((card) => card.textContent);
    expect(cards[0]).toContain('2');
    expect(cards[1]).toContain('12');
    const graphCard = screen.getByText('Cross-Repo Dependency Graph').closest('.card');
    expect(graphCard?.querySelector('svg')).not.toBeNull();
    expect(screen.queryByText(/No dependency graph data available/)).not.toBeInTheDocument();
    expect(screen.getByText('CALLS')).toBeInTheDocument();
  });

  it('draws an empty dashboard when a reply is not JSON or the server refuses the call', async () => {
    stubFetch((tool) =>
      tool === 'cross_repo_stats'
        ? ({ ok: false, json: async () => ({}) } as Response)
        : ({
            ok: true,
            json: async () => ({ content: [{ type: 'text', text: 'not-json' }] }),
          } as Response),
    );
    render(<CrossRepoDashboard />);
    await waitFor(() => {
      expect(
        screen.getByText(
          'No dependency graph data available. Index repos to visualize cross-repo dependencies.',
        ),
      ).toBeInTheDocument();
    });
    expect(screen.getByText('Monitored Repos')).toBeInTheDocument();
  });
});
