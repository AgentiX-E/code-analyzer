export declare const REWRITE_VERSION: string;
export declare const NEAR_WORDED: number;
export declare const NEAR_SWEEP: readonly number[];
export declare const ADDITIONS: readonly number[];
export declare const VERDICTS: {
  readonly rewriteOpen: string;
  readonly rewriteClosed: string;
  readonly coverageOpen: string;
  readonly coverageClosed: string;
};
export declare const BOTH_CLOSED: string;

export interface RewritePin {
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreF1: number;
  readonly credited: number;
  readonly cutByBudget: number;
  readonly namedNotCredited: number;
  readonly neverNamed: number;
  readonly reach: number;
  readonly nearWorded: number;
  readonly namedByCreditedComments: number;
  readonly namedByLaterRows: number;
  readonly distinctFalsePositives: number;
  readonly wrongReach: number;
  readonly wrongDenominator: number;
  readonly wrongUncontrolled: number;
  readonly creditedReach: number;
  readonly creditedNearWorded: number;
  readonly creditsAll: number;
  readonly creditsCore: number;
  readonly neverNamedDiffNamed: number;
  readonly diffNames: number;
  readonly namedBySlice: number;
  readonly uncoveredDiffNames: number;
  readonly blindCreditsNeeded: number;
}

export declare const PINS: Readonly<Record<string, RewritePin>>;

export interface RewriteDraw {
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
  readonly buckets: {
    readonly credited: number;
    readonly cutByBudget: number;
    readonly namedNotCredited: number;
    readonly neverNamed: number;
  };
  readonly rewrite: {
    readonly named: number;
    readonly reach: number;
    readonly reachShare: number;
    readonly namedByCreditedComments: number;
    readonly namedByLaterRows: number;
    readonly distinctFalsePositives: number;
    readonly nearWorded: number;
    readonly nearWordedShare: number;
    readonly maxSymbolCoverage: number;
    readonly medianSymbolCoverage: number;
    readonly maxIdentifierOverlap: number;
    readonly medianIdentifierOverlap: number;
    readonly wrongPullRequest: {
      readonly reach: number;
      readonly denominator: number;
      readonly uncontrolled: number;
      readonly rate: number;
    };
    readonly creditedBaseRate: {
      readonly credited: number;
      readonly reach: number;
      readonly reachRate: number;
      readonly nearWorded: number;
      readonly nearWordedShare: number;
    };
    readonly creditsNeeded: { readonly all: number; readonly core: number };
    readonly conversionNeeded: { readonly all: number; readonly core: number };
  };
  readonly coverage: {
    readonly neverNamed: number;
    readonly diffNamed: number;
    readonly diffNamedShare: number;
    readonly diffNames: number;
    readonly namedBySlice: number;
    readonly uncoveredDiffNames: number;
    readonly blindCreditsNeeded: number;
    readonly additions: readonly { readonly added: number; readonly creditsNeeded: number }[];
    readonly maxAdditionsPayable: number | null;
  };
}

export interface RewriteValue {
  readonly comments: number;
  readonly truePositives: number;
  readonly buckets: RewriteDraw['buckets'];
  readonly rewrite: Omit<RewriteDraw['rewrite'], 'creditsNeeded' | 'conversionNeeded'> & {
    readonly creditsNeeded: { readonly all: number };
  };
  readonly coverage: RewriteDraw['coverage'];
}

export interface RewriteRecord {
  readonly version: string;
  readonly measuredAt: string;
  readonly budget: number;
  readonly thresholds: { readonly nearWorded: number; readonly sweep: readonly number[] };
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
  readonly draws: readonly RewriteDraw[];
  readonly thresholdSweep: readonly {
    readonly nearWorded: number;
    readonly rewrite: string;
  }[];
  readonly decision: {
    readonly rewrite: string;
    readonly coverage: string;
    readonly overall: string;
  };
  readonly rule: string;
  readonly summary: string;
}

export declare function medianOf(values: readonly number[]): number;
export declare function identifierOverlapOf(
  left: readonly string[],
  right: readonly string[],
): number;
export declare function rewriteAt(input: {
  matrix: unknown;
  notes: Map<string, readonly string[]>;
  names: Map<string, Set<string>>;
  frequency: Map<string, number>;
  siblings: Map<string, string>;
  nearWorded?: number;
  additions?: readonly number[];
}): RewriteValue;
export declare function decisionOf(
  draws: readonly Pick<RewriteDraw, 'rewrite' | 'coverage'>[],
  nearWorded?: number,
): { readonly rewrite: string; readonly coverage: string; readonly overall: string };
export declare function rewriteRecord(input: {
  matrices: Record<string, unknown>;
  notes: Map<string, readonly string[]>;
  names: Map<string, Set<string>>;
  categories: Record<string, readonly string[]>;
}): RewriteRecord;
export declare function assertRewritePrice(record: RewriteRecord): string;
