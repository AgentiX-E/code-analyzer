// @code-analyzer/web — PR Review panel tests
// Story: the PR Review tab lists indexed projects, asks the graph-backed `review_pr` tool about the first one (or the
// one the reader picks), and shows its findings, summary and merge recommendation. A refused list, an unanswered
// review and a project-less server each get a stated state with a way back.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import PRReviewPanel, { toSeverityFilter } from '../components/PRReviewPanel';

const PROJECTS = {
  items: [
    { projectId: 'cross-repo:g1', nodeCount: 2, edgeCount: 0, fileCount: 0, status: 'ready' },
    { projectId: 'shop-api', nodeCount: 12, edgeCount: 19, fileCount: 3, status: 'ready' },
    { projectId: 'billing', nodeCount: 4, edgeCount: 2, fileCount: 1, status: 'ready' },
  ],
  total: 3,
};

const SHOP_REVIEW = {
  projectId: 'shop-api',
  prNumber: 'N/A',
  reviewMethod: 'Graph-backed heuristics analysis',
  summary: {
    overallScore: 55,
    riskLevel: 'high',
    totalFindings: 2,
    criticalFindings: 1,
    highFindings: 1,
    mediumFindings: 0,
    lowFindings: 0,
    mergeRecommendation: 'reject',
  },
  findings: [
    {
      type: 'risk',
      title: 'High complexity: monolith',
      description: 'Symbol "shop-api.monolith" has complexity 42.',
      filePath: '/shop-api/src/monolith.ts',
      severity: 'critical',
    },
    {
      type: 'risk',
      title: 'High impact target: orders',
      description: 'Exported symbol "shop-api.orders" has 14 connections.',
      filePath: '/shop-api/src/orders.ts',
      severity: 'high',
    },
  ],
  recommendations: ['Break up monolith into smaller modules'],
};

const BILLING_REVIEW = {
  projectId: 'billing',
  prNumber: 12,
  reviewMethod: 'Graph-backed heuristics analysis',
  summary: {
    overallScore: 100,
    riskLevel: 'low',
    totalFindings: 0,
    criticalFindings: 0,
    highFindings: 0,
    mediumFindings: 0,
    lowFindings: 0,
    mergeRecommendation: 'approve',
  },
  findings: [],
  recommendations: [],
};

const REVIEWS: Record<string, unknown> = { 'shop-api': SHOP_REVIEW, billing: BILLING_REVIEW };

interface RequestLog {
  tool: string;
  args: Record<string, unknown>;
}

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

type Handler = (
  tool: string,
  args: Record<string, unknown>,
  call: number,
) => Response | Promise<Response>;

const requests: RequestLog[] = [];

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
      return handler(tool, args, requests.length);
    }),
  );
}

function defaultHandler(
  overrides: { listProjects?: () => Response; review?: (projectId: string) => Response } = {},
): Handler {
  return (tool, args) => {
    if (tool === 'list_projects') return overrides.listProjects?.() ?? reply(PROJECTS);
    if (tool === 'review_pr') {
      const projectId = String(args['projectId'] ?? '');
      return overrides.review?.(projectId) ?? reply(REVIEWS[projectId] ?? {});
    }
    return jsonResponse({ message: 'Tool not found' }, false, 404);
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  requests.length = 0;
});

describe('the PR Review panel', () => {
  it('reviews the first indexed project and draws its findings, summary and recommendation', async () => {
    stubFetch(defaultHandler());
    render(<PRReviewPanel />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'shop-api' })).toBeInTheDocument();
    });
    expect(requests.map((entry) => entry.tool)).toEqual(['list_projects', 'review_pr']);
    expect(requests[1]?.args).toEqual({ projectId: 'shop-api' });
    expect(screen.getByText('PR #N/A')).toBeInTheDocument();
    expect(screen.getByText('REJECT')).toBeInTheDocument();
    expect(screen.getByText('HIGH Risk')).toBeInTheDocument();
    expect(screen.getByText('Score 55')).toBeInTheDocument();
    expect(screen.getByText('Findings (2)')).toBeInTheDocument();
    expect(screen.getByText('High complexity: monolith')).toBeInTheDocument();
    expect(screen.getByText('High impact target: orders')).toBeInTheDocument();
    expect(screen.getByText('Break up monolith into smaller modules')).toBeInTheDocument();
    expect(screen.getByText('Review method: Graph-backed heuristics analysis')).toBeInTheDocument();

    const summary = [...document.querySelectorAll('.summary-stat')].map((stat) => stat.textContent);
    expect(summary).toEqual(['1Critical', '1High', '0Medium', '0Low']);
    expect(document.querySelector('.summary-stat.danger')).not.toBeNull();
    expect(document.querySelector('.summary-stat.warning')).not.toBeNull();

    // Filter chips narrow the list and say so when nothing matches.
    fireEvent.click(screen.getByRole('button', { name: 'Critical' }));
    expect(screen.getByText('High complexity: monolith')).toBeInTheDocument();
    expect(screen.queryByText('High impact target: orders')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Medium' }));
    expect(screen.getByText('No findings match this filter.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('High impact target: orders')).toBeInTheDocument();

    // A finding expands to show its category and collapses again.
    fireEvent.click(screen.getByText('High complexity: monolith'));
    expect(screen.getByText('Category: risk')).toBeInTheDocument();
    expect(document.querySelector('.issue-suggestion')?.textContent).toContain(
      '/shop-api/src/monolith.ts',
    );
    fireEvent.click(screen.getByText('High complexity: monolith'));
    expect(screen.queryByText('Category: risk')).not.toBeInTheDocument();

    const select = screen.getByLabelText<HTMLSelectElement>('Project to review');
    expect([...select.options].map((option) => option.value)).toEqual(['shop-api', 'billing']);
    expect(select.value).toBe('shop-api');
  });

  it('switches projects from the picker and shows a clean review without a recommendations section', async () => {
    stubFetch(defaultHandler());
    render(<PRReviewPanel />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'shop-api' })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Project to review'), {
      target: { value: 'billing' },
    });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'billing' })).toBeInTheDocument();
    });
    expect(requests.filter((entry) => entry.tool === 'review_pr').at(-1)?.args).toEqual({
      projectId: 'billing',
    });
    expect(screen.getByText('APPROVE')).toBeInTheDocument();
    expect(screen.getByText('LOW Risk')).toBeInTheDocument();
    expect(screen.getByText('Score 100')).toBeInTheDocument();
    expect(screen.getByText('No graph-backed findings for this project.')).toBeInTheDocument();
    expect(screen.queryByText('Actionable Recommendations')).not.toBeInTheDocument();
  });

  it('refreshes the review for the selected project', async () => {
    stubFetch(defaultHandler());
    render(<PRReviewPanel />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'shop-api' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Refresh'));
    await waitFor(() => {
      expect(requests.filter((entry) => entry.tool === 'review_pr')).toHaveLength(2);
    });
    expect(requests.at(-1)?.args).toEqual({ projectId: 'shop-api' });
    expect(screen.getByRole('heading', { name: 'shop-api' })).toBeInTheDocument();
  });

  it('shows a loading sentence while the first request is pending', async () => {
    let resolveFetch: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    stubFetch((tool, args) => {
      if (tool === 'list_projects') return pending;
      return defaultHandler()(tool, args, 0);
    });
    render(<PRReviewPanel />);
    expect(screen.getByText('Loading PR review data...')).toBeInTheDocument();
    resolveFetch(reply(PROJECTS));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'shop-api' })).toBeInTheDocument();
    });
  });

  it('states a refused project list and recovers on Try Again', async () => {
    let listCalls = 0;
    stubFetch((tool, args) => {
      if (tool === 'list_projects') {
        listCalls += 1;
        if (listCalls === 1) return jsonResponse({ message: 'store offline' }, false, 503);
      }
      return defaultHandler()(tool, args, listCalls);
    });
    render(<PRReviewPanel />);

    await waitFor(() => {
      expect(screen.getByText('store offline')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('Try Again'));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'shop-api' })).toBeInTheDocument();
    });
  });

  it('states an unanswered review and retries the selected project', async () => {
    let reviewCalls = 0;
    stubFetch((tool, args) => {
      if (tool === 'review_pr') {
        reviewCalls += 1;
        if (reviewCalls === 1) return jsonResponse({ message: 'no such tool' }, false, 404);
      }
      return defaultHandler()(tool, args, reviewCalls);
    });
    render(<PRReviewPanel />);

    await waitFor(() => {
      expect(screen.getByText('The review did not answer.')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('Try Again'));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'shop-api' })).toBeInTheDocument();
    });
    expect(requests.filter((entry) => entry.tool === 'review_pr')).toHaveLength(2);
  });

  it('shows the empty state when the server indexes no project', async () => {
    stubFetch((tool, args) =>
      defaultHandler({
        listProjects: () => reply({ items: [{ projectId: 'cross-repo:g1' }] }),
      })(tool, args, 0),
    );
    render(<PRReviewPanel />);

    await waitFor(() => {
      expect(screen.getByText(/No indexed project to review yet/)).toBeInTheDocument();
    });
    expect(requests.map((entry) => entry.tool)).toEqual(['list_projects']);
  });

  it('falls back to the info colour for an unknown severity and an inherited colour for an unknown recommendation', async () => {
    stubFetch((tool, args) => {
      if (tool === 'list_projects') {
        return reply({ items: [{ projectId: 'gamma' }] });
      }
      if (tool === 'review_pr') {
        return reply({
          projectId: 'gamma',
          prNumber: 3,
          summary: {
            riskLevel: 'medium',
            mergeRecommendation: 'novel',
            totalFindings: 1,
            criticalFindings: 0,
            highFindings: 0,
            mediumFindings: 1,
            lowFindings: 0,
            overallScore: 80,
          },
          findings: [
            {
              title: 'Odd finding',
              description: 'Has an unknown severity',
              filePath: 'gamma.ts',
              severity: 'unknown',
            },
          ],
          recommendations: [],
          reviewMethod: 'Graph-backed heuristics analysis',
        });
      }
      return defaultHandler()(tool, args, 0);
    });
    render(<PRReviewPanel />);

    await waitFor(() => {
      expect(screen.getByText('Odd finding')).toBeInTheDocument();
    });
    expect(screen.getByText('NOVEL')).toBeInTheDocument();
    const dot = document.querySelector('.severity-dot') as HTMLElement;
    expect(dot.style.backgroundColor).toBe('var(--accent-cyan, #58a6ff)');
    fireEvent.click(screen.getByText('Odd finding'));
    expect(screen.queryByText(/Category:/)).not.toBeInTheDocument();
    expect(document.querySelector('.issue-suggestion')?.textContent).toContain('gamma.ts');
  });

  it('normalises a severity a link names and opens with that chip already pressed', async () => {
    expect(toSeverityFilter(undefined)).toBe('all');
    expect(toSeverityFilter(null)).toBe('all');
    expect(toSeverityFilter('')).toBe('all');
    expect(toSeverityFilter('   ')).toBe('all');
    expect(toSeverityFilter('all')).toBe('all');
    expect(toSeverityFilter('High')).toBe('high');
    expect(toSeverityFilter(' CRITICAL ')).toBe('critical');
    expect(toSeverityFilter('bogus')).toBe('all');

    stubFetch(defaultHandler());
    const onSeverityChange = vi.fn();
    const view = render(
      <PRReviewPanel initialSeverity="high" onSeverityChange={onSeverityChange} />,
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'shop-api' })).toBeInTheDocument();
    });
    // The link's severity survived the review load: only the High finding is drawn and its chip is the active one.
    expect(screen.getByText('High impact target: orders')).toBeInTheDocument();
    expect(screen.queryByText('High complexity: monolith')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'High' }).className).toContain('active');

    // A chip click reports the pick; All reports `all` so the shell can drop the key from the link.
    fireEvent.click(screen.getByRole('button', { name: 'Critical' }));
    expect(onSeverityChange).toHaveBeenLastCalledWith('critical');
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(onSeverityChange).toHaveBeenLastCalledWith('all');

    // A new link replaces the pressed chip.
    view.rerender(<PRReviewPanel initialSeverity="critical" onSeverityChange={onSeverityChange} />);
    expect(screen.getByRole('button', { name: 'Critical' }).className).toContain('active');
    expect(screen.getByText('High complexity: monolith')).toBeInTheDocument();
    expect(screen.queryByText('High impact target: orders')).not.toBeInTheDocument();
  });
});
