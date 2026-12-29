// @code-analyzer/web — PR review API wrapper tests
// Story: the PR Review tab reads the graph-backed review_pr tool; every field the panel shows comes from the tool's
// reply, a malformed field falls back to its stated default, and a reply that is not a review is null rather than a
// crash or an empty "clean" review.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchPrReview } from '../api/pr-review';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    json: async () => body,
  } as Response;
}

function textReply(payload: unknown): Response {
  return jsonResponse({
    tool: 'review_pr',
    success: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  });
}

interface Seen {
  tool: string;
  args: Record<string, unknown>;
}

function stub(handler: () => Response): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        tool?: string;
        args?: Record<string, unknown>;
      };
      seen.push({ tool: body.tool ?? '', args: body.args ?? {} });
      return handler();
    }),
  );
  return seen;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchPrReview', () => {
  it('normalises a full review and posts the project id to review_pr', async () => {
    const seen = stub(() =>
      textReply({
        projectId: 'shop-api',
        prNumber: 42,
        reviewMethod: 'Graph-backed heuristics analysis',
        summary: {
          overallScore: 70,
          riskLevel: 'high',
          totalFindings: 1,
          criticalFindings: 0,
          highFindings: 1,
          mediumFindings: 0,
          lowFindings: 0,
          mergeRecommendation: 'approve',
        },
        findings: [
          {
            type: 'risk',
            title: 'High complexity: monolith',
            description: 'Symbol "shop-api.monolith" has complexity 42.',
            filePath: '/shop-api/src/monolith.ts',
            severity: 'high',
          },
        ],
        recommendations: ['Break up monolith', '', 7],
      }),
    );

    const report = await fetchPrReview('shop-api');
    expect(seen).toEqual([{ tool: 'review_pr', args: { projectId: 'shop-api' } }]);
    expect(report).toEqual({
      projectId: 'shop-api',
      prNumber: '42',
      reviewMethod: 'Graph-backed heuristics analysis',
      summary: {
        overallScore: 70,
        riskLevel: 'high',
        totalFindings: 1,
        criticalFindings: 0,
        highFindings: 1,
        mediumFindings: 0,
        lowFindings: 0,
        mergeRecommendation: 'approve',
      },
      findings: [
        {
          title: 'High complexity: monolith',
          description: 'Symbol "shop-api.monolith" has complexity 42.',
          filePath: '/shop-api/src/monolith.ts',
          severity: 'high',
          category: 'risk',
        },
      ],
      recommendations: ['Break up monolith'],
    });
  });

  it('falls back to stated defaults for every missing or malformed field', async () => {
    stub(() =>
      textReply({
        summary: 'not-a-summary',
        findings: [
          null,
          { title: '' },
          { title: 'Imported symbol', message: 'Unused import', path: 'src/a.ts' },
        ],
        recommendations: 'none',
      }),
    );

    const report = await fetchPrReview('shop-api');
    expect(report).toEqual({
      projectId: 'shop-api',
      prNumber: 'N/A',
      reviewMethod: 'Graph review',
      summary: {
        overallScore: 0,
        riskLevel: 'unknown',
        totalFindings: 0,
        criticalFindings: 0,
        highFindings: 0,
        mediumFindings: 0,
        lowFindings: 0,
        mergeRecommendation: 'review-manually',
      },
      findings: [
        {
          title: 'Imported symbol',
          description: 'Unused import',
          filePath: 'src/a.ts',
          severity: 'info',
          category: '',
        },
      ],
      recommendations: [],
    });
  });

  it('keeps a string PR number and uses category when type is absent', async () => {
    stub(() =>
      textReply({
        prNumber: 'PR-7',
        summary: {},
        findings: [{ title: 'Big file', category: 'maintainability' }],
        recommendations: [],
      }),
    );

    const report = await fetchPrReview('shop-api');
    expect(report?.prNumber).toBe('PR-7');
    expect(report?.findings).toEqual([
      {
        title: 'Big file',
        description: '',
        filePath: '',
        severity: 'info',
        category: 'maintainability',
      },
    ]);
  });

  it('forwards a diff when one is given and omits it when blank', async () => {
    const seen = stub(() => textReply({ summary: {}, findings: [] }));
    await fetchPrReview('shop-api', 'diff --git a/x b/x');
    expect(seen[0]?.args).toEqual({ projectId: 'shop-api', diff: 'diff --git a/x b/x' });

    await fetchPrReview('shop-api', '');
    expect(seen[1]?.args).toEqual({ projectId: 'shop-api' });
  });

  it('reads a review without a findings array as no findings', async () => {
    stub(() => textReply({ summary: { totalFindings: 0 }, recommendations: [] }));
    const report = await fetchPrReview('shop-api');
    expect(report?.findings).toEqual([]);
    expect(report?.recommendations).toEqual([]);
  });

  it('returns null when the reply is not a review', async () => {
    stub(() => textReply({ error: 'Project not indexed' }));
    expect(await fetchPrReview('shop-api')).toBeNull();
  });

  it('returns null when the reply cannot be parsed or the call is refused', async () => {
    stub(() => jsonResponse({ tool: 'review_pr', success: true, content: [{ text: 'not json' }] }));
    expect(await fetchPrReview('shop-api')).toBeNull();

    vi.unstubAllGlobals();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: 'nope' }, false, 500)),
    );
    expect(await fetchPrReview('shop-api')).toBeNull();
  });
});
