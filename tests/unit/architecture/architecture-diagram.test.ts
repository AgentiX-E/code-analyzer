// @code-analyzer — the explorer scope compiled into a diagram (R-395)
//
// One model, three presentations: the explorer's scope view compiles into the same `DiagramSpec` the viewer and the
// panorama consume. Steps come from the dependency column so `Next` walks layers; an unknown or leaf scope returns
// `null` rather than an empty figure; an oversized view is collapsed by `applyBudget` with its warnings kept.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  architectureDiagram,
  buildArchitectureExplorer,
  layoutArchitectureView,
  viewArchitecture,
  type ArchitectureExplorer,
  type ArchitectureNode,
  type CrossRepoTopologyLike,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const fixture = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'cross-repo-coordination-real.json'), 'utf8'),
) as { topology: CrossRepoTopologyLike };

function workspace(): ArchitectureExplorer {
  return buildArchitectureExplorer(fixture.topology, {
    systemName: 'pallets',
    title: 'Pallets workspace architecture',
    commit: '0123456789abcdef0123456789abcdef01234567',
  });
}

function manyRepositories(): ArchitectureExplorer {
  const edges = Array.from({ length: 12 }, (_, i) => ({
    consumerRepo: `org/app${String(i)}`,
    providerRepo: `org/lib${String(i)}`,
    kind: 'import' as const,
    symbols: [`sym${String(i)}`],
    consumerFiles: [`src/a${String(i)}.ts`],
    providerFiles: [`src/b${String(i)}.ts`],
  }));
  return buildArchitectureExplorer({ edges }, { systemName: 'org', title: 'Synthetic workspace' });
}

describe('architectureDiagram', () => {
  it('compiles the root view into the shared spec with the same nodes, edges and evidence', () => {
    const model = workspace();
    const view = viewArchitecture(model);
    const diagram = architectureDiagram(model);
    expect(diagram).not.toBeNull();
    if (diagram === null) return;
    expect(diagram.scope).toBe(model.root);
    expect(diagram.spec.title).toBe('Pallets workspace architecture — pallets');
    expect(diagram.spec.motion).toBe('reveal');
    expect(diagram.warnings).toEqual([]);
    expect(new Set(diagram.spec.nodes.map((node) => node.id))).toEqual(
      new Set(view.nodes.map((node) => node.fqn)),
    );
    expect(diagram.spec.nodes).toHaveLength(view.nodes.length);
    expect(diagram.spec.edges).toHaveLength(view.edges.length);
    const columns = new Map(
      layoutArchitectureView(view).nodes.map((placed) => [placed.fqn, placed.column]),
    );
    for (const node of diagram.spec.nodes) {
      expect(node.level).toBe(columns.get(node.id));
      expect(node.kind).toBe(view.nodes.find((entry) => entry.fqn === node.id)?.kind);
      expect(node.id.length).toBeGreaterThan(0);
    }
    for (const edge of diagram.spec.edges) {
      expect(edge.kind).toBeTruthy();
      expect(edge.label).toBeTruthy();
      expect(edge.evidence.length).toBeGreaterThan(0);
      for (const entry of edge.evidence) {
        expect(entry.filePath).toContain(':');
        expect(entry.line).toBeGreaterThanOrEqual(1);
      }
    }
    expect(diagram.spec.steps.length).toBeGreaterThanOrEqual(2);
    expect(diagram.spec.nodes.length).toBe(new Set(diagram.spec.nodes.map((node) => node.id)).size);
  });

  it('compiles a deeper scope with its own title, evidence and motion option', () => {
    const model = workspace();
    const file = model.nodes.find(
      (node) => node.level === 'file' && node.children.length > 0,
    ) as ArchitectureNode;
    const view = viewArchitecture(model, file.fqn);
    const diagram = architectureDiagram(model, { scope: file.fqn, motion: 'none' });
    expect(diagram).not.toBeNull();
    if (diagram === null) return;
    expect(diagram.scope).toBe(file.fqn);
    expect(diagram.spec.title).toContain(file.name);
    expect(diagram.spec.motion).toBe('none');
    expect(diagram.spec.nodes).toHaveLength(view.nodes.length);
    const titled = architectureDiagram(model, { scope: file.fqn, title: 'Custom title' });
    expect(titled?.spec.title).toBe('Custom title');
    const symbol = model.nodes.find((node) => node.level === 'symbol');
    expect(symbol).toBeDefined();
  });

  it('returns null for an unknown scope and for a leaf with nothing to draw', () => {
    const model = workspace();
    expect(architectureDiagram(model, { scope: 'system.nowhere' })).toBeNull();
    const leaf = model.nodes.find(
      (node) => node.level === 'symbol' && node.children.length === 0,
    ) as ArchitectureNode;
    expect(viewArchitecture(model, leaf.fqn).nodes).toHaveLength(0);
    expect(architectureDiagram(model, { scope: leaf.fqn })).toBeNull();
  });

  it('keeps numeric evidence lines from a relation and draws the root through them', () => {
    const model = workspace();
    const withLine: ArchitectureExplorer = {
      ...model,
      relations: model.relations.map((relation, index) => ({
        ...relation,
        evidence: [
          { repo: 'pallets/flask', path: `src/flask/file${String(index)}.py`, line: 12 + index },
        ],
      })),
    };
    const diagram = architectureDiagram(withLine);
    expect(diagram).not.toBeNull();
    if (diagram === null) return;
    const lines = diagram.spec.edges.flatMap((edge) => edge.evidence.map((entry) => entry.line));
    expect(lines).toContain(12);
  });

  it('collapses an oversized view into a named cluster and keeps the budget warnings', () => {
    const model = manyRepositories();
    const diagram = architectureDiagram(model);
    expect(diagram).not.toBeNull();
    if (diagram === null) return;
    expect(diagram.warnings.length).toBeGreaterThan(0);
    expect(diagram.warnings[0]).toContain('exceed');
    expect(diagram.spec.nodes.some((node) => node.kind === 'cluster')).toBe(true);
    expect(diagram.spec.nodes.length).toBeLessThan(24);
    expect(diagram.spec.edges.length).toBeGreaterThan(0);
    for (const edge of diagram.spec.edges) {
      expect(edge.from).not.toBe(edge.to);
    }
    expect(new Set(diagram.spec.nodes.map((node) => node.id)).size).toBe(diagram.spec.nodes.length);
    const again = architectureDiagram(model);
    expect(JSON.stringify(again)).toBe(JSON.stringify(diagram));
  });
});
