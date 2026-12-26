// @code-analyzer — the declaration for `scripts/martian-agent-frontier.mjs`
//
// **The joint budget-and-order frontier over the committed folded draws**: every emission ceiling from four to twelve
// crossed with the shipped arrival order and the two named evidence orders (§416), scored on the three committed
// budget-7 draws against the budget-7 arrival baseline and decided by the pre-registered rule.

export declare const FRONTIER_VERSION: string;

/** The ceilings the grid sweeps. */
export declare const BUDGETS: readonly number[];

/** The committed folded draws the frontier reads (the three taken at budget seven). */
export declare const FRONTIER_DRAWS: readonly {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly budget: number;
}[];

/** The shipped arrival order, the baseline comparator. */
export declare const SHIPPED_ORDER: {
  readonly key: string;
  readonly rule: string;
  outranks(left: Record<string, unknown>, right: Record<string, unknown>): number;
};

/** Every order the grid crosses the budgets with. */
export declare const ALL_ORDERS: readonly {
  readonly key: string;
  readonly rule: string;
  outranks(left: Record<string, unknown>, right: Record<string, unknown>): number;
}[];

/** One cell's reading of one draw. */
export interface FrontierRead {
  readonly key: string;
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreTruePositives: number;
  readonly coreF1: number;
}

/** One budget-and-order cell over the three committed draws. */
export interface FrontierCell {
  readonly budget: number;
  readonly order: string;
  readonly meanAll: number;
  readonly meanCore: number;
  readonly deltaAll: number;
  readonly deltaCore: number;
  readonly clearsBothFloors: boolean;
  readonly beatsSpread: boolean;
  readonly opens: boolean;
  readonly reads: readonly FrontierRead[];
}

/** The whole grid, its baseline, the rule and the verdict it yields. */
export interface FrontierCurve {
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
    }[];
  };
  readonly floors: { readonly all: number; readonly core: number };
  readonly baselineBudget: number;
  readonly budgets: readonly number[];
  readonly rule: string;
  readonly orders: readonly { readonly key: string; readonly rule: string }[];
  readonly baseline: {
    readonly meanAll: number;
    readonly meanCore: number;
    readonly spreadAll: number;
    readonly spreadCore: number;
  };
  readonly draws: readonly {
    readonly key: string;
    readonly run: string;
    readonly matrix: string;
    readonly budget: number;
    readonly pullRequests: number;
    readonly rows: number;
  }[];
  readonly cells: readonly FrontierCell[];
  readonly best: {
    readonly budget: number;
    readonly order: string;
    readonly meanAll: number;
    readonly meanCore: number;
    readonly deltaAll: number;
    readonly deltaCore: number;
  };
  readonly verdict: string;
}

/** The grid over the committed draw matrices and golden categories. */
export declare function frontierCurve(input: {
  readonly matrices: Record<string, unknown>;
  readonly categories: Record<string, readonly string[] | undefined>;
}): FrontierCurve;

/** The record's canonical bytes: pretty-printed JSON with the budget array on one line. */
export declare function renderFrontier(reading: FrontierCurve): string;

/** The record's own arithmetic, rule and verdict, checked. */
export declare function assertFrontier(record: unknown): string;
