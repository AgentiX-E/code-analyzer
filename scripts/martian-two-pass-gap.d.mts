export declare const GAP_VERSION: string;
export declare const BUDGET: number;
export declare const PRICE: {
  readonly section: number;
  readonly draws: ReadonlyArray<{ readonly key: string; readonly matrix: string }>;
};
export declare const FRESH: ReadonlyArray<{
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
}>;
export declare const INCUMBENT: { readonly all: number; readonly core: number };
export declare const CHALLENGER: string;
export declare const VERDICTS: { readonly open: string; readonly closed: string };
export declare const CORPUS_PATH: string;
export declare const RECAP_RULE: string;

export interface GapReading {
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

export interface GapCapTax {
  readonly preCap: GapReading;
  readonly capped: GapReading;
  readonly droppedComments: number;
  readonly droppedCredits: number;
  readonly prsOverBudget: number;
  readonly extraRows: number;
  readonly f1Delta: number;
  readonly coreF1Delta: number;
}

export interface GapAgreement {
  readonly counts: Record<string, number>;
  readonly total: number;
  readonly atLeastTwo: number;
}

export interface GapCorroborated {
  readonly reading: GapReading;
  readonly sameComments: boolean;
  readonly deltaTruePositives: number;
  readonly deltaF1: number;
  readonly deltaCoreF1: number;
  readonly reorderedPrs: number;
}

export interface GapPriceRecap {
  readonly uncapped: GapReading;
  readonly recap: GapReading;
  readonly droppedComments: number;
  readonly droppedCredits: number;
  readonly prsOverBudget: number;
  readonly extraRows: number;
}

export interface GapChallengerRecut {
  readonly key: string;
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
  readonly sameComments: boolean;
  readonly deltaTruePositives: number;
  readonly deltaF1: number;
  readonly deltaCoreF1: number;
}

export interface GapChallengerGate {
  readonly bothClear: boolean;
  readonly sameComments: boolean;
  readonly notBelowAsRun: boolean;
  readonly marginOverSpreadAll: boolean;
  readonly marginOverSpreadCore: boolean;
}

export interface GapChallenger {
  readonly name: string;
  readonly budget: number;
  readonly rule: string;
  readonly recuts: readonly GapChallengerRecut[];
  readonly mean: { readonly f1: number; readonly coreF1: number };
  readonly spread: { readonly all: number; readonly core: number };
  readonly asRunSpread: { readonly all: number; readonly core: number };
  readonly margins: { readonly all: number; readonly core: number };
  readonly gate: GapChallengerGate;
  readonly verdict: string;
}

export interface TwoPassGapDraw {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly preCap: GapReading;
  readonly capped: GapReading;
  readonly capTax: {
    readonly droppedComments: number;
    readonly droppedCredits: number;
    readonly prsOverBudget: number;
    readonly extraRows: number;
    readonly f1Delta: number;
    readonly coreF1Delta: number;
  };
  readonly agreement: GapAgreement;
  readonly corroborated: {
    readonly comments: number;
    readonly truePositives: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
    readonly goldens: number;
    readonly coreTruePositives: number;
    readonly coreGoldens: number;
    readonly corePrecision: number;
    readonly coreRecall: number;
    readonly coreF1: number;
    readonly clearsFloors: boolean;
    readonly sameComments: boolean;
    readonly deltaTruePositives: number;
    readonly deltaF1: number;
    readonly deltaCoreF1: number;
    readonly reorderedPrs: number;
  };
}

export interface TwoPassGapRecord {
  readonly version: string;
  readonly measuredAt: string;
  readonly section: number;
  readonly budget: number;
  readonly floors: { readonly all: number; readonly core: number };
  readonly incumbent: { readonly all: number; readonly core: number };
  readonly price: {
    readonly section: number;
    readonly keys: readonly string[];
    readonly matrices: readonly string[];
    readonly recapRule: string;
    readonly uncapped: GapReading;
    readonly recap: GapReading;
    readonly droppedComments: number;
    readonly droppedCredits: number;
    readonly prsOverBudget: number;
    readonly extraRows: number;
  };
  readonly draws: readonly TwoPassGapDraw[];
  readonly challenger: GapChallenger;
  readonly next: { readonly verdict: string; readonly change: string };
}

export declare function gradeRows(input: {
  rowsByUrl: Map<string, ReadonlyArray<unknown>>;
  categories: Record<string, string[]>;
}): GapReading;
export declare function preCapOf(input: {
  matrix: unknown;
  categories: Record<string, string[]>;
}): GapReading;
export declare function capTaxOf(input: {
  matrix: unknown;
  categories: Record<string, string[]>;
  budget?: number;
}): GapCapTax;
export declare function agreementOf(input: { matrix: unknown }): GapAgreement;
export declare function corroboratedRecutOf(input: {
  matrix: unknown;
  categories: Record<string, string[]>;
  budget?: number;
}): GapCorroborated;
export declare function compareMerged(
  left: { row?: unknown; pass: number; position?: number },
  right: { row?: unknown; pass: number; position?: number },
): number;
export declare function priceRecapOf(input: {
  a: unknown;
  b: unknown;
  categories: Record<string, string[]>;
  budget?: number;
}): GapPriceRecap;
export declare function challengerOf(input: {
  draws: ReadonlyArray<{
    key: string;
    capped: GapReading;
    corroborated: GapCorroborated;
  }>;
}): GapChallenger;
export declare function twoPassGapRecord(input: {
  matrices: Record<string, unknown>;
  categories: Record<string, string[]>;
}): TwoPassGapRecord;
export declare function assertTwoPassGap(record: TwoPassGapRecord): string;
export declare function readTwoPassGapInputs(options?: {
  corpus?: string;
  matrices?: Record<string, string> | null;
}): {
  categories: Record<string, string[]>;
  matrices: Record<string, unknown>;
};
