export const MATRIX_VERSION: string;

/**
 * **The evidence behind a candidate's position, recorded beside its verdicts.**
 *
 * `null` on both numeric fields is "this arm does not score itself", which is every arm but ours - and a reader that
 * treated it as a zero would be inventing a measurement rather than reporting an absent one.
 */
export interface MatrixEvidence {
  grounded: boolean;
  proposesChange: boolean;
  quotesDiff: boolean;
  namesSymbol: boolean;
  hedged: boolean;
  agreement: number;
}

export interface MatrixRow {
  i: number;
  text: string;
  path: string | null;
  line: number | null;
  lane: string;
  severity: string;
  /** The rank the arm's own build gave `severity`, so a re-order needs no table of which severity outranks which. */
  severityRank?: number | null;
  /** The actionability score that build ranked by, absent on an arm that does not score. */
  score?: number | null;
  evidence?: MatrixEvidence | null;
  /** Whether the cap kept this candidate; an older record has every row emitted. */
  emitted?: boolean;
  /** The engine's input position for tie-breaks, absent on a record that predates the field. */
  arrival?: number | null;
  /** How crowded the path was when the breadth policy ranked this row. */
  pathCrowding?: number | null;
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

/**
 * One candidate as a matrix row, whatever shape it arrives in. **The only place the shape is decided** - five copies of
 * this map existed and the one that read our own candidates file dropped the fields this round added.
 */
export function candidateRowOf(candidate: unknown): Omit<MatrixRow, 'i' | 'matches' | 'unanswered'>;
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
/**
 * **A recorded matrix in a different order**, which is what makes a ranker a `$0` question: the verdicts are the paid
 * answers and the order is the only thing a ranking decides. `compare` receives each row with its arrival index, so a
 * comparator can break a tie the way the arm's own build would, and the arrival index is the index rather than `row.i`
 * because a record that was already re-ordered would otherwise tie-break on a number that moved.
 */
export function orderedBy(
  arm: MatrixArmView,
  compare: (left: MatrixRow, leftAt: number, right: MatrixRow, rightAt: number) => number,
): MatrixArmView;

/**
 * Severity rank descending, then score descending, then arrival - the comparison that re-orders a matrix the way the
 * engine's current ranker would. **No domain table lives here**: both keys were assigned by the arm's build.
 */
/**
 * The ranking the engine shipped before R-259: the additive score first, then agreement, then severity, then arrival.
 * Re-derived from the same rows so that a change of policy is a comparison over one purchase.
 */
export function byLegacyRankKey(
  left: MatrixRow,
  leftAt: number,
  right: MatrixRow,
  rightAt: number,
): number;
export function byRecordedRankKey(
  left: MatrixRow,
  leftAt: number,
  right: MatrixRow,
  rightAt: number,
): number;
/**
 * The same rows under the breadth policy: severity rank descending, then path crowding ascending, then score descending,
 * then arrival. A count is not a pairwise comparison, so this takes the whole arm and returns it re-ordered; an arm
 * that records no rank keys is returned unchanged.
 */
export function byCrowdedRankKey(arm: MatrixArmView): MatrixArmView;
/**
 * The corroboration policy re-cut from a pool: severity rank descending, agreement descending, path crowding ascending
 * recomputed over the agreement order, score descending, arrival. An arm without the keys is returned unchanged.
 */
export function byAgreementRankKey(arm: MatrixArmView): MatrixArmView;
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
