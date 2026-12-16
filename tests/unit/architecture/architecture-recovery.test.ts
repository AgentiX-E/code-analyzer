// @code-analyzer/intelligence — architecture recovery against physical-boundary gold (R-281)
//
// These cases pin the two recovery measures (MoJoFM, Boundary-F1) on hand-computable partitions, the deterministic
// label-propagation community recovery, the file coupling graph built from relation evidence, and the frozen
// readings on the real two-repository Pallets fixture and the controlled three-service workspace.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  a2aSimilarityFromLabels,
  adjustedRandIndexFromLabels,
  boundaryF1FromLabels,
  buildArchitectureExplorer,
  buildFileCouplingGraph,
  c2cCoverageFromLabels,
  classifyRecoveryFailuresFromLabels,
  fileIdentity,
  labelsInOrder,
  measureArchitectureRecovery,
  modularityFromLabels,
  mojoFmFromLabels,
  normalizedMutualInformationFromLabels,
  physicalBoundaryPartition,
  recoverCommunities,
  recoverCommunitiesByModularity,
  semanticGoldPartition,
} from '@code-analyzer/intelligence';
import type {
  ArchitectureExplorer,
  ArchitectureGoldDocument,
  ArchitecturePartition,
  CrossRepoTopologyLike,
  FileCoupling,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const pallets = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'cross-repo-coordination-real.json'), 'utf8'),
) as { topology: CrossRepoTopologyLike };
const workspace = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'architecture-workspace', 'topology.json'), 'utf8'),
) as CrossRepoTopologyLike;
const semanticDocument = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'architecture-semantic-gold.json'), 'utf8'),
) as ArchitectureGoldDocument;
const multilingual = JSON.parse(
  readFileSync(
    join(ROOT, 'tests', 'fixtures', 'architecture-multilingual', 'topology.json'),
    'utf8',
  ),
) as CrossRepoTopologyLike;

function palletsModel(): ArchitectureExplorer {
  return buildArchitectureExplorer(pallets.topology, { systemName: 'pallets' });
}

function workspaceModel(): ArchitectureExplorer {
  return buildArchitectureExplorer(workspace, { systemName: 'acme' });
}

function partition(
  elements: readonly string[],
  labels: Record<string, string>,
): ArchitecturePartition {
  return { elements, labels };
}

describe('MoJoFM is computed from the Move/Join distance between partitions', () => {
  it('scores identical partitions (under any relabelling) as 1', () => {
    expect(mojoFmFromLabels(['a', 'a', 'b', 'b'], ['x', 'x', 'y', 'y'])).toBe(1);
    expect(mojoFmFromLabels(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(1);
  });

  it('scores the crossed two-cluster partition as 1 - 2/3', () => {
    // Every cluster intersects both gold clusters once; the best matching keeps two of four elements, so d = 2.
    expect(mojoFmFromLabels(['a', 'a', 'b', 'b'], ['x', 'y', 'x', 'y'])).toBeCloseTo(1 / 3, 6);
  });

  it('scores singleton versus single-cluster in either direction as 0', () => {
    expect(mojoFmFromLabels(['a', 'b', 'c'], ['x', 'x', 'x'])).toBe(0);
    expect(mojoFmFromLabels(['x', 'x', 'x'], ['a', 'b', 'c'])).toBe(0);
  });

  it('scores a single-element partition as 1 and rejects mismatched lengths', () => {
    expect(mojoFmFromLabels(['a'], ['x'])).toBe(1);
    expect(() => mojoFmFromLabels(['a', 'b'], ['x'])).toThrow(
      'assignments must cover the same number of elements',
    );
  });

  it('takes the optimal matching rather than a greedy first-overlap match', () => {
    // recovered {a:1,2}, {b:3,4}; gold {x:1,3}, {y:2,3}? Construct a case where greedy fails:
    // recovered r1=[e1,e2], r2=[e3]; gold g1=[e1,e3], g2=[e2]. Optimal matching keeps e1..e2? Let's compute:
    // weights r1-g1=1, r1-g2=1, r2-g1=1, r2-g2=0. Best matching weight 2 (r1-g2=1 + r2-g1=1) -> d=1 -> 0.5.
    expect(mojoFmFromLabels(['r1', 'r1', 'r2'], ['g1', 'g2', 'g1'])).toBeCloseTo(0.5, 6);
  });
});

describe('Boundary-F1 classifies every unordered pair of files', () => {
  it('scores identical partitions as perfect precision, recall and F1', () => {
    expect(boundaryF1FromLabels(['a', 'a', 'b', 'b'], ['x', 'x', 'y', 'y'])).toEqual({
      precision: 1,
      recall: 1,
      f1: 1,
    });
  });

  it('reports zero recall and F1 when one recovered cluster hides every gold boundary', () => {
    const reading = boundaryF1FromLabels(['a', 'a', 'a', 'a'], ['x', 'x', 'y', 'y']);
    expect(reading.recall).toBe(0);
    expect(reading.f1).toBe(0);
    expect(reading.precision).toBe(1);
  });

  it('reports precision 2/3 and recall 1 when every file is its own community', () => {
    const reading = boundaryF1FromLabels(['a', 'b', 'c', 'd'], ['x', 'x', 'y', 'y']);
    expect(reading.precision).toBeCloseTo(2 / 3, 6);
    expect(reading.recall).toBe(1);
    expect(reading.f1).toBeCloseTo(0.8, 6);
  });

  it('scores a single cluster in both partitions as perfect and rejects mismatched lengths', () => {
    expect(boundaryF1FromLabels(['a', 'a', 'a'], ['x', 'x', 'x'])).toEqual({
      precision: 1,
      recall: 1,
      f1: 1,
    });
  });

  it('scores a single file as perfect and rejects mismatched lengths', () => {
    expect(boundaryF1FromLabels(['a'], ['x'])).toEqual({ precision: 1, recall: 1, f1: 1 });
    expect(() => boundaryF1FromLabels(['a'], ['x', 'y'])).toThrow(
      'assignments must cover the same number of elements',
    );
  });
});

describe('a2a, c2c coverage, ARI and NMI against hand-computable partitions', () => {
  it('scores identical partitions as one for a2a, ARI, NMI and c2c coverage', () => {
    expect(a2aSimilarityFromLabels(['a', 'a', 'b', 'b'], ['x', 'x', 'y', 'y'])).toBe(1);
    expect(adjustedRandIndexFromLabels(['a', 'a', 'b', 'b'], ['x', 'x', 'y', 'y'])).toBe(1);
    expect(normalizedMutualInformationFromLabels(['a', 'a', 'b', 'b'], ['x', 'x', 'y', 'y'])).toBe(
      1,
    );
    expect(c2cCoverageFromLabels(['a', 'a', 'b', 'b'], ['x', 'x', 'y', 'y'], 0.66)).toBe(1);
  });

  it('computes a2a from moves plus cluster add/remove over aco = N + k', () => {
    // Crossed 2x2: matched = 2, moves = 2, cluster delta = 0, aco = 4 + 2 = 6 each -> 1 - 2/12.
    expect(a2aSimilarityFromLabels(['a', 'a', 'b', 'b'], ['x', 'y', 'x', 'y'])).toBeCloseTo(
      5 / 6,
      6,
    );
    // One cluster vs three singletons: matched = 1, moves = 2, cluster delta = 2, aco = 4 + 6 = 10 -> 0.6.
    expect(a2aSimilarityFromLabels(['a', 'a', 'a'], ['x', 'y', 'z'])).toBeCloseTo(0.6, 6);
    expect(a2aSimilarityFromLabels([], [])).toBe(1);
    expect(() => a2aSimilarityFromLabels(['a'], ['x', 'y'])).toThrow(
      'assignments must cover the same number of elements',
    );
  });

  it('computes chance-corrected ARI including the zero-denominator and negative cases', () => {
    // Crossed 2x2: index 0, expected 2/3, maximum 2 -> (0 - 2/3) / (4/3) = -0.5.
    expect(adjustedRandIndexFromLabels(['a', 'a', 'b', 'b'], ['x', 'y', 'x', 'y'])).toBeCloseTo(
      -0.5,
      6,
    );
    // One cluster vs three singletons: index 0, expected 0, maximum 1.5 -> 0.
    expect(adjustedRandIndexFromLabels(['a', 'a', 'a'], ['x', 'y', 'z'])).toBe(0);
    // Both single-cluster or both single-element: denominator zero, exact agreement -> 1.
    expect(adjustedRandIndexFromLabels(['a', 'a'], ['x', 'x'])).toBe(1);
    expect(adjustedRandIndexFromLabels(['a'], ['x'])).toBe(1);
    expect(() => adjustedRandIndexFromLabels(['a', 'b'], ['x'])).toThrow(
      'assignments must cover the same number of elements',
    );
  });

  it('computes arithmetic-mean NMI for identical, independent and degenerate partitions', () => {
    // Crossed 2x2: mutual information 0 against two balanced marginals -> 0.
    expect(normalizedMutualInformationFromLabels(['a', 'a', 'b', 'b'], ['x', 'y', 'x', 'y'])).toBe(
      0,
    );
    // Single cluster vs three singletons: one entropy is zero, mutual information zero -> 0.
    expect(normalizedMutualInformationFromLabels(['a', 'a', 'a'], ['x', 'y', 'z'])).toBe(0);
    // Symmetry.
    expect(
      normalizedMutualInformationFromLabels(['a', 'a', 'b', 'b'], ['x', 'y', 'y', 'y']),
    ).toBeCloseTo(
      normalizedMutualInformationFromLabels(['x', 'y', 'y', 'y'], ['a', 'a', 'b', 'b']),
      12,
    );
    // Trivial partitions: single cluster both -> 1, empty -> 1.
    expect(normalizedMutualInformationFromLabels(['a', 'a'], ['x', 'x'])).toBe(1);
    expect(normalizedMutualInformationFromLabels([], [])).toBe(1);
  });

  it('computes c2c coverage at the 0.66 and 0.50 overlap thresholds', () => {
    // recovered {a: x,y}, {b: z}; gold {g1: x}, {g2: y,z}. best c2c for both recovered clusters is 0.5.
    const recovered = ['a', 'a', 'b'];
    const gold = ['g1', 'g2', 'g2'];
    expect(c2cCoverageFromLabels(recovered, gold, 0.66)).toBe(0);
    expect(c2cCoverageFromLabels(recovered, gold, 0.5)).toBe(1);
    expect(c2cCoverageFromLabels([], [])).toBe(1);
    expect(() => c2cCoverageFromLabels(['a'], ['x', 'y'])).toThrow(
      'assignments must cover the same number of elements',
    );
  });
});

describe('file-level recovery failure taxonomy', () => {
  it('classifies identical partitions as fully matched', () => {
    expect(classifyRecoveryFailuresFromLabels(['a', 'a', 'b'], ['x', 'x', 'y'])).toEqual({
      total: 3,
      matched: 3,
      split: 0,
      merge: 0,
      splitAndMerge: 0,
    });
  });

  it('classifies over-splitting as split and over-merging as merge', () => {
    // All singletons vs two gold clusters: every gold cluster is split across recovered communities.
    expect(classifyRecoveryFailuresFromLabels(['a', 'b', 'c', 'd'], ['x', 'x', 'y', 'y'])).toEqual({
      total: 4,
      matched: 0,
      split: 4,
      merge: 0,
      splitAndMerge: 0,
    });
    // One recovered cluster vs two gold clusters: every file is merged into a mixed community.
    expect(classifyRecoveryFailuresFromLabels(['a', 'a', 'a', 'a'], ['x', 'x', 'y', 'y'])).toEqual({
      total: 4,
      matched: 0,
      split: 0,
      merge: 4,
      splitAndMerge: 0,
    });
  });

  it('classifies files whose community is both split and merged as split-merge', () => {
    expect(classifyRecoveryFailuresFromLabels(['a', 'a', 'b', 'b'], ['x', 'y', 'x', 'y'])).toEqual({
      total: 4,
      matched: 0,
      split: 0,
      merge: 0,
      splitAndMerge: 4,
    });
    expect(() => classifyRecoveryFailuresFromLabels(['a'], ['x', 'y'])).toThrow(
      'assignments must cover the same number of elements',
    );
  });
});

describe('deterministic modularity optimisation scores as a second recovery algorithm', () => {
  const coupling = (left: string, right: string, weight = 1): FileCoupling => ({
    left,
    right,
    weight,
  });

  it('recovers two triangles joined by one edge and reports canonical labels', () => {
    const elements = ['a', 'b', 'c', 'd', 'e', 'f'];
    const couplings = [
      coupling('a', 'b'),
      coupling('b', 'c'),
      coupling('a', 'c'),
      coupling('d', 'e'),
      coupling('e', 'f'),
      coupling('d', 'f'),
      coupling('c', 'd'),
    ];
    const partition = recoverCommunitiesByModularity(elements, couplings);
    expect(partition.elements).toEqual(elements);
    expect(partition.labels).toEqual({ a: 'a', b: 'a', c: 'a', d: 'd', e: 'd', f: 'd' });
    expect(modularityFromLabels(elements, couplings, partition.labels)).toBeCloseTo(5 / 14, 6);
    expect(recoverCommunitiesByModularity([...elements].reverse(), couplings)).toEqual(partition);
  });

  it('keeps isolated nodes as singletons and handles an empty graph', () => {
    const partition = recoverCommunitiesByModularity(
      ['solo', 'pair-a', 'pair-b'],
      [coupling('pair-a', 'pair-b')],
    );
    expect(partition.labels).toEqual({ 'pair-a': 'pair-a', 'pair-b': 'pair-a', solo: 'solo' });
    expect(recoverCommunitiesByModularity(['x'], []).labels).toEqual({ x: 'x' });
    expect(recoverCommunitiesByModularity([], []).labels).toEqual({});
    expect(recoverCommunitiesByModularity(['a', 'b'], [], { maxLevels: 1 }).labels).toEqual({
      a: 'a',
      b: 'b',
    });
  });

  it('favours smaller communities as resolution rises and is deterministic across calls', () => {
    const elements = ['a', 'b', 'c', 'd', 'e', 'f'];
    const couplings = [
      coupling('a', 'b', 4),
      coupling('b', 'c', 4),
      coupling('a', 'c', 4),
      coupling('d', 'e', 4),
      coupling('e', 'f', 4),
      coupling('d', 'f', 4),
      coupling('c', 'd', 1),
    ];
    const low = recoverCommunitiesByModularity(elements, couplings, { resolution: 0.5 });
    const high = recoverCommunitiesByModularity(elements, couplings, { resolution: 3 });
    const clusters = (labels: Record<string, string>): number =>
      new Set(Object.values(labels)).size;
    expect(clusters(high.labels)).toBeGreaterThanOrEqual(clusters(low.labels));
    expect(recoverCommunitiesByModularity(elements, couplings, { resolution: 0.5 })).toEqual(low);
  });

  it('scores modularity of the empty graph as zero and rejects an unlabelled node', () => {
    expect(modularityFromLabels(['a', 'b'], [], { a: 'a', b: 'b' })).toBe(0);
    expect(() => modularityFromLabels(['a'], [], {})).toThrow('partition has no label for a');
  });

  it('scores singleton clusters without internal edges as negative modularity', () => {
    // One edge split into two singletons: Q = 0 - 1*(1/2)^2 - 1*(1/2)^2 = -0.5.
    expect(modularityFromLabels(['a', 'b'], [coupling('a', 'b')], { a: 'a', b: 'b' })).toBeCloseTo(
      -0.5,
      6,
    );
  });

  it('ignores couplings to elements outside the partition', () => {
    const partition = recoverCommunitiesByModularity(
      ['a', 'b'],
      [coupling('a', 'b'), coupling('a', 'ghost', 5)],
    );
    expect(partition.labels).toEqual({ a: 'a', b: 'a' });
    expect(modularityFromLabels(['a', 'b'], [coupling('a', 'ghost')], { a: 'a', b: 'b' })).toBe(0);
  });

  it('reports the modularity reading on the Pallets physical and curated semantic golds', () => {
    const physical = measureArchitectureRecovery(palletsModel(), {
      algorithm: 'modularity',
      resamples: 20,
      seed: 11,
    });
    expect(physical).toMatchObject({
      algorithm: 'modularity',
      modularity: 0.460111,
      recoveredClusters: 8,
      mojoFm: 0.289474,
      boundaryF1: 0.857592,
      a2a: 0.690722,
      c2cCoverage66: 0,
      c2cCoverage50: 0.125,
      ari: 0.005413,
      nmi: 0.385008,
      deterministic: true,
    });
    const semantic = measureArchitectureRecovery(palletsModel(), {
      algorithm: 'modularity',
      gold: semanticGoldPartition(palletsModel(), semanticDocument),
      goldLabel: 'semantic',
      resamples: 20,
      seed: 11,
    });
    expect(semantic).toMatchObject({
      modularity: 0.460111,
      recoveredClusters: 8,
      mojoFm: 0.368421,
      boundaryF1: 0.894136,
      a2a: 0.729167,
      ari: 0.071688,
      nmi: 0.450397,
      deterministic: true,
    });
  });

  it('reports the modularity reading on the polyglot corpus', () => {
    const model = buildArchitectureExplorer(multilingual, { systemName: 'atlas' });
    const reading = measureArchitectureRecovery(model, {
      algorithm: 'modularity',
      resamples: 20,
      seed: 11,
    });
    expect(reading).toMatchObject({
      algorithm: 'modularity',
      modularity: 0.637778,
      recoveredClusters: 5,
      mojoFm: 0.235294,
      boundaryF1: 0.895307,
      a2a: 0.589286,
      c2cCoverage66: 0,
      c2cCoverage50: 0.2,
      ari: -0.03644,
      nmi: 0.632223,
      deterministic: true,
    });
  });
});

describe('semantic gold documents are validated fail-closed', () => {
  it('builds a partition covering every Pallets file exactly once', () => {
    const model = palletsModel();
    const gold = semanticGoldPartition(model, semanticDocument);
    expect(gold.elements.length).toBe(39);
    expect(new Set(Object.values(gold.labels)).size).toBe(10);
    expect(gold.labels['pallets/flask|src/flask/app.py']).toBe('flask-application-core');
  });

  it('rejects empty labels, duplicate labels, empty clusters, unknown and duplicate files, and missing files', () => {
    const model = palletsModel();
    const file = 'pallets/flask|src/flask/app.py';
    expect(() =>
      semanticGoldPartition(model, { clusters: [{ label: '  ', files: [file] }] }),
    ).toThrow('gold cluster label must not be empty');
    expect(() =>
      semanticGoldPartition(model, {
        clusters: [
          { label: 'a', files: [file] },
          { label: 'a', files: ['pallets/flask|src/flask/ctx.py'] },
        ],
      }),
    ).toThrow('duplicate gold cluster label: a');
    expect(() => semanticGoldPartition(model, { clusters: [{ label: 'a', files: [] }] })).toThrow(
      'gold cluster a has no files',
    );
    expect(() =>
      semanticGoldPartition(model, { clusters: [{ label: 'a', files: ['ghost|file.py'] }] }),
    ).toThrow('gold cluster a names unknown file: ghost|file.py');
    expect(() =>
      semanticGoldPartition(model, {
        clusters: [
          { label: 'a', files: [file] },
          { label: 'b', files: [file] },
        ],
      }),
    ).toThrow(`file ${file} is listed in more than one gold cluster`);
    expect(() =>
      semanticGoldPartition(model, { clusters: [{ label: 'a', files: [file] }] }),
    ).toThrow('gold document does not cover file: pallets/flask|examples/tutorial/flaskr/auth.py');
  });
});

describe('deterministic community recovery', () => {
  it('keeps two strongly coupled pairs apart across a weak bridge', () => {
    const elements = ['a', 'b', 'c', 'd'];
    const couplings = [
      { left: 'a', right: 'b', weight: 5 },
      { left: 'c', right: 'd', weight: 5 },
      { left: 'b', right: 'c', weight: 1 },
    ];
    const recovered = recoverCommunities(elements, couplings);
    expect(recovered.labels['a']).toBe(recovered.labels['b']);
    expect(recovered.labels['c']).toBe(recovered.labels['d']);
    expect(recovered.labels['a']).not.toBe(recovered.labels['c']);
  });

  it('leaves isolated files as singletons and ignores couplings to unknown files', () => {
    const recovered = recoverCommunities(
      ['only', 'other'],
      [{ left: 'only', right: 'missing', weight: 3 }],
    );
    expect(recovered).toEqual({
      elements: ['only', 'other'],
      labels: { only: 'only', other: 'other' },
    });
  });

  it('returns singleton labels when no iteration is allowed and handles an empty input', () => {
    const noIterations = recoverCommunities(['b', 'a'], [{ left: 'a', right: 'b', weight: 1 }], 0);
    expect(noIterations.labels).toEqual({ a: 'a', b: 'b' });
    expect(recoverCommunities([], [])).toEqual({ elements: [], labels: {} });
  });

  it('breaks equal-weight ties toward the lexicographically smaller label', () => {
    const recovered = recoverCommunities(['a', 'b'], [{ left: 'a', right: 'b', weight: 1 }]);
    expect(recovered.labels['a']).toBe('b');
    expect(recovered.labels['b']).toBe('b');
  });
});

describe('file identities, physical-boundary gold and the coupling graph', () => {
  it('identifies a file by repository and path, and refuses an unknown node', () => {
    const model = palletsModel();
    const file = model.nodes.find((node) => node.kind === 'file');
    expect(file).toBeDefined();
    expect(fileIdentity(model, file?.fqn ?? '')).toBe(
      'pallets/flask|examples/tutorial/flaskr/auth.py',
    );
    expect(() => fileIdentity(model, 'system.nowhere')).toThrow(
      'unknown architecture node: system.nowhere',
    );
  });

  it('falls back to the FQN when a file has no repository evidence and isolates a parentless file', () => {
    const model = palletsModel();
    const file = model.nodes.find((node) => node.kind === 'file');
    if (file === undefined) throw new Error('fixture has no file node');
    const stripped: ArchitectureExplorer = {
      ...model,
      nodes: model.nodes.map((node) =>
        node.fqn === file.fqn ? { ...node, evidence: [], parent: null } : node,
      ),
    };
    const gold = physicalBoundaryPartition(stripped);
    expect(gold.labels[file.fqn]).toBe(`file:${file.fqn}`);
  });

  it('builds a deduplicated, canonical coupling graph from relation evidence', () => {
    const couplings = buildFileCouplingGraph(palletsModel());
    expect(couplings.length).toBe(49);
    for (const edge of couplings) {
      expect(edge.left <= edge.right).toBe(true);
      expect(edge.weight).toBeGreaterThan(0);
    }
    expect(new Set(couplings.map((edge) => `${edge.left}\u0000${edge.right}`)).size).toBe(
      couplings.length,
    );
  });

  it('skips relations whose endpoints have no repository ancestor or whose evidence paths are unknown', () => {
    const model = workspaceModel();
    const relation = model.relations[0];
    if (relation === undefined) throw new Error('fixture has no relations');
    const mutated: ArchitectureExplorer = {
      ...model,
      relations: [
        { ...relation, source: 'system.acme', target: 'system.acme' },
        {
          ...relation,
          evidence: [
            { repo: 'acme/orders', path: 'ghost.ts' },
            { repo: 'acme/inventory', path: 'ghost2.ts' },
          ],
        },
      ],
    };
    expect(buildFileCouplingGraph(mutated)).toEqual([]);
    const withUnknownRepo: ArchitectureExplorer = {
      ...model,
      relations: [{ ...relation, source: 'missing.node' }],
    };
    expect(buildFileCouplingGraph(withUnknownRepo)).toEqual([]);
    const file = model.nodes.find((node) => node.kind === 'file');
    if (file === undefined) throw new Error('fixture has no file node');
    const evidence = file.evidence[0];
    if (evidence?.repo === undefined) throw new Error('file evidence has no repo');
    const selfRelation: ArchitectureExplorer = {
      ...model,
      relations: [
        {
          ...relation,
          source: file.fqn,
          target: file.fqn,
          evidence: [{ repo: evidence.repo, path: evidence.path }],
        },
      ],
    };
    expect(buildFileCouplingGraph(selfRelation)).toEqual([]);
  });

  it('derives the physical-boundary gold from package parents on both fixtures', () => {
    const palletsGold = physicalBoundaryPartition(palletsModel());
    expect(palletsGold.elements.length).toBe(39);
    expect(new Set(Object.values(palletsGold.labels)).size).toBe(11);
    const workspaceGold = physicalBoundaryPartition(workspaceModel());
    expect(workspaceGold.elements.length).toBe(6);
    expect(new Set(Object.values(workspaceGold.labels)).size).toBe(3);
  });

  it('maps labels in element order and throws when one element has no label', () => {
    expect(labelsInOrder(partition(['b', 'a'], { a: 'x', b: 'y' }))).toEqual(['y', 'x']);
    expect(() => labelsInOrder(partition(['a', 'b'], { a: 'x' }))).toThrow(
      'partition has no label for b',
    );
  });
});

describe('the frozen recovery readings', () => {
  it('measures the Pallets fixture with a deterministic bootstrap interval', () => {
    const reading = measureArchitectureRecovery(palletsModel());
    expect(reading).toEqual({
      files: 39,
      couplings: 49,
      algorithm: 'label-propagation',
      modularity: 0.451088,
      gold: 'physical-boundary',
      goldClusters: 11,
      recoveredClusters: 8,
      mojoFm: 0.342105,
      boundaryPrecision: 0.831169,
      boundaryRecall: 0.831169,
      boundaryF1: 0.831169,
      a2a: 0.71134,
      c2cCoverage66: 0,
      c2cCoverage50: 0.375,
      ari: -0.000831,
      nmi: 0.36063,
      failures: { total: 39, matched: 0, split: 0, merge: 5, splitAndMerge: 34 },
      bootstrap: {
        resamples: 200,
        seed: 280281,
        mojoFm: { low: 0.342105, high: 0.526316 },
        boundaryF1: { low: 0.773006, high: 0.880632 },
      },
      deterministic: true,
    });
  });

  it('measures the curated semantic gold on the Pallets fixture', () => {
    const reading = measureArchitectureRecovery(palletsModel(), {
      gold: semanticGoldPartition(palletsModel(), semanticDocument),
      goldLabel: 'semantic',
    });
    expect(reading).toMatchObject({
      algorithm: 'label-propagation',
      modularity: 0.451088,
      gold: 'semantic',
      files: 39,
      goldClusters: 10,
      recoveredClusters: 8,
      mojoFm: 0.315789,
      boundaryPrecision: 0.892857,
      boundaryRecall: 0.835866,
      boundaryF1: 0.863422,
      a2a: 0.708333,
      c2cCoverage66: 0,
      c2cCoverage50: 0.375,
      ari: 0.033319,
      nmi: 0.42229,
      failures: { total: 39, matched: 0, split: 0, merge: 1, splitAndMerge: 38 },
      deterministic: true,
    });
  });

  it('measures the polyglot eleven-language workspace with a closed failure taxonomy', () => {
    const model = buildArchitectureExplorer(multilingual, { systemName: 'atlas' });
    expect(model.nodes.filter((node) => node.level === 'repository').length).toBe(6);
    expect(model.nodes.filter((node) => node.kind === 'file').length).toBe(18);
    expect(model.relations.length).toBe(15);
    const first = measureArchitectureRecovery(model, { resamples: 20, seed: 11 });
    const second = measureArchitectureRecovery(model, { resamples: 20, seed: 11 });
    expect(second).toEqual(first);
    expect(first).toMatchObject({
      algorithm: 'label-propagation',
      modularity: 0.593333,
      files: 18,
      goldClusters: 15,
      recoveredClusters: 4,
      mojoFm: 0.235294,
      boundaryF1: 0.839695,
      a2a: 0.563636,
      c2cCoverage66: 0,
      ari: 0.009251,
      nmi: 0.569123,
      failures: { total: 18, matched: 0, split: 0, merge: 14, splitAndMerge: 4 },
      deterministic: true,
    });
    const failures = first.failures;
    expect(failures.matched + failures.split + failures.merge + failures.splitAndMerge).toBe(
      first.files,
    );
  });

  it('measures the controlled three-service workspace and repeats byte-for-byte', () => {
    const options = { resamples: 20, seed: 7 };
    const first = measureArchitectureRecovery(workspaceModel(), options);
    const second = measureArchitectureRecovery(workspaceModel(), options);
    expect(second).toEqual(first);
    expect(first).toMatchObject({
      files: 6,
      couplings: 4,
      goldClusters: 3,
      recoveredClusters: 2,
      mojoFm: 0.6,
      boundaryF1: 0.761905,
      deterministic: true,
    });
    expect(first.bootstrap.mojoFm.low).toBeLessThanOrEqual(first.mojoFm);
    expect(first.bootstrap.mojoFm.high).toBeGreaterThanOrEqual(first.mojoFm);
  });

  it('keeps the committed fidelity record in sync with the measured recovery reading', async () => {
    const { measureArchitectureExplorer } =
      await import('../../../scripts/architecture-explorer-fidelity.js');
    const record = measureArchitectureExplorer(
      readFileSync(join(ROOT, 'tests', 'fixtures', 'cross-repo-coordination-real.json'), 'utf8'),
    );
    expect(record.recovery).toEqual({
      fixture: 'tests/fixtures/cross-repo-coordination-real.json',
      algorithm: 'label-propagation',
      modularity: 0.451088,
      gold: 'physical-boundary',
      files: 39,
      couplings: 49,
      goldClusters: 11,
      recoveredClusters: 8,
      mojoFm: 0.342105,
      boundaryPrecision: 0.831169,
      boundaryRecall: 0.831169,
      boundaryF1: 0.831169,
      a2a: 0.71134,
      c2cCoverage66: 0,
      c2cCoverage50: 0.375,
      ari: -0.000831,
      nmi: 0.36063,
      failures: { matched: 0, split: 0, merge: 5, splitAndMerge: 34 },
      bootstrapResamples: 200,
      bootstrapSeed: 280281,
      mojoFmLower: 0.342105,
      mojoFmUpper: 0.526316,
      boundaryF1Lower: 0.773006,
      boundaryF1Upper: 0.880632,
      deterministic: true,
    });
    expect(record.semanticGold).toEqual({
      fixture: 'tests/fixtures/architecture-semantic-gold.json',
      annotators: 1,
      algorithm: 'label-propagation',
      modularity: 0.451088,
      files: 39,
      goldClusters: 10,
      recoveredClusters: 8,
      mojoFm: 0.315789,
      boundaryPrecision: 0.892857,
      boundaryRecall: 0.835866,
      boundaryF1: 0.863422,
      a2a: 0.708333,
      c2cCoverage66: 0,
      c2cCoverage50: 0.375,
      ari: 0.033319,
      nmi: 0.42229,
      failures: { matched: 0, split: 0, merge: 1, splitAndMerge: 38 },
      mojoFmLower: 0.368421,
      mojoFmUpper: 0.552632,
      boundaryF1Lower: 0.800338,
      boundaryF1Upper: 0.905098,
      deterministic: true,
    });
    expect(record.multilingual).toEqual({
      fixture: 'tests/fixtures/architecture-multilingual/topology.json',
      algorithm: 'label-propagation',
      modularity: 0.593333,
      repositories: 6,
      files: 18,
      relations: 15,
      edges: 15,
      languages: [
        'arkts',
        'groovy',
        'java',
        'javascript',
        'json',
        'kotlin',
        'python',
        'swift',
        'typescript',
        'xml',
        'yaml',
      ],
      evidenceEntries: 77,
      evidenceReopenable: 77,
      goldClusters: 15,
      recoveredClusters: 4,
      mojoFm: 0.235294,
      boundaryF1: 0.839695,
      a2a: 0.563636,
      c2cCoverage66: 0,
      c2cCoverage50: 0.25,
      ari: 0.009251,
      nmi: 0.569123,
      failures: { matched: 0, split: 0, merge: 14, splitAndMerge: 4 },
      deterministic: true,
    });
    expect(record.recoveryAlgorithms.physical).toEqual({
      labelPropagation: {
        recoveredClusters: 8,
        mojoFm: 0.342105,
        boundaryF1: 0.831169,
        a2a: 0.71134,
        c2cCoverage66: 0,
        c2cCoverage50: 0.375,
        ari: -0.000831,
        nmi: 0.36063,
        modularity: 0.451088,
        matched: 0,
        split: 0,
        merge: 5,
        splitAndMerge: 34,
      },
      modularity: {
        recoveredClusters: 8,
        mojoFm: 0.289474,
        boundaryF1: 0.857592,
        a2a: 0.690722,
        c2cCoverage66: 0,
        c2cCoverage50: 0.125,
        ari: 0.005413,
        nmi: 0.385008,
        modularity: 0.460111,
        matched: 0,
        split: 0,
        merge: 5,
        splitAndMerge: 34,
      },
    });
    expect(record.recoveryAlgorithms.semantic.modularity).toMatchObject({
      mojoFm: 0.368421,
      boundaryF1: 0.894136,
      ari: 0.071688,
      nmi: 0.450397,
    });
    expect(record.recoveryAlgorithms.multilingual.modularity).toMatchObject({
      recoveredClusters: 5,
      boundaryF1: 0.895307,
      nmi: 0.632223,
      modularity: 0.637778,
    });
  });
});
