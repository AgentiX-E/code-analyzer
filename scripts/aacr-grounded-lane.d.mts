/** The rule the verdict is computed from, written before the numbers are read. */
export interface LaneRule {
  readonly name: string;
  /** **The categories the grounding requirement does not apply to**, declared before the removal tally is read. */
  readonly except: readonly string[];
  readonly f1Floor: number;
  readonly minimumPrecisionGain: number;
  /** The share of the unscoped device's precision gain the scoped device has to keep, on every record. */
  readonly retentionFloor: number;
  /** The pooled exact sign test the scoped device has to clear to be more than a draw. */
  readonly signTestCeiling: number;
}

interface LanePoint {
  readonly emitted: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** One record under one rule: the incumbent, both arms, and what the exemption saved. */
export interface LaneRecord {
  readonly name: string;
  readonly runId: string;
  readonly budget: number;
  readonly rows: number;
  readonly goldens: number;
  /** The comments the shipped cut keeps, before either grounding arm is applied. */
  readonly kept: number;
  readonly base: LanePoint;
  readonly unscoped: {
    readonly point: LanePoint;
    readonly delta: { readonly precision: number; readonly recall: number; readonly f1: number };
  };
  readonly scoped: {
    readonly point: LanePoint;
    readonly delta: { readonly precision: number; readonly recall: number; readonly f1: number };
  };
  /** What the exemption kept, as a share of what the unscoped device kept; `null` when there was nothing to retain. */
  readonly retention: number | null;
  readonly perRow: { better: number; worse: number; unchanged: number; p: number };
  readonly removed: {
    readonly comments: number;
    readonly claimants: number;
    readonly creditsLost: number;
    readonly byCategory: readonly { readonly name: string; readonly count: number }[];
    readonly byLane: readonly { readonly name: string; readonly count: number }[];
  };
  /**
   * The ungrounded comments the exemption keeps, which are the comments the unscoped device's gain was made of.
   *
   * Published beside the delta because a retention figure with no denominator invites the reading that the scoped device
   * is nearly as good: `comments` is that denominator.
   */
  readonly exemptKept: {
    readonly comments: number;
    readonly bySeverity: readonly { readonly name: string; readonly count: number }[];
  };
  /**
   * **The gain split between the two populations** - description, not a condition.
   *
   * `exemptValue` is the points the exempt comments bought over their own count and `restValue` the points the rest bought
   * over theirs; `ratio` above 1 says the lane is the more productive population, which is the difference between a device
   * that is proportional to volume and one whose value is concentrated where it must not be spent.
   */
  readonly decomposition: {
    readonly exemptValue: number | null;
    readonly restValue: number | null;
    readonly ratio: number | null;
    readonly unscopedRemoved: number;
  };
}

export interface LaneReading {
  readonly version: string;
  readonly rule: LaneRule;
  readonly records: readonly LaneRecord[];
  /** §270's own deltas, carried so the two arms can be compared without opening a second file. */
  readonly published: {
    readonly version: string;
    readonly records: readonly {
      readonly name: string;
      readonly rows: number;
      readonly goldens: number;
      readonly precision: number;
      readonly f1: number;
      readonly comments: number;
    }[];
  } | null;
  readonly pooled: { readonly better: number; readonly worse: number; readonly p: number };
  readonly decision: {
    readonly shippable: boolean;
    readonly conditions: readonly {
      readonly name: string;
      readonly passes: boolean;
      readonly value: readonly (number | null)[];
    }[];
    readonly because: readonly string[];
  };
  /**
   * **The shipping question, which is not the repair question `decision` answers.**
   *
   * Added after the retention verdict was read: §270's conditions carried over verbatim, with the lane condition replaced
   * by the identity the exemption guarantees. `status` is `measured` until a dispatch confirms it, and the type admits
   * `shipped` only so a doctored reading can be refused by `assertGroundedLane`.
   */
  readonly admissibility: {
    readonly conditions: readonly {
      readonly name: string;
      readonly passes: boolean;
      readonly value: readonly number[];
    }[];
    readonly status: 'measured' | 'shipped';
    readonly confirmedOn: string | null;
  };
}

export declare const POOL_PATH: string;
export declare const BASELINE_PATH: string;
export declare const REPLICATIONS: readonly string[];
export declare const UNSCOPED_PATH: string;
export declare const READING_VERSION: string;
export declare const LANE_RULE: LaneRule;

export declare function groundedLane(input: {
  pool: unknown;
  baseline: unknown;
  replications: readonly unknown[];
  published: unknown;
  rule?: LaneRule;
}): LaneReading;

export declare function assertGroundedLane(reading: LaneReading): string;

/** **The confirmation's own version**, because a repair and a confirmation are two readings of the same rule. */
export declare const CONFIRM_VERSION: string;

/** One held-out dispatch, scored by the four sentences §271 wrote before it ran. */
export interface ConfirmReading {
  readonly version: string;
  readonly measuredAt: string;
  readonly rule: LaneRule;
  readonly runId: string;
  /** **The newest dispatch**, which is the one the verdict and `confirmedOn` are about. */
  readonly record: LaneRecord;
  /** Every dispatch this reading names, oldest first; `record` is the last of them. */
  readonly records: readonly LaneRecord[];
  readonly conditions: readonly {
    readonly name: string;
    readonly passes: boolean;
    readonly value: readonly unknown[];
  }[];
  readonly holds: boolean;
  readonly because: readonly string[];
  /**
   * **The budget the verdict was paid from.** `familyWise` is what one pre-registered test may spend and `alpha` is that
   * divided by `draws`, so a reader recomputes the ceiling from the artifact instead of trusting a round about it.
   */
  readonly family: {
    readonly draws: number;
    readonly familyWise: number;
    readonly alpha: number;
    /** **The look whose verdict held**, one-based, or `null` while the family is open. */
    readonly closedAt: number | null;
    readonly looks: readonly {
      readonly runId: string;
      readonly rows: number;
      readonly better: number;
      readonly worse: number;
      readonly p: number;
      readonly clears: boolean;
      /** **The four sentences applied to this dispatch alone**, which is what a verdict is. */
      readonly verdict: boolean;
    }[];
  };
  /**
   * **The sensitivity figure, not a second verdict.** Two slices of one corpus are two draws from one urn, so pooling them
   * raises the resolution without raising the evidence; a pooled pass cannot fill `confirmedOn`, and the type says so by
   * being a field rather than a verdict.
   */
  readonly pooled: {
    readonly rows: number;
    readonly better: number;
    readonly worse: number;
    readonly p: number;
    readonly conditions: readonly {
      readonly name: string;
      readonly passes: boolean;
      readonly value: readonly unknown[];
    }[];
    readonly holds: boolean;
  };
  /** **A run id when the conditions held, and `null` when they did not.** */
  readonly confirmedOn: string | null;
}

export declare function confirmGroundedLane(input: {
  record?: unknown;
  records?: readonly unknown[];
  rule?: LaneRule;
}): ConfirmReading;

/** Throws on a confirmation that is not the conjunction of its own conditions, and returns one line. */
export declare function assertGroundedConfirm(reading: ConfirmReading): string;
