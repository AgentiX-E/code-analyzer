// A budget curve whose denominator is the corpus, including the pull requests it said nothing about
//
// **The bug was one `if` wide and always flattering.** `byBudgetPerPullRequest` summed a per-pull-request curve and skipped
// the pulls whose curve was empty:
//
//     const chosen = curve[at - 1];
//     if (chosen) total = add(total, chosen);
//
// A pull request where the reviewer emitted nothing has no curve, so it contributed **none of its goldens** to the
// denominator — and those are exactly the pulls where recall is worst. Run `48708326353` printed **813 goldens on every
// curve row against 814 in the headline beside it**: one golden, in one silent pull request, absent from every budget.
//
// **A curve is read as "what would k comments have scored", so a denominator that drops the silent pulls answers an easier
// question than the one asked.** §259's finding that the budget is a corpus-level parameter was read off curves of this
// shape, which is why the repair is a module with an invariant rather than a patch to two loops.
//
// **The invariant is the one that would have caught it**: for every budget, true positives plus false negatives equals the
// corpus's golden count. A curve row that cannot state the corpus it was divided by is the §124 defect — a figure whose
// parts do not add up to its own total — with a second axis.

import { describe, expect, it } from 'vitest';

import { topKCurve } from '../../../packages/intelligence/src/review/actionability';
import { budgetCurve } from '../../../.github/scripts/lib/budget-curve.mjs';

/**
 * `budgetCurve` with the package's own curve builder, which is what the harness passes too.
 *
 * **The source rather than the build**, because the unit suite runs without one: the harness imports `dist` under Node,
 * and a lib that imported either would be unloadable in the other environment.
 */
const budgetCurve3 = (pulls: Parameters<typeof budgetCurve>[0], budgets: readonly number[]) =>
  budgetCurve(pulls, budgets, topKCurve);

/** A pull request as the harness holds one: ordered findings, each carrying the goldens it matched. */
const pull = (matches: number[][], goldens: number) => ({ matches, goldens });

const TOTAL = (rows: Array<{ tp: number; fn: number }>) => rows.map((row) => row.tp + row.fn);

describe('budgetCurve — the corpus is the denominator', () => {
  it('counts a pull request the reviewer said nothing about, at every budget', () => {
    // Four goldens in the pull it reviewed, two in the pull it skipped. The curve used to divide by four.
    const rows = budgetCurve3([pull([[0], [1]], 4), pull([], 2)], [1, 2, 8, 0]);
    expect(TOTAL(rows)).toEqual([6, 6, 6, 6]);
    expect(rows[0]).toMatchObject({ budgetPerPullRequest: 1, tp: 1, fp: 0, fn: 5 });
  });

  it('holds the invariant on a corpus where every pull was silent', () => {
    const rows = budgetCurve3([pull([], 3), pull([], 0), pull([], 5)], [1, 12, 0]);
    expect(TOTAL(rows)).toEqual([8, 8, 8]);
    expect(rows.map((row) => row.tp)).toEqual([0, 0, 0]);
  });

  it('clamps a budget larger than a pull’s pool to the pool, because a budget is a ceiling', () => {
    const rows = budgetCurve3([pull([[0], [1], []], 2)], [3, 12, 32]);
    expect(rows.map((row) => row.tp)).toEqual([2, 2, 2]);
    expect(rows.map((row) => row.fp)).toEqual([1, 1, 1]);
  });

  it('reads `0` as everything the reviewer emitted, not as a cut of zero', () => {
    const rows = budgetCurve3([pull([[0], [1], []], 2), pull([], 1)], [0]);
    expect(rows[0]).toMatchObject({ budgetPerPullRequest: null, tp: 2, fp: 1, fn: 1 });
  });

  it('improves monotonically in true positives as the budget rises, which is what a curve is', () => {
    const rows = budgetCurve3([pull([[0], [1], [2], []], 3)], [1, 2, 3, 4]);
    const tps = rows.map((row) => row.tp);
    expect(tps).toEqual([...tps].sort((left, right) => left - right));
    expect(tps.at(-1)).toBe(3);
  });

  it('names the budget it drew, with `null` where the row is the whole pool', () => {
    expect(budgetCurve3([pull([[0]], 1)], [1, 0]).map((row) => row.budgetPerPullRequest)).toEqual([
      1,
      null,
    ]);
  });
});
