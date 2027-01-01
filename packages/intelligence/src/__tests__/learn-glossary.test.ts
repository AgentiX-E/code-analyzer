import { describe, expect, it } from 'vitest';

import { GLOSSARY_LIMIT, projectGlossary } from '../learn/glossary.js';

import type { LearnGraph, LearnGraphEdge, LearnGraphNode } from '../learn/tour.js';
import type { RelationshipType } from '@code-analyzer/shared';

function node(spec: Partial<LearnGraphNode> & { readonly name: string }): LearnGraphNode {
  return {
    id: spec.id ?? 1,
    label: spec.label ?? 'Function',
    name: spec.name,
    qualifiedName: spec.qualifiedName ?? `project:p:file:${spec.filePath ?? ''}:${spec.name}`,
    filePath: spec.filePath === undefined ? `src/${spec.name.toLowerCase()}.ts` : spec.filePath,
    startLine: spec.startLine === undefined ? 1 : spec.startLine,
    language: spec.language === undefined ? 'typescript' : spec.language,
  };
}

function edge(
  sourceId: number,
  targetId: number,
  type: RelationshipType = 'CALLS',
): LearnGraphEdge {
  return { sourceId, targetId, type, lineNumber: null };
}

describe('project glossary', () => {
  it('ranks teachable terms by recorded relations and cites each term at its own line', () => {
    const create = node({ id: 1, name: 'createOrder', filePath: 'src/orders.ts', startLine: 5 });
    const price = node({ id: 2, name: 'formatPrice', filePath: 'src/price.ts', startLine: 1 });
    const main = node({ id: 3, name: 'main', filePath: 'src/index.ts', startLine: 3 });
    const duplicate = node({
      id: 4,
      name: 'createOrder',
      filePath: 'src/legacy.ts',
      startLine: 99,
    });
    const graph: LearnGraph = {
      nodes: [duplicate, main, price, create],
      edges: [edge(1, 2), edge(3, 2), edge(1, 3)],
    };
    const glossary = projectGlossary(graph, { limit: 10 });
    expect(glossary.map((entry) => entry.term)).toEqual(['createOrder', 'formatPrice', 'main']);
    expect(glossary[0]).toEqual({
      term: 'createOrder',
      kind: 'Function',
      definition:
        '`createOrder` is a function in src/orders.ts:5 with 2 recorded relations (0 in, 2 out), connected to `formatPrice`, `main`.',
      whereInRepo: [{ filePath: 'src/orders.ts', line: 5, symbol: 'createOrder' }],
    });
    expect(glossary[1]?.definition).toBe(
      '`formatPrice` is a function in src/price.ts:1 with 2 recorded relations (2 in, 0 out), connected to `createOrder`, `main`.',
    );
    expect(glossary[2]?.definition).toBe(
      '`main` is a function in src/index.ts:3 with 2 recorded relations (1 in, 1 out), connected to `createOrder`, `formatPrice`.',
    );
    expect(glossary.map((entry) => entry.whereInRepo[0]?.filePath)).not.toContain('src/legacy.ts');
  });

  it('hides nodes without an occurrence or a teachable label and says when a term is isolated', () => {
    const orphan = node({ id: 1, name: 'orphan', filePath: 'src/orphan.ts', startLine: 7 });
    const ghostNoPath = node({ id: 2, name: 'ghost', filePath: null });
    const ghostNoLine = node({ id: 3, name: 'ghostLine', startLine: null });
    const folder = node({ id: 4, name: 'src', label: 'Folder', filePath: 'src', startLine: 1 });
    const variable = node({ id: 5, name: 'tmp', label: 'Variable', filePath: null });
    const graph: LearnGraph = {
      nodes: [orphan, ghostNoPath, ghostNoLine, folder, variable],
      // Edges touching a node with no occurrence are ignored from both ends.
      edges: [edge(1, 2), edge(2, 1), edge(1, 3), edge(1, 5)],
    };
    const glossary = projectGlossary(graph);
    expect(glossary).toEqual([
      {
        term: 'orphan',
        kind: 'Function',
        definition: '`orphan` is a function in src/orphan.ts:7 with no recorded relations.',
        whereInRepo: [{ filePath: 'src/orphan.ts', line: 7, symbol: 'orphan' }],
      },
    ]);
  });

  it('breaks equal-degree ties by name, then by the lower id, and counts a self relation', () => {
    const late = node({ id: 9, name: 'helper', filePath: 'src/late.ts', startLine: 4 });
    const early = node({ id: 2, name: 'helper', filePath: 'src/early.ts', startLine: 8 });
    const busy = node({
      id: 50,
      name: 'busy',
      label: 'Interface',
      filePath: 'src/busy.ts',
      startLine: 2,
    });
    const glossary = projectGlossary({
      nodes: [late, busy, early],
      edges: [edge(50, 50, 'EXTENDS')],
    });
    expect(glossary.map((entry) => entry.term)).toEqual(['busy', 'helper']);
    expect(glossary[0]).toEqual({
      term: 'busy',
      kind: 'Interface',
      definition:
        '`busy` is an interface in src/busy.ts:2 with 2 recorded relations (1 in, 1 out), connected to `busy`.',
      whereInRepo: [{ filePath: 'src/busy.ts', line: 2, symbol: 'busy' }],
    });
    expect(glossary[1]?.whereInRepo).toEqual([
      { filePath: 'src/early.ts', line: 8, symbol: 'helper' },
    ]);
  });

  it('is deterministic, honours the limit and falls back to the default for a non-finite one', () => {
    const nodes = [
      node({ id: 1, name: 'alpha', filePath: 'src/alpha.ts', startLine: 2 }),
      node({ id: 2, name: 'beta', filePath: 'src/beta.ts', startLine: 3 }),
      node({ id: 3, name: 'gamma', filePath: 'src/gamma.ts', startLine: 4 }),
      node({ id: 4, name: 'untouched', filePath: 'src/untouched.ts', startLine: 5 }),
    ];
    const graph: LearnGraph = { nodes, edges: [edge(1, 2), edge(2, 3)] };
    const first = projectGlossary(graph);
    expect(projectGlossary(graph)).toEqual(first);
    expect(first.map((entry) => entry.term)).toEqual(['beta', 'alpha', 'gamma', 'untouched']);
    expect(projectGlossary(graph, { limit: 1 }).map((entry) => entry.term)).toEqual(['beta']);
    expect(projectGlossary(graph, { limit: 0 })).toEqual([]);
    expect(projectGlossary(graph, { limit: -3 })).toEqual([]);
    expect(projectGlossary(graph, { limit: Number.NaN })).toEqual(first);
    expect(projectGlossary({ nodes: [], edges: [] })).toEqual([]);
  });

  it('caps the glossary at twelve entries and names three connections per definition', () => {
    const hub = node({ id: 1, name: 'hub', filePath: 'src/hub.ts', startLine: 1 });
    const leaves = ['n3', 'n1', 'n5', 'n2', 'n4'].map((name, index) =>
      node({
        id: index + 2,
        name,
        label: 'Class',
        filePath: `src/${name}.ts`,
        startLine: index + 2,
      }),
    );
    const extras = Array.from({ length: 8 }, (_, index) =>
      node({
        id: index + 10,
        name: `extra${String(index)}`,
        filePath: `src/extra${String(index)}.ts`,
        startLine: 1,
      }),
    );
    const graph: LearnGraph = {
      nodes: [hub, ...leaves, ...extras],
      // The parallel edge proves that the neighbour set deduplicates names while the degree counts relations.
      edges: [edge(1, 2), edge(1, 2), edge(1, 3), edge(1, 4), edge(1, 5), edge(1, 6)],
    };
    const glossary = projectGlossary(graph);
    expect(glossary).toHaveLength(GLOSSARY_LIMIT);
    expect(glossary[0]).toEqual({
      term: 'hub',
      kind: 'Function',
      definition:
        '`hub` is a function in src/hub.ts:1 with 6 recorded relations (0 in, 6 out), connected to `n1`, `n2`, `n3`.',
      whereInRepo: [{ filePath: 'src/hub.ts', line: 1, symbol: 'hub' }],
    });
    expect(glossary.slice(1).map((entry) => entry.term)).toEqual([
      'n3',
      'n1',
      'n2',
      'n4',
      'n5',
      'extra0',
      'extra1',
      'extra2',
      'extra3',
      'extra4',
      'extra5',
    ]);
  });
});
