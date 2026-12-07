// **A matrix whose rows are anonymous cannot be re-read, only re-bought.**
//
// `aacr-bench.mjs` already keeps the verdicts it paid for (`verdictLedger`: one character per (finding, golden) pair, kept
// instead of spent, §226). What it did not keep is the coordinate of a row: the ledger says *row 7 matched golden 3* and
// nothing on disk says what row 7 was. So every later question about **selection** - drop the test-file findings, cap the
// list at twelve, drop the ones whose path the change never showed, dedup by title - was a question the artifact could
// not answer, and answering it cost another run.
//
// **v3 adds the goldens' paths, because the first audit run proved the record was one field short** (§237). The
// file-level protocol refuses a verdict that matches a comment on one file against a reference comment on another; a
// re-cut that holds only the *count* of goldens cannot tell a located golden from an unlocated one, so it banks every
// cross-file verdict and reports a figure 4.4 points above the one the artifact publishes. **The count was not enough,
// and the difference was measured rather than feared.**
//
// **v1 added the coordinate. v2 adds the two facts a rule actually reads** (§232):
//
//   - `category`, because the shipped cut's first step is `drop`/`keep-category` and a re-cut that cannot see the
//     category cannot price either;
//   - `kept`, the bitmap of what the registered rule posted, because **the published figure is over the kept rows and
//     the ledger is over every row** - 408 of 935 on run 47649765884. Without the bitmap, identity is not a check; it is
//     a rerun.
//
// **Why a bitmap and not a rule replayed from the facts.** Replaying is possible once `category` is here, and it is the
// second opinion this file wants rather than a replacement: the bitmap is what the run *did*, a replay is what the rule
// *says*, and a re-cut that checks one against the other catches the drift a single record cannot. Storing only the
// replay-able facts would make a rule change silently re-price history.
//
// **Why not a new field on the ledger.** The ledger is a string of cells with a declared order and a declared pair count;
// changing its shape would invalidate every artifact already on disk, including the ones this repository's published
// figures rest on. A separate block can be absent from an old artifact - and absent then means *the run did not record
// its rows*, which is a different sentence from *the run had no rows*.

/** Bumped when the shape changes, so a reader can refuse a record it does not understand rather than misread it. */
export const EMISSION_RECORD_VERSION = 3;

/** The order the rows are written in, declared in the artifact rather than assumed by the reader. */
export const EMISSION_RECORD_ORDER = 'per pull request, in emission order';

/**
 * One row's coordinate, with absent facts omitted rather than invented.
 *
 * **`null` and *missing* are different claims.** A finding whose line the engine could not resolve has no `startLine`;
 * writing `0` there would let a later re-cut treat "unknown" as "line zero", which is exactly the silent repair that makes
 * two components disagree about how many findings were malformed.
 */
function rowOf(finding, kept) {
  const row = { path: typeof finding.path === 'string' ? finding.path : '' };
  if (Number.isInteger(finding.startLine)) row.startLine = finding.startLine;
  if (Number.isInteger(finding.endLine)) row.endLine = finding.endLine;
  if (typeof finding.inDiff === 'boolean') row.inDiff = finding.inDiff;
  if (typeof finding.category === 'string') row.category = finding.category;
  // **`kept` is written only when the run knew it.** A pull request scored without a keep bitmap (the whole-pull-request
  // arm, a competitor's replay) has no rule of ours applied to it, and inventing `true` would describe that arm as the
  // shipped point.
  if (typeof kept === 'boolean') row.kept = kept;
  return row;
}

/**
 * **The row labels for the matrix, in the order the arithmetic walks it.**
 *
 * `pulls` is the same array `scoreFileSemantic` consumes, so the label at index *i* describes the row the protocol's own
 * walk visits at index *i* - **a record that had to be joined back onto the score by a second key would be a second place
 * for the two to disagree.**
 */
export function emissionRecord(pulls) {
  return {
    version: EMISSION_RECORD_VERSION,
    order: EMISSION_RECORD_ORDER,
    /**
     * **Said here, in the file, because the next reader will ask why a list of paths is worth keeping.**
     *
     * A selection rule changes *which rows exist*, and its effect is a function of these four fields per row and of
     * nothing else: no model, no judge, no network. Keeping them is what turns "price this cut" from a run into a script.
     */
    why:
      'the row coordinate of every verdict: a selection rule is a function of these fields, so a new cut of the same ' +
      'emission can be scored without buying a verdict again',
    pulls: pulls.map((pull, at) => ({
      pr: pull.pr ?? `pull-${String(at)}`,
      findings: (pull.findings ?? []).map((finding, row) =>
        rowOf(finding, Array.isArray(pull.keep) ? pull.keep[row] : undefined),
      ),
      goldens: (pull.goldens ?? []).length,
      /**
       * **The goldens' paths, and only their paths.**
       *
       * The corpus's protocol refuses a cross-file verdict, and a refusal needs to know which file a reference comment
       * is on. A count cannot say, so a reader holding only a count banks those verdicts - which is what the first audit
       * run measured: 153 covered goldens where the artifact publishes 123, and 37.09 % precision where it publishes
       * 36.00 %. **The text of a golden is still never copied**, because nothing in the walk reads it.
       */
      goldenPaths: (pull.goldens ?? []).map((golden) =>
        typeof golden?.path === 'string' ? golden.path : '',
      ),
    })),
  };
}

/**
 * **The one arithmetic check a record has to pass against the ledger it labels.**
 *
 * Returns the pulls whose row count disagrees with the count the ledger was encoded with, and the total. `[]` means the
 * labels and the cells describe the same matrix; a non-empty array names the pull requests where a re-cut would silently
 * read the wrong row. **Exported rather than left inside the harness**, because the check is the thing worth testing and
 * the harness is the thing that is expensive to run.
 */
export function emissionRecordMismatches(record, ledgerCounts) {
  const mismatches = [];
  for (const pull of record.pulls) {
    const declared = ledgerCounts.get(pull.pr);
    if (declared === undefined) continue;
    if (declared !== pull.findings.length) {
      mismatches.push({ pr: pull.pr, rows: pull.findings.length, cells: declared });
    }
  }
  return mismatches;
}
