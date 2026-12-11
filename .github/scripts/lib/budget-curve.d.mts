/** One pull request's ordered findings, each carrying the goldens it matched, and the goldens it holds. */
export interface PullCurveInput {
  matches: ReadonlyArray<readonly number[]>;
  goldens: number;
}

/** One row of the curve: the budget, and the counts at it. `null` is the whole pool rather than a cut. */
export interface BudgetRow {
  budgetPerPullRequest: number | null;
  tp: number;
  fp: number;
  fn: number;
}

/**
 * The curve at each budget, over the whole corpus - including the pull requests a reviewer said nothing about, whose
 * goldens are misses at every budget. `tp + fn` is the corpus's golden count on every row.
 */
export declare function budgetCurve(
  perPullRequests: ReadonlyArray<PullCurveInput>,
  budgets: readonly number[],
  topK: (
    matchedPerFinding: ReadonlyArray<readonly number[]>,
    totalGoldens: number,
  ) => ReadonlyArray<{
    truePositives: number;
    falsePositives: number;
    falseNegatives: number;
  }>,
): BudgetRow[];
