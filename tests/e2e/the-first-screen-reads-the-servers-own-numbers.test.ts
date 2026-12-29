// @code-analyzer — the first screen's story, end to end through the HTTP routes the browser calls.
//
// **A user's story, not a package's:** "I indexed a checkout with two source files and opened the product. The
// landing screen shows the server's state, how long it has been up, and the node, edge and file counts of what
// is actually in the store — not zeros. When I ask for the whole store without naming a project, the total is
// still the server's own sum." Nothing is simulated: the checkout is a real directory, the pipeline is the
// shipped one, the tools run through the registry against the server's own graph store, and every reading is
// fetched over the same HTTP routes the web client calls.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { afterAll, describe, expect, it } from 'vitest';

import { fixedScratch } from './scratch-root.js';

const SCRATCH = fixedScratch('code-analyzer-first-screen');
const REPO = join(SCRATCH, 'repo');
const PROJECT = 'landing';

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function writeFixture(): void {
  mkdirSync(join(REPO, 'src'), { recursive: true });
  writeFileSync(
    join(REPO, 'src', 'orders.py'),
    [
      'class Order:',
      '    """An order in the store."""',
      '',
      '    def total(self):',
      '        """Sum the lines."""',
      '        return 0',
      '',
      'def create_order():',
      '    """Build an order."""',
      '    return Order()',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(REPO, 'src', 'shipping.py'),
    [
      'from orders import create_order',
      '',
      'def ship():',
      '    """Ship a new order."""',
      '    order = create_order()',
      '    return order.total()',
      '',
    ].join('\n'),
    'utf8',
  );
}

interface ToolReply {
  success: boolean;
  content: Array<{ type: string; text?: string }>;
}

describe('the first screen reads the server’s own numbers', () => {
  it('serves the health report a landing status pill and uptime tile read', async () => {
    writeFixture();
    const store = new InMemoryGraphStore();
    const registry = createToolRegistry();
    const indexed = await registry.execute(
      'analyze_repository',
      { path: REPO, projectId: PROJECT },
      new ToolContextImpl(store),
    );
    expect(indexed.isError).not.toBe(true);

    const server = await createServer({
      registry,
      graphStore: store,
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      },
    });
    try {
      const response = await server.app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as {
        status: string;
        uptime: number;
        timestamp: string;
        version: string;
        name: string;
        environment: string;
        checks: Array<{ name: string; status: string; details?: Record<string, unknown> }>;
      };
      expect(body.status).toMatch(/^(healthy|degraded|unhealthy)$/u);
      expect(body.uptime).toBeGreaterThanOrEqual(0);
      expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
      // The report names the service it belongs to and stamps the configured version, not the registry's `0.0.0`.
      expect(body.name).toBe('code-analyzer');
      expect(body.environment).toBe('production');
      expect(body.version).toBe(server.config.metadata.version);
      expect(body.version).not.toBe('0.0.0');
      const memory = body.checks.find((check) => check.name === 'memory-usage');
      expect(memory).toBeDefined();
      expect(typeof memory?.details?.['heapUsed']).toBe('number');
      expect(typeof memory?.details?.['heapTotal']).toBe('number');
      expect(typeof memory?.details?.['rss']).toBe('number');
      expect(Number(memory?.details?.['rss'])).toBeGreaterThan(0);

      const list = await server.app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'list_projects', args: {} },
      });
      expect(list.statusCode).toBe(200);
      const listReply = JSON.parse(list.body) as ToolReply;
      expect(listReply.success).toBe(true);
      const projects = JSON.parse(listReply.content[0]?.text ?? '') as {
        items: Array<{
          projectId: string;
          nodeCount: number;
          edgeCount: number;
          fileCount: number;
        }>;
        total: number;
      };
      const own = projects.items.find((item) => item.projectId === PROJECT);
      expect(own).toBeDefined();

      // The count is the store's own: distinct file paths across the project's nodes, not nodes and not labels.
      const nodes = store.getAllNodes().filter((node) => node.projectId === PROJECT);
      const files = new Set(
        nodes
          .map((node) => node.filePath)
          .filter((path): path is string => typeof path === 'string' && path.length > 0),
      );
      expect(files.size).toBeGreaterThanOrEqual(2);
      expect(own?.nodeCount).toBe(nodes.length);
      expect(own?.fileCount).toBe(files.size);

      const named = await server.app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'index_status', args: { projectId: PROJECT } },
      });
      expect(named.statusCode).toBe(200);
      const namedReply = JSON.parse(named.body) as ToolReply;
      expect(namedReply.success).toBe(true);
      const status = JSON.parse(namedReply.content[0]?.text ?? '') as {
        status: string;
        nodeCount: number;
        edgeCount: number;
        fileCount: number;
      };
      expect(status.status).toBe('ready');
      expect(status.nodeCount).toBe(nodes.length);
      expect(status.fileCount).toBe(files.size);

      // **The whole-store reading cannot call index_status empty**: it refuses without a project, which is why the
      // client sums list_projects for the landing tiles instead of asking for a report the server will reject.
      const unnamed = await server.app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'index_status', args: {} },
      });
      expect(unnamed.statusCode).toBe(200);
      const unnamedReply = JSON.parse(unnamed.body) as ToolReply;
      expect(unnamedReply.success).toBe(false);
      expect(unnamedReply.content[0]?.text).toContain('projectId');
    } finally {
      await server.stop();
    }
  });
});
