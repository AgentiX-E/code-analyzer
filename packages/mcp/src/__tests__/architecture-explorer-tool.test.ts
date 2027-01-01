// @code-analyzer/mcp — `explore_architecture` over the agent surface (R-280)
//
// The tool wraps the same deterministic compiler, second-pass validator, drill-down view and self-contained
// renderer the CLI uses. These cases prove the three answer shapes, the fail-closed refusals, and that the catalog
// declares the tool read-only under the `analysis` profile.

import {
  buildArchitectureExplorer,
  renderArchitectureExplorerHtml,
  viewArchitecture,
} from '@code-analyzer/intelligence';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';

import { CodeAnalyzerMCPServer } from '../server/mcp-server.js';
import {
  assertArchitectureModelValid,
  exploreArchitecture,
} from '../tools/architecture-explorer.js';
import { createToolRegistry } from '../tools/index.js';

import type { CrossRepoTopology } from '@code-analyzer/shared';

const topology: CrossRepoTopology = {
  edges: [
    {
      consumerRepo: 'acme/web',
      providerRepo: 'acme/orders',
      kind: 'http',
      symbols: ['POST /orders'],
      consumerFiles: ['src/checkout.ts'],
      providerFiles: ['src/http.ts'],
    },
    {
      consumerRepo: 'acme/orders',
      providerRepo: 'acme/ledger',
      kind: 'event',
      symbols: ['OrderPlaced'],
      consumerFiles: ['src/publisher.ts'],
      providerFiles: ['src/subscriber.ts'],
    },
  ],
};

function textOf(result: { content: Array<{ text?: string }> }): string {
  return result.content[0]?.text ?? '';
}

describe('explore_architecture', () => {
  it('answers with a summary by default: counts, roles, specification and the root view', async () => {
    const result = await exploreArchitecture({ topology, systemName: 'acme' });
    expect(result.isError).toBeUndefined();
    const payload = JSON.parse(textOf(result)) as {
      title: string;
      version: string;
      root: string;
      commit: string | null;
      counts: { nodes: number; relations: number; scopes: number; validationIssues: number };
      specification: { levels: string[] };
      scope: string;
      view: ReturnType<typeof viewArchitecture>;
    };
    const model = buildArchitectureExplorer(topology, { systemName: 'acme' });
    expect(payload.title).toBe(model.title);
    expect(payload.version).toBe('1.0');
    expect(payload.root).toBe('system.acme');
    expect(payload.commit).toBeNull();
    expect(payload.counts).toEqual({
      nodes: model.nodes.length,
      relations: model.relations.length,
      scopes: model.nodes.length,
      validationIssues: 0,
    });
    expect(payload.specification.levels).toEqual([
      'system',
      'repository',
      'package',
      'file',
      'symbol',
    ]);
    expect(payload.scope).toBe('system.acme');
    expect(payload.view).toEqual(viewArchitecture(model));
    expect(payload.view.nodes.map((node) => node.name).sort()).toEqual([
      'acme/ledger',
      'acme/orders',
      'acme/web',
    ]);
    expect(payload.view.upstream.map((entry) => entry.repo).sort()).toEqual([
      'acme/ledger',
      'acme/orders',
    ]);
    expect(payload.view.downstream).toEqual([
      { repo: 'acme/orders', kinds: ['event'], count: 1 },
      { repo: 'acme/web', kinds: ['http'], count: 1 },
    ]);
    expect(result.metadata).toMatchObject({
      format: 'summary',
      scope: 'system.acme',
      nodes: model.nodes.length,
      relations: model.relations.length,
    });
  });

  it('answers one scope view when asked, drilling into a repository with evidence', async () => {
    const scope = 'system.acme.repo.acme.orders';
    const result = await exploreArchitecture({
      topology,
      format: 'view',
      scope,
      systemName: 'acme',
      commit: 'abc1234',
    });
    expect(result.isError).toBeUndefined();
    const payload = JSON.parse(textOf(result)) as {
      title: string;
      root: string;
      commit: string | null;
      scope: string;
      view: ReturnType<typeof viewArchitecture>;
      counts?: unknown;
    };
    const model = buildArchitectureExplorer(topology, { systemName: 'acme', commit: 'abc1234' });
    expect(payload.commit).toBe('abc1234');
    expect(payload.scope).toBe(scope);
    expect(payload.counts).toBeUndefined();
    expect(payload.view).toEqual(viewArchitecture(model, scope));
    expect(payload.view.level).toBe(1);
    expect(payload.view.nextLevelLabel).toBe('Modules / packages');
    expect(payload.view.nodes.map((node) => node.name).sort()).toEqual([
      'acme/ledger',
      'acme/web',
      'src',
    ]);
    expect(
      payload.view.nodes
        .filter((node) => node.external)
        .map((node) => node.name)
        .sort(),
    ).toEqual(['acme/ledger', 'acme/web']);
    const evidence = payload.view.edges.flatMap((edge) => edge.evidence.map((entry) => entry.path));
    expect(evidence).toContain('src/checkout.ts');
    expect(evidence).toContain('src/publisher.ts');
    expect(result.metadata).toMatchObject({ format: 'view', scope });
  });

  it('returns the self-contained HTML page byte-identical to the shared renderer', async () => {
    const result = await exploreArchitecture({
      topology,
      format: 'html',
      title: 'Agent map',
      systemName: 'acme',
    });
    expect(result.isError).toBeUndefined();
    const model = buildArchitectureExplorer(topology, { title: 'Agent map', systemName: 'acme' });
    const html = renderArchitectureExplorerHtml(model, { title: 'Agent map' });
    expect(textOf(result)).toBe(html);
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('const DATA = ');
    // The page carries the SVG namespace and nothing else that names a remote origin.
    expect(html.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//);
    expect(result.metadata).toMatchObject({ format: 'html' });
  });

  it('renders the page with the model title when no title is passed', async () => {
    const result = await exploreArchitecture({ topology, format: 'html', systemName: 'acme' });
    expect(result.isError).toBeUndefined();
    const model = buildArchitectureExplorer(topology, { systemName: 'acme' });
    expect(textOf(result)).toBe(renderArchitectureExplorerHtml(model));
  });

  it('fails closed on malformed topology, unknown scope, bad format and bad options', async () => {
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{}, /topology document must be a JSON object/],
      [{ topology: {} }, /topology must contain an "edges" array/],
      [
        { topology: { edges: [{ ...topology.edges[0], kind: 'carrier-pigeon' }] } },
        /"kind" must be one of import, call, http, event, schema/,
      ],
      [{ topology, scope: 'system.nowhere' }, /unknown architecture scope system\.nowhere/],
      [{ topology, format: 'pdf' }, /format must be one of summary, view, html/],
      [{ topology, format: 7 }, /format must be one of summary, view, html/],
      [{ topology, title: ' ' }, /title must be a non-empty string/],
      [{ topology, systemName: 5 }, /systemName must be a non-empty string/],
      [{ topology, commit: '' }, /commit must be a non-empty string/],
    ];
    for (const [args, pattern] of cases) {
      const result = await exploreArchitecture(args);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(pattern);
    }
  });

  it('stringifies a non-Error thrown while reading the topology', async () => {
    const hostile = {
      get edges(): never {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'raw failure';
      },
    };
    const result = await exploreArchitecture({ topology: hostile });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Architecture explorer error: raw failure');
  });

  it('the second validation pass refuses a broken model when called directly', () => {
    const model = buildArchitectureExplorer(topology, { systemName: 'acme' });
    const first = model.nodes[0];
    if (first === undefined) throw new Error('model has no nodes');
    const broken = { ...model, nodes: [first, first] };
    expect(() => assertArchitectureModelValid(broken)).toThrow(
      /^architecture model failed validation: duplicate-fqn@/,
    );
  });

  it('is catalogued read-only under the analysis profile and refused to scout', async () => {
    const registry = createToolRegistry();
    const entry = registry.list().find((tool) => tool.name === 'explore_architecture');
    expect(entry).toMatchObject({ profile: 'analysis', effect: 'read' });
    expect(
      registry.authorize({ profile: 'analysis', readOnly: true }, 'explore_architecture'),
    ).toEqual({ allowed: true });
    expect(registry.authorize({ profile: 'scout' }, 'explore_architecture')).toMatchObject({
      allowed: false,
      reason: 'profile',
    });

    const missing = await registry.execute('explore_architecture', {}, undefined, {
      profile: 'analysis',
    });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain('Missing required parameter: "topology"');

    const denied = await registry.execute('explore_architecture', { topology }, undefined, {
      profile: 'scout',
    });
    expect(denied.isError).toBe(true);
    expect(denied.metadata).toMatchObject({ denied: 'profile', tool: 'explore_architecture' });

    const allowed = await registry.execute(
      'explore_architecture',
      { topology, systemName: 'acme' },
      undefined,
      { profile: 'analysis', readOnly: true },
    );
    expect(allowed.isError).toBeUndefined();
    expect(JSON.parse(textOf(allowed)) as unknown).toMatchObject({
      root: 'system.acme',
      scope: 'system.acme',
    });
  });

  it('is advertised and callable over a linked MCP client, not only through the in-process registry', async () => {
    const server = new CodeAnalyzerMCPServer({ toolProfile: 'analysis' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.getServer().connect(serverSide);
    const client = new Client({ name: 'architecture-e2e', version: '0.0.0' }, { capabilities: {} });
    await client.connect(clientSide);
    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toContain('explore_architecture');
      const result = await client.callTool({
        name: 'explore_architecture',
        arguments: { topology, systemName: 'acme' },
      });
      expect(result.isError).toBeUndefined();
      const text = (result.content as Array<{ text?: string }>)[0]?.text ?? '';
      const payload = JSON.parse(text) as {
        root: string;
        scope: string;
        view: { nodes: unknown[] };
      };
      expect(payload.root).toBe('system.acme');
      expect(payload.scope).toBe('system.acme');
      expect(payload.view).toEqual(
        viewArchitecture(buildArchitectureExplorer(topology, { systemName: 'acme' })),
      );
    } finally {
      await client.close();
      await server.shutdown();
    }
  });
});
