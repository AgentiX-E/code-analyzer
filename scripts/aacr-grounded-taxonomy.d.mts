/**
 * **The declarations exist because the module is JavaScript and the tests are TypeScript.**
 *
 * Only the fields a test reads are named: the reading is an artifact, and an artifact's shape is whatever the script wrote.
 * The point of declaring it is that a test which read `split.laneOnlyPrecision` as `split.laneOnly.precision` would fail
 * to compile rather than compare `undefined` against a number and pass for the wrong reason.
 */

/** One arm: a point, its delta against the shipped cut, and the rows it moved. */
export interface TaxonomyArm {
  readonly point: {
    readonly emitted: number;
    readonly truePositives: number;
    readonly falsePositives: number;
    readonly falseNegatives: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
  };
  readonly delta: { readonly precision: number; readonly recall: number; readonly f1: number };
  readonly perRow: {
    readonly better: number;
    readonly worse: number;
    readonly unchanged: number;
    readonly p: number;
  };
  readonly retention?: number | null;
  readonly removed: {
    readonly comments: number;
    readonly claimants: number;
    readonly creditsLost: number;
    readonly byCategory: readonly { readonly name: string; readonly count: number }[];
    readonly byLane: readonly { readonly name: string; readonly count: number }[];
  };
  readonly exempt?: {
    readonly comments: number;
    readonly byLane?: readonly { readonly name: string; readonly count: number }[];
    readonly byCategory?: readonly { readonly name: string; readonly count: number }[];
  };
}

/** One record, priced four ways. */
export interface TaxonomyRecord {
  readonly name: string;
  readonly runId: string;
  readonly budget: number;
  readonly rows: number;
  readonly goldens: number;
  readonly kept: number;
  readonly base: TaxonomyArm['point'];
  readonly ungrounded: {
    readonly comments: number;
    readonly byCategory: readonly { readonly name: string; readonly count: number }[];
    readonly byLane: readonly { readonly name: string; readonly count: number }[];
  };
  readonly arms: {
    readonly unscoped: TaxonomyArm;
    readonly category: TaxonomyArm;
    readonly lane: TaxonomyArm;
  };
  /** **The four cells of the ungrounded population**, and what the disagreement between the two lists is worth. */
  readonly split: {
    readonly both: {
      readonly comments: number;
      readonly byCategory: readonly { readonly name: string; readonly count: number }[];
      readonly byLane: readonly { readonly name: string; readonly count: number }[];
    };
    readonly categoryOnly: {
      readonly comments: number;
      readonly claimants: number;
      readonly byCategory: readonly { readonly name: string; readonly count: number }[];
      readonly byLane: readonly { readonly name: string; readonly count: number }[];
    };
    readonly laneOnly: {
      readonly comments: number;
      readonly claimants: number;
      readonly byCategory: readonly { readonly name: string; readonly count: number }[];
      readonly byLane: readonly { readonly name: string; readonly count: number }[];
      readonly bySeverity: readonly { readonly name: string; readonly count: number }[];
    };
    readonly neither: {
      readonly comments: number;
      readonly byCategory: readonly { readonly name: string; readonly count: number }[];
    };
    readonly laneOnlyPrecision: number;
    readonly laneOnlyPerComment: number | null;
    readonly categoryOnlyPrecision: number;
  };
}

/** A verdict: a conjunction of named conditions and the names of the ones that failed. */
export interface TaxonomyVerdict {
  readonly shippable: boolean;
  readonly conditions: readonly {
    readonly name: string;
    readonly passes: boolean;
    readonly value: readonly unknown[];
  }[];
  readonly because: readonly string[];
}

export interface TaxonomyReading {
  readonly version: string;
  readonly rule: {
    readonly name: string;
    readonly categoryExcept: readonly string[];
    readonly laneExcept: readonly string[];
    readonly f1Floor: number;
    readonly minimumPrecisionGain: number;
    readonly retentionFloor: number;
    readonly signTestCeiling: number;
  };
  readonly records: readonly TaxonomyRecord[];
  readonly pooled: {
    readonly category: { readonly better: number; readonly worse: number; readonly p: number };
    readonly lane: { readonly better: number; readonly worse: number; readonly p: number };
  };
  readonly comparison: {
    readonly morePrecise: string;
    readonly precisionBetween: readonly number[];
    readonly commentsBetween: readonly number[];
    readonly perComment: readonly (number | null)[];
    readonly mirror: readonly number[];
  };
  readonly decision: { readonly category: TaxonomyVerdict; readonly lane: TaxonomyVerdict };
  readonly published: {
    readonly version: string;
    readonly records: readonly {
      readonly name: string;
      readonly rows: number;
      readonly goldens: number;
      readonly precision: number;
      readonly f1: number;
      readonly comments: number;
      readonly exempt: number;
    }[];
  } | null;
}

export declare const READING_VERSION: string;
export declare const TAXONOMY_RULE: TaxonomyReading['rule'];
export declare const POOL_PATH: string;
export declare const BASELINE_PATH: string;
export declare const REPLICATIONS: readonly string[];
export declare const CATEGORY_READING_PATH: string;

export declare function groundedTaxonomy(inputs: {
  readonly pool: unknown;
  readonly baseline: unknown;
  readonly replications: readonly unknown[];
  readonly categoryReading: unknown;
  readonly rule?: TaxonomyReading['rule'];
}): TaxonomyReading;

/** **The identities, checked and returned as one line**: it throws on a partition that does not add up. */
export declare function assertGroundedTaxonomy(reading: TaxonomyReading): string;
