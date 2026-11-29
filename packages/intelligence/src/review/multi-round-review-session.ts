// @code-analyzer/intelligence — Multi-round review session (R-181b)
//
// **Why this exists.** `CrossTurnStateTracker` classifies one round and compares two rounds, but neither call alone
// answers the question a reader of a multi-round PR actually asks: *across every round so far, what is still open,
// what is already fixed and must not be reported again, and what did the reviewer silently drop?* A product cannot
// answer that by re-reading a single diff; it needs a session that carries state forward. This is the orchestration
// seam that makes capability #66 reachable from the public package entry point instead of an orphaned decision layer.
//
// **The two failure mechanisms this closes (MCR-Bench, arXiv:2608.27442).** On `huggingface__transformers-10086`,
// round 2 leaves DEFECT-1 and DEFECT-3 open; round 4 shows only DEFECT-1 resolved. A reviewer who treats round 4 as
// a fresh diff concludes the PR is clean and never mentions DEFECT-3 again — the 25.1% cross-round forgetting false
// negative. Conversely, re-listing DEFECT-2 or DEFECT-4 (resolved at round 2) is the 32.5% state-time-misalignment
// false positive. The session keeps three sets: everything ever addressed, everything ever resolved, and what the
// latest round actively reported. From those it names what is `openNow`, what is `forgotten` (addressed, unresolved,
// absent from the latest round) and what is a `reReportRisks` entry (resolved, then reported again).
//
// **What it is not.** There is no model call, no diff parse and no benchmark arithmetic here. The tracker does the
// per-round classification; this class only folds those classifications into session-level state. Keeping the fold
// pure is what makes both mechanisms testable on real MCR-Bench defect cards without a Runner dispatch, and it is
// the same seam discipline as `IncrementalIndexCoordinator` (§184) and the tracker itself (§186).

import {
  CrossTurnStateTracker,
  type CrossTurnReport,
  type DefectCard,
} from './cross-turn-state-tracker.js';

export type { DefectCard, DefectState, PriorDefectState } from './cross-turn-state-tracker.js';

/** One round's classification, reduced to defect IDs so a session can be compared and serialized. */
export interface SessionRoundDigest {
  readonly round: number;
  readonly introduced: readonly string[];
  readonly carriedForward: readonly string[];
  readonly suppressed: readonly string[];
  readonly anomalies: readonly string[];
}

/** The session-level answer a reader of the latest round is owed. */
export interface ReviewSessionDigest {
  readonly pr: string;
  readonly rounds: readonly number[];
  /** Reported again this round and still unresolved — a live obligation. */
  readonly openNow: readonly string[];
  /** Resolved in any round — never re-report these. */
  readonly resolvedEver: readonly string[];
  /** Addressed and never resolved, but absent from the latest round — the forgetting mechanism. */
  readonly forgotten: readonly string[];
  /** Resolved in an earlier round, then reported again — the state-time-misalignment mechanism. */
  readonly reReportRisks: readonly string[];
  readonly perRound: readonly SessionRoundDigest[];
  readonly totalCards: number;
}

const sorted = (ids: Iterable<string>): string[] => [...ids].sort();

/** Return a round digest the caller cannot mutate into the session's history. */
function copyRound(round: SessionRoundDigest): SessionRoundDigest {
  return {
    round: round.round,
    introduced: [...round.introduced],
    carriedForward: [...round.carriedForward],
    suppressed: [...round.suppressed],
    anomalies: [...round.anomalies],
  };
}

export class MultiRoundReviewSession {
  private readonly tracker: CrossTurnStateTracker;
  private readonly addressed = new Set<string>();
  private readonly resolved = new Set<string>();
  private readonly reReported = new Set<string>();
  private readonly observedRounds: number[] = [];
  private readonly roundDigests: SessionRoundDigest[] = [];
  /** Defect IDs the latest round actively reported as new or still open. Reset on every round. */
  private activeNow = new Set<string>();
  private cards = 0;

  constructor(
    readonly pr: string,
    tracker: CrossTurnStateTracker = new CrossTurnStateTracker(),
  ) {
    this.tracker = tracker;
  }

  get rounds(): readonly number[] {
    return [...this.observedRounds];
  }

  /**
   * Fold one round's cards into the session.
   *
   * The tracker does the classification; the fold maintains three things the single-round seam cannot: `addressed` (every
   * defect ever surfaced), `resolved` (every defect ever fixed), and `activeNow` (what the latest round still talks
   * about). A defect reported again after being resolved is a re-report risk and is kept out of `openNow`.
   */
  record(round: number, cards: readonly DefectCard[]): SessionRoundDigest {
    const classified: CrossTurnReport = this.tracker.plan(round, cards);
    const active = new Set<string>();
    for (const decision of classified.introduced) active.add(decision.defectId);
    for (const decision of classified.carryForward) {
      active.add(decision.defectId);
      // A `Reopened` card (MCR-Bench, 7 real rows in py.jsonl) is a regression: the defect was fixed earlier and is
      // now genuinely back. Remove it from `resolved` so it re-enters `openNow` and is NOT filed as a re-report
      // mistake. Without this, the session silently suppressed every regression it had once seen resolved.
      if (decision.card.state === 'Reopened') this.resolved.delete(decision.defectId);
    }
    for (const decision of classified.suppress) this.resolved.add(decision.defectId);

    this.activeNow = active;
    for (const id of active) {
      this.addressed.add(id);
      if (this.resolved.has(id)) this.reReported.add(id);
    }

    this.observedRounds.push(round);
    this.cards += cards.length;
    const digest: SessionRoundDigest = {
      round,
      introduced: classified.introduced.map((decision) => decision.defectId),
      carriedForward: classified.carryForward.map((decision) => decision.defectId),
      suppressed: classified.suppress.map((decision) => decision.defectId),
      anomalies: [...classified.anomalies],
    };
    this.roundDigests.push(digest);
    return copyRound(digest);
  }

  /** The full session answer. Every array is a sorted copy so callers cannot rewrite history. */
  digest(): ReviewSessionDigest {
    const openNow = sorted([...this.activeNow].filter((id) => !this.resolved.has(id)));
    const forgotten = sorted(
      [...this.addressed].filter((id) => !this.resolved.has(id) && !this.activeNow.has(id)),
    );
    return {
      pr: this.pr,
      rounds: [...this.observedRounds],
      openNow,
      resolvedEver: sorted(this.resolved),
      forgotten,
      reReportRisks: sorted(this.reReported),
      perRound: this.roundDigests.map(copyRound),
      totalCards: this.cards,
    };
  }

  /** Convenience: the live obligations of the latest round. */
  currentOpen(): readonly string[] {
    return this.digest().openNow;
  }

  /** A reader-facing digest: open, resolved, forgotten and re-report status in one place. */
  renderReaderDigest(): string {
    const answer = this.digest();
    const list = (ids: readonly string[]): string => (ids.length === 0 ? 'none' : ids.join(', '));
    return [
      `PR ${answer.pr} — ${String(answer.rounds.length)} rounds, ${String(answer.totalCards)} cards`,
      `OPEN NOW: ${list(answer.openNow)}`,
      `RESOLVED (do not re-report): ${list(answer.resolvedEver)}`,
      `FORGOTTEN (still owed an answer): ${list(answer.forgotten)}`,
      `RE-REPORT RISK: ${list(answer.reReportRisks)}`,
    ].join('\n');
  }
}
