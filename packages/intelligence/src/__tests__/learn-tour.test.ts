import { describe, expect, it } from 'vitest';

import {
  PERSONA_PLANS,
  formatStep,
  graphVersion,
  learnGraphFromKnowledgeGraph,
  planTour,
  type LearnGraph,
  type LearnGraphEdge,
  type LearnGraphNode,
} from '../learn/tour.js';

import type { GraphEdge, GraphNode, KnowledgeGraph, NodeLabel } from '@code-analyzer/shared';

function node(
  id: number,
  filePath: string | null,
  label: NodeLabel = 'File',
  startLine: number | null = 1,
  name = `n${id}`,
): LearnGraphNode {
  return {
    id,
    label,
    name,
    qualifiedName: `q:${name}`,
    filePath,
    startLine,
    language: 'typescript',
  };
}

function edge(
  sourceId: number,
  targetId: number,
  type: LearnGraphEdge['type'] = 'CALLS',
  lineNumber: number | null = 3,
): LearnGraphEdge {
  return { sourceId, targetId, type, lineNumber };
}

function sampleGraph(): LearnGraph {
  const nodes: LearnGraphNode[] = [
    node(1, 'src/index.ts', 'File', 1, 'index'),
    node(2, 'src/orders.ts', 'File', 10, 'orders'),
    node(3, 'src/billing.ts', 'File', 20, 'billing'),
    node(4, 'src/store.ts', 'File', 30, 'store'),
    node(5, 'src/util.ts', 'File', 40, 'util'),
    node(6, 'src/routes.ts', 'Route', 50, 'routes'),
    node(7, 'src/config.ts', 'Config', 60, 'config'),
    node(8, 'src/events.ts', 'Event', 70, 'events'),
    node(9, 'src/api.ts', 'File', 80, 'api'),
    node(10, 'src/auth.ts', 'File', 90, 'auth'),
    node(11, 'lib/helper.ts', 'File', null, 'helper'),
    node(12, 'src/main.py', 'File', 5, 'main'),
    node(13, 'docs/readme.md', 'File', 1, 'readme'),
    node(14, 'src/tmp.lua', 'File', 2, 'tmp'),
    node(15, null, 'Module', null, 'mod'),
    node(16, 'src/index.ts', 'Package', 1, 'pkg'),
  ];
  const edges: LearnGraphEdge[] = [
    edge(1, 2, 'IMPORTS', 2),
    edge(1, 3, 'CALLS', 4),
    edge(2, 4, 'CALLS', 12),
    edge(2, 5, 'USES_TYPE', null),
    edge(4, 5, 'CALLS', 33),
    edge(1, 4, 'CONTAINS', 5),
    edge(1, 2, 'CALLS', 2),
    edge(2, 15, 'CALLS', 14),
    edge(6, 2, 'HANDLES_ROUTE', 55),
    edge(8, 2, 'EMITS', 72),
    edge(9, 10, 'CALLS', 82),
    edge(12, 2, 'IMPORTS', 6),
  ];
  return { nodes, edges };
}

function graphNode(overrides: Partial<GraphNode> & { id: number }): GraphNode {
  return {
    projectId: 'p1',
    label: 'File',
    name: `f${overrides.id}`,
    qualifiedName: `q${overrides.id}`,
    filePath: `src/f${overrides.id}.ts`,
    startLine: 1,
    endLine: 2,
    language: 'typescript',
    properties: {},
    signature: null,
    docstring: null,
    complexity: null,
    isExported: true,
    fingerprint: null,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function graphEdge(overrides: Partial<GraphEdge> & { id: number }): GraphEdge {
  return {
    projectId: 'p1',
    sourceId: 1,
    targetId: 2,
    type: 'CALLS',
    properties: {},
    weight: 1,
    createdAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('tour planner', () => {
  it('plans a deterministic tour that starts at the entry file and cites every step', () => {
    const graph = sampleGraph();
    const tour = planTour(graph, { projectId: 'demo', persona: 'junior' });
    expect(tour.id).toBe(`tour:demo:junior:${tour.graphVersion.slice(0, 12)}`);
    expect(tour.projectId).toBe('demo');
    expect(tour.persona).toBe('junior');
    expect(tour.graphVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(tour.steps.length).toBeGreaterThanOrEqual(PERSONA_PLANS.junior.minSteps);
    expect(tour.steps.length).toBeLessThanOrEqual(PERSONA_PLANS.junior.maxSteps);
    expect(tour.steps[0]?.title).toContain('index');
    expect(tour.steps[0]?.whyHere).toContain('entry point');
    for (const [index, step] of tour.steps.entries()) {
      expect(step.order).toBe(index + 1);
      expect(step.facts.length).toBeGreaterThanOrEqual(1);
      expect(step.title.length).toBeLessThanOrEqual(48);
      expect(step.nodeIds.length).toBeLessThanOrEqual(4);
      expect(step.estimateSeconds).toBeGreaterThanOrEqual(30);
      expect(step.estimateSeconds).toBeLessThanOrEqual(90);
      expect(step.goal.length).toBeGreaterThan(0);
    }
    const later = tour.steps.slice(1).find((step) => step.whyHere.length > 0);
    expect(later?.whyHere).not.toContain('entry point');
    const again = planTour(graph, { projectId: 'demo', persona: 'junior' });
    expect(JSON.stringify(again)).toBe(JSON.stringify(tour));
    expect(formatStep(tour.steps[0]!)).toContain('src/index.ts');
    expect(formatStep(tour.steps[0]!)).toContain('1. ');
  });

  it('gives every persona a step budget, a quiz on every third step and a key drawn from the graph', () => {
    const graph = sampleGraph();
    for (const persona of ['junior', 'lead', 'pm', 'agent'] as const) {
      const tour = planTour(graph, { projectId: 'demo', persona });
      const plan = PERSONA_PLANS[persona];
      expect(tour.steps.length).toBeLessThanOrEqual(Math.min(15, plan.maxSteps));
      for (const step of tour.steps) {
        if (step.order % 3 === 0) {
          expect(step.quiz).toBeDefined();
          const quiz = step.quiz!;
          expect(quiz.question).toContain('Which file contains');
          expect(quiz.options[quiz.correctIndex]).toMatch(/\.(ts|py|md|lua)$/);
          expect(new Set(quiz.options).size).toBe(quiz.options.length);
          expect(quiz.because).toContain('starts at line');
        } else {
          expect(step.quiz).toBeUndefined();
        }
      }
    }
  });

  it('clamps an explicit step budget to the persona floor and the global ceiling', () => {
    const graph = sampleGraph();
    const small = planTour(graph, { projectId: 'demo', persona: 'pm', maxSteps: 1 });
    expect(small.steps.length).toBe(PERSONA_PLANS.pm.minSteps);
    const big = planTour(graph, { projectId: 'demo', persona: 'junior', maxSteps: 99 });
    expect(big.steps.length).toBeLessThanOrEqual(15);
    expect(big.steps.length).toBeGreaterThan(PERSONA_PLANS.junior.maxSteps);
  });

  it('falls back to every teaching node when a persona filter matches nothing', () => {
    const graph: LearnGraph = {
      nodes: [node(1, 'src/a.ts', 'Function', 1, 'alpha'), node(2, 'src/b.ts', 'Class', 2, 'beta')],
      edges: [edge(1, 2, 'CALLS', 3)],
    };
    const tour = planTour(graph, { projectId: 'tiny', persona: 'pm' });
    expect(tour.steps.length).toBe(2);
    expect(tour.steps.every((step) => step.quiz === undefined)).toBe(true);
  });

  it('omits a quiz when every node shares one file', () => {
    const graph: LearnGraph = {
      nodes: [
        node(1, 'src/one.ts', 'Class', 1, 'a'),
        node(2, 'src/one.ts', 'Function', 5, 'b'),
        node(3, 'src/one.ts', 'Class', 9, 'c'),
      ],
      edges: [],
    };
    const tour = planTour(graph, { projectId: 'one', persona: 'junior' });
    expect(tour.steps.length).toBe(3);
    expect(tour.steps[2]?.quiz).toBeUndefined();
  });

  it('keeps traversal edges only, tolerates a null start line and deduplicates facts', () => {
    const graph: LearnGraph = {
      nodes: [
        node(1, 'src/a.ts', 'File', null, 'a'),
        node(2, 'src/b.ts', 'File', 4, 'b'),
        node(3, 'src/c.ts', 'File', 8, 'c'),
      ],
      edges: [
        edge(1, 2, 'CALLS', 2),
        edge(1, 2, 'CALLS', 2),
        edge(1, 3, 'CALLS', null),
        edge(1, 3, 'CONTAINS', 3),
      ],
    };
    const tour = planTour(graph, { projectId: 'f', persona: 'lead' });
    const first = tour.steps[0]!;
    expect(first.facts[0]).toEqual({ filePath: 'src/a.ts', line: 1, symbol: 'a' });
    expect(first.facts.map((fact) => `${fact.filePath}:${fact.line}`)).toEqual([
      'src/a.ts:1',
      'src/b.ts:2',
    ]);
    expect(first.nodeIds).toEqual([1, 2, 3]);
  });

  it('scores a root entry file above a nested file and uses the fallback goal for an unlabelled goal', () => {
    const graph: LearnGraph = {
      nodes: [
        node(1, 'a/b/c.ts', 'File', 1, 'nested'),
        node(2, 'src/x.ts', 'File', 1, 'shallow'),
        node(3, 'main.py', 'File', 1, 'main'),
      ],
      edges: [],
    };
    const tour = planTour(graph, { projectId: 'depth', persona: 'junior' });
    expect(tour.steps[0]?.title).toBe('File: main');
    expect(tour.steps).toHaveLength(3);
    const enums: LearnGraph = {
      nodes: [node(1, 'src/a.cs', 'Enum', 1, 'Status'), node(2, 'src/b.cs', 'Enum', 2, 'Mode')],
      edges: [],
    };
    const enumTour = planTour(enums, { projectId: 'enum', persona: 'pm' });
    expect(enumTour.steps).toHaveLength(2);
    expect(enumTour.steps[0]?.goal).toBe('Read this element to see where it sits in the project.');
  });

  it('dedupes quiz distractors, tolerates a null start line and caps related nodes at four', () => {
    const quizGraph: LearnGraph = {
      nodes: [
        node(1, 'src/a.ts', 'Class', 1, 'one'),
        node(2, 'src/a.ts', 'Class', 2, 'two'),
        node(3, 'src/b.ts', 'Class', null, 'three'),
        node(4, 'src/c.ts', 'Class', 4, 'four'),
        node(5, 'src/d.ts', 'Class', 5, 'five'),
      ],
      edges: [],
    };
    const quizTour = planTour(quizGraph, { projectId: 'quiz', persona: 'junior' });
    const third = quizTour.steps[2]!;
    expect(third.quiz).toEqual({
      question: 'Which file contains `three`?',
      options: ['src/a.ts', 'src/c.ts', 'src/d.ts', 'src/b.ts'],
      correctIndex: 3,
      because: '`three` starts at line 1 of src/b.ts.',
    });
    expect(third.estimateSeconds).toBe(60);
    const hub: LearnGraph = {
      nodes: [
        node(1, 'src/index.ts', 'File', 1, 'hub'),
        node(2, 'src/b.ts', 'File', 1, 'b'),
        node(3, 'src/c.ts', 'File', 1, 'c'),
        node(4, 'src/d.ts', 'File', 1, 'd'),
        node(5, 'src/e.ts', 'File', 1, 'e'),
      ],
      edges: [
        edge(1, 2, 'CALLS', null),
        edge(1, 3, 'CALLS', null),
        edge(1, 4, 'CALLS', null),
        edge(1, 5, 'CALLS', null),
      ],
    };
    const hubTour = planTour(hub, { projectId: 'hub', persona: 'junior' });
    expect(hubTour.steps[0]?.nodeIds).toEqual([1, 2, 3, 4]);
  });

  it('shortens a long node name to 48 characters in the step title', () => {
    const longName = 'a'.repeat(70);
    const graph: LearnGraph = {
      nodes: [
        node(1, 'src/index.ts', 'File', 1, 'index'),
        node(2, 'src/long.ts', 'Class', 2, longName),
        node(3, 'src/other.ts', 'Class', 3, 'other'),
      ],
      edges: [edge(1, 2), edge(1, 3)],
    };
    const tour = planTour(graph, { projectId: 'long', persona: 'junior' });
    const step = tour.steps.find((entry) => entry.title.includes('aaaa'));
    expect(step?.title.length).toBe(48);
    expect(step?.title.endsWith('…')).toBe(true);
  });

  it('hashes the graph content so a changed graph version differs', () => {
    const base = sampleGraph();
    const version = graphVersion(base);
    const changed: LearnGraph = {
      nodes: base.nodes.map((entry) => (entry.id === 2 ? { ...entry, startLine: 11 } : entry)),
      edges: base.edges,
    };
    expect(graphVersion(changed)).not.toBe(version);
    expect(graphVersion({ nodes: base.nodes, edges: base.edges })).toBe(version);
  });

  it('reduces a knowledge graph to the teaching view, filtered by project and by present endpoints', () => {
    const knowledge: KnowledgeGraph = {
      projectId: 'p1',
      nodes: new Map<number, GraphNode>([
        [1, graphNode({ id: 1, projectId: 'p1' })],
        [2, graphNode({ id: 2, projectId: 'p1' })],
        [3, graphNode({ id: 3, projectId: 'p2' })],
      ]),
      edges: new Map<number, GraphEdge>([
        [1, graphEdge({ id: 1, sourceId: 1, targetId: 2, properties: { lineNumber: 7 } })],
        [2, graphEdge({ id: 2, sourceId: 1, targetId: 3 })],
        [3, graphEdge({ id: 3, sourceId: 2, targetId: 1, properties: {} })],
      ]),
      qnameIndex: new Map(),
      fileIndex: new Map(),
    };
    const p1 = learnGraphFromKnowledgeGraph(knowledge, 'p1');
    expect(p1.nodes.map((entry) => entry.id)).toEqual([1, 2]);
    expect(p1.edges).toEqual([
      { sourceId: 1, targetId: 2, type: 'CALLS', lineNumber: 7 },
      { sourceId: 2, targetId: 1, type: 'CALLS', lineNumber: null },
    ]);
    const all = learnGraphFromKnowledgeGraph(knowledge);
    expect(all.nodes.map((entry) => entry.id)).toEqual([1, 2, 3]);
    expect(all.edges).toHaveLength(3);
  });
});
