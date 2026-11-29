/**
 * **Decision-layer ablation on the real MCR-Bench corpus (R-184).**
 *
 * MCR-Bench (arXiv:2608.27442, ISSTA 2026) attributes 25.1% of false negatives to cross-round forgetting and 32.5%
 * of false positives to state-time misalignment. Those figures are measured on LLM output. This module does NOT
 * re-measure them and does NOT produce an end-to-end F1. It answers a narrower, honest question: on the *annotated*
 * defect-state cards, how much does a reader lose by looking at the last round only, and how much of that loss does
 * a state-aware session recover by construction? That is a device-level ablation of the decision layer, nothing more.
 *
 * Every function is pure: no I/O, no model, no clock. The caller feeds parsed rows; this module never reads a file.
 * Keeping it pure is what makes 100% four-dimension coverage possible without a Runner dispatch.
 */

/** MCR-Bench states, including the `Reopened` state the corpus genuinely contains (7 rows in py.jsonl). */
export const ABLATION_STATES = ['New', 'Open', 'Resolved', 'Reopened'];

/** A defect's status in one annotated round (MCR-Bench `state` + `previous_state`). */
// JSDoc type; the runtime module is consumed through its .d.mts declaration.
// @typedef {{ defectId: string, state: 'New'|'Open'|'Resolved'|'Reopened', previousState: string }} AblationDefect
// @typedef {{ round: number, defects: AblationDefect[] }} AblationRound

const sorted = (ids) => [...ids].sort();

/** Round numbers in ascending order, independent of input order. */
function orderedRounds(rounds) {
  return [...rounds].sort((a, b) => a.round - b.round);
}

/**
 * The ground truth a state-aware reader owes at the end of the history.
 *
 * `obligations` is every defect ever addressed that is not resolved at the end. A `Reopened` card reactivates a
 * previously resolved defect (removed from `resolved`, back into the live set) — the corpus contains real rows of
 * that shape and ignoring them would understate what is still owed. `forgotten` is the subset of obligations absent
 * from the last round: the exact cross-round-forgetting false negative. `activeNow` is the last round's live cards.
 */
export function foldObligations(rounds) {
  const addressed = new Set();
  const resolved = new Set();
  const reactivated = new Set();
  let activeNow = new Set();
  let totalCards = 0;

  for (const r of orderedRounds(rounds)) {
    const active = new Set();
    for (const card of r.defects) {
      totalCards += 1;
      addressed.add(card.defectId);
      if (card.state === 'Resolved') {
        resolved.add(card.defectId);
      } else if (card.state === 'Reopened') {
        // A real MCR-Bench transition: resolved before, alive again now. It is owed an answer again.
        if (resolved.delete(card.defectId)) reactivated.add(card.defectId);
        active.add(card.defectId);
      } else {
        // New or Open — currently live. A card that was resolved earlier and is now New is a live re-report.
        active.add(card.defectId);
      }
    }
    activeNow = active;
  }

  const obligations = sorted([...addressed].filter((id) => !resolved.has(id)));
  const forgotten = sorted(obligations.filter((id) => !activeNow.has(id)));
  return {
    addressed: sorted(addressed),
    resolved: sorted(resolved),
    activeNow: sorted(activeNow),
    forgotten,
    obligations,
    reactivated: sorted(reactivated),
    totalCards,
  };
}

/**
 * The naive reader that sees only the last round's cards. It reports New/Open/Reopened and ignores Resolved. It has
 * no memory, so it cannot name an obligation that vanished from the last round (forgetting), nor tell that a card it
 * does see was resolved two rounds earlier unless that card itself says so.
 */
export function singleRoundReported(rounds) {
  const ordered = orderedRounds(rounds);
  if (ordered.length === 0) return [];
  const last = ordered[ordered.length - 1];
  const ids = new Set();
  for (const card of last.defects) {
    if (card.state !== 'Resolved') ids.add(card.defectId);
  }
  return sorted(ids);
}

/**
 * Quantify what the single-round view loses on one task.
 *
 * `forgettingFN` = obligations the naive reader never sees (cross-round forgetting).
 * `misalignmentFP` = last-round cards the naive reader reports that are no longer owed (already resolved).
 * `sessionReport` = the state-aware answer, equal to obligations by construction; this is a guarantee of the device,
 * not a discovered result, and the artifact must say so.
 */
export function ablateTask(task) {
  const fold = foldObligations(task.rounds);
  const single = singleRoundReported(task.rounds);
  const obligationSet = new Set(fold.obligations);
  const singleSet = new Set(single);

  const forgettingFN = sorted([...obligationSet].filter((id) => !singleSet.has(id)));
  const misalignmentFP = sorted([...singleSet].filter((id) => !obligationSet.has(id)));
  const recall =
    fold.obligations.length === 0
      ? null
      : (fold.obligations.length - forgettingFN.length) / fold.obligations.length;

  return {
    taskId: task.taskId,
    obligations: fold.obligations,
    forgotten: fold.forgotten,
    reactivated: fold.reactivated,
    resolvedEver: fold.resolved,
    singleRoundReported: single,
    forgettingFN,
    misalignmentFP,
    sessionReport: fold.obligations,
    recall,
    sessionRecall: recall === null ? null : 1,
    totalCards: fold.totalCards,
    roundCount: task.rounds.length,
  };
}

/**
 * Corpus-level readback, with the provenance string carried verbatim so the artifact is self-explanatory.
 * Rates are null (never NaN) when their denominator is zero.
 */
export function aggregateAblation(tasks, provenance) {
  let obligations = 0;
  let forgettingFN = 0;
  let misalignmentFP = 0;
  let sessionRecovered = 0;
  let cards = 0;
  let rounds = 0;
  let reactivated = 0;

  for (const task of tasks) {
    const a = ablateTask(task);
    obligations += a.obligations.length;
    forgettingFN += a.forgettingFN.length;
    misalignmentFP += a.misalignmentFP.length;
    // What the session recovers over the naive reader is exactly what the naive reader forgot.
    sessionRecovered += a.forgettingFN.length;
    cards += a.totalCards;
    rounds += a.roundCount;
    reactivated += a.reactivated.length;
  }

  return {
    tasks: tasks.length,
    rounds,
    cards,
    obligations,
    forgettingFN,
    misalignmentFP,
    sessionRecovered,
    reactivated,
    sessionReport: obligations,
    forgettingRate: obligations === 0 ? null : forgettingFN / obligations,
    // A device guarantee, not a discovery: the state-aware report equals obligations by construction,
    // so it recovers every obligation the naive reader forgot AND every one the naive reader saw.
    sessionRecall: obligations === 0 ? null : 1,
    provenance,
  };
}
