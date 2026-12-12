// @code-analyzer — the list the product posts, flattened, because a volume test has to thin that list and no other
//
// **§86.3 registered a statistic and a command thinned the wrong pool.** The registration is *"cut our list to the number
// they post and re-score; if precision at that volume is at least twice precision at ours, the gap is volume"*, and
// `aacr-like-for-like.mjs --volume` was thinning every row whose `actionable` flag was set - the emission gate, **before**
// the shipped cut. The gate is not a list anybody reads: `OUR_SHIPPED_CUT` then drops the `test` category, drops test
// paths and keeps twelve per pull request, and on the 47-row shared set the difference between the two pools is **2.93
// points of F1 at the competitor's volume** (21.25 % thinned from the gate, 24.18 % thinned from the list) - and the
// gate's reading is the competitor's own to the digit, which is what thinning a list nobody posts looks like.
//
// **The direction matters and it is the uncomfortable one.** The wrong pool made this reviewer look *worse* than it is, so
// correcting it raises our own figure - which is exactly when a project should be most careful that the correction is
// about the registration rather than about the number. It is: the sentence says *our list*, and the list is the one the
// product posts.
//
// **Why a module of its own.** `lib/like-for-like.mjs` is the scorer, and a scorer that also knows about volume tests is
// a scorer with two jobs; this file is the selection, so the CLI and the page call one function and neither can drift.

import { applyCut, parseCut } from './operating-point.mjs';
import { OUR_SHIPPED_CUT } from './like-for-like.mjs';

/**
 * **Our shipped findings, flattened across the row set.**
 *
 * `shared` is `sharedRows`' output: one entry per pull request both artifacts hold, with our findings under `ours`. The
 * cut is applied per pull request, because the budget is a per-pull-request ceiling and not a corpus total.
 */
export function shippedPool(shared) {
  const findings = [];
  for (const row of shared?.rows ?? [])
    findings.push(...applyCut(row.ours, parseCut(OUR_SHIPPED_CUT)));
  return findings;
}
