export declare const TWO_PASS_VERSION: string;
export declare const BUDGET: number;
export declare const PAIR: readonly string[];
export declare const VERDICTS: { readonly open: string; readonly closed: string };
export declare const DRAWS: ReadonlyArray<{
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
}>;
export declare const CORPUS_PATH: string;

export interface TwoPassReading {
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

export interface TwoPassPart {
  readonly files: number;
  readonly credits: number;
  readonly coreCredits: number;
  readonly creditRate: number;
  readonly coreCreditRate: number;
}

export interface TwoPassMerged extends TwoPassReading {
  readonly partition: {
    readonly both: TwoPassPart;
    readonly aOnly: TwoPassPart;
    readonly bOnly: TwoPassPart;
  };
}

export interface TwoPassVariance {
  readonly draws: number;
  readonly all: {
    readonly mean: number;
    readonly sd: number;
    readonly min: number;
    readonly max: number;
    readonly range: number;
    readonly clearing: number;
  };
  readonly core: TwoPassVariance['all'];
}

export interface TwoPassRecord {
  readonly version: string;
  readonly measuredAt: string;
  readonly budget: number;
  readonly merge: string;
  readonly floors: { readonly all: number; readonly core: number };
  readonly rule: string;
  readonly draws: ReadonlyArray<{
    readonly key: string;
    readonly run: string;
    readonly matrix: string;
    readonly reading: TwoPassReading;
  }>;
  readonly variance: TwoPassVariance;
  readonly pair: {
    readonly keys: readonly string[];
    readonly single: ReadonlyArray<{ readonly key: string; readonly reading: TwoPassReading }>;
    readonly merged: TwoPassMerged;
    readonly singlePresenceCreditRate: number;
    readonly decision: string;
  };
  readonly cost: {
    readonly single: { readonly halfPrice: number; readonly fullPrice: number };
    readonly twoPass: { readonly low: number; readonly high: number };
    readonly paid: { readonly low: number; readonly high: number; readonly ceiling: number };
    readonly note: string;
  };
  readonly decision: string;
  readonly next: {
    readonly device: string;
    readonly drawsRequired: number;
    readonly changeWhenFresh: string;
  };
}

export declare function selectedRows(matrix: unknown, url: string, budget?: number): any[];
export declare function mergePair(input: {
  a: unknown;
  b: unknown;
  categories: Record<string, readonly string[]>;
  budget?: number;
}): TwoPassMerged;
export declare function singlePresenceRate(partition: TwoPassMerged['partition']): number;
export declare function decisionOf(merged: TwoPassMerged | undefined): string;
export declare function varianceOf(
  readings: ReadonlyArray<{
    readonly f1: number;
    readonly coreF1: number;
    readonly clearsFloors: boolean;
  }>,
): TwoPassVariance;
export declare function costEnvelope(): TwoPassRecord['cost'];
export declare function twoPassRecord(input: {
  matrices: Record<string, unknown>;
  categories: Record<string, readonly string[]>;
}): TwoPassRecord;
export declare function assertTwoPassPrice(record: TwoPassRecord): string;
export declare function readTwoPassInputs(input?: {
  corpus?: string;
  matrices?: Record<string, string> | null;
}): { categories: Record<string, readonly string[]>; matrices: Record<string, unknown> };
