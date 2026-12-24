// @code-analyzer — the declaration for `scripts/martian-budget-control.mjs`

export declare const GATE_MATRIX_PATH: string;
export declare const GATE_RUN: string;
export declare const CONTROL_MATRIX_PATH: string;
export declare const CONTROL_RUN: string;
export declare const SHIPPED_MATRIX_PATH: string;
export declare const CORPUS_PATH: string;
export declare const READING_VERSION: string;
export declare const RESOLUTION: number;
export declare const FLOORS: { readonly all: number; readonly core: number };

export interface BudgetReading {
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

export interface BudgetControlRecord {
  readonly version: string;
  readonly comment: readonly string[];
  readonly source: {
    readonly gateMatrix: string;
    readonly gateRun: string;
    readonly controlMatrix: string;
    readonly controlRun: string;
    readonly shippedMatrix: string;
    readonly corpus: string;
    readonly pullRequests: number;
  };
  readonly resolution: number;
  readonly floors: { readonly all: number; readonly core: number };
  readonly gate: BudgetReading & { readonly clearsBothFloors: boolean };
  readonly control: BudgetReading & { readonly clearsBothFloors: boolean };
  readonly delta: { readonly all: number; readonly core: number };
  readonly rule: {
    readonly name: 'selection' | 'volume' | 'gate-harms' | 'inconclusive';
    readonly text: string;
  };
  readonly forecast: {
    readonly matrix: string;
    readonly shippedAtTwelve: BudgetReading;
    readonly budget4: BudgetReading;
    readonly budget5: BudgetReading;
  };
  readonly verdict: string;
}

/** One matrix read on both denominators from the committed corpus. */
export declare function readingOf(
  matrix: unknown,
  categories: Record<string, readonly string[] | undefined>,
  options?: { readonly budget?: number | null },
): BudgetReading;

/** The pre-registered reading and the rule §385 fixes. */
export declare function budgetControlReading(input: {
  readonly gate: unknown;
  readonly control: unknown;
  readonly shipped: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
  readonly source?: { readonly gateRun?: string; readonly controlRun?: string };
}): BudgetControlRecord;

export declare function assertBudgetControl(record: unknown): string;
