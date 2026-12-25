export declare const CORROBORATED_VERSION: string;
export declare const BUDGET: number;
export declare const PRE_REGISTRATION: {
  readonly section: number;
  readonly reDispatch: number;
  readonly commit: string;
};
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
  readonly verdict: string;
  readonly recuts: {
    readonly D1: { readonly all: number; readonly core: number };
    readonly D2: { readonly all: number; readonly core: number };
  };
  readonly meanMargin: { readonly all: number; readonly core: number };
  readonly asRunSpread: { readonly all: number; readonly core: number };
};
export declare const CORPUS_PATH: string;
export declare const COUNTER_KEYS: readonly string[];

export interface CorroboratedCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly expected: unknown;
  readonly actual: unknown;
}

export interface CorroboratedAcceptance {
  readonly ok: boolean;
  readonly checks: ReadonlyArray<CorroboratedCheck>;
}

export interface CorroboratedReading {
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

export interface CorroboratedArrivalRecut {
  readonly reading: CorroboratedReading;
  readonly sameComments: boolean;
  readonly deltaTruePositives: number;
  readonly deltaF1: number;
  readonly deltaCoreF1: number;
  readonly reorderedPrs: number;
  readonly counterfactual: boolean;
  readonly note: string | null;
}

export interface CorroboratedCapTax {
  readonly preCap: {
    readonly comments: number;
    readonly truePositives: number;
    readonly f1: number;
    readonly coreF1: number;
  };
  readonly droppedComments: number;
  readonly droppedCredits: number;
  readonly prsOverBudget: number;
  readonly extraRows: number;
  readonly f1Delta: number;
  readonly coreF1Delta: number;
}

export interface CorroboratedAgreement {
  readonly counts: Record<string, number>;
  readonly total: number;
  readonly atLeastTwo: number;
}

export interface CorroboratedDraw {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly harness: string;
  readonly field: string;
  readonly reading: CorroboratedReading;
  readonly fieldReading: {
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
    readonly candidates: number;
  } | null;
  readonly fieldMatchesReading: boolean;
  readonly acceptance: CorroboratedAcceptance;
  readonly counters: Record<string, number>;
  readonly agreement: CorroboratedAgreement;
  readonly capTax: CorroboratedCapTax;
  readonly arrivalRecut: CorroboratedArrivalRecut;
}

export interface CorroboratedPair {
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

export interface CorroboratedRecord {
  readonly version: string;
  readonly measuredAt: string;
  readonly section: number;
  readonly reDispatch: number;
  readonly budget: number;
  readonly floors: { readonly all: number; readonly core: number };
  readonly preRegistration: {
    readonly section: number;
    readonly reDispatch: number;
    readonly commit: string;
  };
  readonly rule: string;
  readonly price: {
    readonly section: number;
    readonly verdict: string;
    readonly recuts: {
      readonly D1: { readonly all: number; readonly core: number };
      readonly D2: { readonly all: number; readonly core: number };
    };
    readonly meanMargin: { readonly all: number; readonly core: number };
    readonly asRunSpread: { readonly all: number; readonly core: number };
  };
  readonly draws: ReadonlyArray<CorroboratedDraw>;
  readonly pair: CorroboratedPair;
  readonly decision: string;
  readonly next: { readonly verdict: string; readonly change: string };
}

export declare function acceptanceOf(input: {
  harness: unknown;
  field: unknown;
  key?: string;
}): CorroboratedAcceptance;

export declare function arrivalRecutOf(input: {
  matrix: unknown;
  categories: Record<string, string[]>;
  budget?: number;
}): CorroboratedArrivalRecut;

export declare function drawOf(input: {
  entry: { key: string; run: string; matrix: string; harness: string; field: string };
  matrix: unknown;
  harness: unknown;
  field: unknown;
  categories: Record<string, string[]>;
}): CorroboratedDraw;

export declare function decisionOf(
  draws: ReadonlyArray<Pick<CorroboratedDraw, 'reading' | 'acceptance'>>,
): string;

export declare function twoPassCorroboratedRecord(input: {
  inputs: Record<string, { matrix: unknown; harness: unknown; field: unknown }>;
  categories: Record<string, string[]>;
}): CorroboratedRecord;

export declare function assertTwoPassCorroborated(record: unknown): string;

export declare function readTwoPassCorroboratedInputs(options?: {
  corpus?: string;
  paths?: Record<string, Record<string, string>> | null;
}): {
  categories: Record<string, string[]>;
  inputs: Record<string, { matrix: unknown; harness: unknown; field: unknown }>;
};
