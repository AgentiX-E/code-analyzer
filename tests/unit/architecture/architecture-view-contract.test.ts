// @code-analyzer — architecture view contract (G3, R-278)
//
// A drill-down view is a projection, never a new source of truth: every edge it draws must be backed by at least one
// relation in the model whose endpoints live under the view's visible children, and the only nodes it may introduce
// are external boundary proxies. Removing one relation can therefore only shrink (never expand) every view.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  buildArchitectureExplorer,
  renderArchitectureExplorerHtml,
  viewArchitecture,
  type ArchitectureExplorer,
  type CrossRepoTopologyLike,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');

function topologyOf(relativePath: string): CrossRepoTopologyLike {
  const document = JSON.parse(readFileSync(join(ROOT, relativePath), 'utf8')) as {
    topology?: CrossRepoTopologyLike;
    edges?: CrossRepoTopologyLike['edges'];
  };
  return document.topology ?? { edges: document.edges ?? [] };
}

function descendantsOf(model: ArchitectureExplorer, scope: string): Set<string> {
  const byFqn = new Map(model.nodes.map((node) => [node.fqn, node] as const));
  const out = new Set<string>();
  const stack = [scope];
  while (stack.length > 0) {
    const fqn = stack.pop() as string;
    out.add(fqn);
    for (const child of byFqn.get(fqn)?.children ?? []) stack.push(child);
  }
  return out;
}

function repoOwnerOf(model: ArchitectureExplorer, fqn: string): string {
  const repo = model.nodes.find(
    (node) => node.kind === 'repository' && (fqn === node.fqn || fqn.startsWith(`${node.fqn}.`)),
  );
  if (repo === undefined) throw new Error(`no repository owns ${fqn}`);
  return repo.name;
}

function assertViewContract(model: ArchitectureExplorer): void {
  for (const node of model.nodes) {
    const view = viewArchitecture(model, node.fqn);
    const scopeDescendants = descendantsOf(model, node.fqn);
    const childFqns = new Set(node.children);
    const viewNodeFqns = new Set(view.nodes.map((entry) => entry.fqn));
    const directChild = new Map<string, string>();
    for (const childFqn of node.children) {
      for (const descendant of descendantsOf(model, childFqn))
        directChild.set(descendant, childFqn);
    }
    const externalByRepo = new Map(
      view.nodes.filter((entry) => entry.external).map((entry) => [entry.name, entry.fqn] as const),
    );
    const endpointOf = (relationEnd: string): string | undefined =>
      directChild.get(relationEnd) ?? externalByRepo.get(repoOwnerOf(model, relationEnd));
    for (const viewNode of view.nodes) {
      if (viewNode.external) {
        expect(viewNode.fqn.startsWith('external.')).toBe(true);
        expect(viewNode.level).toBe('repository');
      } else {
        expect(childFqns.has(viewNode.fqn)).toBe(true);
      }
    }
    for (const edge of view.edges) {
      expect(viewNodeFqns.has(edge.source)).toBe(true);
      expect(viewNodeFqns.has(edge.target)).toBe(true);
      expect(edge.count).toBeGreaterThan(0);
      expect(edge.evidence.length).toBeGreaterThan(0);
      const backing = model.relations.filter((relation) => {
        if (!edge.kinds.includes(relation.kind)) return false;
        const sourceInScope = scopeDescendants.has(relation.source);
        const targetInScope = scopeDescendants.has(relation.target);
        if (!sourceInScope && !targetInScope) return false;
        if (
          sourceInScope &&
          targetInScope &&
          directChild.get(relation.source) === directChild.get(relation.target)
        ) {
          return false;
        }
        return (
          endpointOf(relation.source) === edge.source && endpointOf(relation.target) === edge.target
        );
      });
      expect(backing.length, `${node.fqn}: edge ${edge.id} has no backing relation`).toBe(
        edge.count,
      );
    }
    for (const incident of view.incident) {
      expect(scopeDescendants.has(node.fqn)).toBe(true);
      expect(view.nodes.some((entry) => entry.fqn === incident.other)).toBe(false);
      expect(incident.evidence.length).toBeGreaterThan(0);
    }
  }
}

describe('every drill-down view is a pure projection of the model', () => {
  const model = buildArchitectureExplorer(
    topologyOf('tests/fixtures/cross-repo-coordination-real.json'),
    {
      systemName: 'pallets',
    },
  );
  const workspace = buildArchitectureExplorer(
    topologyOf('tests/fixtures/architecture-workspace/topology.json'),
    {
      systemName: 'acme',
    },
  );

  it('backs every edge with exactly the folded model relations on the real two-repository model', () => {
    assertViewContract(model);
  });

  it('backs every edge with exactly the folded model relations on the three-service workspace', () => {
    assertViewContract(workspace);
  });

  it('can only shrink a view when a relation is removed from the model', () => {
    for (const scope of [model.root, ...model.nodes.slice(1, 8).map((node) => node.fqn)]) {
      const before = viewArchitecture(model, scope);
      for (const removed of model.relations.slice(0, 12)) {
        const trimmed: ArchitectureExplorer = {
          ...model,
          relations: model.relations.filter((relation) => relation.id !== removed.id),
        };
        const after = viewArchitecture(trimmed, scope);
        expect(after.edges.length).toBeLessThanOrEqual(before.edges.length);
        const beforeIds = new Set(before.edges.map((edge) => edge.id));
        for (const edge of after.edges) {
          if (edge.id !== removed.id) expect(beforeIds.has(edge.id)).toBe(true);
          expect(edge.count).toBeGreaterThan(0);
        }
      }
    }
  });

  it('renders the same view contract into the SPA without inventing an edge or dropping a scope', () => {
    const html = renderArchitectureExplorerHtml(workspace);
    const payload = JSON.parse(/const DATA = (.*);\n/.exec(html)?.[1] ?? '{}') as {
      views: Record<string, { view: { edges: { id: string }[] } }>;
    };
    for (const node of workspace.nodes) {
      const scopeView = viewArchitecture(workspace, node.fqn);
      expect(payload.views[node.fqn]?.view.edges.map((edge) => edge.id)).toEqual(
        scopeView.edges.map((edge) => edge.id),
      );
    }
  });
});
