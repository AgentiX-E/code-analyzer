import type { ApplyPolicy, SweepPoint, SweepPull } from './aacr-policy-sweep.d.mts';

/** A finding as this module reads it: the verdict it earned and where it stood at its site. */
export interface FoldFinding {
  readonly pr?: string;
  readonly path?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly category?: string;
  readonly severity?: string;
  readonly score?: number;
  readonly text?: string;
  readonly features?: {
    readonly grounded?: boolean;
    readonly quotesDiff?: boolean;
    readonly namesSymbol?: boolean;
    readonly proposesChange?: boolean;
    readonly hedged?: boolean;
    readonly agreement?: number | null;
  };
  readonly sameSiteRank?: number;
  readonly matchedGoldens?: readonly number[];
  /** The finding's position in the run's own ranked list, so a fold can spend its budget in the order a reader saw. */
  readonly rankIndex?: number;
}

export interface FoldPull {
  readonly pr: string;
  readonly goldens: number;
  readonly findings: readonly FoldFinding[];
}

/** The three terms of a recall deficit, each with a different fix and a different price. */
export interface RecallDecomposition {
  readonly goldens: number;
  readonly pool: { readonly emitted: number; readonly truePositives: number } & SweepPoint;
  readonly posted: { readonly emitted: number; readonly truePositives: number } & SweepPoint;
  readonly inPool: { readonly truePositives: number };
  readonly absent: { readonly truePositives: number };
  /** Shares of the golden count, which is the denominator all three terms are fixes for. */
  readonly share: { readonly posted: number; readonly inPool: number; readonly absent: number };
  /** Posted over the pool's own ceiling: 1.0 means only supply can move this pool. */
  readonly saturation: number;
}

export interface FrontierRow extends SweepPoint {
  readonly k: number;
}

export interface OraclePoint extends SweepPoint {
  readonly budget: number;
  readonly needed: number;
  readonly fullBudget: number;
  readonly ifFullBudget: SweepPoint;
}

export interface FoldPoint extends SweepPoint {
  readonly budget: number;
  readonly absorbed: number;
}

export interface LearnedSelectorResult {
  readonly budget: number;
  readonly iterations: number;
  readonly weights: readonly number[];
  readonly halves: Record<
    'calibration' | 'holdout',
    { readonly learned: SweepPoint; readonly baseline: SweepPoint; readonly delta: number }
  >;
}

export declare function poolCeiling(pulls: readonly FoldPull[]): SweepPoint;
export declare function decompose(input: {
  pulls: readonly FoldPull[];
  applyPolicy: ApplyPolicy;
  steps: readonly Record<string, unknown>[];
}): RecallDecomposition;
export declare function budgetFrontier(input: {
  pulls: readonly FoldPull[];
  kMax?: number;
}): FrontierRow[];
export declare function oracleAtBudget(input: {
  pulls: readonly FoldPull[];
  budget: number;
}): OraclePoint;
export declare function foldBound(input: {
  pulls: readonly FoldPull[];
  budget?: number;
}): FoldPoint;
export declare function isoPrecisionRecall(input: {
  rows: readonly FrontierRow[];
  precision: number;
}): FrontierRow | null;
export declare function dominance(input: {
  points: readonly ({ readonly name: string } & SweepPoint)[];
  /** Only the three ratios are read: a target is a published point, and its counts belong to another pool. */
  target: Pick<SweepPoint, 'precision' | 'recall' | 'f1'>;
}): {
  readonly name: string;
  readonly dominates: boolean;
  readonly precisionDelta: number;
  readonly recallDelta: number;
  readonly f1Delta: number;
}[];
export declare function featureVector(finding: FoldFinding): number[];
export declare function learnedSelector(input: {
  pulls: readonly FoldPull[];
  budget?: number;
  iterations?: number;
  step?: number;
}): LearnedSelectorResult;
export declare function decomposition(input: {
  pulls: readonly FoldPull[];
  applyPolicy: ApplyPolicy;
  steps: readonly Record<string, unknown>[];
  budget?: number;
  kMax?: number;
}): {
  readonly pulls: number;
  readonly decomposition: RecallDecomposition;
  readonly ceiling: SweepPoint;
  readonly frontier: FrontierRow[];
  readonly oracle: OraclePoint;
  readonly fold: FoldPoint;
  readonly atSameBudget: FrontierRow | null;
  readonly selector: LearnedSelectorResult;
};

export type { SweepPull };
