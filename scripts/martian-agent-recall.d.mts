// @code-analyzer — the declaration for `scripts/martian-agent-recall.mjs`

export declare const INCUMBENT_DRAWS: readonly {
  readonly draw: string;
  readonly run: string;
  readonly matrix: string;
}[];
export declare const INCUMBENT_PIN: { readonly all: number; readonly core: number };
export declare const RECALL_RUN: string;
export declare const RECALL_MATRIX_PATH: string;
export declare const RECALL_HARNESS_PATH: string;
export declare const RECALL_FIELD_PATH: string;
export declare const CORPUS_PATH: string;
export declare const READING_VERSION: string;
export declare const PROFILE_BUDGET: number;
export declare const PROFILE_ROUNDS: number;
export declare const RUN_PIN: {
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreF1: number;
  readonly verdict: string;
};

export interface RecallReading {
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
  readonly clearsFloors: boolean;
  readonly budget: number;
  readonly emittedAgreesWithSlice: boolean;
}

export interface RecallRecord {
  readonly version: string;
  readonly comment: readonly string[];
  readonly source: Record<string, unknown>;
  readonly floors: { readonly all: number; readonly core: number };
  readonly budget: number;
  readonly rounds: number;
  readonly incumbent: {
    readonly draws: readonly Record<string, unknown>[];
    readonly mean: { readonly all: number; readonly core: number };
  };
  readonly reading: RecallReading;
  readonly verdict: string;
  readonly rule: { readonly name: string; readonly text: string };
  readonly agent: Record<string, unknown> | null;
  readonly statement: string;
}

export declare function emittedAgreesWithSlice(matrix: unknown, budget: number): boolean;
export declare function incumbentOf(input: {
  readonly matrices: Record<string, unknown>;
  readonly categories: Record<string, string[]>;
  readonly budget?: number;
}): {
  draws: Array<{
    draw: string;
    run: string;
    comments: number;
    truePositives: number;
    f1: number;
    coreF1: number;
    clearsFloors: boolean;
  }>;
  mean: { all: number; core: number };
};
export declare function agentRecallRecord(input: {
  readonly fresh: unknown;
  readonly matrices: Record<string, unknown>;
  readonly categories: Record<string, string[]>;
  readonly meta?: {
    readonly run?: string;
    readonly matrix?: string;
    readonly harness?: string;
    readonly field?: string;
  };
  readonly harness?: unknown;
  readonly field?: unknown;
}): RecallRecord;
export declare function assertAgentRecall(record: RecallRecord): string;
export declare function readRecallInputs(options?: {
  readonly root?: string;
  readonly corpus?: string;
  readonly freshMatrix?: string;
  readonly harnessPath?: string;
  readonly fieldPath?: string;
  readonly meta?: Record<string, string>;
}): {
  matrices: Record<string, unknown>;
  fresh: unknown;
  harness: unknown;
  field: unknown;
  categories: Record<string, string[]>;
  meta: Record<string, string>;
};
