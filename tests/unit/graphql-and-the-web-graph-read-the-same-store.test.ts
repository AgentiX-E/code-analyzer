/**
 * **GraphQL and the web graph answer from the same store, so the two surfaces cannot disagree about one project**
 * (R-347, capability #24: GraphQL and the web surfaces answer from the same store).
 *
 * The end-to-end case proves both surfaces run against a real store. This unit suite holds the parity directly: one
 * `InMemoryGraphStore` is handed to a Fastify route and to a GraphQL context, both return the same project's nodes,
 * and swapping the store under both moves both answers together — because neither surface holds a store of its own.
 */
import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import { InMemoryGraphStore } from '@code-analyzer/infra';

import { createTestContext } from '../../packages/server/src/graphql/context.js';
import { resolvers } from '../../packages/server/src/graphql/resolvers.js';
import { registerGraphRoutes } from '../../packages/server/src/routes/graph.js';
import { resolveConfig } from '../../packages/server/src/server-config.js';

// **Resolved through the server package's dependency tree**, the same way `tests/e2e/graphql-e2e.test.ts` resolves
// graphql-yoga: pnpm's strict layout puts fastify under the package that declares it, and a root-level import would
// be a second instance.
interface FastifyApp {
  inject(options: {
    method: string;
    url: string;
  }): Promise<{ statusCode: number; json(): unknown }>;
  close(): Promise<void>;
}
interface FastifyModule {
  readonly default: (options: { logger: boolean }) => FastifyApp;
}

const serverRequire = createRequire(import.meta.url.replace('tests/unit', 'packages/server'));
const Fastify = serverRequire('fastify') as FastifyModule;

const PROJECT = 'org/repo-a';

function storeWith(projectId: string, name: string): InMemoryGraphStore {
  const store = new InMemoryGraphStore();
  const now = new Date().toISOString();
  store.insertNode({
    projectId,
    label: 'Class',
    name,
    qualifiedName: `${projectId}.${name}`,
    filePath: 'src/service.ts',
    startLine: 1,
    endLine: 20,
    language: 'typescript',
    properties: {},
    signature: `class ${name}`,
    docstring: '',
    complexity: 4,
    isExported: true,
    fingerprint: `${projectId}:${name}`,
    createdAt: now,
    updatedAt: now,
  });
  return store;
}

async function webNames(store: InMemoryGraphStore): Promise<string[]> {
  const app = Fastify.default({ logger: false });
  // **The route registrar is typed against Fastify's full instance**; this unit only calls `inject` and `close`, so
  // the narrow interface above is bridged at one typed double assertion rather than importing a second fastify.
  registerGraphRoutes(
    app as unknown as Parameters<typeof registerGraphRoutes>[0],
    resolveConfig(),
    () => store,
  );
  const response = await app.inject({ method: 'GET', url: `/graph/data?projectId=${PROJECT}` });
  expect(response.statusCode).toBe(200);
  const body = response.json() as { nodes: Array<{ name: string }> };
  await app.close();
  return body.nodes.map((node) => node.name);
}

async function graphNames(store: InMemoryGraphStore): Promise<string[]> {
  const result = (await resolvers.Query.graph(
    {},
    { projectId: PROJECT, limit: 50 },
    createTestContext(store),
  )) as { items: Array<{ name: string }> };
  return result.items.map((node) => node.name);
}

describe('GraphQL and the web graph read the same store', () => {
  it('returns the same project nodes from both surfaces', async () => {
    const store = storeWith(PROJECT, 'UserService');
    const web = await webNames(store);
    const graph = await graphNames(store);
    expect(web).toEqual(['UserService']);
    expect(graph).toEqual(web);
  });

  it('moves both answers together when the store behind them changes', async () => {
    const first = storeWith(PROJECT, 'UserService');
    const second = storeWith(PROJECT, 'OrderService');
    expect(await webNames(first)).toEqual(['UserService']);
    expect(await webNames(second)).toEqual(['OrderService']);
    expect(await graphNames(second)).toEqual(['OrderService']);
    // **Neither surface kept the first store**: the GraphQL answer is a function of the context it was handed.
    expect(await graphNames(first)).toEqual(['UserService']);
  });

  it('answers an unknown project with nothing on either surface', async () => {
    const store = storeWith('org/other', 'Elsewhere');
    expect(await webNames(store)).toEqual([]);
    expect(await graphNames(store)).toEqual([]);
  });
});
