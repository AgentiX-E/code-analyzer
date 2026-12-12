// @code-analyzer — The operating point's shape, so a committed sweep is checked where it is drawn

/** One cut, read as the three rates its own counts decide. */
export interface CutPoint {
  cut: string;
  emitted: number;
  tp: number;
  precision: number;
  recall: number;
  f1: number;
}

/** Where the absorbed goldens sit, and the comment shapes that produced them. */
export interface Absorption {
  atFoldedComment: number;
  atSingleConcernComment: number;
  commentsByConcerns: Record<string, number>;
}

/** The cut that posts, with the claim identity spelled out beside its rates. */
export interface ShippedPoint extends CutPoint {
  claimedBeforeCut: number;
  claimed: number;
  cutAway: number;
  awarded: number;
  foldAbsorbed: number;
  absorption: Absorption;
}

/** The held-out reading: the cut each fold chose, and what the rows it did not see scored. */
export interface LeaveOneRowOutChoice {
  folds: number;
  chosenCuts: number;
  majorityCut: string;
  majorityFolds: number;
  honest: {
    emitted: number;
    tp: number;
    goldens: number;
    precision: number;
    recall: number;
    f1: number;
  };
}

export interface PoolOperatingPoint {
  version: string;
  comment: string[];
  rowSet: { pullRequests: number; goldens: number; findings: number };
  shipped: ShippedPoint;
  sweep: CutPoint[];
  /** **The union attribution, and an upper bound**: §252.3 labelled it, §253 measured it to fail. */
  unionCredit: CutPoint[];
  choice: LeaveOneRowOutChoice;
}

export declare const SHIPPED_CUT: string;

export declare const SWEEP_CUTS: readonly string[];

/** One comment per reference comment it was accepted for. **An upper bound on an emission, not a new verdict.** */
export declare function unfold(
  findings: readonly Record<string, unknown>[],
): Record<string, unknown>[];

/**
 * The identities, asserted where a test can reach them. Throws on the first violation and returns one line when the
 * reading is true of itself; `headToHead` is optional because the operating point must stand on its own.
 */
export declare function assertReading(
  reading: PoolOperatingPoint,
  options?: { readonly headToHead?: { sides: { comments: number; f1: number }[] } | null },
): string;

export declare function poolOperatingPoint(input: {
  pool: Record<string, unknown>;
  baseline: Record<string, unknown>;
}): PoolOperatingPoint;
