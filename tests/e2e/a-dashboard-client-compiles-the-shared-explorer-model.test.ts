// The user story: a reviewer in the web dashboard pastes a cross-repository topology and wants the same drill-down
// map the CLI writes. This starts the delivered server, posts the committed polyglot fixture through the dashboard's
// architecture endpoint, and checks that the returned page is byte-identical to the shared explorer renderer and
// that a malformed document is refused with a named 400 instead of a partial map.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TOPOLOGY = join(ROOT, 'tests', 'fixtures', 'architecture-multilingual', 'topology.json');

const TIMEOUT = 30_000;

describe('web dashboard compiles the shared architecture explorer model', () => {
  it(
    'returns the explorer HTML and summary through the server route and refuses malformed input',
    async () => {
      const { createServer } = await import('@code-analyzer/server');
      const { createToolRegistry } = await import('@code-analyzer/mcp');
      const {
        buildArchitectureExplorer,
        parseArchitectureTopologyValue,
        renderArchitectureExplorerHtml,
      } = await import('@code-analyzer/intelligence');

      const registry = createToolRegistry();
      const server = await createServer({
        registry,
        config: {
          port: 0,
          logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
        },
      });
      await server.start();
      try {
        const addr = server.app.server.address();
        const port = typeof addr === 'object' && addr !== null ? addr.port : server.config.port;
        const document = JSON.parse(readFileSync(TOPOLOGY, 'utf8')) as { topology: unknown };
        const model = buildArchitectureExplorer(parseArchitectureTopologyValue(document));
        const expectedHtml = renderArchitectureExplorerHtml(model);

        const response = await fetch(`http://127.0.0.1:${port}/api/v1/architecture/explore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topology: document, title: model.title }),
        });
        expect(response.status).toBe(200);
        const body = (await response.json()) as {
          html: string;
          summary: {
            title: string;
            root: string;
            nodes: number;
            relations: number;
            scopes: number;
            levels: number;
            issues: number;
          };
        };
        expect(body.html).toBe(expectedHtml);
        expect(body.summary.title).toBe(model.title);
        expect(body.summary.root).toBe(model.root);
        expect(body.summary.nodes).toBe(model.nodes.length);
        expect(body.summary.relations).toBe(model.relations.length);
        expect(body.summary.scopes).toBe(model.nodes.length);
        expect(body.summary.levels).toBe(5);
        expect(body.summary.issues).toBe(0);

        const refused = await fetch(`http://127.0.0.1:${port}/api/v1/architecture/explore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topology: { edges: 'not-an-array' } }),
        });
        expect(refused.status).toBe(400);
        const refusal = (await refused.json()) as { error: string; message: string };
        expect(refusal.error).toBe('INVALID_TOPOLOGY');
        expect(refusal.message).toContain('edges');
      } finally {
        await server.stop();
      }
    },
    TIMEOUT,
  );
});
