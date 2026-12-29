// @code-analyzer — the cross-repository panels' story, end to end through the HTTP tool route.
//
// **A user's story, not a package's:** "I grouped three repositories, asked which one shares symbols with the API,
// asked which routes the group shares as contracts, searched for a symbol across the group and saved a house standard
// — from the browser, which posts only a tool name and its arguments." Nothing is simulated: the registry is the
// shipped catalog, the graph store is the one the server hands the tool route, the group manager is the product's
// own, and every call crosses `POST /api/v1/tools/call` with no store in the body.
//
// **Why this test exists.** The route passes its fallback graph store (`InMemoryGraphStore`), not a `ToolContextImpl`,
// to tool handlers. The cross-repository tools used to test `isToolContext(store)`, so the browser saw zero related
// repositories, zero synced contracts and zero search hits while an MCP client with a context saw the full answer.
// These cases pin the browser path to the same answer as the agent path.
import { InMemoryGraphStore, type NewGraphNode } from '@code-analyzer/infra';
import { createToolRegistry } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { describe, expect, it } from 'vitest';

type Json = Record<string, unknown>;
type RunningServer = Awaited<ReturnType<typeof createServer>>;

const CONFIG = {
  port: 0,
  logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
} as const;

function serverFor(store?: InMemoryGraphStore): Promise<RunningServer> {
  return createServer({
    registry: createToolRegistry(),
    ...(store === undefined ? {} : { graphStore: store }),
    config: CONFIG,
  });
}

/** Post one tool call the way the browser does and parse its JSON payload. */
async function callJson(
  server: RunningServer,
  tool: string,
  args: Json,
): Promise<{ success: boolean; payload: Json }> {
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/v1/tools/call',
    payload: { tool, args },
  });
  expect(response.statusCode).toBe(200);
  const body = JSON.parse(response.body) as {
    success?: boolean;
    content?: Array<{ text?: string }>;
  };
  const text = body.content?.[0]?.text ?? '{}';
  return { success: body.success === true, payload: JSON.parse(text) as Json };
}

const PROJECT_A = 'r363-shop-api';
const PROJECT_B = 'r363-shop-web';
const PROJECT_MOBILE = 'r363-shop-mobile';
const COMMERCE_GROUP = 'r363-commerce';
const SHARED_SYMBOLS = ['createOrder', 'cancelOrder', 'refundOrder', 'listOrders'];

function node(
  projectId: string,
  label: 'Function' | 'Route',
  name: string,
  properties: Json,
): NewGraphNode {
  return {
    projectId,
    label,
    name,
    qualifiedName: `${projectId}.${name}`,
    filePath: `/${projectId}/src/${name}.ts`,
    startLine: 1,
    endLine: 5,
    language: 'typescript',
    properties: { name, ...properties },
    complexity: 1,
    isExported: true,
  };
}

/** Two services that declare the same four order symbols and serve the same GET /api/orders route. */
function seedTwoServices(): InMemoryGraphStore {
  const store = new InMemoryGraphStore();
  const nodes: NewGraphNode[] = [];
  for (const name of SHARED_SYMBOLS) {
    nodes.push(node(PROJECT_A, 'Function', name, {}));
    nodes.push(node(PROJECT_B, 'Function', name, {}));
  }
  nodes.push(
    node(PROJECT_A, 'Route', 'getOrders', { routePath: '/api/orders', routeMethod: 'GET' }),
    node(PROJECT_B, 'Route', 'ordersProxy', { routePath: '/api/orders', routeMethod: 'GET' }),
  );
  store.insertNodes(nodes);
  return store;
}

describe('the cross-repository panels answer from the server’s own graph over HTTP', () => {
  it('creates, lists, edits and deletes a repository group through manage_repo_group', async () => {
    const server = await serverFor(new InMemoryGraphStore());
    try {
      const groupId = 'r363-lifecycle';
      const created = await callJson(server, 'manage_repo_group', {
        action: 'create',
        groupId,
        name: 'Lifecycle Group',
        description: 'A group made from the browser',
        repos: ['lifecycle-a'],
      });
      expect(created.payload['groupId']).toBe(groupId);
      expect(created.payload['created']).toBe(true);
      expect(created.payload['repos']).toEqual(['lifecycle-a']);

      const listed = await callJson(server, 'manage_repo_group', { action: 'list' });
      const groups = listed.payload['groups'] as Array<Json>;
      expect(groups).toContainEqual(
        expect.objectContaining({
          groupId,
          name: 'Lifecycle Group',
          description: 'A group made from the browser',
          repos: ['lifecycle-a'],
          repoCount: 1,
        }),
      );

      const added = await callJson(server, 'manage_repo_group', {
        action: 'add_repo',
        groupId,
        repos: ['lifecycle-b'],
      });
      expect(added.payload['addedRepos']).toEqual(['lifecycle-b']);
      expect(added.payload['totalRepos']).toBe(2);

      const removed = await callJson(server, 'manage_repo_group', {
        action: 'remove_repo',
        groupId,
        repos: ['lifecycle-a'],
      });
      expect(removed.payload['removedRepos']).toEqual(['lifecycle-a']);
      expect(removed.payload['totalRepos']).toBe(1);

      const deleted = await callJson(server, 'manage_repo_group', { action: 'delete', groupId });
      expect(deleted.payload['deleted']).toBe(true);

      const after = await callJson(server, 'manage_repo_group', { action: 'list' });
      expect(
        (after.payload['groups'] as Array<Json>).some((group) => group['groupId'] === groupId),
      ).toBe(false);
    } finally {
      await server.stop();
    }
  });

  it('discovers shared symbols, syncs shared routes and searches across the group with no store in the body', async () => {
    const server = await serverFor(seedTwoServices());
    try {
      const created = await callJson(server, 'manage_repo_group', {
        action: 'create',
        groupId: COMMERCE_GROUP,
        name: 'R363 Commerce',
        description: 'Storefront and API',
        repos: [PROJECT_A, PROJECT_B, PROJECT_MOBILE],
      });
      expect(created.payload['groupId']).toBe(COMMERCE_GROUP);

      // Shared symbols: four names in common out of five symbols in the project, so "moderate" with relevance 0.8.
      const related = await callJson(server, 'discover_related_repos', { projectId: PROJECT_A });
      const relatedRepos = related.payload['relatedRepos'] as Array<{
        repo: string;
        relationType: string;
        sharedSymbols: string[];
        relevance: number;
      }>;
      const web = relatedRepos.find((entry) => entry.repo === PROJECT_B);
      expect(web).toBeDefined();
      expect(web?.relationType).toBe('moderate');
      expect(web?.sharedSymbols.sort()).toEqual(
        SHARED_SYMBOLS.map((name) => name.toLowerCase()).sort(),
      );
      expect(web?.relevance).toBeCloseTo(0.8, 5);
      const mobile = relatedRepos.find((entry) => entry.repo === PROJECT_MOBILE);
      expect(mobile).toMatchObject({
        relationType: 'group_member',
        sharedSymbols: ['(group: R363 Commerce)'],
        relevance: 0.8,
      });

      // Shared routes: one GET /api/orders in each service is reported in both directions.
      const synced = await callJson(server, 'sync_contracts', { groupId: COMMERCE_GROUP });
      expect(synced.payload['status']).toBe('success');
      expect(synced.payload['synced']).toBe(2);
      expect(synced.payload['conflicts']).toBe(0);
      const contracts = (synced.payload['syncDetails'] as Array<{ contract: string }>).map(
        (detail) => detail.contract,
      );
      expect(contracts).toContain(`${PROJECT_A}:GET:/api/orders ↔ ${PROJECT_B}:GET:/api/orders`);
      expect(contracts).toContain(`${PROJECT_B}:GET:/api/orders ↔ ${PROJECT_A}:GET:/api/orders`);

      // A declaration search reaches both services through the federated engine, not the empty containment fallback.
      const searched = await callJson(server, 'cross_repo_search', { query: 'createOrder' });
      const items = searched.payload['items'] as Array<{
        repo: string;
        qualifiedName: string;
        label: string;
      }>;
      expect(items.length).toBeGreaterThanOrEqual(2);
      expect(items.some((item) => item.repo === PROJECT_A)).toBe(true);
      expect(items.some((item) => item.repo === PROJECT_B)).toBe(true);
      expect(items.every((item) => item.label !== 'File')).toBe(true);
      expect(new Set(searched.payload['reposSearched'] as string[])).toEqual(
        new Set([PROJECT_A, PROJECT_B]),
      );
    } finally {
      await server.stop();
    }
  });

  it('lists the five built-in standards and a custom standard created through HTTP', async () => {
    const server = await serverFor(new InMemoryGraphStore());
    try {
      const projectId = 'r363-standards-project';
      const before = await callJson(server, 'list_standards', { projectId });
      expect(before.payload['projectId']).toBe(projectId);
      expect(before.payload['builtInCount']).toBe(5);
      expect(before.payload['customCount']).toBe(0);
      const builtIns = (before.payload['standards'] as Array<{ name: string }>).map(
        (standard) => standard.name,
      );
      expect(builtIns).toContain('Security Baseline');

      const created = await callJson(server, 'create_standard', {
        projectId,
        name: 'House Rules',
        category: 'custom',
        description: 'Rules this project lives by',
        rules: [{ description: 'Name every route explicitly' }],
      });
      expect(created.payload['created']).toBe(true);
      expect(typeof created.payload['standardId']).toBe('string');

      const after = await callJson(server, 'list_standards', { projectId });
      expect(after.payload['total']).toBe(6);
      expect(after.payload['builtInCount']).toBe(5);
      expect(after.payload['customCount']).toBe(1);
      expect(
        (after.payload['standards'] as Array<{ name: string }>).some(
          (standard) => standard.name === 'House Rules',
        ),
      ).toBe(true);
    } finally {
      await server.stop();
    }
  });

  it('degrades to zeros without a graph store while the group manager still answers', async () => {
    const server = await serverFor();
    try {
      const groupId = 'r363-no-store';
      await callJson(server, 'manage_repo_group', {
        action: 'create',
        groupId,
        name: 'No Store Group',
        repos: ['no-store-a', 'no-store-b'],
      });

      const searched = await callJson(server, 'cross_repo_search', { query: 'anything' });
      expect(searched.success).toBe(true);
      expect(searched.payload['totalResults']).toBe(0);
      expect(searched.payload['items']).toEqual([]);

      const synced = await callJson(server, 'sync_contracts', { groupId });
      expect(synced.payload['synced']).toBe(0);
      expect(synced.payload['status']).toBe('no-changes');

      const related = await callJson(server, 'discover_related_repos', { projectId: 'no-store-a' });
      const relatedRepos = related.payload['relatedRepos'] as Array<{ repo: string }>;
      expect(relatedRepos.map((entry) => entry.repo)).toEqual(['no-store-b']);

      await callJson(server, 'manage_repo_group', { action: 'delete', groupId });
    } finally {
      await server.stop();
    }
  });
});
