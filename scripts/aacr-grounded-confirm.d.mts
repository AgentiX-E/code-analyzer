/**
 * **The confirmation's declarations**, which are the lane module's own shapes plus the one field §271 left `null`.
 */

export declare const HELD_OUT_PATH: string;
export declare const CONFIRM_VERSION: string;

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
  readonly record: {
    readonly name: string;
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
  };
  readonly conditions: readonly {
    readonly name: string;
    readonly passes: boolean;
    readonly value: readonly unknown[];
  }[];
  readonly holds: boolean;
  readonly because: readonly string[];
  /** **A run id when the conditions held, and `null` when they did not** - the field §271 could not fill. */
  readonly confirmedOn: string | null;
}

export declare function assertGroundedConfirm(reading: ConfirmReading): string;

export declare function groundedConfirm(inputs: {
  readonly record: unknown;
  readonly rule?: ConfirmReading['rule'];
}): ConfirmReading;
