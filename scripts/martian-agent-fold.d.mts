// @code-analyzer — the declaration for `scripts/martian-agent-fold.mjs`
//
// **The fold curve is the reading agent's contract at each comment boundary**: one row per line window over the R-320
// agent arm's pre-cap verdict table, with the shipped window at zero and the pre-registered file fold at the end.

/** The artifact the curve is derived from: the R-320 agent arm's pre-cap judged pool. */
export declare const MATRIX_PATH: string;

/** The line windows the curve publishes, `0` (shipped) first and `'file'` (one comment per path) last. */
export declare const FOLD_WINDOWS: readonly (number | 'file')[];

/** The arm a paid confirmation is pre-registered to buy. */
export declare const REGISTERED_WINDOW: 'file';

/** The unchanged target floors on this board. */
export declare const FLOORS: { readonly all: number; readonly core: number };

export declare const READING_VERSION: string;

/** One artifact row the fold reads: a path, a line and the goldens the judge matched it to. */
export interface FoldRow {
  readonly path: string;
  readonly line: number;
  readonly matches?: readonly number[];
  readonly emitted?: boolean;
}

/** One window of the curve, on the all-173 and Core-158 denominators. */
export interface FoldWindow {
  readonly window: number | 'file';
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
  readonly folded: { readonly sites: number; readonly concerns: number; readonly removed: number };
}

/** The prediction the paid confirmation tests, and the verdict it claims on the unchanged floors. */
export interface FoldReading {
  readonly version: string;
  readonly source: {
    readonly matrix: string;
    readonly pullRequests: number;
    readonly goldens: number;
    readonly coreGoldens: number;
  };
  readonly rule: string;
  readonly floors: { readonly all: number; readonly core: number };
  readonly windows: readonly FoldWindow[];
  readonly arm: {
    readonly window: 'file';
    readonly comments: number;
    readonly truePositives: number;
    readonly f1: number;
    readonly coreF1: number;
    readonly deltaAll: number;
    readonly deltaCore: number;
    readonly marginAll: number;
    readonly marginCore: number;
    readonly clearsBothFloors: boolean;
  };
  readonly best: { readonly window: number | 'file'; readonly f1: number; readonly coreF1: number };
  readonly verdict: string;
}

/** Group one pull request's rows into the comments a fold would post at a window. */
export declare function clustersOf(rows: readonly FoldRow[], window: number | 'file'): FoldRow[][];

/** The curve over one pre-cap agent matrix and the committed golden categories. */
export declare function foldCurve(input: {
  readonly matrix: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
}): FoldReading;

/** The record's own arithmetic and verdict, checked. */
export declare function assertFold(record: unknown): string;
