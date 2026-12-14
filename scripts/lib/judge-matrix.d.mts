export const MATRIX_VERSION: string;

export interface MatrixRow {
  i: number;
  text: string;
  path: string | null;
  line: number | null;
  lane: string;
  severity: string;
  matches: number[];
  unanswered: number;
}

export interface MatrixArm {
  ranked: boolean;
  rows: MatrixRow[];
}

export interface MatrixPullRequest {
  goldens: number;
  tools: Record<string, MatrixArm>;
}

export interface JudgeMatrix {
  version: string;
  measuredAt?: string;
  judge?: { model: string; endpoint: string; prompt: string };
  prs: Record<string, MatrixPullRequest>;
}

export interface CurvePoint {
  budget: number | string;
  emitted: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f05: number;
  f1: number;
  f2: number;
}

export interface MatrixArmView {
  tool: string;
  goldens: number;
  pullRequests: { pr: string; goldens: number; ranked: boolean; rows: MatrixRow[] }[];
}

export function matchingOf(rows: MatrixRow[]): {
  truePositives: number;
  owners: Map<number, number>;
};
export function greedyCount(rows: MatrixRow[]): number;
export function pullRequestsOf(matrix: JudgeMatrix): [string, MatrixPullRequest][];
export function armOf(matrix: JudgeMatrix, tool: string): MatrixArmView | null;
export function findingsOf(
  arm: MatrixArmView,
  budget?: number,
): {
  pr: string;
  matchedGoldens: number[];
  score: number;
  path: string;
  lane: string;
  severity: string;
}[];
export function curveOf(arm: MatrixArmView, budgets: number[]): CurvePoint[];
export function ceilingOf(arm: MatrixArmView, budgets: number[]): CurvePoint[];
export function shippedOf(arm: MatrixArmView): CurvePoint;
export function laneBreakdown(arm: MatrixArmView): {
  lane: string;
  emitted: number;
  carrying: number;
}[];
export function auditMatrix(matrix: JudgeMatrix): {
  prs: number;
  tools: number;
  rows: number;
  judgedPairs: number;
  matchedPairs: number;
  unanswered: number;
};
