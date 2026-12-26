// @code-analyzer — the Dead Code panel's story, end to end through the HTTP tool route.
//
// **A user's story, not a package's:** "I indexed a small Python service, opened the Dead Code tab and asked for
// its dead symbols with an entry point I named. The server already holds the graph; I did not send one from the
// browser, and I expect the report to name the uncalled function and keep the reachable ones out of it." Nothing is
// simulated: the checkout is a real directory, the pipeline is the shipped one, the tool runs through the registry
// against the server's own graph store, and the route is called over HTTP the way the browser calls it.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { afterAll, describe, expect, it } from 'vitest';

import { fixedScratch } from './scratch-root.js';

const SCRATCH = fixedScratch('code-analyzer-dead-code-panel');
const REPO = join(SCRATCH, 'repo');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function writeFixture(): void {
  mkdirSync(join(REPO, 'src'), { recursive: true });
  writeFileSync(
    join(REPO, 'src', 'tasks.py'),
    [
      'def helper():',
      '    """A helper used by the entry."""',
      '    return 1',
      '',
      'def run():',
      '    """Entry point the caller named."""',
      '    return helper()',
      '',
      'def orphan():',
      '    """Never called from anywhere."""',
      '    return 2',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(join(REPO, 'README.md'), '# tasks service\n', 'utf8');
}

describe('the Dead Code panel reaches the server’s own graph', () => {
  it('reports an uncalled function as unreachable over HTTP with no store in the body', async () => {
    writeFixture();
    const store = new InMemoryGraphStore();
    const registry = createToolRegistry();
    const indexed = await registry.execute(
      'analyze_repository',
      { path: REPO, projectId: 'tasks' },
      new ToolContextImpl(store),
    );
    expect(indexed.isError).not.toBe(true);
    expect(store.getAllNodes().length).toBeGreaterThan(0);

    const server = await createServer({
      registry,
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
        payload: {
          tool: 'find_dead_code',
          args: { projectId: 'tasks', entryPoints: ['run'] },
        },
      });
      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.success).toBe(true);
      const text = (body.content[0].text as string) ?? '';
      expect(text).toMatch(/\*\*\d+ symbols? unreachable\*\*/u);
      expect(text).toContain('### Unreachable');
      expect(text).toMatch(/`orphan` — .*tasks\.py:\d+ \(Function\)/u);
      expect(text).not.toMatch(/`helper` — .*tasks\.py:\d+ \(Function\)/u);
      expect(text).not.toMatch(/`run` — .*tasks\.py:\d+ \(Function\)/u);
    } finally {
      await server.stop();
    }
  });

  it('reports the missing-store failure a browser sees when the server holds no graph at all', async () => {
    const registry = createToolRegistry();
    const server = await createServer({
      registry,
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      },
    });
    try {
      const response = await server.app.inject({
        method: 'POST',
        url: '/api/v1/tools/call',
        payload: { tool: 'find_dead_code', args: { projectId: 'tasks' } },
      });
      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.success).toBe(false);
      expect(body.content[0].text).toContain('No graph store available');
    } finally {
      await server.stop();
    }
  });
});
