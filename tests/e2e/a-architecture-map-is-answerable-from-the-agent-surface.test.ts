// The user story: an agent on the MCP surface asks the same architecture question a person answers with
// `architecture explore`, and gets the same answer — the summary, any drill-down scope with file evidence, or the
// self-contained page — without a second analyser, a filesystem read, a network call or a model call. These cases
// drive the public registry over the real four-edge workspace topology and check the profile boundary.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createToolRegistry } from '@code-analyzer/mcp';
import {
  buildArchitectureExplorer,
  parseArchitectureTopologyValue,
  renderArchitectureExplorerHtml,
  viewArchitecture,
} from '@code-analyzer/intelligence';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TOPOLOGY_FILE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace', 'topology.json');

const topology = parseArchitectureTopologyValue(JSON.parse(readFileSync(TOPOLOGY_FILE, 'utf8')));
const model = buildArchitectureExplorer(topology, {
  systemName: 'acme',
  title: 'Agent architecture map',
});

function textOf(result: { content: Array<{ text?: string }> }): string {
  return result.content[0]?.text ?? '';
}

interface ToolPayload {
  root: string;
  commit: string | null;
  counts?: { nodes: number; relations: number; scopes: number; validationIssues: number };
  scope: string;
  view: ReturnType<typeof viewArchitecture>;
}

describe('an agent asks the architecture explorer and gets the same answer', () => {
  const registry = createToolRegistry();

  it('answers the summary with the same counts, roles and root view as the CLI model', async () => {
    const result = await registry.execute(
      'explore_architecture',
      { topology, systemName: 'acme', title: 'Agent architecture map' },
      undefined,
      { profile: 'analysis', readOnly: true },
    );
    expect(result.isError).toBeUndefined();
    const payload = JSON.parse(textOf(result)) as ToolPayload;
    expect(payload.root).toBe('system.acme');
    expect(payload.commit).toBeNull();
    expect(payload.counts).toEqual({
      nodes: model.nodes.length,
      relations: model.relations.length,
      scopes: model.nodes.length,
      validationIssues: 0,
    });
    expect(payload.scope).toBe('system.acme');
    expect(payload.view).toEqual(viewArchitecture(model));
    expect(payload.view.nodes.map((node) => node.name).sort()).toEqual([
      'acme/inventory',
      'acme/ledger',
      'acme/orders',
    ]);
    expect(payload.view.upstream.map((entry) => entry.repo)).toEqual([
      'acme/inventory',
      'acme/ledger',
    ]);
    expect(payload.view.downstream.map((entry) => entry.repo).sort()).toEqual([
      'acme/inventory',
      'acme/orders',
    ]);
  });

  it('drills from the system through every one of the five levels by asking for child scopes', async () => {
    const levels: number[] = [];
    let scope: string | undefined = undefined;
    for (let call = 0; call < 5; call += 1) {
      const result = await registry.execute(
        'explore_architecture',
        { topology, format: 'view', systemName: 'acme', ...(scope === undefined ? {} : { scope }) },
        undefined,
        { profile: 'analysis' },
      );
      expect(result.isError).toBeUndefined();
      const payload = JSON.parse(textOf(result)) as ToolPayload;
      const view = payload.view;
      expect(payload.scope).toBe(view.scope);
      expect(view).toEqual(viewArchitecture(model, view.scope));
      levels.push(view.level);
      // Walk the deepest path the model offers: the next call asks for a real child scope.
      const childScopes = view.nodes.filter((node) => !node.external);
      if (childScopes.length === 0) break;
      scope = childScopes.map((node) => node.fqn).sort()[0];
    }
    expect(levels).toEqual([0, 1, 2, 3, 4]);
  });

  it('returns the same self-contained HTML page the shared renderer produces', async () => {
    const result = await registry.execute(
      'explore_architecture',
      {
        topology,
        format: 'html',
        systemName: 'acme',
        title: 'Agent architecture map',
      },
      undefined,
      { profile: 'analysis' },
    );
    expect(result.isError).toBeUndefined();
    const html = textOf(result);
    expect(html).toBe(renderArchitectureExplorerHtml(model, { title: 'Agent architecture map' }));
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('const DATA = ');
    expect(html.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//);
  });

  it('fails closed on an invalid topology and keeps the tool read-only under analysis only', async () => {
    const registryTools = registry.list();
    expect(registryTools.find((tool) => tool.name === 'explore_architecture')).toMatchObject({
      profile: 'analysis',
      effect: 'read',
    });
    expect(registry.authorize({ profile: 'scout' }, 'explore_architecture')).toMatchObject({
      allowed: false,
      reason: 'profile',
    });

    const malformed = await registry.execute(
      'explore_architecture',
      {
        topology: {
          edges: [
            { consumerRepo: 'a/b', providerRepo: 'c/d', kind: 'carrier-pigeon', symbols: [] },
          ],
        },
      },
      undefined,
      { profile: 'analysis' },
    );
    expect(malformed.isError).toBe(true);
    expect(textOf(malformed)).toContain('"kind" must be one of import, call, http, event, schema');

    const missing = await registry.execute('explore_architecture', {}, undefined, {
      profile: 'analysis',
    });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain('Missing required parameter: "topology"');

    const denied = await registry.execute(
      'explore_architecture',
      { topology, systemName: 'acme' },
      undefined,
      { profile: 'scout' },
    );
    expect(denied.isError).toBe(true);
    expect(denied.metadata).toMatchObject({ denied: 'profile', tool: 'explore_architecture' });
  });
});
