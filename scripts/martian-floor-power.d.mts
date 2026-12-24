// @code-analyzer — the declaration for `scripts/martian-floor-power.mjs`

export declare const DRAWS: readonly {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
}[];
export declare const CORPUS_PATH: string;
export declare const READING_VERSION: string;
export declare const PROFILES: readonly number[];
export declare const BOOTSTRAP_RESAMPLES: number;
export declare const BOOTSTRAP_SEED: number;
export declare const Z_95: number;

export interface PowerCell {
  readonly comments: number;
  readonly truePositives: number;
  readonly goldens: number;
  readonly coreTruePositives: number;
  readonly coreGoldens: number;
}

export interface BootstrapSummary {
  readonly low: number;
  readonly high: number;
  readonly sd: number;
}

export interface BootstrapResult {
  readonly resamples: number;
  readonly seed: number;
  readonly all: BootstrapSummary;
  readonly core: BootstrapSummary;
}

export interface PowerDraw {
  readonly draw: string;
  readonly comments: number;
  readonly truePositives: number;
  readonly goldens: number;
  readonly f1: number;
  readonly coreTruePositives: number;
  readonly coreF1: number;
  readonly clearsFloors: boolean;
  readonly bootstrap: { readonly all: BootstrapSummary; readonly core: BootstrapSummary };
}

export interface RuleTable {
  readonly majority: {
    readonly needed: { readonly '0.80': number | null; readonly '0.90': number | null };
    readonly table: readonly {
      readonly n: number;
      readonly majority: { readonly k: number; readonly probability: number };
      readonly any: { readonly probability: number };
    }[];
  };
  readonly any: {
    readonly needed: { readonly '0.80': number | null; readonly '0.90': number | null };
    readonly table: readonly {
      readonly n: number;
      readonly majority: { readonly k: number; readonly probability: number };
      readonly any: { readonly probability: number };
    }[];
  };
}

export interface PowerProfile {
  readonly budget: number;
  readonly draws: readonly PowerDraw[];
  readonly mean: { readonly all: number; readonly core: number };
  readonly sd: { readonly all: number; readonly core: number };
  readonly range: { readonly all: number; readonly core: number };
  readonly clears: number;
  readonly probability: number;
  readonly rules: RuleTable;
  readonly lift: {
    readonly uniformToClearAll: number;
    readonly forNinetyFivePercent: {
      readonly z: number;
      readonly all: number;
      readonly core: number;
    };
  };
}

export interface PowerSweepRow {
  readonly budget: number;
  readonly clears: number;
  readonly readings: readonly {
    readonly draw: string;
    readonly comments: number;
    readonly truePositives: number;
    readonly goldens: number;
    readonly f1: number;
    readonly coreF1: number;
    readonly clearsFloors: boolean;
  }[];
}

export interface FloorPowerRecord {
  readonly version: string;
  readonly comment: string;
  readonly source: {
    readonly runs: Record<string, string>;
    readonly matrices: Record<string, string>;
    readonly corpus: string;
    readonly pullRequests: number;
  };
  readonly floors: { readonly all: number; readonly core: number };
  readonly budgets: readonly number[];
  readonly sweep: readonly PowerSweepRow[];
  readonly profiles: Record<string, PowerProfile>;
  readonly summary: string;
}

export declare function cellsOf(
  matrix: unknown,
  categories: Record<string, string[]>,
  budget: number | null,
): PowerCell[];
export declare function bootstrapOf(
  cells: readonly PowerCell[],
  options?: { readonly resamples?: number; readonly seed?: number },
): BootstrapResult;
export declare function atLeastKOfN(n: number, k: number, p: number): number;
export declare function rulesOf(clears: number, draws: number): RuleTable;
export declare function liftOf(input: {
  readonly draws: readonly { readonly f1: number; readonly coreF1: number }[];
  readonly mean: { readonly all: number; readonly core: number };
  readonly sd: { readonly all: number; readonly core: number };
}): PowerProfile['lift'];
export declare function powerProfile(input: {
  readonly matrices: Record<string, unknown>;
  readonly categories: Record<string, string[]>;
  readonly budget: number;
  readonly seed?: number;
}): PowerProfile;
export declare function floorPowerRecord(input: {
  readonly matrices: Record<string, unknown>;
  readonly categories: Record<string, string[]>;
}): FloorPowerRecord;
export declare function readFloorPowerInputs(options?: {
  readonly root?: string;
  readonly corpus?: string;
}): {
  matrices: Record<string, unknown>;
  categories: Record<string, string[]>;
};
export declare function assertFloorPower(record: FloorPowerRecord): string;
