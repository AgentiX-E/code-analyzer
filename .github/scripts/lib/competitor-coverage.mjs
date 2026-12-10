// @code-analyzer/scripts — the competitor's record is a prefix of the corpus, not the corpus
//
// **Run 48602671595 bought fifty pull requests and threw the result away.** The dispatch was the confirmation of a
// registered device - the reviewer that ships against the same reviewer folding its cap of three - over rows 50-100 of
// AACR. Both arms ran to completion, both artifacts were sound, and the job died at the last step with
//
//     the two artifacts share no pull request, so there is no row set to compare them on
//
// because the competitor arm's recorded result covers **the first fifty pull requests of this corpus and nothing
// else**. `likeForLike` refused correctly: an empty intersection is the absence of a comparison rather than a comparison
// of zero against zero. **What was wrong was the order of the two facts** - the run learned that its competitor arm had
// no rows for this slice after it had paid for both arms, which is a defect measured in dollars rather than in figures.
//
// **The geometry is not a bug and this file does not try to fix it.** A recorded competitor result is a prefix: it was
// bought once on the rows that were being measured then, and asking it to answer for rows nobody has ever reviewed with
// that tool is asking a file to contain what it does not. So the answer is not to widen the record - that is a purchase
// - but to **say so before the run spends anything**, and to name the two ways forward: drop the arm (`competitor: off`)
// when the round is a comparison of this repository with itself, or record once on the rows the round needs.
//
// **And the same geometry decides the Martian board's default**, which is why `resolveCompetitorMode` lives here too: a
// replay on that board has no row to read because the record is of the other corpus, so the arm is off by geometry rather
// than by preference.
//
// **Why this is a module and not three lines in the harness.** The harness is a thousand-line script whose branches are
// reached by environment variables, so a check inside it is a check that is tested by reading it. This function takes the
// slice and the record and returns a decision, which is a thing a test can hold.

/**
 * What the competitor arm can answer for, given a slice of rows and the record it would read.
 *
 * Returns `{ mode, rows, replayable, decision }` where `decision` is one of:
 *
 * - `off` — the arm was not asked for, so there is nothing to answer for.
 * - `record` — the run is buying the rows it lacks, so an empty record is the expected input rather than a defect.
 * - `replay` — at least one row of the slice has a recorded result.
 * - `unanswered` — a replay over a slice the record does not cover. **The caller must refuse**, and the `reason` names
 *   the rows the record does cover so the next dispatch can choose them or drop the arm.
 */
export function competitorCoverageOfSlice({ mode, rows, baseline, slice = null }) {
  const total = rows.length;
  if (mode === 'off')
    return {
      mode,
      rows: total,
      replayable: 0,
      decision: 'off',
      reason: 'the arm was not asked for',
    };
  if (mode === 'record')
    return {
      mode,
      rows: total,
      replayable: 0,
      decision: 'record',
      reason: 'the run is buying the rows it does not have',
    };

  const pulls = baseline?.pulls ?? {};
  const covered = new Set(Object.keys(pulls));
  const replayable = rows.filter((row) => covered.has(pullUrlOf(row))).length;
  if (replayable > 0) return { mode, rows: total, replayable, decision: 'replay', reason: null };

  const skip = slice?.skip ?? null;
  const requested = slice?.requested ?? total;
  const window =
    skip === null ? `${String(total)} rows` : `rows ${String(skip)}-${String(skip + requested)}`;
  return {
    mode,
    rows: total,
    replayable,
    decision: 'unanswered',
    reason:
      `the competitor's record holds ${String(covered.size)} pull requests and none of them is inside ${window}; ` +
      `a replay over this slice would compare two arms on no rows at all, so the arm has to be dropped ` +
      `(competitor: off) or the rows have to be recorded once`,
  };
}

/** The URL a row is identified by, under either the corpus schema or an artifact's own per-pull rows. */
function pullUrlOf(row) {
  return row?.githubPrUrl ?? row?.pr ?? row?.url ?? '';
}

/**
 * The refusal, for a caller that wants one rather than a decision.
 *
 * **A throw rather than a warning**, because the alternative is the run this file was written after: two arms bought,
 * both sound, and a job that ends in an error message instead of a figure.
 */
export function assertCompetitorCoversSlice(input) {
  const decision = competitorCoverageOfSlice(input);
  if (decision.decision === 'unanswered') throw new Error(decision.reason);
  return decision;
}


/**
 * The competitor mode a board actually runs, from the mode it asked for.
 *
 * **`replay` is the right default and the wrong default on one board.** The record at
 * `benchmarks/aacr/competitor-baseline.json` is a record of the AACR pull requests; the Martian board is scored against
 * the competitor's published figures (§ `comparisonBasis` of `benchmarks/martian-bench.json`), so a replay there has no
 * row to read. **Turned off rather than refused**, because there is nothing for a person to decide and the alternative is
 * a run that reviews fifty pull requests twice and then says there was no comparison to make.
 *
 * **`record` is not turned off**, and the distinction matters: a person who asked to buy rows on that board has asked for
 * something a record of it would make possible later, and a module that silently overrode an explicit purchase would be
 * the spending defect this family of files exists to prevent.
 */
export function resolveCompetitorMode({ board, raw, parse }) {
  const parsed = parse(raw);
  if (board === 'martian' && parsed.mode === 'replay')
    return {
      mode: 'off',
      reason:
        "this board is scored against the competitor's published figures, and the recorded result is a record of the " +
        'other corpus - there is no row of it to replay here',
    };
  return parsed;
}
