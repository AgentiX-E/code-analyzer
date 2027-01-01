// @code-analyzer/intelligence — the diagram of a tour: one level per step, one renderer for every surface

import { describe, expect, it } from 'vitest';

import { tourDiagram, tourDiagramSpec } from '../learn/diagram.js';

import type { LearnGraph, LearnGraphNode } from '../learn/tour.js';
import type { LearnTour, TourStep } from '@code-analyzer/shared';

const at = (line: number | null) => (line === null ? null : line);

function node(id: number, filePath: string | null, startLine: number | null): LearnGraphNode {
  return {
    id,
    label: 'Function',
    name: `fn${id}`,
    qualifiedName: `project:p:file:${id}:fn${id}`,
    filePath,
    startLine: at(startLine),
    language: 'typescript',
  };
}

function graph(): LearnGraph {
  return {
    nodes: [node(1, 'src/a.ts', 3), node(2, 'src/b.ts', null), node(3, null, 1)],
    edges: [
      { sourceId: 1, targetId: 2, type: 'CALLS', lineNumber: 5 },
      { sourceId: 2, targetId: 3, type: 'CALLS', lineNumber: null },
      { sourceId: 1, targetId: 3, type: 'CONTAINS', lineNumber: 1 },
    ],
  };
}

function step(order: number, nodeIds: readonly number[]): TourStep {
  return {
    order,
    title: `Step ${order}`,
    goal: 'Read the code',
    nodeIds,
    facts: [],
    whyHere: 'entry point',
    estimateSeconds: 45,
  };
}

function tour(steps: readonly TourStep[]): LearnTour {
  return {
    id: 'tour:1',
    projectId: 'p',
    persona: 'junior',
    graphVersion: 'abc',
    steps,
  };
}

describe('tourDiagramSpec', () => {
  it('lays one level per step, keeps traversal edges between selected nodes and drops the rest', () => {
    const spec = tourDiagramSpec(tour([step(1, [1, 2]), step(2, [1, 3])]), graph());
    expect(spec).not.toBeNull();
    expect(spec?.type).toBe('architecture');
    expect(spec?.title).toBe('p — junior tour');
    const nodes = spec?.nodes ?? [];
    expect(nodes.map((entry) => entry.id)).toEqual(['n1', 'n2', 'n3']);
    // A node named twice keeps the level of its first step.
    expect(nodes.filter((entry) => entry.id === 'n1')[0]?.level).toBe(0);
    expect(nodes.filter((entry) => entry.id === 'n2')[0]?.level).toBe(0);
    expect(nodes.filter((entry) => entry.id === 'n3')[0]?.level).toBe(1);
    expect(nodes.find((entry) => entry.id === 'n1')?.evidence).toEqual([
      { filePath: 'src/a.ts', line: 3 },
    ]);
    expect(nodes.find((entry) => entry.id === 'n2')?.evidence).toEqual([
      { filePath: 'src/b.ts', line: 1 },
    ]);
    expect(nodes.find((entry) => entry.id === 'n3')?.evidence).toEqual([]);
    // CALLS between selected nodes is kept; CONTAINS is not a traversal relation and is dropped.
    expect(spec?.edges.map((edge) => `${edge.from}->${edge.to}:${edge.kind}`)).toEqual([
      'n1->n2:calls',
      'n2->n3:calls',
    ]);
    expect(spec?.edges[0]?.evidence).toEqual([{ filePath: 'src/b.ts', line: 5 }]);
    expect(spec?.edges[1]?.evidence).toEqual([]);
  });

  it('returns null when no step names a node the graph still holds', () => {
    expect(tourDiagramSpec(tour([step(1, [99])]), graph())).toBeNull();
    expect(tourDiagramSpec(tour([step(1, [])]), graph())).toBeNull();
  });
});

describe('tourDiagram', () => {
  it('renders the end frame and maps every element to the step that first shows it', () => {
    const diagram = tourDiagram(tour([step(1, [1, 2]), step(2, [1, 3])]), graph());
    expect(diagram).not.toBeNull();
    expect(diagram?.svg).toContain('<svg');
    expect(diagram?.svg).toContain('data-id="n1"');
    expect(diagram?.svg).toContain('data-id="n1-&gt;n2:calls"');
    expect(diagram?.elementStep).toEqual({
      n1: 1,
      n2: 1,
      'n1->n2:calls': 1,
      n3: 2,
      'n2->n3:calls': 2,
    });
    expect(diagram?.spec.steps).toHaveLength(2);
  });

  it('honours a theme and returns null for an empty tour', () => {
    const ink = tourDiagram(tour([step(1, [1])]), graph(), { theme: 'ink' });
    expect(ink?.svg).toContain('data-theme="ink"');
    expect(tourDiagram(tour([step(1, [99])]), graph())).toBeNull();
  });
});
