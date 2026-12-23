// @code-analyzer — the declaration for `scripts/martian-agent-cuts.mjs`
//
// **The refusal table for the Martian floor**: named cuts of the R-320 agent arm's emitted rows, a score sweep and the
// arrival-order budget sweep, each scored by the board's own maximum matching on all 173 and Core 158 goldens.

export declare const READING_VERSION: string;

/** The per-pull-request budgets the sweep reads. */
export declare const BUDGETS: readonly number[];

/** The score thresholds the sweep reads. */
export declare const SCORE_THRESHOLDS: readonly number[];

/** The named cuts, each a predicate over one pre-cap row. */
export declare const CUTS: readonly {
  readonly key: string;
  readonly keeps: (row: any) => boolean;
}[];

/** One row of the refusal table. */
export interface CutRow {
  readonly key: string;
  readonly comments: number;
  readonly truePositives: number;
  readonly goldens: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly coreTruePositives: number;
  readonly coreGoldens: number;
  readonly corePrecision: number;
  readonly coreRecall: number;
  readonly coreF1: number;
  readonly clearsFloors: boolean;
  readonly budget?: number;
}

/** The refusal table and its verdict. */
export interface CutsReading {
  readonly version: string;
  readonly source: {
    readonly matrix: string;
    readonly pullRequests: number;
    readonly goldens: number;
    readonly coreGoldens: number;
  };
  readonly floors: { readonly all: number; readonly core: number };
  readonly pool: { readonly candidates: number; readonly reachableTruePositives: number };
  readonly cuts: readonly CutRow[];
  readonly best: {
    readonly key: string;
    readonly f1: number;
    readonly coreF1: number;
    readonly clearsFloors: boolean;
  };
  readonly clears: readonly string[];
  readonly verdict: string;
}

export declare function isTestPath(path: string): boolean;
export declare function isDocsOrConfigPath(path: string): boolean;
export declare function hedges(text: string): boolean;
export declare function cutsReading(input: {
  readonly matrix: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
}): CutsReading;
export declare function assertCuts(record: unknown): string;
