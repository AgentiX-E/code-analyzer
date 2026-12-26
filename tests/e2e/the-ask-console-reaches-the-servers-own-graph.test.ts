// @code-analyzer — the Ask console's story, end to end through the HTTP tool route.
//
// **A user's story, not a package's:** "I opened the Ask tab in the browser and asked where a token is parsed. The
// server has a graph indexed already; I did not send one from the browser, and I expect the answer to carry the
// declarations that matched." Nothing is simulated except the absence of a model: the checkout is a real directory,
// the pipeline is the shipped one, the tools are executed through the registry the server is built with, and the
// route is called over HTTP the way the browser calls it.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { afterAll, describe, expect, it } from 'vitest';

import { fixedScratch } from './scratch-root.js';

const SCRATCH = fixedScratch('code-analyzer-ask-console');
const REPO = join(SCRATCH, 'repo');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function writeFixture(): void {
  mkdirSync(join(REPO, 'src'), { recursive: true });
  writeFileSync(
    join(REPO, 'src', 'auth.py'),
    [
      'def parse_token(raw):',
      '    """Split an authorization token at the dot separator."""',
      '    return raw.split(".")[0]',
      '',
      'def verify_token(raw):',
      '    """Parse and check a token."""',
      '    return parse_token(raw) != ""',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(join(REPO, 'README.md'), '# auth service\n', 'utf8');
}

describe('the Ask console reaches the server’s own graph', () => {
  it('answers an evidence-only question over HTTP with blocks from the indexed graph and no store in the body', async () => {
    writeFixture();
    const store = new InMemoryGraphStore();
    const registry = createToolRegistry();
    const indexed = await registry.execute(
      'analyze_repository',
      { path: REPO, projectId: 'auth-service' },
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
          tool: 'ask_codebase',
          args: { question: 'where is the token parsed and verified?', generate: false },
        },
      });
      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.success).toBe(true);
      const answer = JSON.parse(body.content[0].text) as {
        abstained: string | null;
        context: Array<{ name: string; filePath: string }>;
        rankedPool: Array<{ filePath: string; score: number }>;
        files: string[];
        notes: string[];
      };
      // The retrieval arm ran against the server's store: no model was asked for prose.
      expect(answer.abstained).toBe('no-provider');
      expect(answer.context.length).toBeGreaterThan(0);
      expect(answer.context.some((block) => block.name.includes('token'))).toBe(true);
      expect(answer.context.some((block) => block.filePath.includes('auth.py'))).toBe(true);
      expect(answer.rankedPool.length).toBeGreaterThan(0);
      expect(answer.notes).toContain('generation was not requested, so this is the retrieval arm');
    } finally {
      await server.stop();
    }
  });

  it('reports the missing-store failure a client sees when the server holds no graph at all', async () => {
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
        payload: { tool: 'ask_codebase', args: { question: 'anything', generate: false } },
      });
      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.success).toBe(false);
      expect(JSON.parse(body.content[0].text).error).toContain('no graph store is available');
    } finally {
      await server.stop();
    }
  });
});
