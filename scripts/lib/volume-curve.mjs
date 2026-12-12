// @code-analyzer — what a volume buys, and the arithmetic ceiling that no ranker can pass
//
// **§262.4 left the campaign with one sentence that reads like a feature request**: nineteen of the twenty-two points
// against the competitor are the twelve-comment budget, so *"a feature that separates credited from uncredited comments
// is the only lever left unpriced"*. A lever is not unpriced when it is measured, and this module measures it on the
// rows the repository already paid for - **no dispatch, no judge, no model**.
//
// **Two findings, and the second one is arithmetic rather than empirical.**
//
// 1. **Below saturation, the headline is a volume statistic.** The corpus protocol matches one comment to at most one
//    golden, so at volume `V` over `G` goldens no subset can hold more than `min(V, M)` true positives, where `M` is the
//    matching the whole list can reach. `ceilingAt` is that bound: **13.61 % at 110 comments and 40.08 % at 1 054** over
//    the 196-row corpus (`G = 1506`, `M = 513`), and the two numbers are 4.08 points and 0.00 apart from the reading.
//    **A figure quoted without its volume is not a weaker figure; it is a different question.**
//
// **And the second column is the prize a filter is worth.** The same pool reaches its 513 goldens with 1 054 comments; a
// filter that posted only those 513 would read **50.82 % against 40.08 %** - ten points, at half the volume, without
// finding anything new. That is the accuracy lever §262.4 registered as unpriced, and it is now priced. What it is *not*
// is a lever the pool's own booleans can pull:
// 2. **The observable properties in the pool do not separate credited from uncredited comments.** The base rate among
//    the 1 054 posted comments is 55.2 %, and the reviewer's own booleans sit on top of it by 0.6 to 2.9 points -
//    `grounded` 56.7 %, `namesSymbol` 55.8 %, `proposesChange` 57.4 %, `hedged` 58.1 %. The one property that does
//    separate, `quotesDiff` at 65.8 %, describes **219 of 1 054 rows**, and promoting a fifth of the list ahead of better
//    scored rows makes the reading *worse*, not better: 8.91 % at 110 comments against 9.53 %. Severity is the strongest
//    and the one the score already reads (high 57.8 %, low 47.3 %, and at 110 comments 10.02 % - 0.49 of the 4.08 the
//    ceiling leaves there). **So the filter is worth building and the pool cannot build it: the signal has to be bought,
//    and the headroom column says what it is worth at each volume.**
//
// **Why this is a module and not a paragraph.** A claim that a feature is not worth building has to be recomputable, or
// it is an opinion with a number attached. `aacr-volume-curve.mjs` prints this table from the committed pool and `--check`
// holds it to `benchmarks/aacr-volume-curve.json`, so the day a re-ranking beats these columns the gate says so.

import { atVolume, scoreSide } from './like-for-like.mjs';
import { shippedFindings } from './pool-union.mjs';

/** The volumes this campaign talks in: the competitor's 110, a doubling, and our own posted list. */
export const CURVE_VOLUMES = [110, 200, 300, 500, 800, 1054];

/**
 * **The list the product posts, from a pool artifact.**
 *
 * The cut is applied per pull request, because the budget is a per-pull-request ceiling and not a corpus total, and it is
 * `shippedFindings` - the same function `shippedLevel` draws its own reading from, so a curve and a headline cannot
 * disagree about which comments exist.
 */
export function postedList(pool) {
  const rows = pool?.rankedFindings;
  if (!Array.isArray(rows) || rows.length === 0)
    throw new Error(
      'a volume curve needs the rows a pool artifact carries under `rankedFindings`; this artifact has none, so the ' +
        'curve would be drawn over a list no run produced',
    );
  return shippedFindings(rows);
}

/**
 * **The most any selector could score at this volume, over this pool.**
 *
 * One comment carries at most one golden under the protocol's bipartite matching, so a subset of `V` comments holds at
 * most `min(V, M)` true positives - and `M` is the matching the *whole* list reaches, because a subset's matching is a
 * matching of the full graph. **Both caps are needed**: `V` binds below the list's own size (13.61 % at 110 comments) and
 * `M` binds above it (40.08 % at 1 054, exactly the reading), so a bound that used only the golden count would print an
 * 82.34 % ceiling at our own volume - a number no filter could reach because the comments to reach it do not exist.
 *
 * The bound is a property of the *row set and the list*, not of any reviewer, which is why a matched-volume comparison is
 * the only admissible one and a larger volume is a different question rather than a stronger claim.
 */
export function ceilingAt(volume, goldens, reachable) {
  const wanted = Math.max(0, Math.floor(Number(volume) || 0));
  const total = Number(goldens);
  const cap = Number(reachable);
  if (!(total > 0))
    throw new Error(
      'a ceiling needs the golden count of the row set; without it the recall denominator is unknown and the bound ' +
        'would be computed against the comments that happened to match',
    );
  if (!Number.isFinite(cap) || cap < 0)
    throw new Error(
      'a ceiling needs the matching the posted list reaches (`reachable`); without it the bound ignores that a comment ' +
        'list of this size cannot hold every golden',
    );
  const tp = Math.min(wanted, total, cap);
  return { volume: wanted, tp, f1: (2 * tp) / Math.max(wanted + total, 1) };
}

/**
 * **The curve, and the headroom left at each volume.**
 *
 * `headroom` is the ceiling minus the reading: the points a perfect ranker would add at that volume, and therefore the
 * most any feature can be worth. It is the column that decides whether a selector is worth building, and on this pool it
 * is 4.08 points at 110 comments - not the 2.93 that a matched-volume comparison is made of.
 */
export function volumeCurve({ posted, goldens, volumes = CURVE_VOLUMES }) {
  if (!Array.isArray(posted) || posted.length === 0)
    throw new Error(
      'a volume curve needs a posted list to thin; an empty list has no volume to vary',
    );

  // **The list's own matching, computed by the scorer rather than re-implemented**: a second implementation of a score
  // is a second score, and this cap is a score's true-positive count.
  const reachable = scoreSide({ findings: posted, goldens }).protocol.tp;
  const points = [];
  for (const volume of volumes) {
    const wanted = Math.max(0, Math.floor(Number(volume) || 0));
    const read = atVolume({ findings: posted, goldens, total: wanted });
    const ceiling = ceilingAt(wanted, goldens, reachable);
    points.push({
      volume: wanted,
      emitted: read.emitted,
      tp: read.protocol.tp,
      precision: read.protocol.precision,
      recall: read.protocol.recall,
      f1: read.protocol.f1,
      shortfall: read.shortfall,
      ceiling: ceiling.f1,
      headroom: ceiling.f1 - read.protocol.f1,
    });
  }
  return {
    posted: posted.length,
    goldens: Number(goldens),
    reachable,
    points,
    // **The volume a perfect filter would post at**, and the reading it would buy: every reachable golden once.
    filter: { comments: reachable, f1: ceilingAt(reachable, goldens, reachable).f1 },
  };
}

/**
 * **One reading per candidate ranking, at one volume.**
 *
 * A candidate is a function of a finding that returns a number; the list is re-ordered by it and then thinned by the same
 * allocator the volume test uses. **No candidate may read `matchedGoldens`** - that is the answer key - so `oracle` exists
 * only to print the ceiling from the rows and is named as such at the call site.
 */
export function rankedAt({ posted, goldens, volume, rank }) {
  if (typeof rank !== 'function') throw new Error('a candidate ranking is a function of a finding');
  const rescored = posted.map((finding) => ({ ...finding, score: Number(rank(finding)) || 0 }));
  const read = atVolume({ findings: rescored, goldens, total: volume });
  return { emitted: read.emitted, tp: read.protocol.tp, f1: read.protocol.f1 };
}
