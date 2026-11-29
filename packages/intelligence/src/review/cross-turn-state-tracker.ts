// @code-analyzer/intelligence — Cross-turn defect state tracker (R-181)
//
// **Why this exists.** MCR-Bench (arXiv:2608.27442, ISSTA 2026) measured 2,269 real multi-round review tasks and
// found that the dominant errors are not diff-reading errors but *state* errors: state-time misalignment causes
// 32.5% of false positives (a fixed defect is reported again), and cross-round defect forgetting causes 25.1% of
// false negatives (a still-open defect is lost). A single round's diff cannot answer "is this new, open, or resolved?"
// - only the defect's state across rounds can. This module is the decision layer that answers it.
//
// **The state model, taken verbatim from MCR-Bench's defect cards.** `state` is the defect's status in the current
// round: `New` (first seen), `Open` (seen before, still unresolved), `Resolved` (seen before, now fixed).
// `previousState` is its status in the prior round: `NotPresent`, `New` or `Open`. The legal transitions are
// NotPresent -> New -> Open -> Resolved; anything that skips or reverses them is recorded as an anomaly rather than
// silently accepted, so a corpus can be audited rather than trusted.
//
// **What it decides, and what it does not.** `plan` classifies each card of one round into `introduced`,
// `carry-forward` or `suppress`; `checkContinuity` compares two rounds and names the prior-open defects that were
// continued, closed, or forgotten. It is pure: no model, no diff, no store, no benchmark number. Keeping it as a
// decision seam makes both failure mechanisms testable on real MCR-Bench data without a Runner dispatch, and leaves
// the single-round review pipeline untouched until a multi-round session exists to feed it. This is exactly the
// discipline of `IncrementalIndexCoordinator`: build the honest, fully tested decision layer first, wire it when the
// caller that can supply its inputs exists.

/**
 * A defect's status in the current review round (MCR-Bench `state`).
 *
 * `Reopened` is a first-class state in the corpus: py.jsonl contains 7 rows with `state: Reopened` and
 * `previous_state: Resolved` (e.g. `fastapi__fastapi-13526` round 3). It means the defect was fixed and then genuinely
 * came back — a regression the reviewer must report again, not a re-report mistake to suppress.
 */
export type DefectState = 'New' | 'Open' | 'Resolved' | 'Reopened';

/** A defect's status in the prior round (MCR-Bench `previous_state`). */
export type PriorDefectState = 'NotPresent' | DefectState;

/** Where a defect was located, kept opaque as text so any language's line notation survives. */
export interface DefectLocation {
  readonly file: string;
  readonly lines: string;
}

/** One annotated defect card, mirroring the fields MCR-Bench ships in `ground_truth.defects`. */
export interface DefectCard {
  readonly defectId: string;
  readonly state: DefectState;
  readonly previousState: PriorDefectState;
  readonly location: DefectLocation;
  readonly severity?: string;
  readonly taxonomy?: string;
}

/** What a caller should do with a defect in the current round. */
export type CrossTurnAction = 'introduced' | 'carry-forward' | 'suppress';

/** A classified defect, with the original card retained so a decision stays re-openable. */
export interface CrossTurnDecision {
  readonly defectId: string;
  readonly action: CrossTurnAction;
  readonly reason: string;
  readonly card: DefectCard;
}

/** The classification of one round, with anomalies named instead of hidden. */
export interface CrossTurnReport {
  readonly round: number;
  readonly introduced: readonly CrossTurnDecision[];
  readonly carryForward: readonly CrossTurnDecision[];
  readonly suppress: readonly CrossTurnDecision[];
  readonly anomalies: readonly string[];
  readonly totalCards: number;
}

/** How a set of prior-open defects fared in the next round. */
export interface ContinuityReport {
  readonly continued: readonly string[];
  readonly closed: readonly string[];
  readonly forgotten: readonly string[];
  readonly totalPriorOpen: number;
}

/**
 * Name a transition that cannot occur in the MCR-Bench state machine, or null if it is legal.
 *
 * Two classes are illegal: a state that implies a history the card denies (`Open`/`Resolved` with `NotPresent`),
 * and a state that reverses one that had begun (`New` after `Open`/`Resolved`). A `New` after `New` is legal — the
 * annotation restates first-seen across two cards — and so is every forward step.
 */
function transitionAnomaly(card: DefectCard): string | null {
  if (card.state === 'Resolved' && card.previousState === 'NotPresent') {
    return `${card.defectId}: resolved without a prior state`;
  }
  if (card.state === 'Open' && card.previousState === 'NotPresent') {
    return `${card.defectId}: open without a prior state`;
  }
  if (card.state === 'New' && card.previousState === 'Resolved') {
    return `${card.defectId}: reopened after resolution`;
  }
  if (card.state === 'New' && card.previousState === 'Open') {
    return `${card.defectId}: marked New though previously Open`;
  }
  return null;
}

export class CrossTurnStateTracker {
  /**
   * Classify every card of a round.
   *
   * `suppress` is the guard against state-time misalignment: a `Resolved` defect must not reach a reader again.
   * `carry-forward` is the guard against forgetting: an `Open` defect is still owed an answer. `introduced` is a
   * genuinely new finding. A card is never mutated; the same object is returned on its decision so a caller can
   * re-open the location without a second lookup.
   */
  plan(round: number, cards: readonly DefectCard[]): CrossTurnReport {
    const introduced: CrossTurnDecision[] = [];
    const carryForward: CrossTurnDecision[] = [];
    const suppress: CrossTurnDecision[] = [];
    const anomalies: string[] = [];

    for (const card of cards) {
      const anomaly = transitionAnomaly(card);
      if (anomaly !== null) anomalies.push(anomaly);

      if (card.state === 'Resolved') {
        suppress.push({
          defectId: card.defectId,
          action: 'suppress',
          reason: `resolved in round ${String(round)}; do not re-report (state-time misalignment)`,
          card,
        });
      } else if (card.state === 'Open' || card.state === 'Reopened') {
        // A `Reopened` card is a regression: it was resolved, then came back. It is owed an answer again, so it is
        // carried forward exactly like an open defect — never suppressed as a stale re-report.
        carryForward.push({
          defectId: card.defectId,
          action: 'carry-forward',
          reason:
            card.state === 'Reopened'
              ? `reopened after ${card.previousState}; carry forward (regression is a live obligation)`
              : `still open since ${card.previousState}; carry forward (cross-round memory)`,
          card,
        });
      } else {
        introduced.push({
          defectId: card.defectId,
          action: 'introduced',
          reason: `first seen in round ${String(round)} (previous ${card.previousState})`,
          card,
        });
      }
    }

    return {
      round,
      introduced,
      carryForward,
      suppress,
      anomalies,
      totalCards: cards.length,
    };
  }

  /**
   * Compare two rounds and report what became of the defects that were open before.
   *
   * Only `Open` cards count as prior obligations. A prior-open defect that is absent from the current round is
   * `forgotten` — the exact shape of the 25.1% false negatives MCR-Bench attributes to lost cross-round memory. A
   * prior-open card re-marked `New` is treated as `continued`: the model is still tracking it, even if it mislabelled
   * the state. A resolved-then-gone defect is not forgetting, so resolved cards never enter this accounting.
   */
  checkContinuity(prior: readonly DefectCard[], current: readonly DefectCard[]): ContinuityReport {
    const currentById = new Map<string, DefectCard>();
    for (const card of current) currentById.set(card.defectId, card);

    const continued: string[] = [];
    const closed: string[] = [];
    const forgotten: string[] = [];

    for (const card of prior) {
      if (card.state !== 'Open') continue;
      const next = currentById.get(card.defectId);
      if (next === undefined) {
        forgotten.push(card.defectId);
      } else if (next.state === 'Resolved') {
        closed.push(card.defectId);
      } else {
        continued.push(card.defectId);
      }
    }

    return {
      continued,
      closed,
      forgotten,
      totalPriorOpen: prior.filter((card) => card.state === 'Open').length,
    };
  }
}
