export declare const DRAWS: readonly {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
}[];

export declare const CORPUS_PATH: string;
export declare const POSITIVE_PATH: string;
export declare const CHANGED_PATH: string;
export declare const READING_VERSION: string;
export declare const BUDGET: number;
export declare const CAPS: readonly number[];
export declare const PRIMARY_CAP: number;
export declare const THRESHOLD: number;
export declare const DECISIONS: { readonly closed: string; readonly open: string };

export interface ReadSidePin {
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreF1: number;
  readonly credited: number;
  readonly creditedDiffNamed: number;
  readonly missed: number;
  readonly missedDiffNamed: number;
  readonly wrongDiffNamed: number;
  readonly wrongDenominator: number;
  readonly wrongUncontrolled: number;
  readonly cutByBudget: number;
  readonly namedNotCredited: number;
  readonly neverNamed: number;
}

export declare const PINS: Readonly<Record<string, ReadSidePin>>;

export interface ReadSideCensus {
  readonly credited: number;
  readonly creditedDiffNamed: number;
  readonly missed: number;
  readonly missedDiffNamed: number;
  readonly wrongDiffNamed: number;
  readonly wrongDenominator: number;
  readonly wrongUncontrolled: number;
  readonly cutByBudget: number;
  readonly namedNotCredited: number;
  readonly neverNamed: number;
  readonly creditedRate: number;
  readonly missedRate: number;
  readonly wrongRate: number;
}

export interface ReadSideSweepRow {
  readonly cap: number;
  readonly creditedDiffNamed: number;
  readonly creditedRate: number;
  readonly missedDiffNamed: number;
  readonly missedRate: number;
  readonly wrongDiffNamed: number;
  readonly wrongDenominator: number;
  readonly wrongRate: number;
}

export interface ReadSidePrize {
  readonly replacement: number;
  readonly additive: number;
}

export interface ReadSideDraw {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly reading: {
    readonly comments: number;
    readonly truePositives: number;
    readonly goldens: number;
    readonly f1: number;
    readonly coreTruePositives: number;
    readonly coreGoldens: number;
    readonly coreF1: number;
    readonly clearsFloors: boolean;
  };
  readonly credited: { readonly n: number; readonly diffNamed: number; readonly rate: number };
  readonly missed: { readonly n: number; readonly diffNamed: number; readonly rate: number };
  readonly wrongPullRequest: {
    readonly diffNamed: number;
    readonly denominator: number;
    readonly uncontrolled: number;
    readonly rate: number;
  };
  readonly buckets: {
    readonly cutByBudget: number;
    readonly namedNotCredited: number;
    readonly neverNamed: number;
  };
  readonly sweep: readonly ReadSideSweepRow[];
  readonly prize: { readonly all: ReadSidePrize; readonly core: ReadSidePrize };
}

export interface ReadSideRecord {
  readonly version: string;
  readonly measuredAt: string;
  readonly budget: number;
  readonly caps: {
    readonly sweep: readonly number[];
    readonly primary: number;
    readonly threshold: number;
  };
  readonly source: {
    readonly corpus: string;
    readonly positive: string;
    readonly changed: string;
    readonly draws: readonly {
      readonly key: string;
      readonly run: string;
      readonly matrix: string;
    }[];
  };
  readonly draws: readonly ReadSideDraw[];
  readonly decision: string;
  readonly rule: string;
  readonly summary: string;
}

export interface ReadSideInputs {
  readonly corpus?: string;
  readonly positive?: string;
  readonly changed?: string;
  readonly matrices?: Record<string, string> | null;
}

export declare function decisionOf(draws: readonly ReadSideDraw[], threshold?: number): string;
export declare function repositoryOf(url: string): string;
export declare function frequencyOf(notes: Map<string, readonly string[]>): Map<string, number>;
export declare function siblingByPullRequest(urls: readonly string[]): Map<string, string>;
export declare function readSideAt(input: {
  matrix: unknown;
  notes: Map<string, readonly string[]>;
  names: Map<string, Set<string>>;
  frequency: Map<string, number>;
  cap?: number;
}): ReadSideCensus;
export declare function readSideRecord(input: {
  matrices: Record<string, unknown>;
  notes: Map<string, readonly string[]>;
  names: Map<string, Set<string>>;
  categories: Record<string, readonly string[]>;
}): ReadSideRecord;
export declare function assertReadSide(record: ReadSideRecord): string;
export declare function readReadSideInputs(input?: ReadSideInputs): {
  notes: Map<string, readonly string[]>;
  names: Map<string, Set<string>>;
  categories: Record<string, readonly string[]>;
  matrices: Record<string, unknown>;
};
