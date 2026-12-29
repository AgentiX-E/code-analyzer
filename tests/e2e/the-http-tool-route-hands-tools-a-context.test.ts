// @code-analyzer — the HTTP tool route hands tools the same context an MCP client gets.
//
// **A user's story, not a package's:** "I indexed a service whose order module is a tangle, opened the PR Review
// tab's review call from the browser, and asked for the pull request's risk. The server already holds the graph; I
// posted only the tool name and the project id, and I expect the review to name the high-complexity symbol." The
// route used to forward its fallback `InMemoryGraphStore` bare, and `review_pr` (like the cross-repository tools)
// tests `isToolContext` before taking its graph-backed branch, so the browser only ever got the empty "basic
// integrity check". This pins the route to the full graph answer.
import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { describe, expect, it } from 'vitest';

describe('the HTTP tool route hands tools a context', () => {
  it('answers review_pr from the server graph instead of the empty integrity fallback', async () => {
    const store = new InMemoryGraphStore();
    store.insertNode({
      projectId: 'r363-review',
      label: 'Function',
      name: 'monolith',
      qualifiedName: 'r363-review.monolith',
      filePath: '/r363-review/src/monolith.ts',
      startLine: 1,
      endLine: 400,
      language: 'typescript',
      properties: { name: 'monolith' },
      complexity: 42,
      isExported: true,
    });
    const server = await createServer({
      registry: createToolRegistry(),
      graphStore: store,
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      },
    });
    try {
      const response = await server.app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'review_pr', args: { projectId: 'r363-review' } },
      });
      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as {
        success: boolean;
        content: Array<{ text: string }>;
      };
      expect(body.success).toBe(true);
      const payload = JSON.parse(body.content[0]!.text) as {
        reviewMethod: string;
        summary: { totalFindings: number; highFindings: number };
        findings: Array<{ title: string; path?: string; filePath?: string; severity: string }>;
      };
      expect(payload.reviewMethod).toBe('Graph-backed heuristics analysis');
      expect(payload.summary.totalFindings).toBe(1);
      expect(payload.summary.highFindings).toBe(1);
      expect(payload.findings[0]).toMatchObject({
        title: 'High complexity: monolith',
        severity: 'high',
        filePath: '/r363-review/src/monolith.ts',
      });
    } finally {
      await server.stop();
    }
  });
});
