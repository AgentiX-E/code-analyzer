/**
 * The cache-aligned-contract verdict: the pure function that applies the table §302 registered before the run, so a
 * test can check the bands and refusals without an artifact or a model call.
 */
export declare const CACHE_PREFIX_VERDICT_VERSION: string;

export declare const CACHE_PREFIX_VERDICT_TABLE: {
  readonly acceptF1: number;
  readonly rejectF1: number;
  readonly baselineF1: number;
  readonly baselineCandidates: number;
  readonly baselineTruePositives: number;
  readonly baselineCacheHitTokens: number;
  readonly baselineCostUsd: number;
  readonly baselineCalls: number;
  readonly acceptCacheHitTokens: number;
  readonly rejectCacheHitTokens: number;
};

export declare function cachePrefixVerdictOf(input: {
  baselineRecord: any;
  armRecord: any;
  harnessRecord: any;
}): any;
