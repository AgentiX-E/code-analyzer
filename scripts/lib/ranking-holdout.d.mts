export const RANKING_HOLDOUT_VERSION: string;

export type PolicyName = 'shipped' | 'crowded' | 'agreement' | 'legacy';

export interface HoldoutPoint {
  truePositives: number;
  emitted: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface PairedCounts {
  wins: number;
  losses: number;
  ties: number;
  netTruePositives: number;
}

export interface HoldoutBudgetEvaluation {
  budget: number;
  full: Record<PolicyName, HoldoutPoint>;
  splits: Record<'first' | 'second' | 'odd' | 'even', Record<PolicyName, HoldoutPoint>>;
  pairedVsShipped: Record<'crowded' | 'agreement' | 'legacy', PairedCounts>;
  leaveOneOut: {
    folds: number;
    chosenByPolicy: Partial<Record<PolicyName, number>>;
    outOfSample: { chosen: HoldoutPoint; shipped: HoldoutPoint; deltaF1: number };
  };
}

export interface RankingHoldout {
  version: string;
  tool: string;
  budgets: number[];
  policies: Record<PolicyName, { order: string }>;
  corpus: { pullRequests: number; goldens: number };
  evaluations: HoldoutBudgetEvaluation[];
  verdict: {
    capBudget: number;
    capTied: string[];
    shippedBestCut: { budget: number; f1: number };
    bestCut: { policy: string; budget: number; f1: number };
    bestCutGainAgainstShippedBestCut: number;
    bestCutStable: boolean;
    recommendation: string;
  };
}

export function rankingHoldoutOf(
  matrix: import('./judge-matrix.mjs').JudgeMatrix,
  options?: { tool?: string; budgets?: number[]; cap?: number },
): RankingHoldout;
