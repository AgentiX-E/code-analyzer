// @code-analyzer — the declaration for `scripts/martian-agent-floor.mjs`

export declare const UNFOLDED_MATRIX_PATH: string;
export declare const UNFOLDED_RUN: string;
export declare const FOLDED_MATRIX_PATH: string;
export declare const FOLDED_RUN: string;
export declare const FOLDED_REPEAT_MATRIX_PATH: string;
export declare const FOLDED_REPEAT_RUN: string;
export declare const FRESH_MATRIX_PATH: string;
export declare const FRESH_RUN: string;
export declare const FRESH_HEAD: string;
export declare const FRESH_PRE_REGISTRATION: string;
export declare const FRESH_HARNESS_PATH: string;
export declare const FRESH_FIELD_PATH: string;
export declare const CORPUS_PATH: string;
export declare const READING_VERSION: string;
export declare const FLOORS: { readonly all: number; readonly core: number };
export declare const BUDGETS: readonly number[];
export declare const PROFILE_BUDGET: number;
export declare const RUNS: readonly {
  readonly key: string;
  readonly fold: boolean;
  readonly run: string;
  readonly matrix: string;
}[];

export interface FloorReading {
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
}

export interface FloorPoint extends FloorReading {
  readonly budget: number;
}

export interface FloorCurve {
  readonly key: string;
  readonly fold: boolean;
  readonly run: string;
  readonly points: readonly FloorPoint[];
}

export interface FloorConfirmation {
  readonly source: {
    readonly run: string;
    readonly head: string;
    readonly preRegistration: string;
    readonly matrix: string;
    readonly harness: string;
    readonly field: string;
  };
  readonly reading: FloorReading & { readonly budget: number };
  readonly emittedAgreesWithSlice: boolean;
  readonly curve: readonly FloorPoint[];
  readonly verdict: 'clears-floors' | 'refused';
  readonly statement: string;
}

export interface AgentFloorRecord {
  readonly version: string;
  readonly comment: readonly string[];
  readonly source: {
    readonly matrices: Readonly<Record<string, string>>;
    readonly runs: Readonly<Record<string, string>>;
    readonly corpus: string;
    readonly pullRequests: number;
    readonly goldens: number;
    readonly coreGoldens: number;
  };
  readonly floors: { readonly all: number; readonly core: number };
  readonly budgets: readonly number[];
  readonly curves: readonly FloorCurve[];
  readonly discovery: {
    readonly clearing: Readonly<Record<string, readonly number[]>>;
    readonly dualClearing: readonly number[];
    readonly profile: number | null;
    readonly statement: string;
  };
  readonly confirmation: FloorConfirmation | null;
}

/** One matrix read at one budget (`null` reads the emitted rows). */
export declare function readingAt(input: {
  readonly matrix: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
  readonly budget: number | null;
}): FloorReading;

/** One matrix's budget curve over the sweep. */
export declare function curveOf(input: {
  readonly matrix: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
  readonly budgets?: readonly number[];
}): FloorPoint[];

/** The $0 discovery over the three committed pools. */
export declare function floorDiscovery(input: {
  readonly unfolded: unknown;
  readonly folded: unknown;
  readonly foldedRepeat: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
  readonly budgets?: readonly number[];
  readonly runs?: typeof RUNS;
}): AgentFloorRecord;

/** The fresh run's reading, checked against its own budget slice. */
export declare function confirmationOf(input: {
  readonly record: AgentFloorRecord;
  readonly fresh: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
  readonly meta: {
    readonly run: string;
    readonly head: string;
    readonly preRegistration: string;
  } | null;
}): FloorConfirmation;

/** The whole record, with the confirmation when the fresh matrix is present. */
export declare function agentFloorRecord(input: {
  readonly unfolded: unknown;
  readonly folded: unknown;
  readonly foldedRepeat: unknown;
  readonly categories: Record<string, readonly string[] | undefined>;
  readonly fresh?: unknown;
  readonly meta?: {
    readonly run: string;
    readonly head: string;
    readonly preRegistration: string;
  } | null;
  readonly budgets?: readonly number[];
}): AgentFloorRecord;

export declare function assertAgentFloor(record: unknown): string;

export declare function readAgentFloorInputs(options?: {
  readonly root?: string;
  readonly corpus?: string;
  readonly freshMatrix?: string;
  readonly freshMeta?: {
    readonly run: string;
    readonly head: string;
    readonly preRegistration: string;
  } | null;
}): {
  readonly unfolded: unknown;
  readonly folded: unknown;
  readonly foldedRepeat: unknown;
  readonly fresh: unknown;
  readonly meta: {
    readonly run: string;
    readonly head: string;
    readonly preRegistration: string;
  } | null;
  readonly categories: Record<string, string[]>;
};
