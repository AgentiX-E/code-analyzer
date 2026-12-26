// @code-analyzer — the declaration for `scripts/martian-agent-ensemble.mjs`
//
// **The candidate-pool curve over the committed folded draws**: the union of the emitted rows across draws, the
// cross-draw consensus grid and the perfect-selector ceilings (§419), scored against the §416 baseline and decided by
// the pre-registered rule.

export declare const ENSEMBLE_VERSION: string;

/** One committed folded draw: its label, run, matrix path and per-pull-request budget. */
export interface EnsembleDraw {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly budget: number;
}

/** Every committed folded draw: two at budget 12 and three at budget 7. */
export declare const ENSEMBLE_DRAWS: readonly EnsembleDraw[];

/** The three committed budget-7 draws whose emitted mean is the baseline the rule is read against. */
export declare const ENSEMBLE_BASELINE_DRAWS: readonly EnsembleDraw[];

/** One candidate-pool group: the budget-7 draws or all five committed folded draws. */
export interface EnsembleGroup {
  readonly key: string;
  readonly draws: readonly EnsembleDraw[];
  readonly rule: string;
}

/** Every candidate-pool group the curve reads. */
export declare const ENSEMBLE_GROUPS: readonly EnsembleGroup[];

/** The consensus grid: word-set Jaccard thresholds crossed with the minimum support across draws. */
export declare const CONSENSUS_GRID: {
  readonly jaccard: readonly number[];
  readonly minSupport: readonly number[];
};

/** Every (group, jaccard threshold, minimum support) triple the grid prices. */
export declare const CONSENSUS_CELLS: readonly {
  readonly group: string;
  readonly jaccard: number;
  readonly minSupport: number;
}[];

/** One reading: its comment count, true positives, F1, Core positives and Core F1. */
export interface EnsembleRead {
  readonly key: string;
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreTruePositives: number;
  readonly coreF1: number;
}

/** One union cell: every emitted row of a group pooled, and the same pool with exact duplicates removed. */
export interface EnsembleUnion {
  readonly key: string;
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreTruePositives: number;
  readonly coreF1: number;
}

/** One consensus cell over a group's draws. */
export interface EnsembleCell {
  readonly group: string;
  readonly jaccard: number;
  readonly minSupport: number;
  readonly comments: number;
  readonly truePositives: number;
  readonly meanAll: number;
  readonly meanCore: number;
  readonly deltaAll: number;
  readonly deltaCore: number;
  readonly clearsBothFloors: boolean;
  readonly beatsSpread: boolean;
  readonly opens: boolean;
  readonly reads: readonly EnsembleRead[];
}

/** One perfect-selector ceiling: keep only the rows that match a golden and the F1 that would read. */
export interface EnsembleCeiling {
  readonly key: string;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreTruePositives: number;
  readonly coreF1: number;
}

/** A draw's ceiling, beside the number of rows the draw emitted. */
export interface EnsembleDrawCeiling extends EnsembleCeiling {
  readonly emitted: number;
}

/** The whole candidate-pool curve: baseline, union, consensus, ceilings, rule and verdict. */
export interface EnsembleCurve {
  readonly version: string;
  readonly source: {
    readonly corpus: string;
    readonly pullRequests: number;
    readonly goldens: number;
    readonly coreGoldens: number;
    readonly draws: readonly {
      readonly key: string;
      readonly run: string;
      readonly matrix: string;
      readonly budget: number;
      readonly rows: number;
    }[];
  };
  readonly floors: { readonly all: number; readonly core: number };
  readonly baselineBudget: number;
  readonly rule: string;
  readonly baseline: {
    readonly reads: readonly EnsembleRead[];
    readonly meanAll: number;
    readonly meanCore: number;
    readonly spreadAll: number;
    readonly spreadCore: number;
  };
  readonly groups: readonly {
    readonly key: string;
    readonly rule: string;
    readonly draws: readonly string[];
  }[];
  readonly union: {
    readonly pooled: readonly EnsembleUnion[];
    readonly deduped: readonly EnsembleUnion[];
  };
  readonly consensus: {
    readonly grid: { readonly jaccard: readonly number[]; readonly minSupport: readonly number[] };
    readonly cells: readonly EnsembleCell[];
  };
  readonly ceilings: {
    readonly draws: readonly EnsembleDrawCeiling[];
    readonly pools: readonly EnsembleCeiling[];
  };
  readonly best: {
    readonly group: string;
    readonly jaccard: number;
    readonly minSupport: number;
    readonly meanAll: number;
    readonly meanCore: number;
    readonly deltaAll: number;
    readonly deltaCore: number;
  };
  readonly verdict: string;
}

/** The word set of a comment's text: lower-cased alphanumeric words longer than three characters. */
export declare function wordsOf(text: unknown): Set<string>;

/** Jaccard overlap of two word sets; two empty sets do not count as a near-duplicate. */
export declare function overlapOf(left: ReadonlySet<string>, right: ReadonlySet<string>): number;

/** The rows a draw published for one pull request, in arrival order. */
export declare function emittedRowsOf(pr: unknown): Record<string, unknown>[];

/** Exact duplicate key of a row: same path, same line, same whitespace-normalised text. */
export declare function dedupeKeyOf(row: unknown): string;

/** The candidate-pool curve over the committed draw matrices and golden categories. */
export declare function ensembleCurve(input: {
  readonly matrices: Record<string, unknown>;
  readonly categories: Record<string, readonly string[] | undefined>;
}): EnsembleCurve;

/** The record's canonical bytes: pretty-printed JSON with the primitive grids on one line. */
export declare function renderEnsemble(reading: EnsembleCurve): string;

/** The record's own arithmetic, rule and verdict, checked. */
export declare function assertEnsemble(record: unknown): string;
