export declare const BUDGET_VERSION: string;
export declare const BUDGETS: readonly number[];
export declare const REFERENCE_BUDGET: number;
export declare const PAIR: ReadonlyArray<{ readonly key: string; readonly matrix: string }>;
export declare const VERDICTS: { readonly open: string; readonly closed: string };
export declare const FRESH_ARMS: ReadonlyArray<{
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
}>;
export declare const FRESH_VERDICTS: { readonly open: string; readonly closed: string };
export declare const CORPUS_PATH: string;

export interface TwoPassBudgetPoint {
  readonly budget: number;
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
  readonly bothCreditRate: number;
  readonly singleCreditRate: number;
}

export interface TwoPassBudgetCost {
  readonly referenceBudget: number;
  readonly referenceComments: number;
  readonly minimumClearingBudget: number | null;
  readonly minimumClearingComments: number | null;
  readonly commentsSavedAtMinimum: number | null;
  readonly bestBudget: number | null;
  readonly bestComments: number | null;
  readonly commentsSavedAtBest: number | null;
  readonly savedShareAtBest: number | null;
}

export interface TwoPassBudgetRecord {
  readonly version: string;
  readonly measuredAt: string;
  readonly section: number;
  readonly floors: { readonly all: number; readonly core: number };
  readonly rule: string;
  readonly pair: { readonly keys: readonly string[]; readonly matrices: readonly string[] };
  readonly budgets: readonly number[];
  readonly referenceBudget: number;
  readonly curve: readonly TwoPassBudgetPoint[];
  readonly minimumClearing: number | null;
  readonly best: { readonly budget: number; readonly f1: number; readonly coreF1: number } | null;
  readonly cost: TwoPassBudgetCost;
  readonly decision: string;
  readonly fresh: TwoPassBudgetFresh | null;
  readonly next: { readonly verdict: string; readonly change: string };
}

export interface TwoPassBudgetFreshReading {
  readonly budget: number;
  readonly comments: number;
  readonly truePositives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly coreTruePositives: number;
  readonly corePrecision: number;
  readonly coreRecall: number;
  readonly coreF1: number;
  readonly clearsFloors: boolean;
}

export interface TwoPassBudgetFreshArm {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly curve: ReadonlyArray<TwoPassBudgetFreshReading & { readonly budget: number }>;
}

export interface TwoPassBudgetFresh {
  readonly rule: string;
  readonly arms: readonly TwoPassBudgetFreshArm[];
  readonly budget: number | null;
  readonly readings: ReadonlyArray<{
    readonly key: string;
    readonly reading: TwoPassBudgetFreshReading | null;
    readonly clears: boolean;
  }>;
  readonly bothClear: boolean;
  readonly verdict: string;
}

export declare function budgetPoint(input: {
  a: unknown;
  b: unknown;
  categories: Record<string, string[]>;
  budget: number;
}): TwoPassBudgetPoint;
export declare function budgetCurve(input: {
  a: unknown;
  b: unknown;
  categories: Record<string, string[]>;
  budgets?: readonly number[];
}): TwoPassBudgetPoint[];
export declare function minimumClearingOf(curve: readonly TwoPassBudgetPoint[]): number | null;
export declare function bestClearingOf(
  curve: readonly TwoPassBudgetPoint[],
): { readonly budget: number; readonly f1: number; readonly coreF1: number } | null;
export declare function decisionOf(curve: readonly TwoPassBudgetPoint[]): string;
export declare function costOf(
  curve: readonly TwoPassBudgetPoint[],
  minimum: number | null,
  best: { readonly budget: number; readonly f1: number; readonly coreF1: number } | null,
): TwoPassBudgetCost;
export declare function clearingOfFresh(
  curve: ReadonlyArray<{ readonly budget: number; readonly clearsFloors: boolean }>,
): number[];
export declare function freshArmOf(input: {
  entry: { readonly key: string; readonly run: string; readonly matrix: string };
  matrix: unknown;
  categories: Record<string, string[]>;
}): TwoPassBudgetFreshArm;
export declare function freshOf(input: {
  curve: readonly TwoPassBudgetPoint[];
  arms: readonly TwoPassBudgetFreshArm[];
}): Pick<TwoPassBudgetFresh, 'budget' | 'readings' | 'bothClear' | 'verdict'>;
export declare function twoPassBudgetRecord(input: {
  matrices: Record<string, unknown>;
  categories: Record<string, string[]>;
  fresh?: Record<string, unknown> | null;
}): TwoPassBudgetRecord;
export declare function assertTwoPassBudget(record: TwoPassBudgetRecord): string;
export declare function readTwoPassBudgetInputs(options?: {
  corpus?: string;
  matrices?: Record<string, string> | null;
}): {
  categories: Record<string, string[]>;
  matrices: Record<string, unknown>;
  fresh: Record<string, unknown>;
};
