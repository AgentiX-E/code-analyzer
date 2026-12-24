// @code-analyzer — the declaration for `scripts/martian-fold-repeat.mjs`

export declare const FIRST_MATRIX_PATH: string;
export declare const FIRST_FLAGS_PATH: string;
export declare const SECOND_MATRIX_PATH: string;
export declare const SECOND_FLAGS_PATH: string;
export declare const READING_VERSION: string;
export declare const FLOORS: { readonly all: number; readonly core: number };
export declare const MISS_BOUND: { readonly all: number; readonly core: number };
export declare const RESOLUTION: number;

export interface RunReading {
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
}

export interface FoldRepeatRecord {
  readonly version: string;
  readonly comment: readonly string[];
  readonly source: {
    readonly firstMatrix: string;
    readonly firstFlags: string;
    readonly secondMatrix: string;
    readonly secondFlags: string;
    readonly firstRun: string;
    readonly secondRun: string;
    readonly pullRequests: number;
  };
  readonly floors: { readonly all: number; readonly core: number };
  readonly missBound: { readonly all: number; readonly core: number };
  readonly resolution: number;
  readonly first: RunReading & { readonly clearsBothFloors: boolean };
  readonly second: RunReading & { readonly clearsBothFloors: boolean };
  readonly spread: {
    readonly f1: number;
    readonly coreF1: number;
    readonly comments: number;
    readonly truePositives: number;
    readonly coreTruePositives: number;
  };
  readonly agreement: {
    readonly sameCount: number;
    readonly differentCount: number;
    readonly meanAbsDelta: number;
    readonly maxAbsDelta: number;
    readonly sharedPaths: number;
    readonly unionPaths: number;
    readonly pathJaccard: number;
    readonly matchedShared: number;
    readonly matchedUnion: number;
    readonly matchedJaccard: number;
    readonly shareOfFirstMatched: number;
  };
  readonly rule: { readonly name: 'A' | 'B' | 'C'; readonly text: string };
  readonly bothClearFloors: boolean;
  readonly verdict: string;
}

/** One run's reading over all pull requests: counts, per-pull-request paths, comments and matched goldens. */
export declare function runReading(input: {
  readonly matrix: unknown;
  readonly flags: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
}): {
  readonly reading: RunReading;
  readonly paths: Map<string, Set<string>>;
  readonly commentCounts: Map<string, number>;
  readonly matched: Map<string, true>;
};

/** The two runs, their spread and agreement, and the §376 rule. */
export declare function repeatReading(input: {
  readonly first: { readonly matrix: unknown; readonly flags: unknown };
  readonly second: { readonly matrix: unknown; readonly flags: unknown };
  readonly categories: Record<string, readonly string[] | undefined>;
}): FoldRepeatRecord;

export declare function assertRepeat(record: unknown): string;
