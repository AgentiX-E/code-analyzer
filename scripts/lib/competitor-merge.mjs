// **A record that grows must grow by union, and a union that cannot refuse is a union that can overwrite.**
//
// The competitor arm is the largest single line of this repository's benchmark bill - 69 % of the 2026-11-10 run - and
// the answer that made it affordable was to buy a pull request once and replay it thereafter. That answer only accumulates
// if a run's rows can be added to the file the next run reads, and the 2026-12-12 record-mode runs produced 114 rows that
// lived in four downloaded artifacts: **a record that cannot be merged is a record that is re-bought.**
//
// **The merge is a union with four refusals**, because each of them is a way the result would be a file that says
// something none of its inputs said:
//
//   1. **Another judge.** A row is the judge's verdict on a pair. Carrying a `deepseek-chat` verdict into a file whose
//      header says another model publishes a figure attributed to a judge that never said it.
//   2. **Another tool.** `pulls` is keyed by pull request and not by tool, so two competitors' rows for one pull request
//      would collide silently: the second write would be the first tool's row replaced by another's, and the figure would
//      be a blend of two reviewers.
//   3. **Two rows, one key, different content.** The same defect one level down, and the only case the file can detect
//      per row: if the fingerprints disagree the two runs read different goldens, and if the fingerprints agree the rows
//      must agree too.
//   4. **A row with no pull request.** A key of `''` would be a row nothing can look up.
//
// **What it does not refuse is a subset.** A file that already holds a pull request is the normal case - the 2026-12-12
// runs replayed 47 of their 50 rows - and refusing on overlap would make the merge a re-record.
//
// **And the output is order-independent by construction.** The rows are sorted by key and the identity is hashed over
// sorted entries, so merging the same artifacts in any order produces the same bytes: **a merge whose output depended on
// the order of its arguments would make two reviewers of one file disagree about nothing.** The tests hold that property
// directly rather than by inspection.

import { fingerprintOfEntries } from '../../.github/scripts/lib/competitor-baseline.mjs';

/** The fields that decide whether two rows for one key are the same row. */
const ROW_IDENTITY = ['goldens', 'matches', 'keep', 'unanswered', 'findings', 'fingerprint'];

/** Why two rows for one pull request are not the same row, or `null` when they are. */
function conflictOf(left, right) {
  for (const field of ROW_IDENTITY) {
    const a = JSON.stringify(left?.[field] ?? null);
    const b = JSON.stringify(right?.[field] ?? null);
    if (a !== b) return `${field} (${a.slice(0, 60)} against ${b.slice(0, 60)})`;
  }
  return null;
}

/**
 * **One file, from a file and the records that grew it.**
 *
 * `additions` is a list of `{ baseline, run, source }`, one per artifact whose rows are being carried in. **The run id
 * travels**, because a row whose purchase cannot be named is a row a reader has to take on trust, and the count each run
 * contributed is derived from the rows rather than asked for.
 *
 * `selection` is the corpus this file now describes - the pull requests the answer key holds - so the holes can be named.
 * **A hole is worth more than the run that found it** (`refreshProvenance`'s rule): the list is the union of what the
 * file has ever called missing, minus what now has a row.
 */
export function mergeBaselines({
  base,
  additions = [],
  selection = [],
  run = new Date().toISOString().slice(0, 10),
}) {
  if (!base || typeof base !== 'object' || typeof base.pulls !== 'object' || base.pulls === null) {
    throw new Error(
      'a merge needs a base baseline with a `pulls` object; there is nothing to merge into',
    );
  }

  const judge = base.corpus?.judge ?? {};
  const tool = base.competitor?.tool ?? null;
  const pulls = { ...base.pulls };
  const origins = [...(base.provenance?.origins ?? [])];
  const dates = [];

  for (const addition of additions) {
    const record = addition?.baseline;
    if (!record || typeof record.pulls !== 'object' || record.pulls === null) {
      throw new Error(
        `${String(addition?.run ?? '(unnamed run)')}: the artifact carries no \`pulls\` object to merge`,
      );
    }
    const theirJudge = record.corpus?.judge ?? {};
    if (theirJudge.model !== judge.model || theirJudge.prompt !== judge.prompt) {
      throw new Error(
        `${String(addition?.run ?? '(unnamed run)')}: recorded by ${String(theirJudge.model)} on ` +
          `${String(theirJudge.prompt)} and this file is ${String(judge.model)} on ${String(judge.prompt)}, so its rows are ` +
          'verdicts of another judge and cannot be carried under this header',
      );
    }
    if ((record.competitor?.tool ?? null) !== tool) {
      throw new Error(
        `${String(addition?.run ?? '(unnamed run)')}: the artifact records ${String(record.competitor?.tool)} and this file ` +
          `records ${String(tool)}; \`pulls\` is keyed by pull request, so the two tools would overwrite each other's rows`,
      );
    }

    let added = 0;
    for (const [key, row] of Object.entries(record.pulls)) {
      if (key === '')
        throw new Error(
          `${String(addition?.run ?? '(unnamed run)')}: a row has no pull request key`,
        );
      const existing = pulls[key];
      if (existing !== undefined) {
        const conflict = conflictOf(existing, row);
        if (conflict !== null) {
          throw new Error(
            `${key}: ${String(addition?.run ?? '(unnamed run)')} holds a different row for this pull request than the ` +
              `file does - ${conflict} - so one of the two runs read a corpus the other did not`,
          );
        }
        continue;
      }
      pulls[key] = row;
      added += 1;
    }

    // **`run` stays a date**, because that is what the field means in this file and what `measuredAt` is a span of; a
    // run's id is a different thing and gets its own name. The first draft wrote the id into `run`, which made a reader's
    // sort over `run` a sort over nothing - a test written against the old file caught it, which is the test doing its job.
    const date =
      typeof record.recordedAt === 'string' && record.recordedAt !== ''
        ? record.recordedAt.slice(0, 10)
        : run;
    dates.push(date);
    origins.push({
      how: 'recorded',
      pulls: added,
      run: date,
      workflowRun: String(addition?.run ?? ''),
      source:
        addition?.source ??
        `the record-mode artifact of run ${String(addition?.run ?? '(unnamed)')}, whose rows this file now replays`,
      checkedBy:
        'a per-pull golden fingerprint, and the replay of these rows to the figures the run that bought them published',
    });
  }

  // **The header restates the file**, and it is computed from the rows for the reason `refreshProvenance` gives: a
  // record that replays rows it did not buy cannot describe its rows by what the run did.
  const keys = Object.keys(pulls).sort();
  const sorted = Object.fromEntries(keys.map((key) => [key, pulls[key]]));
  const recorded = keys.filter(
    (key) => typeof pulls[key]?.fingerprint === 'string' && pulls[key].fingerprint !== '',
  );
  const earlier = Array.isArray(base.provenance?.knownAbsences?.pulls)
    ? base.provenance.knownAbsences.pulls.map(String)
    : [];
  const absent = [...new Set([...earlier, ...selection.map(String)])]
    .filter((key) => key !== '' && !(key in sorted))
    .sort();
  const earlierDates = String(base.provenance?.measuredAt ?? '')
    .split(' and ')
    .map((part) => part.trim())
    .filter(Boolean);
  const span = [...new Set([...earlierDates, ...dates, run])].sort();

  const added = keys.length - Object.keys(base.pulls).length;
  return {
    ...base,
    // **The file was written today, and says so.** `recordedAt` is the date of the run that last wrote the file, which is
    // the one date a reader can check against the artifact they downloaded; a merge that carried the previous date
    // forward would make the header's span end on a day the file did not have.
    recordedAt: added > 0 ? run : (base.recordedAt ?? null),
    // **The identity of what this file holds: one entry per row, `key#goldens`.** The corpus is fetched at run time and is
    // not in this repository, so a header that could only be recomputed from it would be a header a merge leaves stale;
    // and the entries are exactly the pairs `corpusFingerprint` hashes, read from whatever the merge could see. **What it
    // identifies is the rows, not the answer key's full selection** - the holes are named in `knownAbsences`, where a
    // count of pulls lives beside the reason it is short.
    corpus: {
      ...base.corpus,
      fingerprint:
        selection.length > 0
          ? fingerprintOfEntries(
              selection
                .map((key) => [String(key), sorted[String(key)]?.goldens])
                .filter(([, goldens]) => Number.isFinite(Number(goldens)))
                .map(([key, goldens]) => `${key}#${String(goldens)}`),
            )
          : base.corpus?.fingerprint,
    },
    provenance: {
      ...base.provenance,
      measuredAt: span.length <= 1 ? (span[0] ?? run) : `${span[0]} and ${span[span.length - 1]}`,
      origins,
      // **The same two counts the resolver gives a run**, so the header cannot disagree with the rows it describes.
      recordedRows: recorded.length,
      transcribedRows: keys.length - recorded.length,
      knownAbsences:
        absent.length === 0
          ? {
              pulls: [],
              reason: 'every pull request of this file’s selection has a row in this record',
            }
          : {
              pulls: absent,
              reason:
                base.provenance?.knownAbsences?.reason ??
                'the competitor produced nothing usable on these, so they are holes in the pairing rather than zeros - a later record-mode run buys exactly these',
            },
    },
    pulls: sorted,
  };
}

/** Whether two merged files are the same file, field for field - the property the order-independence test asserts. */
export function sameFile(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}
