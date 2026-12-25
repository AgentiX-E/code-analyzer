export declare const ARM_VERSION: string;
export declare const BUDGET: number;
export declare const PRE_REGISTRATION: { readonly section: number; readonly commit: string };
export declare const VERDICTS: { readonly confirmed: string; readonly refused: string };
export declare const DRAWS: ReadonlyArray<{
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly harness: string;
  readonly field: string;
}>;
export declare const PRICE: {
  readonly section: number;
  readonly merged: { readonly all: number; readonly core: number };
  readonly fiveDrawMean: { readonly all: number; readonly core: number };
};
export declare const CORPUS_PATH: string;
export declare const COUNTER_KEYS: readonly string[];

export interface TwoPassArmReading {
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

export interface TwoPassArmCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly expected: string;
  readonly actual: unknown;
}

export interface TwoPassArmAcceptance {
  readonly ok: boolean;
  readonly checks: readonly TwoPassArmCheck[];
}

export interface TwoPassArmDraw {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly harness: string;
  readonly field: string;
  readonly reading: TwoPassArmReading;
  readonly fieldReading: {
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
    readonly candidates: number;
  } | null;
  readonly fieldMatchesReading: boolean;
  readonly acceptance: TwoPassArmAcceptance;
  readonly counters: TwoPassArmCounters;
}

export interface TwoPassArmCounters {
  readonly modelCalls?: number;
  readonly toolCalls?: number;
  readonly readChars?: number;
  readonly draftsFiled?: number;
  readonly filtered?: number;
  readonly groundingReads?: number;
  readonly checkoutFailures?: number;
  readonly noRepository?: number;
  readonly foldedSites?: number;
  readonly foldedConcerns?: number;
  readonly foldedRemoved?: number;
  readonly discoveryCalls?: number;
  readonly discoveryFiled?: number;
  readonly discoveryCapped?: number;
  readonly passes?: number;
  readonly passDrafts?: readonly number[];
}

export interface TwoPassArmPair {
  readonly draws: number;
  readonly mean: {
    readonly comments: number;
    readonly truePositives: number;
    readonly f1: number;
    readonly coreF1: number;
  };
  readonly clearing: { readonly all: readonly string[]; readonly core: readonly string[] };
  readonly allClear: boolean;
  readonly allAccepted: boolean;
}

export interface TwoPassArmRecord {
  readonly version: string;
  readonly measuredAt: string;
  readonly section: number;
  readonly budget: number;
  readonly floors: { readonly all: number; readonly core: number };
  readonly preRegistration: { readonly section: number; readonly commit: string };
  readonly rule: string;
  readonly price: {
    readonly section: number;
    readonly merged: { readonly all: number; readonly core: number };
    readonly fiveDrawMean: { readonly all: number; readonly core: number };
  };
  readonly draws: readonly TwoPassArmDraw[];
  readonly pair: TwoPassArmPair;
  readonly decision: string;
  readonly next: { readonly verdict: string; readonly change: string };
}

export declare function acceptanceOf(input: {
  harness: unknown;
  field: unknown;
  key?: string;
}): TwoPassArmAcceptance;
export declare function drawOf(input: {
  entry: {
    readonly key: string;
    readonly run: string;
    readonly matrix: string;
    readonly harness: string;
    readonly field: string;
  };
  matrix: unknown;
  harness: unknown;
  field: unknown;
  categories: Record<string, string[]>;
}): TwoPassArmDraw;
export declare function decisionOf(draws: readonly TwoPassArmDraw[]): string;
export declare function twoPassArmRecord(input: {
  inputs: Record<string, { matrix: unknown; harness: unknown; field: unknown }>;
  categories: Record<string, string[]>;
}): TwoPassArmRecord;
export declare function assertTwoPassArm(record: TwoPassArmRecord): string;
export declare function readTwoPassArmInputs(options?: {
  corpus?: string;
  paths?: Record<string, { matrix?: string; harness?: string; field?: string }> | null;
}): {
  categories: Record<string, string[]>;
  inputs: Record<string, { matrix: unknown; harness: unknown; field: unknown }>;
};
