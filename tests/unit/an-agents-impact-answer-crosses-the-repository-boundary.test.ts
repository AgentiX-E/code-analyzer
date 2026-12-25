/**
 * **An agent's impact answer crosses the repository boundary, and says which graph answered** (R-347, capability #27).
 *
 * The end-to-end case drives the tool through the registry on an indexed workspace. This unit suite holds the
 * fallback the tool keeps for sessions without a group: a `CALLS` edge from one repository into another is reported
 * with `source: 'call-graph'` and the caller named, a same-repository caller is not an impact, and the tool's schema
 * requires both the symbol and the group.
 */
import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';
import { EDGE_CALLS } from '@code-analyzer/shared';

import { crossRepoImpact, crossRepoImpactSchema } from '../../packages/mcp/src/tools/cross-repo.js';
import { describe, expect, it } from 'vitest';

type NewNode = Parameters<InMemoryGraphStore['insertNode']>[0];

function node(projectId: string, name: string, qname: string): NewNode {
  const now = new Date().toISOString();
  return {
    projectId,
    label: 'Function',
    name,
    qualifiedName: qname,
    filePath: `src/${name}.py`,
    startLine: 1,
    endLine: 3,
    language: 'python',
    properties: {},
    signature: `def ${name}()`,
    docstring: '',
    complexity: 1,
    isExported: true,
    fingerprint: `${projectId}:${qname}`,
    createdAt: now,
    updatedAt: now,
  };
}

function storeWithCallers(): { store: InMemoryGraphStore; targetId: number } {
  const store = new InMemoryGraphStore();
  const targetId = store.insertNode(node('acme/lib', 'shout', 'acmelib.shout'));
  const callerId = store.insertNode(node('acme/app', 'main', 'app.main'));
  const sameRepoId = store.insertNode(node('acme/lib', 'local', 'acmelib.local'));
  const now = new Date().toISOString();
  store.insertEdge({
    projectId: 'acme/app',
    sourceId: callerId,
    targetId,
    type: EDGE_CALLS,
    properties: {},
    weight: 1,
    createdAt: now,
  });
  store.insertEdge({
    projectId: 'acme/lib',
    sourceId: sameRepoId,
    targetId,
    type: EDGE_CALLS,
    properties: {},
    weight: 1,
    createdAt: now,
  });
  return { store, targetId };
}

function answerOf(result: { content: Array<{ text?: string }> }): Record<string, unknown> {
  return JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>;
}

describe('an agent’s impact answer crosses the repository boundary', () => {
  it('reports a caller in another repository and not one in the same one', async () => {
    const { store } = storeWithCallers();
    const answer = answerOf(
      await crossRepoImpact(
        { symbol: 'acmelib.shout', groupId: 'no-such-group' },
        new ToolContextImpl(store),
      ),
    );
    expect(answer['source']).toBe('call-graph');
    expect(answer['symbol']).toBe('acmelib.shout');
    expect(answer['impactedRepos']).toEqual([
      { repo: 'acme/app', callers: ['main'], fileCount: 1 },
    ]);
    expect(answer['totalImpactedRepos']).toBe(1);
    expect(answer['totalCallers']).toBe(1);
    expect(answer['riskLevel']).toBe('medium');
  });

  it('answers nothing for an unknown symbol rather than inventing a repository', async () => {
    const { store } = storeWithCallers();
    const answer = answerOf(
      await crossRepoImpact(
        { symbol: 'acmelib.nowhere', groupId: 'no-such-group', includeConsumers: true },
        new ToolContextImpl(store),
      ),
    );
    expect(answer['impactedRepos']).toEqual([]);
    expect(answer['totalImpactedRepos']).toBe(0);
    expect(answer['riskLevel']).toBe('low');
    expect(answer['includeConsumers']).toBe(true);
  });

  it('declares the tool with both required arguments and no store at all', async () => {
    expect(crossRepoImpactSchema.required).toEqual(['symbol', 'groupId']);
    const answer = answerOf(await crossRepoImpact({ symbol: 'acmelib.shout', groupId: 'none' }));
    expect(answer['impactedRepos']).toEqual([]);
    expect(answer['source']).toBe('call-graph');
    const registry = createToolRegistry();
    const tool = registry.get('cross_repo_impact');
    expect(tool).toBeDefined();
    expect(tool?.inputSchema).toEqual(crossRepoImpactSchema);
    expect(registry.list().map((entry) => entry.name)).toContain('cross_repo_impact');
  });
});
