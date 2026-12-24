// @code-analyzer — the declaration for `scripts/martian-budget-control-repeat.mjs`

export declare const GATE_MATRIX_PATH: string;
export declare const GATE_RUN: string;
export declare const CONTROL1_MATRIX_PATH: string;
export declare const CONTROL1_RUN: string;
export declare const CONTROL2_MATRIX_PATH: string;
export declare const CONTROL2_RUN: string;
export declare const CORPUS_PATH: string;
export declare const READING_VERSION: string;
export declare const CONTROL1_PIN: {
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreF1: number;
};

export interface BudgetControlRow {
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

export interface RepeatRecord {
  readonly version: string;
  readonly comment: readonly string[];
  readonly source: Record<string, string | number>;
  readonly resolution: number;
  readonly floors: { readonly all: number; readonly core: number };
  readonly gate: BudgetControlRow & { readonly clearsBothFloors: boolean };
  readonly controls: readonly (BudgetControlRow & { readonly run: string })[];
  readonly mean: { readonly all: number; readonly core: number };
  readonly delta: { readonly all: number; readonly core: number };
  readonly spread: { readonly all: number; readonly core: number };
  readonly rule: { readonly name: string; readonly text: string };
  readonly secondary: {
    readonly pooled: {
      readonly comments: number;
      readonly truePositives: number;
      readonly goldens: number;
      readonly f1: number;
      readonly coreTruePositives: number;
      readonly coreGoldens: number;
      readonly coreF1: number;
    };
    readonly delta: { readonly all: number; readonly core: number };
  };
  readonly verdict: string;
}

export declare function repeatReading(input: {
  readonly gate: unknown;
  readonly control1: unknown;
  readonly control2: unknown;
  readonly categories: Record<string, string[]>;
  readonly source?: {
    readonly gateRun?: string;
    readonly control1Run?: string;
    readonly control2Run?: string;
  };
}): RepeatRecord;
export declare function assertRepeat(record: RepeatRecord): string;
export declare function readRepeatInputs(options?: {
  readonly root?: string;
  readonly corpus?: string;
  readonly control1?: string;
  readonly control2?: string;
}): {
  gate: unknown;
  control1: unknown;
  control2: unknown;
  categories: Record<string, string[]>;
};
