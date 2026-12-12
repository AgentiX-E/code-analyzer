/**
 * **The corpus-exhaustion reading's declarations**: what is left of the corpus once every artifact is unioned, and how
 * much of a held-out dispatch's emission the pool already holds.
 */

export declare const CORPUS_PATH: string;
export declare const POOL_PATH: string;
export declare const HELD_OUT_PATHS: readonly string[];
export declare const EXHAUSTION_VERSION: string;

export interface EmissionOverlap {
  readonly pullsCompared: number;
  readonly pullsOnlyInHeldOut: number;
  /** `null` when no pull request is shared, because a mean over an empty set is not a figure. */
  readonly meanPositionJaccard: number | null;
  readonly meanTextOverlap: number | null;
  readonly identicalPulls: number;
  readonly perPull: readonly {
    readonly pr: string;
    readonly poolPositions: number;
    readonly heldOutPositions: number;
    readonly jaccard: number;
    readonly textOverlap: number;
  }[];
}

export interface DispatchReading {
  readonly path: string;
  readonly runId: string;
  readonly slice: { readonly skip: number; readonly requested: number } | null;
  readonly rows: number;
  readonly inCorpus: number;
  readonly withinPool: number;
  readonly newToPool: number;
  readonly emission: EmissionOverlap;
}

export interface ExhaustionReading {
  readonly version: string;
  readonly corpusIndex: {
    readonly path: string;
    readonly rows: number;
    readonly source: string;
    readonly sourceSha256: string;
  };
  readonly pool: {
    readonly path: string;
    readonly rows: number;
    readonly inCorpus: number;
    readonly missing: readonly string[];
  };
  readonly dispatches: readonly DispatchReading[];
  readonly union: {
    readonly rows: number;
    /** **The number that decides whether another row can be bought**: corpus rows no artifact has read. */
    readonly unreadRows: number;
    readonly unread: readonly string[];
    readonly outsideCorpus: readonly string[];
  };
  readonly consequence: {
    readonly rowLevelHeldOutAvailable: boolean;
    readonly statement: string;
    readonly emissionStrength: string | null;
  };
}

export declare function corpusExhaustion(inputs?: {
  readonly corpus?: string;
  readonly pool?: string;
  readonly heldOut?: readonly string[];
}): ExhaustionReading;

export declare function assertCorpusExhaustion(reading: ExhaustionReading): string;
