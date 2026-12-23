// @code-analyzer/verify — pure metric functions behind the generic evaluation contract (issue #102).
//
// **One rounding rule, one answer per list.** Every metric returns a figure rounded to four decimal
// places, and an input with no denominator returns `0` rather than `NaN`: two hosts that score the
// same ranked list must publish the same number, and a report must stay serialisable. The functions
// take ids and sets only — no corpus names, no harness types, no storage.

/** Decimal places every metric figure is rounded to before it leaves this module. */
export const METRIC_DECIMALS = 4;

/**
 * Round a metric to {@link METRIC_DECIMALS} places. Non-finite values are refused rather than
 * turned into `null`: a metric that cannot be computed is a caller bug, not a number to publish.
 */
export function roundMetric(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('metric value must be finite');
  const factor = 10 ** METRIC_DECIMALS;
  return Math.round(value * factor) / factor;
}

function assertRank(k: number): void {
  if (!Number.isInteger(k) || k < 1) throw new RangeError('k must be a positive integer');
}

/** Recall@k: how many of the relevant ids appear in the first `k` ranked ids. */
export function recallAtK(
  ranked: readonly string[],
  relevant: Iterable<string>,
  k: number,
): number {
  assertRank(k);
  const wanted = new Set(relevant);
  if (wanted.size === 0) return 0;
  const top = new Set(ranked.slice(0, k));
  let hits = 0;
  for (const id of wanted) if (top.has(id)) hits += 1;
  return roundMetric(hits / wanted.size);
}

/** Precision@k: relevant ids in the first `k` positions divided by `k`; a short list counts misses. */
export function precisionAtK(
  ranked: readonly string[],
  relevant: Iterable<string>,
  k: number,
): number {
  assertRank(k);
  const wanted = new Set(relevant);
  const top = new Set(ranked.slice(0, k));
  let hits = 0;
  for (const id of top) if (wanted.has(id)) hits += 1;
  return roundMetric(hits / k);
}

/** Mean reciprocal rank: the reciprocal of the first relevant position, or `0` when none appears. */
export function mrr(ranked: readonly string[], relevant: Iterable<string>): number {
  const wanted = new Set(relevant);
  for (const [index, id] of ranked.entries()) {
    if (wanted.has(id)) return roundMetric(1 / (index + 1));
  }
  return 0;
}

/**
 * nDCG@k over graded gains. `gains` maps an id to a non-negative gain; ids without a gain contribute
 * nothing. The ideal order sorts the gains descending, and an all-zero ideal returns `0`.
 */
export function ndcgAtK(
  ranked: readonly string[],
  gains: ReadonlyMap<string, number>,
  k: number,
): number {
  assertRank(k);
  for (const gain of gains.values()) {
    if (!Number.isFinite(gain) || gain < 0)
      throw new RangeError('gains must be finite and non-negative');
  }
  const discount = (position: number): number => Math.log2(position + 2);
  let dcg = 0;
  for (const [index, id] of ranked.slice(0, k).entries()) {
    const gain = gains.get(id) ?? 0;
    dcg += gain / discount(index);
  }
  const ideal = [...gains.values()]
    .sort((a, b) => b - a)
    .slice(0, k)
    .filter((gain) => gain > 0);
  let idcg = 0;
  for (const [index, gain] of ideal.entries()) idcg += gain / discount(index);
  if (idcg === 0) return 0;
  return roundMetric(dcg / idcg);
}

export interface PairwiseMetrics {
  readonly tp: number;
  readonly fp: number;
  readonly fn: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** Pairwise precision, recall and F1 between a truth set and a predicted set. */
export function pairwiseMetrics(
  truth: Iterable<string>,
  predicted: Iterable<string>,
): PairwiseMetrics {
  const truthSet = new Set(truth);
  const predictedSet = new Set(predicted);
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (const id of predictedSet) {
    if (truthSet.has(id)) tp += 1;
    else fp += 1;
  }
  for (const id of truthSet) if (!predictedSet.has(id)) fn += 1;
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    tp,
    fp,
    fn,
    precision: roundMetric(precision),
    recall: roundMetric(recall),
    f1: roundMetric(f1),
  };
}

/**
 * Cluster purity: in each cluster, the share of labelled items carrying that cluster's majority
 * label, averaged by item count. Items without a label are left out of both the numerator and the
 * denominator; no labelled items at all returns `0`.
 */
export function clusterPurity(
  clusters: readonly (readonly string[])[],
  labels: ReadonlyMap<string, string>,
): number {
  let total = 0;
  let correct = 0;
  for (const cluster of clusters) {
    const counts = new Map<string, number>();
    let labelled = 0;
    for (const member of cluster) {
      const label = labels.get(member);
      if (label === undefined) continue;
      labelled += 1;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    if (labelled === 0) continue;
    let best = 0;
    for (const count of counts.values()) if (count > best) best = count;
    total += labelled;
    correct += best;
  }
  return total === 0 ? 0 : roundMetric(correct / total);
}
