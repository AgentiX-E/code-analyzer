// @code-analyzer — the declaration for `scripts/martian-fold-gap.mjs`
//
// **The gap reading compares the §374 union prediction with the §375 confirmation run**: how much of the 1.06 / 1.12
// point miss is denominator (171 → 175 comments) against credit (73 → 72 true positives), how far the confirmed run
// is from the frozen matrix the prediction folded, and how the judge credits folded against single-concern comments.

/** The §374 prediction the confirmation tested, at its registered window. */
export declare const PREDICTION_PATH: string;

/** The confirmed run's judged matrix. */
export declare const MATRIX_PATH: string;

/** The per-comment concern counts read out of the confirmed run's own comment bodies. */
export declare const FLAGS_PATH: string;

/** The matrix the §374 prediction folded: the R-320 agent arm's pre-cap verdict table. */
export declare const PREDICTION_MATRIX_PATH: string;

export declare const READING_VERSION: string;
export declare const FLAGS_VERSION: string;
export declare const FOLD_MARKER: string;

/** The unchanged target floors on this board. */
export declare const FLOORS: { readonly all: number; readonly core: number };

/** One profile's reading: comments, true positives through maximum matching, and the three rates. */
export interface ProfileReading {
  readonly comments: number;
  readonly truePositives: number;
  readonly goldens: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** One concern kind's reading: comments, how many were credited at all, raw matches and maximum matching. */
export interface ConcernSplit {
  readonly comments: number;
  readonly credited: number;
  readonly sumMatches: number;
  readonly truePositives: number;
  readonly creditRate: number;
}

/** The fold flags a run's own comment bodies yield. */
export interface FoldFlags {
  readonly version: string;
  readonly measuredAt: string;
  readonly run: string;
  readonly rule: string;
  readonly totals: {
    readonly comments: number;
    readonly foldedSites: number;
    readonly foldedConcerns: number;
    readonly foldedRemoved: number;
  };
  readonly prs: Record<string, readonly number[]>;
}

/** The published gap reading. */
export interface GapReading {
  readonly version: string;
  readonly comment: readonly string[];
  readonly source: {
    readonly prediction: string;
    readonly predictionMatrix: string;
    readonly matrix: string;
    readonly flags: string;
    readonly run: string;
    readonly pullRequests: number;
  };
  readonly floors: { readonly all: number; readonly core: number };
  readonly predicted: {
    readonly comments: number;
    readonly truePositives: number;
    readonly goldens: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
    readonly coreComments: number;
    readonly coreTruePositives: number;
    readonly coreGoldens: number;
    readonly corePrecision: number;
    readonly coreRecall: number;
    readonly coreF1: number;
    readonly clearsBothFloors: boolean;
  };
  readonly confirmed: {
    readonly comments: number;
    readonly truePositives: number;
    readonly falsePositives: number;
    readonly falseNegatives: number;
    readonly goldens: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
    readonly coreComments: number;
    readonly coreTruePositives: number;
    readonly coreGoldens: number;
    readonly corePrecision: number;
    readonly coreRecall: number;
    readonly coreF1: number;
    readonly clearsBothFloors: boolean;
  };
  readonly gap: {
    readonly f1: number;
    readonly coreF1: number;
    readonly comments: number;
    readonly truePositives: number;
    readonly coreTruePositives: number;
  };
  readonly decomposition: {
    readonly commentsOnly: {
      readonly comments: number;
      readonly truePositives: number;
      readonly f1: number;
      readonly delta: number;
    };
    readonly creditOnly: {
      readonly comments: number;
      readonly truePositives: number;
      readonly f1: number;
      readonly delta: number;
    };
    readonly interaction: number;
  };
  readonly regeneration: {
    readonly sameCount: number;
    readonly differentCount: number;
    readonly meanAbsDelta: number;
    readonly maxAbsDelta: number;
    readonly sharedPaths: number;
    readonly unionPaths: number;
    readonly pathJaccard: number;
    readonly commentsOnPredictedPaths: number;
    readonly shareOnPredictedPaths: number;
    readonly rows: readonly {
      readonly url: string;
      readonly predicted: number;
      readonly confirmed: number;
      readonly delta: number;
    }[];
  };
  readonly folds: {
    readonly sites: number;
    readonly concerns: number;
    readonly removed: number;
    readonly folded: ConcernSplit;
    readonly single: ConcernSplit;
  };
  readonly verdict: string;
}

/** The concern count of every posted comment, keyed by pull request in matrix order. */
export declare function foldFlagsFrom(input: {
  readonly benchmarkData: unknown;
  readonly matrix: unknown;
  readonly run: string;
}): FoldFlags;

/** The whole gap reading over the committed prediction, the confirmed matrix, its flags and golden corpus. */
export declare function gapReading(input: {
  readonly prediction: unknown;
  readonly matrix: unknown;
  readonly sourceMatrix: unknown;
  readonly flags: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
}): GapReading;

/** The record's own arithmetic and verdict, checked. */
export declare function assertGap(record: unknown): string;
