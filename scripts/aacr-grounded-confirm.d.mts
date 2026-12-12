/**
 * **The confirmation's declarations**, which are the lane module's own shapes plus the one field §271 left `null`.
 */

export declare const HELD_OUT_PATH: string;
/** **Every held-out dispatch the reading names**, oldest first; `HELD_OUT_PATH` is the last of them. */
export declare const HELD_OUT_PATHS: readonly string[];
export declare const CONFIRM_VERSION: string;

/** **One measured dispatch**: the arms, the removals, the rows that moved and the retention between the two arms. */
export interface ConfirmRecord {
  readonly name: string;
  readonly runId: string;
  readonly rows: number;
  readonly goldens: number;
  readonly kept: number;
  readonly base: {
    readonly emitted: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
  };
  readonly scoped: {
    readonly point: {
      readonly emitted: number;
      readonly truePositives: number;
      readonly precision: number;
      readonly recall: number;
      readonly f1: number;
    };
    readonly delta: { readonly precision: number; readonly recall: number; readonly f1: number };
  };
  readonly unscoped: {
    readonly point: {
      readonly emitted: number;
      readonly truePositives: number;
      readonly precision: number;
      readonly recall: number;
      readonly f1: number;
    };
  };
  readonly removed: {
    readonly comments: number;
    readonly claimants: number;
    readonly creditsLost: number;
    readonly byCategory: readonly { readonly name: string; readonly count: number }[];
  };
  readonly exemptKept: { readonly comments: number };
  readonly perRow: {
    readonly better: number;
    readonly worse: number;
    readonly unchanged: number;
    readonly p: number;
  };
  readonly retention: number | null;
}

export interface ConfirmReading {
  readonly version: string;
  readonly rule: {
    readonly name: string;
    readonly except: readonly string[];
    readonly f1Floor: number;
    readonly minimumPrecisionGain: number;
    readonly retentionFloor: number;
    readonly signTestCeiling: number;
  };
  /** **The day the dispatch finished**, so two readings cannot be quoted as one measurement. */
  readonly measuredAt: string;
  readonly runId: string;
  /** **The newest dispatch**, which is the one the verdict and `confirmedOn` are about. */
  readonly record: ConfirmRecord;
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
    readonly closedAt: number | null;
    readonly looks: readonly {
      readonly runId: string;
      readonly rows: number;
      readonly better: number;
      readonly worse: number;
      readonly p: number;
      readonly clears: boolean;
      readonly verdict: boolean;
    }[];
  };
  /** **Every dispatch the reading names**, oldest first; `record` is the last of them. */
  readonly records: readonly ConfirmRecord[];
  /** **The sensitivity figure, not a second verdict**: pooled dispatches raise resolution, not evidence. */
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
  /** **A run id when the conditions held, and `null` when they did not** - the field §271 could not fill. */
  readonly confirmedOn: string | null;
}

export declare function assertGroundedConfirm(reading: ConfirmReading): string;

export declare function groundedConfirm(inputs: {
  readonly record?: unknown;
  readonly records?: readonly unknown[];
  readonly rule?: ConfirmReading['rule'];
}): ConfirmReading;
