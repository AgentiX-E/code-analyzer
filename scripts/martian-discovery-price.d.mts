export declare const DISCOVERY_VERSION: string;
export declare const CAP: number;
export declare const PULL_REQUESTS: number;
export declare const TABLE: readonly number[];
export declare const VERDICTS: { readonly open: string; readonly closed: string };
export declare const FRESH_VERDICTS: {
  readonly aboveMean: string;
  readonly floorClearing: string;
  readonly refused: string;
};
export declare const INCUMBENT_MEAN: { readonly all: number; readonly core: number };
export declare const FRESH: {
  readonly run: string;
  readonly matrix: string;
  readonly harness: string;
  readonly field: string;
};

export interface DiscoveryPin {
  readonly comments: number;
  readonly truePositives: number;
  readonly f1: number;
  readonly coreF1: number;
  readonly credited: number;
  readonly cutByBudget: number;
  readonly namedNotCredited: number;
  readonly neverNamed: number;
  readonly neverNamedDiffNamed: number;
  readonly pullRequestsWithAddressable: number;
  readonly maxPerPullRequest: number;
  readonly creditsAt100: number;
  readonly precisionAt100: number;
  readonly incumbentPrecision: number;
}

export declare const PINS: Readonly<Record<string, DiscoveryPin>>;

export interface DiscoveryBar {
  readonly added: number;
  readonly creditsNeeded: number;
  readonly precisionNeeded: number | null;
}

export interface DiscoveryPriced {
  readonly reading: {
    readonly comments: number;
    readonly truePositives: number;
    readonly goldens: number;
    readonly f1: number;
    readonly coreTruePositives: number;
    readonly coreGoldens: number;
    readonly coreF1: number;
  };
  readonly buckets: {
    readonly credited: number;
    readonly cutByBudget: number;
    readonly namedNotCredited: number;
    readonly neverNamed: number;
  };
  readonly addressable: {
    readonly neverNamedDiffNamed: number;
    readonly pullRequestsWithAddressable: number;
    readonly maxPerPullRequest: number;
    readonly histogram: Readonly<Record<string, number>>;
  };
  readonly incumbentPrecision: number;
  readonly bars: readonly DiscoveryBar[];
  readonly registered: {
    readonly capPerPullRequest: number;
    readonly pullRequests: number;
    readonly maxAdded: number;
    readonly creditsNeeded: number;
    readonly precisionNeeded: number | null;
  };
}

export interface DiscoveryDraw extends DiscoveryPriced {
  readonly key: string;
  readonly run: string;
  readonly matrix: string;
  readonly pin: DiscoveryPin;
}

export interface DiscoveryFresh extends DiscoveryPriced {
  readonly key: string;
  readonly run: string | null;
  readonly matrix: string | null;
  readonly harness: string | null;
  readonly field: string | null;
  readonly counters: {
    readonly discoveryCalls: number;
    readonly discoveryFiled: number;
    readonly discoveryCapped: number;
    readonly modelCalls: number;
    readonly draftsFiled: number;
  };
  readonly spendUsd: number;
  readonly judgeUnanswered: number;
  readonly verdict: string;
}

export interface DiscoveryRecord {
  readonly version: string;
  readonly measuredAt: string;
  readonly budget: number;
  readonly cap: {
    readonly perPullRequest: number;
    readonly pullRequests: number;
    readonly maxAdded: number;
  };
  readonly table: readonly number[];
  readonly rule: string;
  readonly draws: readonly DiscoveryDraw[];
  readonly decision: string;
  readonly summary: string;
  readonly fresh: DiscoveryFresh | null;
}

export declare function barAt(input: {
  truePositives: number;
  emitted: number;
  added: number;
  goldens?: number;
  target?: number;
}): DiscoveryBar;
export declare function discoveryAt(input: {
  matrix: unknown;
  notes: Map<string, readonly string[]>;
  names: Map<string, Set<string>>;
  frequency: Map<string, number>;
  categories: Record<string, readonly string[]>;
  cap?: number;
  table?: readonly number[];
}): DiscoveryPriced;
export declare function decisionOf(
  draws: readonly Pick<DiscoveryDraw, 'registered' | 'incumbentPrecision'>[],
): string;
export declare function freshVerdictOf(reading: {
  readonly f1: number;
  readonly coreF1: number;
}): string;
export declare function discoveryRecord(input: {
  matrices: Record<string, unknown>;
  notes: Map<string, readonly string[]>;
  names: Map<string, Set<string>>;
  categories: Record<string, readonly string[]>;
  fresh?: DiscoveryFresh | null;
}): DiscoveryRecord;
export declare function freshOf(input: {
  matrix: unknown;
  harness: unknown;
  field: unknown;
  names: Map<string, Set<string>>;
  notes: Map<string, readonly string[]>;
  categories: Record<string, readonly string[]>;
  run?: string;
  matrixPath?: string;
  harnessPath?: string;
  fieldPath?: string;
}): DiscoveryFresh;
export declare function assertDiscoveryPrice(record: DiscoveryRecord): boolean;
