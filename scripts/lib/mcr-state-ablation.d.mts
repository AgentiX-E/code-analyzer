/**
 * **Declaration for `mcr-state-ablation.mjs` (R-184).**
 *
 * Decision-layer ablation on the real MCR-Bench corpus: quantifies what a single-round reader loses on the annotated
 * defect-state cards and what a state-aware session recovers. NOT an end-to-end LLM F1.
 */

/** MCR-Bench states present in the corpus, including the genuine `Reopened` transition. */
export const ABLATION_STATES: readonly ['New', 'Open', 'Resolved', 'Reopened'];

export type AblationState = 'New' | 'Open' | 'Resolved' | 'Reopened';

/** One annotated defect card in a round (MCR-Bench `state` + `previous_state`). */
export interface AblationDefect {
  readonly defectId: string;
  readonly state: AblationState;
  readonly previousState: string;
}

/** One review round carrying its annotated defects. */
export interface AblationRound {
  readonly round: number;
  readonly defects: readonly AblationDefect[];
}

/** One multi-round PR task. */
export interface AblationTask {
  readonly taskId: string;
  readonly rounds: readonly AblationRound[];
}

/** The ground truth a state-aware reader owes at the end of a task's history. */
export interface ObligationFold {
  readonly addressed: readonly string[];
  readonly resolved: readonly string[];
  readonly activeNow: readonly string[];
  /** Obligations absent from the last round — the cross-round-forgetting false negative. */
  readonly forgotten: readonly string[];
  readonly obligations: readonly string[];
  /** Defects genuinely reactivated by a Reopened card. */
  readonly reactivated: readonly string[];
  readonly totalCards: number;
}

/** Fold annotated rounds, by round number, into the end-of-history obligations. */
export function foldObligations(rounds: readonly AblationRound[]): ObligationFold;

/** The naive reader that sees only the last round's non-Resolved cards. */
export function singleRoundReported(rounds: readonly AblationRound[]): readonly string[];

/** Per-task quantification of what the single-round view loses. */
export interface TaskAblation {
  readonly taskId: string;
  readonly obligations: readonly string[];
  readonly forgotten: readonly string[];
  readonly reactivated: readonly string[];
  readonly resolvedEver: readonly string[];
  readonly singleRoundReported: readonly string[];
  readonly forgettingFN: readonly string[];
  readonly misalignmentFP: readonly string[];
  readonly sessionReport: readonly string[];
  readonly recall: number | null;
  readonly sessionRecall: number | null;
  readonly totalCards: number;
  readonly roundCount: number;
}

export function ablateTask(task: AblationTask): TaskAblation;

/** Aggregate readback; rates are null (never NaN) when the denominator is zero. */
export interface AggregateAblation {
  readonly tasks: number;
  readonly rounds: number;
  readonly cards: number;
  readonly obligations: number;
  readonly forgettingFN: number;
  readonly misalignmentFP: number;
  readonly sessionRecovered: number;
  readonly reactivated: number;
  readonly sessionReport: number;
  readonly forgettingRate: number | null;
  readonly sessionRecall: number | null;
  readonly provenance: string;
}

export function aggregateAblation(
  tasks: readonly AblationTask[],
  provenance: string,
): AggregateAblation;
