// @code-analyzer/intelligence — architecture recovery against a physical-boundary gold (R-281)
//
// **A map is only as good as the partition it recovers.** The explorer already reports edge F1 against the topology
// that produced it; that says the diagram matches its input, not that the recovered modules match how the code is
// physically organised. This module derives a gold partition from the checkouts' own package layout (file -> package),
// recovers communities from the dependency coupling between files (deterministic label propagation), and scores the
// agreement with two standard recovery measures:
//
//   - MoJoFM: `1 - MoJo(m, g) / (N - 1)`, where the MoJo distance is the minimum number of Move/Join operations,
//     computed as `N - maximum weight bipartite matching` between the two clusterings' intersection matrix.
//   - Boundary-F1: treating every unordered pair of files, gold boundary = different package, predicted boundary =
//     different recovered community; precision/recall/F1 over those pairs.
//   - a2a (Le et al. 2015, as used by the SARIF evaluation): `1 - mto(A, B) / (aco(A) + aco(B))`, where `mto` is the
//     minimum number of entity moves plus cluster add/remove operations and `aco` is the cost of building an
//     architecture from null. With both partitions covering the same files, `mto = (N - matchedClusters) + |kA - kB|`.
//   - c2c coverage (Le et al. 2015): fraction of recovered clusters whose best overlap with a gold cluster,
//     `|c| / max(|c|, |g|)`, reaches a fixed threshold (reported at 0.66 and 0.50).
//   - ARI (Hubert & Arabie 1985, recommended for architecture recovery by Zhang et al. 2023): chance-corrected pair
//     agreement between the two partitions.
//   - NMI (Strehl & Ghosh 2002): mutual information normalised by the arithmetic mean of the two entropies.
//
// Two deterministic community-recovery algorithms are provided: weighted label propagation (the R-281 baseline) and
// Louvain-style modularity optimisation with a resolution parameter (R-285). The recovery reading names the algorithm
// it used and reports the modularity of the recovered partition over the coupling graph so the two can be compared
// on the same gold instead of being conflated. Label propagation stays the default because the modularity algorithm
// trades a higher modularity and Boundary-F1 on the curated semantic gold for a lower MoJoFM on the physical gold; the
// comparison is recorded instead of silently replacing the baseline.
//
// Each metric is paired with a deterministic failure taxonomy at file level: a file is `matched` when its gold
// cluster maps onto one recovered community and its recovered community holds one gold cluster; `split` when its gold
// cluster spans several recovered communities; `merge` when its recovered community mixes several gold clusters; and
// `split-merge` when both happen at once.
//
// **The gold is physical, not semantic.** Directories and packages are an objective, reproducible baseline, but a
// package is not always a module and a module is not always a package; the reading is therefore a controlled proxy
// on one fixture, not a leaderboard claim. A deterministic bootstrap over files reports the uncertainty interval
// that a single corpus cannot otherwise express.

import type { ArchitectureExplorer } from './architecture-explorer.js';

/** One assignment per element: element id -> cluster label. */
export interface ArchitecturePartition {
  readonly elements: readonly string[];
  readonly labels: Readonly<Record<string, string>>;
}

/** A weighted coupling between two files, canonicalised as `[left, right]` with `left <= right`. */
export interface FileCoupling {
  readonly left: string;
  readonly right: string;
  readonly weight: number;
}

export interface RecoveryMetric {
  readonly low: number;
  readonly high: number;
}

export interface RecoveryFailureReading {
  readonly total: number;
  readonly matched: number;
  readonly split: number;
  readonly merge: number;
  readonly splitAndMerge: number;
}

export type RecoveryAlgorithm = 'label-propagation' | 'modularity';

export interface ArchitectureRecoveryReading {
  readonly files: number;
  readonly couplings: number;
  readonly algorithm: RecoveryAlgorithm;
  readonly modularity: number;
  readonly gold: string;
  readonly goldClusters: number;
  readonly recoveredClusters: number;
  readonly mojoFm: number;
  readonly boundaryPrecision: number;
  readonly boundaryRecall: number;
  readonly boundaryF1: number;
  readonly a2a: number;
  readonly c2cCoverage66: number;
  readonly c2cCoverage50: number;
  readonly ari: number;
  readonly nmi: number;
  readonly failures: RecoveryFailureReading;
  readonly bootstrap: {
    readonly resamples: number;
    readonly seed: number;
    readonly mojoFm: RecoveryMetric;
    readonly boundaryF1: RecoveryMetric;
  };
  readonly deterministic: boolean;
}

export interface RecoveryOptions {
  readonly resamples?: number;
  readonly seed?: number;
  /** Community-recovery algorithm: the label-propagation baseline (default) or deterministic modularity optimisation. */
  readonly algorithm?: RecoveryAlgorithm;
  /** Resolution parameter for modularity optimisation (default 1.0; higher values favour smaller communities). */
  readonly resolution?: number;
  /** Override the default physical-boundary gold with a curated partition. */
  readonly gold?: ArchitecturePartition;
  /** Label recorded for the gold partition in the reading (default `physical-boundary`). */
  readonly goldLabel?: string;
}

export interface ModularityOptions {
  readonly resolution?: number;
  readonly maxLevels?: number;
}

/** One cluster of a curated semantic gold partition: label, optional rationale and the file identities it owns. */
export interface ArchitectureGoldCluster {
  readonly label: string;
  readonly rationale?: string;
  readonly files: readonly string[];
}

/** A semantic gold document covering every file of an architecture explorer model exactly once. */
export interface ArchitectureGoldDocument {
  readonly clusters: readonly ArchitectureGoldCluster[];
}

const DEFAULT_RESAMPLES = 200;
const DEFAULT_SEED = 280281;

/** Stable identity for a file node: `repository|path`, falling back to its FQN when evidence is absent. */
export function fileIdentity(model: ArchitectureExplorer, nodeFqn: string): string {
  const node = model.nodes.find((entry) => entry.fqn === nodeFqn);
  if (node === undefined) throw new Error(`unknown architecture node: ${nodeFqn}`);
  const evidence = node.evidence[0];
  if (evidence !== undefined && typeof evidence.repo === 'string' && evidence.path.length > 0) {
    return `${evidence.repo}|${evidence.path}`;
  }
  return node.fqn;
}

function parentRepository(model: ArchitectureExplorer, fqn: string): string | undefined {
  const byFqn = new Map(model.nodes.map((node) => [node.fqn, node]));
  let current = byFqn.get(fqn);
  while (current !== undefined) {
    if (current.kind === 'repository') return current.name;
    current = current.parent === null ? undefined : byFqn.get(current.parent);
  }
  return undefined;
}

/**
 * Physical-boundary gold: every file is assigned to the package (directory) node the explorer built for it.
 * A file without a package parent is its own cluster, so no file is silently dropped from the evaluation.
 */
export function physicalBoundaryPartition(model: ArchitectureExplorer): ArchitecturePartition {
  const elements: string[] = [];
  const labels: Record<string, string> = {};
  const files = model.nodes
    .filter((node) => node.kind === 'file')
    .sort((a, b) => a.fqn.localeCompare(b.fqn));
  for (const file of files) {
    const element = fileIdentity(model, file.fqn);
    elements.push(element);
    labels[element] = file.parent ?? `file:${file.fqn}`;
  }
  return { elements, labels };
}

/**
 * Curated semantic gold: every model file must be claimed by exactly one cluster, and every claimed file must exist
 * in the model. Validation is fail-closed so a typo in a gold document cannot silently shrink the evaluation set.
 */
export function semanticGoldPartition(
  model: ArchitectureExplorer,
  document: ArchitectureGoldDocument,
): ArchitecturePartition {
  const files = model.nodes
    .filter((node) => node.kind === 'file')
    .sort((a, b) => a.fqn.localeCompare(b.fqn))
    .map((node) => fileIdentity(model, node.fqn));
  const known = new Set(files);
  const labels: Record<string, string> = {};
  const seenLabels = new Set<string>();
  for (const cluster of document.clusters) {
    const label = cluster.label.trim();
    if (label.length === 0) throw new Error('gold cluster label must not be empty');
    if (seenLabels.has(label)) throw new Error(`duplicate gold cluster label: ${label}`);
    seenLabels.add(label);
    if (cluster.files.length === 0) throw new Error(`gold cluster ${label} has no files`);
    for (const element of cluster.files) {
      if (!known.has(element))
        throw new Error(`gold cluster ${label} names unknown file: ${element}`);
      if (labels[element] !== undefined) {
        throw new Error(`file ${element} is listed in more than one gold cluster`);
      }
      labels[element] = label;
    }
  }
  for (const element of files) {
    if (labels[element] === undefined) {
      throw new Error(`gold document does not cover file: ${element}`);
    }
  }
  return { elements: files, labels };
}

/**
 * Dependency coupling between files: for every model relation, pair each consumer file with each provider file of
 * that relation, where consumer/provider sides are attributed to the relation's source/target repository.
 */
export function buildFileCouplingGraph(model: ArchitectureExplorer): readonly FileCoupling[] {
  const files = model.nodes.filter((node) => node.kind === 'file');
  const known = new Set(files.map((node) => fileIdentity(model, node.fqn)));
  const weights = new Map<string, { left: string; right: string; weight: number }>();
  for (const relation of model.relations) {
    const sourceRepo = parentRepository(model, relation.source);
    const targetRepo = parentRepository(model, relation.target);
    if (sourceRepo === undefined || targetRepo === undefined) continue;
    const consumer = relation.evidence
      .filter((entry) => entry.repo === sourceRepo)
      .map((entry) => `${sourceRepo}|${entry.path}`)
      .filter((id) => known.has(id));
    const provider = relation.evidence
      .filter((entry) => entry.repo === targetRepo)
      .map((entry) => `${targetRepo}|${entry.path}`)
      .filter((id) => known.has(id));
    for (const left of new Set(consumer)) {
      for (const right of new Set(provider)) {
        if (left === right) continue;
        const [a, b] = left <= right ? [left, right] : [right, left];
        const key = `${a}\u0000${b}`;
        const current = weights.get(key);
        if (current === undefined) weights.set(key, { left: a, right: b, weight: 1 });
        else current.weight += 1;
      }
    }
  }
  return [...weights.values()].sort((a, b) =>
    a.left === b.left ? a.right.localeCompare(b.right) : a.left.localeCompare(b.left),
  );
}

/**
 * Recover file communities by deterministic weighted label propagation over the coupling graph.
 *
 * Nodes are visited in sorted id order; each adopts the heaviest neighbour label (ties broken by the smallest label)
 * until a full pass changes nothing or the iteration cap is reached. Isolated files stay singleton communities.
 */
export function recoverCommunities(
  elements: readonly string[],
  couplings: readonly FileCoupling[],
  maxIterations = 100,
): ArchitecturePartition {
  const sorted = [...elements].sort((a, b) => a.localeCompare(b));
  const labels: Record<string, string> = {};
  for (const element of sorted) labels[element] = element;
  const adjacency = new Map<string, Map<string, number>>();
  for (const element of sorted) adjacency.set(element, new Map());
  for (const edge of couplings) {
    const leftMap = adjacency.get(edge.left);
    const rightMap = adjacency.get(edge.right);
    if (leftMap === undefined || rightMap === undefined) continue;
    leftMap.set(edge.right, (leftMap.get(edge.right) ?? 0) + edge.weight);
    rightMap.set(edge.left, (rightMap.get(edge.left) ?? 0) + edge.weight);
  }
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let changed = false;
    for (const element of sorted) {
      const neighbours = adjacency.get(element);
      if (neighbours === undefined || neighbours.size === 0) continue;
      const scores = new Map<string, number>();
      for (const [neighbour, weight] of neighbours) {
        const label = labels[neighbour] as string;
        scores.set(label, (scores.get(label) ?? 0) + weight);
      }
      let bestLabel = labels[element] as string;
      let bestScore = scores.get(bestLabel) ?? 0;
      for (const [label, score] of scores) {
        if (score > bestScore || (score === bestScore && label < bestLabel)) {
          bestLabel = label;
          bestScore = score;
        }
      }
      if (bestLabel !== labels[element]) {
        labels[element] = bestLabel;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { elements: sorted, labels };
}

interface WeightedGraph {
  readonly nodes: readonly string[];
  /** Symmetric neighbour weights; self-loops are carried separately so degree sums stay exact. */
  readonly adjacency: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** Self-loop weight per node (twice the internal edge weight of a supernode); zero for original nodes. */
  readonly selfLoops: ReadonlyMap<string, number>;
}

function buildWeightedAdjacency(
  elements: readonly string[],
  couplings: readonly FileCoupling[],
): WeightedGraph {
  const nodes = [...elements].sort((a, b) => a.localeCompare(b));
  const maps = new Map<string, Map<string, number>>();
  const selfLoops = new Map<string, number>();
  for (const node of nodes) {
    maps.set(node, new Map());
    selfLoops.set(node, 0);
  }
  for (const edge of couplings) {
    const left = maps.get(edge.left);
    const right = maps.get(edge.right);
    if (left === undefined || right === undefined) continue;
    left.set(edge.right, (left.get(edge.right) ?? 0) + edge.weight);
    right.set(edge.left, (right.get(edge.left) ?? 0) + edge.weight);
  }
  return { nodes, adjacency: maps, selfLoops };
}

/**
 * One Louvain local-moving pass: visit nodes in sorted order and move each to the neighbouring community with the
 * largest modularity gain `w(n, c) - resolution * k_n * tot_c / (2m)`. Ties keep the current community when it is
 * among the maxima, otherwise the lexicographically smallest label; the order and tie-break are fixed so the result
 * is deterministic for a given graph. Node degree includes the self-loop so collapsed supernodes keep exact degrees.
 */
function localMovingPass(
  graph: WeightedGraph,
  communities: Map<string, string>,
  resolution: number,
): boolean {
  const degree = new Map<string, number>();
  const total = new Map<string, number>();
  let twoM = 0;
  for (const node of graph.nodes) {
    let sum = graph.selfLoops.get(node) as number;
    for (const weight of (graph.adjacency.get(node) as ReadonlyMap<string, number>).values())
      sum += weight;
    degree.set(node, sum);
    twoM += sum;
    const community = communities.get(node) as string;
    total.set(community, (total.get(community) ?? 0) + sum);
  }
  if (twoM === 0) return false;
  let moved = false;
  for (const node of graph.nodes) {
    const neighbours = graph.adjacency.get(node);
    if (neighbours === undefined || neighbours.size === 0) continue;
    const ownDegree = degree.get(node) as number;
    const current = communities.get(node) as string;
    total.set(current, (total.get(current) as number) - ownDegree);
    const weights = new Map<string, number>();
    for (const [neighbour, weight] of neighbours) {
      const label = communities.get(neighbour) as string;
      weights.set(label, (weights.get(label) ?? 0) + weight);
    }
    const candidates = [...new Set([...weights.keys(), current])].sort((a, b) =>
      a.localeCompare(b),
    );
    let best = current;
    let bestGain = Number.NEGATIVE_INFINITY;
    for (const candidate of candidates) {
      const weight = weights.get(candidate) ?? 0;
      const gain = weight - (resolution * ownDegree * (total.get(candidate) as number)) / twoM;
      if (
        gain > bestGain + 1e-12 ||
        (Math.abs(gain - bestGain) <= 1e-12 && candidate === current)
      ) {
        best = candidate;
        bestGain = gain;
      }
    }
    total.set(best, (total.get(best) as number) + ownDegree);
    if (best !== current) {
      communities.set(node, best);
      moved = true;
    }
  }
  return moved;
}

/**
 * Deterministic Louvain modularity optimisation. Each level runs local moving to a fixed point, collapses the
 * communities into weighted supernodes (with exact degrees through self-loops) and repeats until a level moves
 * nothing or `maxLevels` is reached. Labels in the returned partition are the smallest member id of each final
 * community, so the partition is canonical under relabelling.
 */
export function recoverCommunitiesByModularity(
  elements: readonly string[],
  couplings: readonly FileCoupling[],
  options: ModularityOptions = {},
): ArchitecturePartition {
  const resolution = options.resolution ?? 1;
  const maxLevels = Math.max(1, options.maxLevels ?? 20);
  const sorted = [...elements].sort((a, b) => a.localeCompare(b));
  let graph = buildWeightedAdjacency(sorted, couplings);
  const membership = new Map<string, string>(sorted.map((element) => [element, element]));
  for (let level = 0; level < maxLevels; level += 1) {
    const communities = new Map<string, string>(graph.nodes.map((node) => [node, node]));
    let movedInLevel = false;
    for (let pass = 0; pass < 100; pass += 1) {
      const moved = localMovingPass(graph, communities, resolution);
      if (moved) movedInLevel = true;
      else break;
    }
    // Canonical community ids: the smallest member node id in sorted order.
    const canonical = new Map<string, string>();
    for (const node of graph.nodes) {
      const label = communities.get(node) as string;
      const existing = canonical.get(label);
      if (existing === undefined || node < existing) canonical.set(label, node);
    }
    for (const node of graph.nodes) {
      communities.set(node, canonical.get(communities.get(node) as string) as string);
    }
    for (const element of sorted) {
      const current = membership.get(element) as string;
      membership.set(element, communities.get(current) as string);
    }
    if (!movedInLevel) break;
    // Collapse communities into supernodes: internal edges become self-loops so supernode degrees stay exact.
    const aggregated = new Map<string, Map<string, number>>();
    const selfLoops = new Map<string, number>();
    for (const community of new Set(communities.values())) {
      aggregated.set(community, new Map());
      selfLoops.set(community, 0);
    }
    for (const node of graph.nodes) {
      const from = communities.get(node) as string;
      selfLoops.set(from, (selfLoops.get(from) as number) + (graph.selfLoops.get(node) as number));
      for (const [neighbour, weight] of graph.adjacency.get(node) as ReadonlyMap<string, number>) {
        const to = communities.get(neighbour) as string;
        if (from === to) {
          selfLoops.set(from, (selfLoops.get(from) as number) + weight);
        } else {
          const row = aggregated.get(from) as Map<string, number>;
          row.set(to, (row.get(to) ?? 0) + weight);
        }
      }
    }
    graph = {
      nodes: [...aggregated.keys()].sort((a, b) => a.localeCompare(b)),
      adjacency: aggregated,
      selfLoops,
    };
  }
  // Final labels: canonical smallest member id of every recovered community.
  const labels: Record<string, string> = {};
  const minimum = new Map<string, string>();
  for (const element of sorted) {
    const label = membership.get(element) as string;
    const existing = minimum.get(label);
    if (existing === undefined || element < existing) minimum.set(label, element);
  }
  for (const element of sorted) {
    labels[element] = minimum.get(membership.get(element) as string) as string;
  }
  return { elements: sorted, labels };
}

/** Newman modularity of a partition over the coupling graph: `sum_c (in_c/2m - resolution*(tot_c/2m)^2)`. */
export function modularityFromLabels(
  elements: readonly string[],
  couplings: readonly FileCoupling[],
  labels: Readonly<Record<string, string>>,
  resolution = 1,
): number {
  const graph = buildWeightedAdjacency(elements, couplings);
  for (const node of graph.nodes) {
    if (labels[node] === undefined) throw new Error(`partition has no label for ${node}`);
  }
  const degree = new Map<string, number>();
  let twoM = 0;
  for (const node of graph.nodes) {
    let sum = 0;
    for (const weight of (graph.adjacency.get(node) as ReadonlyMap<string, number>).values())
      sum += weight;
    degree.set(node, sum);
    twoM += sum;
  }
  if (twoM === 0) return 0;
  const totals = new Map<string, number>();
  for (const node of graph.nodes) {
    const label = labels[node] as string;
    const own = degree.get(node) as number;
    totals.set(label, (totals.get(label) ?? 0) + own);
  }
  let value = 0;
  const internalByCluster = new Map<string, number>();
  for (const node of graph.nodes) {
    const label = labels[node] as string;
    for (const [neighbour, weight] of graph.adjacency.get(node) as ReadonlyMap<string, number>) {
      if (labels[neighbour] === label) {
        internalByCluster.set(label, (internalByCluster.get(label) ?? 0) + weight);
      }
    }
  }
  for (const [label, total] of totals) {
    const internalWeight = internalByCluster.get(label) ?? 0;
    value += internalWeight / twoM - resolution * (total / twoM) * (total / twoM);
  }
  return Math.max(-1, Math.min(1, value));
}

/** Maximum weight matching on a nonnegative rectangular weight matrix (Hungarian, padded to square). */
function maximumWeightMatching(weights: readonly (readonly number[])[]): number {
  const rows = weights.length;
  const cols = weights[0]!.length;
  const size = Math.max(rows, cols);
  let maxWeight = 0;
  for (const row of weights) for (const weight of row) if (weight > maxWeight) maxWeight = weight;
  // Hungarian solves minimisation; cost = maxWeight - weight keeps every cost nonnegative.
  const cost: number[][] = Array.from({ length: size }, (_, i) =>
    Array.from({ length: size }, (_, j) => {
      const weight = i < rows && j < cols ? weights[i]![j]! : 0;
      return maxWeight - weight;
    }),
  );
  const u = new Array<number>(size + 1).fill(0);
  const v = new Array<number>(size + 1).fill(0);
  const p = new Array<number>(size + 1).fill(0);
  const way = new Array<number>(size + 1).fill(0);
  for (let i = 1; i <= size; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(size + 1).fill(Number.POSITIVE_INFINITY);
    const used = new Array<boolean>(size + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = Number.POSITIVE_INFINITY;
      let j1 = 0;
      for (let j = 1; j <= size; j += 1) {
        if (used[j] === true) continue;
        const cur = cost[i0 - 1]![j - 1]! - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= size; j += 1) {
        if (used[j] === true) {
          const pj = p[j]!;
          u[pj] = u[pj]! + delta;
          v[j] = v[j]! - delta;
        } else {
          minv[j] = minv[j]! - delta;
        }
      }
      j0 = j1;
    } while (p[j0]! !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }
  let total = 0;
  for (let j = 1; j <= size; j += 1) {
    const i = p[j]!;
    if (i >= 1 && i <= rows && j <= cols) total += weights[i - 1]![j - 1]!;
  }
  return total;
}

function contingency(
  recovered: readonly string[],
  gold: readonly string[],
): {
  total: number;
  pairs: Array<[number, string, string]>;
  recoveredLabels: string[];
  goldLabels: string[];
} {
  if (recovered.length !== gold.length)
    throw new Error('assignments must cover the same number of elements');
  const counts = new Map<string, Map<string, number>>();
  for (let i = 0; i < recovered.length; i += 1) {
    const r = recovered[i] as string;
    const g = gold[i] as string;
    const row = counts.get(r) ?? new Map<string, number>();
    row.set(g, (row.get(g) ?? 0) + 1);
    counts.set(r, row);
  }
  const pairs: Array<[number, string, string]> = [];
  for (const [r, row] of counts) for (const [g, count] of row) pairs.push([count, r, g]);
  const recoveredLabels = [...new Set(recovered)].sort((a, b) => a.localeCompare(b));
  const goldLabels = [...new Set(gold)].sort((a, b) => a.localeCompare(b));
  return { total: recovered.length, pairs, recoveredLabels, goldLabels };
}

/** MoJoFM in [0, 1]: `1 - (N - maxWeightMatching) / (N - 1)`. */
export function mojoFmFromLabels(recovered: readonly string[], gold: readonly string[]): number {
  const { total, pairs, recoveredLabels, goldLabels } = contingency(recovered, gold);
  if (total <= 1) return 1;
  const recoveredIndex = new Map(recoveredLabels.map((label, index) => [label, index]));
  const goldIndex = new Map(goldLabels.map((label, index) => [label, index]));
  const weights = recoveredLabels.map(() => goldLabels.map(() => 0));
  for (const [count, r, g] of pairs) {
    weights[recoveredIndex.get(r)!]![goldIndex.get(g)!] = count;
  }
  const matched = maximumWeightMatching(weights);
  const distance = total - matched;
  const value = 1 - distance / (total - 1);
  return Math.max(0, Math.min(1, value));
}

export interface BoundaryReading {
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** Boundary-F1 over every unordered pair of files: gold boundary = different package, predicted = different community. */
export function boundaryF1FromLabels(
  recovered: readonly string[],
  gold: readonly string[],
): BoundaryReading {
  const { total, pairs } = contingency(recovered, gold);
  if (total <= 1) return { precision: 1, recall: 1, f1: 1 };
  const choose2 = (n: number): number => (n * (n - 1)) / 2;
  const sameBoth = pairs.reduce((sum, [count]) => sum + choose2(count), 0);
  const recoveredTotals = new Map<string, number>();
  const goldTotals = new Map<string, number>();
  for (const [count, r, g] of pairs) {
    recoveredTotals.set(r, (recoveredTotals.get(r) ?? 0) + count);
    goldTotals.set(g, (goldTotals.get(g) ?? 0) + count);
  }
  const sameRecovered = [...recoveredTotals.values()].reduce((sum, n) => sum + choose2(n), 0);
  const sameGold = [...goldTotals.values()].reduce((sum, n) => sum + choose2(n), 0);
  const totalPairs = choose2(total);
  const truePositive = totalPairs - sameRecovered - sameGold + sameBoth;
  const falsePositive = sameGold - sameBoth;
  const falseNegative = sameRecovered - sameBoth;
  const precision =
    truePositive + falsePositive === 0 ? 1 : truePositive / (truePositive + falsePositive);
  const recall =
    truePositive + falseNegative === 0 ? 1 : truePositive / (truePositive + falseNegative);
  const f1 = (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

function choose2(count: number): number {
  return count < 2 ? 0 : (count * (count - 1)) / 2;
}

/**
 * Adjusted Rand Index (Hubert & Arabie 1985): chance-corrected unordered-pair agreement. Returns 1 when the
 * denominator is zero (both partitions consist of singletons or of one cluster, which agree exactly).
 */
export function adjustedRandIndexFromLabels(
  recovered: readonly string[],
  gold: readonly string[],
): number {
  const { total, pairs } = contingency(recovered, gold);
  if (total < 2) return 1;
  const index = pairs.reduce((sum, [count]) => sum + choose2(count), 0);
  const recoveredTotals = new Map<string, number>();
  const goldTotals = new Map<string, number>();
  for (const [count, r, g] of pairs) {
    recoveredTotals.set(r, (recoveredTotals.get(r) ?? 0) + count);
    goldTotals.set(g, (goldTotals.get(g) ?? 0) + count);
  }
  const sumRecovered = [...recoveredTotals.values()].reduce((sum, n) => sum + choose2(n), 0);
  const sumGold = [...goldTotals.values()].reduce((sum, n) => sum + choose2(n), 0);
  const totalPairs = choose2(total);
  const expected = (sumRecovered * sumGold) / totalPairs;
  const maximum = 0.5 * (sumRecovered + sumGold);
  const denominator = maximum - expected;
  if (denominator === 0) return 1;
  return (index - expected) / denominator;
}

/**
 * Normalised Mutual Information with arithmetic-mean normalisation (Strehl & Ghosh 2002; the default in common
 * clustering toolkits): `MI / ((H(recovered) + H(gold)) / 2)`. Returns 1 for two trivial single-cluster partitions.
 */
export function normalizedMutualInformationFromLabels(
  recovered: readonly string[],
  gold: readonly string[],
): number {
  const { total, pairs } = contingency(recovered, gold);
  if (total === 0) return 1;
  const recoveredTotals = new Map<string, number>();
  const goldTotals = new Map<string, number>();
  for (const [count, r, g] of pairs) {
    recoveredTotals.set(r, (recoveredTotals.get(r) ?? 0) + count);
    goldTotals.set(g, (goldTotals.get(g) ?? 0) + count);
  }
  const entropy = (map: Map<string, number>): number => {
    let value = 0;
    for (const count of map.values()) {
      const p = count / total;
      value -= p * Math.log(p);
    }
    return value;
  };
  const hRecovered = entropy(recoveredTotals);
  const hGold = entropy(goldTotals);
  let mutual = 0;
  for (const [count, r, g] of pairs) {
    const p = count / total;
    const numerator = count * total;
    const denominator = (recoveredTotals.get(r) as number) * (goldTotals.get(g) as number);
    mutual += p * Math.log(numerator / denominator);
  }
  const normaliser = 0.5 * (hRecovered + hGold);
  if (normaliser === 0) return 1;
  return Math.min(1, Math.max(0, mutual) / normaliser);
}

/**
 * Architecture-to-architecture similarity (Le et al. 2015):
 * `a2a = 1 - mto / (aco(recovered) + aco(gold))`.
 * Both partitions cover the same files, so entity additions/removals are zero; `mto` is the number of files that
 * must move (`N - maximum weight matching`) plus added or removed clusters (`|kRecovered - kGold|`), and
 * `aco(partition) = N + k` (one entity add and one cluster add per element/cluster).
 */
export function a2aSimilarityFromLabels(
  recovered: readonly string[],
  gold: readonly string[],
): number {
  const { total, pairs, recoveredLabels, goldLabels } = contingency(recovered, gold);
  if (total === 0) return 1;
  const recoveredIndex = new Map(recoveredLabels.map((label, index) => [label, index]));
  const goldIndex = new Map(goldLabels.map((label, index) => [label, index]));
  const weights = recoveredLabels.map(() => goldLabels.map(() => 0));
  for (const [count, r, g] of pairs) {
    weights[recoveredIndex.get(r)!]![goldIndex.get(g)!] = count;
  }
  const matched = maximumWeightMatching(weights);
  const mto = total - matched + Math.abs(recoveredLabels.length - goldLabels.length);
  const aco = 2 * total + recoveredLabels.length + goldLabels.length;
  return Math.max(0, Math.min(1, 1 - mto / aco));
}

/**
 * Cluster-to-cluster coverage (Le et al. 2015): fraction of recovered clusters that have at least one gold cluster
 * with `|c ∩ g| / max(|c|, |g|) >= threshold`.
 */
export function c2cCoverageFromLabels(
  recovered: readonly string[],
  gold: readonly string[],
  threshold = 0.66,
): number {
  const { total, pairs, recoveredLabels } = contingency(recovered, gold);
  if (total === 0) return 1;
  const recoveredTotals = new Map<string, number>();
  const goldTotals = new Map<string, number>();
  for (const [count, r, g] of pairs) {
    recoveredTotals.set(r, (recoveredTotals.get(r) ?? 0) + count);
    goldTotals.set(g, (goldTotals.get(g) ?? 0) + count);
  }
  const best = new Map<string, number>();
  for (const [count, r, g] of pairs) {
    const c2c = count / Math.max(recoveredTotals.get(r) as number, goldTotals.get(g) as number);
    best.set(r, Math.max(best.get(r) ?? 0, c2c));
  }
  let covered = 0;
  for (const label of recoveredLabels) {
    if ((best.get(label) as number) >= threshold) covered += 1;
  }
  return covered / recoveredLabels.length;
}

/**
 * Deterministic file-level failure taxonomy between a recovered partition and a gold partition. Every file is
 * classified as matched, split (its gold cluster spans several recovered communities), merge (its recovered
 * community mixes several gold clusters) or split-merge (both).
 */
export function classifyRecoveryFailuresFromLabels(
  recovered: readonly string[],
  gold: readonly string[],
): RecoveryFailureReading {
  const { total, pairs } = contingency(recovered, gold);
  const recoveredSets = new Map<string, Set<string>>();
  const goldSets = new Map<string, Set<string>>();
  for (const [, r, g] of pairs) {
    const recoveredSet = recoveredSets.get(r) ?? new Set<string>();
    recoveredSet.add(g);
    recoveredSets.set(r, recoveredSet);
    const goldSet = goldSets.get(g) ?? new Set<string>();
    goldSet.add(r);
    goldSets.set(g, goldSet);
  }
  let matched = 0;
  let split = 0;
  let merge = 0;
  let splitAndMerge = 0;
  for (const [count, r, g] of pairs) {
    const goldSplit = (goldSets.get(g) as Set<string>).size > 1;
    const recoveredMerged = (recoveredSets.get(r) as Set<string>).size > 1;
    if (goldSplit && recoveredMerged) splitAndMerge += count;
    else if (goldSplit) split += count;
    else if (recoveredMerged) merge += count;
    else matched += count;
  }
  return { total, matched, split, merge, splitAndMerge };
}

/** Label array in `elements` order for one partition; throws when an element has no label. */
export function labelsInOrder(partition: ArchitecturePartition): string[] {
  return partition.elements.map((element) => {
    const label = partition.labels[element];
    if (label === undefined) throw new Error(`partition has no label for ${element}`);
    return label;
  });
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: readonly number[], fraction: number): number {
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.round(fraction * (sorted.length - 1))),
  );
  return sorted[index] as number;
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** Measure the recovered partition against the physical-boundary gold, with a deterministic bootstrap interval. */
export function measureArchitectureRecovery(
  model: ArchitectureExplorer,
  options: RecoveryOptions = {},
): ArchitectureRecoveryReading {
  const resamples = Math.max(1, options.resamples ?? DEFAULT_RESAMPLES);
  const seed = options.seed ?? DEFAULT_SEED;
  const gold = options.gold ?? physicalBoundaryPartition(model);
  const goldLabel = options.goldLabel ?? 'physical-boundary';
  const algorithm = options.algorithm ?? 'label-propagation';
  const resolution = options.resolution ?? 1;
  const couplings = buildFileCouplingGraph(model);
  const recovered =
    algorithm === 'modularity'
      ? recoverCommunitiesByModularity(gold.elements, couplings, { resolution })
      : recoverCommunities(gold.elements, couplings);
  const recoveredLabels = labelsInOrder(recovered);
  const goldLabels = labelsInOrder(gold);
  const modularity = round(
    modularityFromLabels(gold.elements, couplings, recovered.labels, resolution),
  );
  const mojoFm = round(mojoFmFromLabels(recoveredLabels, goldLabels));
  const boundary = boundaryF1FromLabels(recoveredLabels, goldLabels);
  const a2a = round(a2aSimilarityFromLabels(recoveredLabels, goldLabels));
  const c2cCoverage66 = round(c2cCoverageFromLabels(recoveredLabels, goldLabels, 0.66));
  const c2cCoverage50 = round(c2cCoverageFromLabels(recoveredLabels, goldLabels, 0.5));
  const ari = round(adjustedRandIndexFromLabels(recoveredLabels, goldLabels));
  const nmi = round(normalizedMutualInformationFromLabels(recoveredLabels, goldLabels));
  const failures = classifyRecoveryFailuresFromLabels(recoveredLabels, goldLabels);

  const random = mulberry32(seed);
  const total = gold.elements.length;
  const mojoSamples: number[] = [];
  const boundarySamples: number[] = [];
  for (let sample = 0; sample < resamples; sample += 1) {
    const sampledRecovered: string[] = [];
    const sampledGold: string[] = [];
    for (let pick = 0; pick < total; pick += 1) {
      const index = Math.floor(random() * total);
      sampledRecovered.push(recoveredLabels[index] as string);
      sampledGold.push(goldLabels[index] as string);
    }
    mojoSamples.push(mojoFmFromLabels(sampledRecovered, sampledGold));
    boundarySamples.push(boundaryF1FromLabels(sampledRecovered, sampledGold).f1);
  }
  mojoSamples.sort((a, b) => a - b);
  boundarySamples.sort((a, b) => a - b);

  const again = measureWithoutBootstrap(model, gold, algorithm, resolution);
  const deterministic =
    again.mojoFm === mojoFm &&
    again.modularity === modularity &&
    again.boundaryF1 === round(boundary.f1) &&
    again.recoveredClusters === new Set(recoveredLabels).size &&
    again.a2a === a2a &&
    again.c2cCoverage66 === c2cCoverage66 &&
    again.ari === ari &&
    again.nmi === nmi;

  return {
    files: total,
    couplings: couplings.length,
    algorithm,
    modularity,
    gold: goldLabel,
    goldClusters: new Set(goldLabels).size,
    recoveredClusters: new Set(recoveredLabels).size,
    mojoFm,
    boundaryPrecision: round(boundary.precision),
    boundaryRecall: round(boundary.recall),
    boundaryF1: round(boundary.f1),
    a2a,
    c2cCoverage66,
    c2cCoverage50,
    ari,
    nmi,
    failures,
    bootstrap: {
      resamples,
      seed,
      mojoFm: {
        low: round(percentile(mojoSamples, 0.025)),
        high: round(percentile(mojoSamples, 0.975)),
      },
      boundaryF1: {
        low: round(percentile(boundarySamples, 0.025)),
        high: round(percentile(boundarySamples, 0.975)),
      },
    },
    deterministic,
  };
}

function measureWithoutBootstrap(
  model: ArchitectureExplorer,
  gold: ArchitecturePartition,
  algorithm: RecoveryAlgorithm,
  resolution: number,
): {
  mojoFm: number;
  boundaryF1: number;
  recoveredClusters: number;
  a2a: number;
  c2cCoverage66: number;
  ari: number;
  nmi: number;
  modularity: number;
} {
  const couplings = buildFileCouplingGraph(model);
  const recovered =
    algorithm === 'modularity'
      ? recoverCommunitiesByModularity(gold.elements, couplings, { resolution })
      : recoverCommunities(gold.elements, couplings);
  const recoveredLabels = labelsInOrder(recovered);
  const goldLabels = labelsInOrder(gold);
  return {
    mojoFm: round(mojoFmFromLabels(recoveredLabels, goldLabels)),
    modularity: round(modularityFromLabels(gold.elements, couplings, recovered.labels, resolution)),
    boundaryF1: round(boundaryF1FromLabels(recoveredLabels, goldLabels).f1),
    recoveredClusters: new Set(recoveredLabels).size,
    a2a: round(a2aSimilarityFromLabels(recoveredLabels, goldLabels)),
    c2cCoverage66: round(c2cCoverageFromLabels(recoveredLabels, goldLabels, 0.66)),
    ari: round(adjustedRandIndexFromLabels(recoveredLabels, goldLabels)),
    nmi: round(normalizedMutualInformationFromLabels(recoveredLabels, goldLabels)),
  };
}
