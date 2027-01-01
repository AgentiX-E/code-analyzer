import { describe, expect, it } from 'vitest';

import {
  DIAGRAM_COLLAPSE_NODES,
  MAX_DIAGRAM_STEPS,
  applyBudget,
  compileDiagram,
  deriveSteps,
  edgeId,
  type DiagramEdge,
  type DiagramInput,
  type DiagramNode,
} from '../diagram/spec.js';

function node(id: string, level?: number): DiagramNode {
  return {
    id,
    label: `Node ${id}`,
    kind: 'module',
    evidence: [{ filePath: `src/${id}.ts`, line: 1 }],
    ...(level === undefined ? {} : { level }),
  };
}

function edge(from: string, to: string, kind = 'call', count?: number): DiagramEdge {
  return {
    from,
    to,
    kind,
    evidence: [{ filePath: `src/${from}.ts`, line: 2 }],
    ...(count === undefined ? {} : { count }),
  };
}

function input(overrides: Partial<DiagramInput> = {}): DiagramInput {
  return {
    type: 'dependency',
    title: 'Order flow',
    nodes: [node('a'), node('b'), node('c')],
    edges: [edge('a', 'b'), edge('b', 'c')],
    ...overrides,
  };
}

describe('DiagramSpec v2 compilation', () => {
  it('derives cumulative steps from edge depth and defaults motion to reveal', () => {
    const spec = compileDiagram(input());
    expect(spec.schemaVersion).toBe(2);
    expect(spec.type).toBe('dependency');
    expect(spec.motion).toBe('reveal');
    expect(spec.subtitle).toBeUndefined();
    expect(spec.focus).toBeUndefined();
    expect(spec.budget).toEqual({ maxNodes: 9, maxEdges: 12 });
    expect(spec.steps.map((step) => step.index)).toEqual([1, 2, 3]);
    expect(spec.steps.map((step) => step.nodeIds)).toEqual([['a'], ['a', 'b'], ['a', 'b', 'c']]);
    expect(spec.steps[0]?.edgeIds).toEqual([]);
    expect(spec.steps[1]?.edgeIds).toEqual(['a->b:call']);
    expect(spec.steps[2]?.edgeIds).toEqual(['a->b:call', 'b->c:call']);
    expect(spec.steps[2]?.caption).toBe('3 nodes, 2 edges');
    expect(spec.steps[0]?.title).toBe('Order flow — step 1');
  });

  it('follows declared levels when present, defaulting a missing level to zero', () => {
    const spec = compileDiagram(
      input({
        subtitle: 'Built from imports',
        focus: 'b',
        motion: 'trace',
        nodes: [node('a', 1), node('b', undefined), node('c', 2), node('d', 1)],
        edges: [edge('a', 'c'), edge('b', 'a', 'import', 3)],
      }),
    );
    expect(spec.subtitle).toBe('Built from imports');
    expect(spec.focus).toBe('b');
    expect(spec.motion).toBe('trace');
    expect(spec.steps.map((step) => step.nodeIds)).toEqual([
      ['b'],
      ['b', 'a', 'd'],
      ['b', 'a', 'd', 'c'],
    ]);
    expect(spec.steps[1]?.edgeIds).toEqual(['b->a:import']);
    expect(spec.steps[2]?.edgeIds).toEqual(['a->c:call', 'b->a:import']);
  });

  it('caps depth steps at twelve and folds deeper levels into the last step', () => {
    const nodes = Array.from({ length: 14 }, (_, index) =>
      node(`n${String(index).padStart(2, '0')}`),
    );
    const edges = nodes
      .slice(0, -1)
      .map((current, index) => edge(current.id, nodes[index + 1]!.id));
    const spec = compileDiagram(input({ nodes, edges }));
    expect(spec.steps).toHaveLength(MAX_DIAGRAM_STEPS);
    expect(spec.steps[MAX_DIAGRAM_STEPS - 1]?.nodeIds).toHaveLength(14);
    expect(spec.steps[MAX_DIAGRAM_STEPS - 1]?.edgeIds).toHaveLength(13);
  });

  it('breaks edge-depth sort ties by target and kind', () => {
    const spec = compileDiagram(
      input({
        nodes: [node('a'), node('b'), node('c')],
        edges: [edge('a', 'c', 'uses'), edge('a', 'b', 'calls'), edge('a', 'b', 'alpha')],
      }),
    );
    expect(spec.steps.map((step) => step.nodeIds)).toEqual([['a'], ['a', 'b', 'c']]);
    expect(spec.steps[1]?.edgeIds).toEqual(['a->c:uses', 'a->b:calls', 'a->b:alpha']);
  });

  it('fails loudly on an empty diagram, a duplicate node id and a dangling edge', () => {
    expect(() => compileDiagram(input({ nodes: [], edges: [] }))).toThrow('diagram has no nodes');
    expect(() => compileDiagram(input({ nodes: [node('a'), node('a')], edges: [] }))).toThrow(
      'duplicate node id: a',
    );
    expect(() =>
      compileDiagram(input({ nodes: [node('a')], edges: [edge('a', 'ghost')] })),
    ).toThrow('unknown node: ghost');
    expect(() =>
      compileDiagram(input({ nodes: [node('a')], edges: [edge('ghost', 'a')] })),
    ).toThrow('unknown node: ghost');
  });

  it('derives steps from any spec without steps and names edges canonically', () => {
    const base = {
      schemaVersion: 2 as const,
      type: 'layers' as const,
      title: 'Layers',
      nodes: [node('a'), node('b')],
      edges: [edge('a', 'b', 'uses')],
      motion: 'reveal' as const,
      budget: { maxNodes: 9, maxEdges: 12 },
    };
    expect(deriveSteps(base).map((step) => step.nodeIds)).toEqual([['a'], ['a', 'b']]);
    expect(edgeId({ from: 'a', to: 'b', kind: 'uses' })).toBe('a->b:uses');
  });
});

describe('diagram budget', () => {
  it('leaves a small diagram untouched and warns without collapsing at ten nodes', () => {
    const spec = compileDiagram(input());
    const untouched = applyBudget(spec);
    expect(untouched.spec).toBe(spec);
    expect(untouched.warnings).toEqual([]);
    const nodes = Array.from({ length: 10 }, (_, index) => node(`a${index}`));
    const edges = Array.from({ length: 13 }, (_, index) =>
      edge(nodes[index % 10]!.id, nodes[(index + 1) % 10]!.id, `k${index % 3}`),
    );
    const big = compileDiagram(input({ nodes, edges }));
    const warned = applyBudget(big);
    expect(warned.spec).toBe(big);
    expect(warned.warnings).toEqual(['nodes 10 exceed 9', 'edges 13 exceed 12']);
  });

  it('collapses the lowest-degree nodes into one cluster, re-targets edges and drops loops and duplicates', () => {
    const nodes = Array.from({ length: 20 }, (_, index) =>
      node(`a${String(index).padStart(2, '0')}`),
    );
    const edges: DiagramEdge[] = nodes
      .slice(0, -1)
      .map((current, index) => edge(current.id, nodes[index + 1]!.id));
    edges.push(edge('a01', 'a00', 'call'));
    edges.push(edge('a01', 'a18', 'call'));
    edges.push(edge('a18', 'a14', 'call'));
    edges.push(edge('a18', 'a19', 'call'));
    const spec = compileDiagram(input({ nodes, edges, subtitle: 'Twenty nodes', focus: 'a05' }));
    const result = applyBudget(spec);
    expect(result.warnings).toContain('nodes 20 exceed 9');
    expect(result.warnings).toContain('edges 23 exceed 12');
    expect(result.warnings).toContain(
      `collapsed ${20 - (DIAGRAM_COLLAPSE_NODES - 1)} nodes into cluster:rest`,
    );
    expect(result.spec.nodes).toHaveLength(DIAGRAM_COLLAPSE_NODES);
    expect(result.spec.nodes[DIAGRAM_COLLAPSE_NODES - 1]).toEqual({
      id: 'cluster:rest',
      label: `+${20 - (DIAGRAM_COLLAPSE_NODES - 1)} more`,
      kind: 'cluster',
      evidence: [],
    });
    expect(result.spec.subtitle).toBe('Twenty nodes');
    expect(result.spec.focus).toBe('a05');
    expect(
      result.spec.edges.some(
        (entry) => entry.from === 'cluster:rest' && entry.to === 'cluster:rest',
      ),
    ).toBe(false);
    const keys = result.spec.edges.map((entry) => edgeId(entry));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('a00->a01:call');
    expect(keys).toContain('cluster:rest->a18:call');
    expect(keys).toContain('a12->cluster:rest:call');
    expect(keys).toContain('cluster:rest->a14:call');
    expect(keys).toContain('cluster:rest->a18:call');
    expect(keys).toContain('a18->cluster:rest:call');
    expect(result.spec.steps[result.spec.steps.length - 1]?.nodeIds).toHaveLength(
      DIAGRAM_COLLAPSE_NODES,
    );
  });

  it('collapses a graph with no subtitle or focus and without adding those keys', () => {
    const nodes = Array.from({ length: 17 }, (_, index) =>
      node(`b${String(index).padStart(2, '0')}`),
    );
    nodes.push(node('z'));
    const edges = nodes
      .slice(0, 16)
      .map((current, index) => edge(current.id, nodes[index + 1]!.id));
    const spec = compileDiagram(input({ nodes, edges }));
    const result = applyBudget(spec);
    expect(result.warnings).toContain('collapsed 3 nodes into cluster:rest');
    expect(result.spec.subtitle).toBeUndefined();
    expect(result.spec.focus).toBeUndefined();
    expect(result.spec.nodes).toHaveLength(DIAGRAM_COLLAPSE_NODES);
  });
});
