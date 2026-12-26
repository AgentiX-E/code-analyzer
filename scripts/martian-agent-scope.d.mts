// @code-analyzer — the declaration for `scripts/martian-agent-scope.mjs`
//
// **The review-scope grid over the committed folded draws**: seven device families at twenty-two named parameters
// that change what is reviewed rather than how a pull request's slots are spent (§418), scored on the three committed
// budget-7 draws against the rows those draws emitted and decided by the pre-registered rule.

export declare const SCOPE_VERSION: string;

/** The committed folded draws the grid reads (the three taken at budget seven). */
export declare const SCOPE_DRAWS: readonly {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly budget: number;
}[];

/** One scope device family: its rule, its parameter grid and the selection it applies to one pull request's rows. */
export interface ScopeFamily {
  readonly key: string;
  readonly rule: string;
  readonly grid: readonly (string | number)[];
  select(
    rows: readonly Record<string, unknown>[],
    param: string | number,
  ): readonly Record<string, unknown>[];
}

/** Every device family the grid prices. */
export declare const SCOPE_FAMILIES: readonly ScopeFamily[];

/** Every (family, parameter) pair the grid prices. */
export declare const SCOPE_CELLS: readonly {
  readonly family: string;
  readonly param: string | number;
}[];

/** One scope cell's reading of one draw. */
export interface ScopeRead {
  readonly key: string;
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreTruePositives: number;
  readonly coreF1: number;
}

/** One device-and-parameter cell over the three committed draws. */
export interface ScopeCell {
  readonly family: string;
  readonly param: string | number;
  readonly comments: number;
  readonly truePositives: number;
  readonly meanAll: number;
  readonly meanCore: number;
  readonly deltaAll: number;
  readonly deltaCore: number;
  readonly clearsBothFloors: boolean;
  readonly beatsSpread: boolean;
  readonly opens: boolean;
  readonly reads: readonly ScopeRead[];
}

/** The whole scope grid, its baseline, the rule and the verdict it yields. */
export interface ScopeCurve {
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
      readonly rows: number;
    }[];
  };
  readonly floors: { readonly all: number; readonly core: number };
  readonly baselineBudget: number;
  readonly rule: string;
  readonly devices: readonly {
    readonly key: string;
    readonly rule: string;
    readonly grid: readonly (string | number)[];
  }[];
  readonly baseline: {
    readonly reads: readonly ScopeRead[];
    readonly meanAll: number;
    readonly meanCore: number;
    readonly spreadAll: number;
    readonly spreadCore: number;
  };
  readonly cells: readonly ScopeCell[];
  readonly best: {
    readonly family: string;
    readonly param: string | number;
    readonly meanAll: number;
    readonly meanCore: number;
    readonly deltaAll: number;
    readonly deltaCore: number;
  };
  readonly verdict: string;
}

/** The scope grid over the committed draw matrices and golden categories. */
export declare function scopeCurve(input: {
  readonly matrices: Record<string, unknown>;
  readonly categories: Record<string, readonly string[] | undefined>;
}): ScopeCurve;

/** The record's canonical bytes: pretty-printed JSON with each device grid on one line. */
export declare function renderScope(reading: ScopeCurve): string;

/** The record's own arithmetic, rule and verdict, checked. */
export declare function assertScope(record: unknown): string;
