// @code-analyzer/scripts — a budget curve whose denominator is the corpus
//
// **The defect this replaces was one silent pull request wide.** `byBudgetPerPullRequest` summed `topKCurve(pull.matches,
// pull.goldens)` over the per-pull-request array and did this:
//
// ```js
// const chosen = curve[at - 1];
// if (chosen) total = add(total, chosen);      // and a pull with no findings has an empty curve
// ```
//
// A pull request where the reviewer emitted nothing has no points in its curve, so `chosen` was `undefined` and **the
// pull contributed none of its goldens to the denominator** — precisely the pulls where recall is worst. The run that
// exposed it (`48708326353`) read 813 goldens on every curve row against 814 in the headline it was printed beside:
// one golden, in one silent pull request, missing from every budget.
//
// **The bias is always in the flattering direction**, which is why it is worth a module rather than a patch: a curve is
// read as "what happens if we cut to k comments", and deleting the pull requests where there was nothing to cut makes
// that question easier than it is. §259's conclusion that the budget is a corpus-level parameter was read off curves of
// this shape.
//
// **Two properties, both asserted**: a pull that said nothing contributes its goldens as misses, and at every budget
// rather than only at the last one.

// **From `dist`, because this module is imported by a script that Node runs directly** (`aacr-bench.mjs`), and a
// `.ts` specifier is not something Node can resolve. The harness's own dry-run imports the same build.
/**
 * The curve at each budget, over the whole corpus.
 *
 * `budget 0` means "everything the reviewer emitted", which is the pool rather than a cut. A budget larger than a pull's
 * pool clamps to the pool, because a budget is a ceiling and not a target.
 */
export function budgetCurve(perPullRequests, budgets, topK) {
  // **The curve arithmetic is handed in rather than imported**, and the reason is a build boundary rather than taste: the
  // harness runs under Node and can only import the package's `dist`, while the unit suite runs against `src`. A module
  // that picked one would be unloadable in the other environment - which is exactly how this file first failed CI, with
  // `ERR_MODULE_NOT_FOUND` on a build that the test job does not run.
  if (typeof topK !== 'function')
    throw new Error(
      'budgetCurve needs the package’s topKCurve: the curve is the package’s arithmetic, not a copy',
    );
  return budgets.map((budget) => {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const pull of perPullRequests) {
      const curve = topK(pull.matches ?? [], pull.goldens ?? 0);
      if (curve.length === 0) {
        // **The pull the reviewer was silent on.** There is no point to take, and every golden it holds is a miss at
        // every budget - including `0`, where "everything emitted" is nothing.
        fn += pull.goldens ?? 0;
        continue;
      }
      const at = budget === 0 ? curve.length : Math.min(budget, curve.length);
      const chosen = curve[at - 1];
      tp += chosen.truePositives;
      fp += chosen.falsePositives;
      fn += chosen.falseNegatives;
    }
    return { budgetPerPullRequest: budget === 0 ? null : budget, tp, fp, fn };
  });
}
