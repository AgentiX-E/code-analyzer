// @code-analyzer — the declaration for `scripts/martian-agent-order.mjs`
//
// **The ceiling-order price is the reading agent's emission budget re-spent on evidence**: one row per committed
// folded draw under the shipped arrival order and each named evidence order, with the cap-binding mean, the draw
// spread and the pre-registered rule that decides whether a fresh paid pair is bought.

export declare const READING_VERSION: string;

/** The unchanged target floors on this board. */
export declare const FLOORS: { readonly all: number; readonly core: number };

/** The emission budget the cap-binding draws were taken at. */
export declare const CAP_BUDGET: number;

/** One committed folded draw: its key, run, matrix path and the per-pull-request budget it was taken at. */
export interface OrderDrawSource {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly budget: number;
}

/** The committed folded draws the curve reads. */
export declare const DRAWS: readonly OrderDrawSource[];

/** One named evidence order over a pull request's pre-cap rows. */
export interface OrderKey {
  readonly key: string;
  readonly rule: string;
  outranks(left: Record<string, unknown>, right: Record<string, unknown>): number;
}

/** The evidence keys priced beside the shipped arrival order. */
export declare const ORDERS: readonly OrderKey[];

/** One slice of rows scored on all-173 and Core-158. */
export interface OrderReading {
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

/** One draw under the shipped order and every named evidence order. */
export interface OrderDrawRead {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly budget: number;
  readonly pullRequests: number;
  readonly rows: number;
  readonly emitted: number;
  readonly overBudget: number;
  readonly prsOverBudget: number;
  readonly swaps: Readonly<Record<string, number>>;
  readonly orders: Readonly<Record<string, OrderReading>>;
}

/** One evidence order priced over the cap-binding draws against the shipped order. */
export interface OrderPriced {
  readonly key: string;
  readonly rule: string;
  readonly meanAll: number;
  readonly meanCore: number;
  readonly deltaAll: number;
  readonly deltaCore: number;
  readonly swaps: number;
  readonly neverLower: boolean;
  readonly clearsBothFloors: boolean;
  readonly beatsSpread: boolean;
  readonly opens: boolean;
}

/** The whole curve, its pre-registered rule and the verdict it yields. */
export interface OrderCurve {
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
  readonly budget: number;
  readonly rule: string;
  readonly orders: readonly { readonly key: string; readonly rule: string }[];
  readonly draws: readonly OrderDrawRead[];
  readonly shipped: {
    readonly meanAll: number;
    readonly meanCore: number;
    readonly spreadAll: number;
    readonly spreadCore: number;
  };
  readonly priced: readonly OrderPriced[];
  readonly best: {
    readonly key: string;
    readonly meanAll: number;
    readonly meanCore: number;
    readonly deltaAll: number;
  };
  readonly verdict: string;
}

/** The curve over the committed draw matrices and the golden categories. */
export declare function orderCurve(input: {
  readonly matrices: Record<string, unknown>;
  readonly categories: Record<string, readonly string[] | undefined>;
}): OrderCurve;

/** The record's own arithmetic, rule and verdict, checked. */
export declare function assertOrder(record: unknown): string;
