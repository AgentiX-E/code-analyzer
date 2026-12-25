// **Leiden on a graph with two clusters answers two communities, and answers them the same way twice.**
//
// The end-to-end case `communities-real-corpus` runs the detector over a real checkout. The unit half is the
// partition on a graph whose right answer is known: two triangles joined by one edge are two communities under the
// modularity the algorithm optimises, the answer is a partition of every node (no node is dropped and none appears
// twice), and a seeded detector is deterministic - which is what makes a community figure a number a reader can
// reproduce rather than a draw.

import { describe, expect, it } from 'vitest';

import { LeidenCommunityDetector } from '../../packages/intelligence/src/community/leiden-detector.js';

import type { KnowledgeGraph } from '../../packages/shared/src/index.js';

function node(id: number) {
  return {
    id,
    projectId: 'community-fixture',
    label: 'Function' as const,
    name: `f${id}`,
    qualifiedName: `f${id}`,
    filePath: `src/f${id}.ts`,
    startLine: 1,
    endLine: 2,
    language: 'typescript',
    properties: {},
    signature: null,
    docstring: null,
    complexity: 1,
    isExported: true,
    fingerprint: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function edge(id: number, sourceId: number, targetId: number) {
  return {
    id,
    projectId: 'community-fixture',
    sourceId,
    targetId,
    type: 'CALLS' as const,
    properties: {},
    weight: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function graphOf(
  ids: readonly number[],
  pairs: ReadonlyArray<readonly [number, number]>,
): KnowledgeGraph {
  return {
    projectId: 'community-fixture',
    nodes: new Map(ids.map((id) => [id, node(id)])),
    edges: new Map(pairs.map(([source, target], index) => [index, edge(index, source, target)])),
    qnameIndex: new Map(),
    fileIndex: new Map(),
  };
}

/** Two triangles - 1-2-3 and 4-5-6 - joined by the single edge 3-4. */
const TWO_CLUSTERS = graphOf(
  [1, 2, 3, 4, 5, 6],
  [
    [1, 2],
    [2, 3],
    [1, 3],
    [4, 5],
    [5, 6],
    [4, 6],
    [3, 4],
  ],
);

describe('the partition is the graph’s two clusters', () => {
  it('puts each triangle together and the two triangles apart', () => {
    const result = new LeidenCommunityDetector({ seed: 7 }).detect(TWO_CLUSTERS);
    expect(result.communityCount).toBe(2);
    const communityOf = (id: number) => result.nodeToCommunity.get(id);
    expect(communityOf(1)).toBe(communityOf(2));
    expect(communityOf(2)).toBe(communityOf(3));
    expect(communityOf(4)).toBe(communityOf(5));
    expect(communityOf(5)).toBe(communityOf(6));
    expect(communityOf(1)).not.toBe(communityOf(4));
    expect(result.modularity).toBeGreaterThan(0);
  });

  it('covers every node exactly once across its communities', () => {
    const result = new LeidenCommunityDetector({ seed: 7 }).detect(TWO_CLUSTERS);
    const members = [...result.communities.values()].flat().sort();
    expect(members).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.nodeToCommunity.size).toBe(6);
  });

  it('answers the same partition on a second detector with the same seed', () => {
    const first = new LeidenCommunityDetector({ seed: 11 }).detect(TWO_CLUSTERS);
    const second = new LeidenCommunityDetector({ seed: 11 }).detect(TWO_CLUSTERS);
    expect([...first.nodeToCommunity.entries()].sort()).toEqual(
      [...second.nodeToCommunity.entries()].sort(),
    );
  });
});

describe('the degenerate graphs are answered rather than refused', () => {
  it('answers nothing for an empty graph', () => {
    const empty = new LeidenCommunityDetector().detect(graphOf([], []));
    expect(empty.communityCount).toBe(0);
    expect(empty.modularity).toBe(0);
    expect(empty.iterations).toBe(0);
  });

  it('answers one community per node when there is no edge to gather them', () => {
    const edgeless = new LeidenCommunityDetector().detect(graphOf([1, 2], []));
    expect(edgeless.communityCount).toBe(2);
    expect(edgeless.modularity).toBe(0);
  });
});
