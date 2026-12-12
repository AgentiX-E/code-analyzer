// @code-analyzer — A pool of findings read in slices, unioned into one row set without re-scoring anything
//
// **Why this module exists.** The campaign's standing question is a figure over the whole of AACR-Bench - our F1 on the
// row set the competitor's baseline holds - and the run that meant to answer it (`48803762643`, two hundred pull
// requests, one job) was killed by the runner after three hours and thirty-four minutes. **A job whose size is the
// experiment is a job that fails as an infrastructure fault and reads as a result**, so the corpus is read in slices
// and the slices are unioned here.
//
// **Nothing in this file scores anything.** A finding row already carries the goldens it matched, and the shipped cut
// (`applyCut`, `OUR_SHIPPED_CUT`) is a pure function of the rows, so the union of two disjoint slices is a row set that
// the existing instrument can read unchanged. **A merge that recomputed a score would be a second scorer**, which §121.3
// and `lib/like-for-like.mjs` both refuse.
//
// **What the union refuses, and why each refusal is a fabrication it prevents:**
//
// - **two slices that reviewed one pull request** - its goldens would be counted twice, and precision would rise for a
//   reason nobody selected;
// - **two arms** - a union of two reviewers is not a reviewer;
// - **two corpora or two judges** - the reference comments and the arbiter are part of the figure (§261.3);
// - **a slice whose pool was never recorded** - an absent `rankedFindings` is not an empty pool, and reading it as one
//   would drop that slice's pull requests out of the denominator.
//
// **The signature is the resolved configuration, never the mode's name.** R-242 found that `fold` and `shipped` are the
// same arm spelled two ways, and that the mode name is exactly the field that can differ while the arm is identical.
// **A merge that compared names would refuse the only cross-round union available and accept two artifacts that both
// said `on` and resolved differently** - so the two keys a slice legitimately owns (`maxPullRequests`, which *is* the
// slice size, and `secondConcernMode`, which is a spelling) are removed and everything else must match.

import { OUR_SHIPPED_CUT, scoreSide } from './like-for-like.mjs';
import { applyCut, parseCut } from './operating-point.mjs';

/** The two configuration keys a slice owns. Everything else has to agree for a union to mean one arm. */
export const SLICE_OWNED_KEYS = ['maxPullRequests', 'secondConcernMode'];

/**
 * **What the arm resolves to**, with the slice's own two keys removed.
 *
 * Sorted so that two artifacts produced by different code paths but carrying the same knobs produce the same JSON, and
 * so that a diff of two signatures names the knob that moved rather than a key order.
 */
export function armSignature(artifact) {
  const configuration = artifact?.configuration;
  if (configuration === null || typeof configuration !== 'object')
    throw new Error(
      'an artifact with no `configuration` cannot be unioned: the arm it was read under is the thing the union is ' +
        'over, and a slice that does not record it cannot be shown to be the same arm as its neighbour',
    );
  const signature = {};
  for (const key of Object.keys(configuration).sort())
    if (!SLICE_OWNED_KEYS.includes(key)) signature[key] = configuration[key];
  return signature;
}

/**
 * The keys that must agree between slices, spelled as the artifact spells them.
 *
 * **The corpus is three things and not one.** Its label is the same for every version of `alibaba/aacr-bench`; its row
 * count is what distinguishes 196 from 151 from 148; and its version is what a run now records. A union that compared
 * only the label would put a 148-row slice beside a 196-row one under one name.
 */
function identityOf(artifact) {
  return {
    arm: JSON.stringify(armSignature(artifact)),
    corpus: String(artifact?.corpus ?? ''),
    rows: Number(artifact?.datasetRows ?? Number.NaN),
    version: artifact?.corpusVersion === undefined ? null : String(artifact.corpusVersion),
    judge: JSON.stringify({
      model: String(artifact?.judge?.model ?? ''),
      prompt: String(artifact?.judge?.prompt ?? ''),
    }),
  };
}

/** The keys two signatures differ in, for a refusal that names the movement instead of describing it. */
function differingKeys(left, right) {
  const a = JSON.parse(left);
  const b = JSON.parse(right);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key])).sort();
}

/** The row order of a union: by pull, then by site, then by path, then by the score the product ships on. */
function order(left, right) {
  const byPull = String(left?.pr ?? '').localeCompare(String(right?.pr ?? ''));
  if (byPull !== 0) return byPull;
  const byLine = Number(left?.startLine ?? 0) - Number(right?.startLine ?? 0);
  if (byLine !== 0) return byLine;
  const byPath = String(left?.path ?? '').localeCompare(String(right?.path ?? ''));
  if (byPath !== 0) return byPath;
  return Number(right?.score ?? 0) - Number(left?.score ?? 0);
}

/**
 * **The union of a corpus read in slices, or the refusal that says why it is not one measurement.**
 *
 * Returns the rows, the corpus the rows are over (`pullRequestsReviewed` is the sum of the slices' own counts, so a
 * slice that emitted nothing still contributes the pull requests it read), the slices with their provenance, and the
 * silent slices **by name** - because the pull requests a reviewer said nothing about are where its recall was lost and
 * a merge that dropped them would be a merge that made the figure better by removing the evidence.
 */
export function unionPools({ artifacts }) {
  if (!Array.isArray(artifacts) || artifacts.length === 0)
    throw new Error(
      'a union needs at least one slice; an empty list is not a corpus read zero times',
    );

  const first = artifacts[0];
  const identity = identityOf(first);
  const slices = [];
  const rows = [];
  const seen = new Map();
  const goldensByPull = new Map();

  for (const artifact of artifacts) {
    const runId = String(artifact?.provenance?.runId ?? '');
    const own = identityOf(artifact);

    if (own.arm !== identity.arm)
      throw new Error(
        `slice ${runId || '(unnamed)'} was read under a different arm: ${differingKeys(identity.arm, own.arm).join(', ')} ` +
          'moved, so a union of the two would be one figure about two reviewers',
      );
    if (own.corpus !== identity.corpus)
      throw new Error(
        `slice ${runId || '(unnamed)'} was scored against a different corpus ("${own.corpus}" against ` +
          `"${identity.corpus}"), and a union across two answer keys is two figures in one table`,
      );
    /**
     * **The row count is the version's proof.** A slice recorded before the version was a field still says how many rows
     * the corpus it read held, and 196, 151 and 148 are three different corpora. Two slices that disagree here are two
     * answer keys, whatever their labels say.
     */
    if (Number.isFinite(own.rows) && Number.isFinite(identity.rows) && own.rows !== identity.rows)
      throw new Error(
        `slice ${runId || '(unnamed)'} read a corpus of ${String(own.rows)} rows against ${String(identity.rows)} in ` +
          'the first slice, so the union would be over two answer keys',
      );
    if (own.version !== null && identity.version !== null && own.version !== identity.version)
      throw new Error(
        `slice ${runId || '(unnamed)'} was scored against corpus ${own.version} against ${identity.version} in the ` +
          'first slice, and two versions of an answer key are two corpora',
      );
    if (own.judge !== identity.judge)
      throw new Error(
        `slice ${runId || '(unnamed)'} was judged by a different arbiter (${own.judge} against ${identity.judge}), ` +
          'and the judge is part of the figure',
      );

    const pool = artifact?.rankedFindings;
    if (!Array.isArray(pool))
      throw new Error(
        `slice ${runId || '(unnamed)'} records no \`rankedFindings\`; an absent pool is not an empty one, and reading ` +
          'it as empty would remove the pull requests it read from the corpus the figure is over',
      );

    const reviewed = artifact?.prsReviewed;
    if (!Number.isFinite(Number(reviewed)))
      throw new Error(
        `slice ${runId || '(unnamed)'} records no \`prsReviewed\`, so the corpus this union is over cannot be stated`,
      );

    for (const row of pool) {
      const pull = String(row?.pr ?? '');
      /**
       * **A row that names no pull request cannot be unioned**, because the union's unit is the pull request: two such
       * rows from two slices would land in one empty bucket and be reported as an overlap between unnamed pulls, and one
       * such row alone would join the corpus's denominator nowhere. **The refusal names the slice**, so the defect is
       * findable at the artifact that wrote it rather than at the merge that read it.
       */
      if (pull === '')
        throw new Error(
          `slice ${runId || '(unnamed)'} holds a finding with no \`pr\`; a row that names no pull request cannot be ` +
            'attributed to the corpus, and counting it under an empty name is a bucket no denominator sees',
        );
      const owner = seen.get(pull);
      if (owner !== undefined && owner !== runId)
        throw new Error(
          `pull request ${pull} was reviewed by both slice ${owner || '(unnamed)'} and slice ` +
            `${runId || '(unnamed)'}; its goldens would be counted twice`,
        );
      seen.set(pull, runId);
      rows.push(row);
    }

    const slice = {
      runId,
      skip: Number(artifact?.corpusSlice?.skip ?? 0),
      requested: Number(artifact?.corpusSlice?.requested ?? reviewed),
      reviewed: Number(reviewed),
      rows: pool.length,
      version: artifact?.corpusVersion === undefined ? null : String(artifact.corpusVersion),
    };

    /**
     * **The goldens each pull request carries, taken from the slice's own coverage rows.**
     *
     * A level over the union needs a denominator per pull request, and it can only come from the artifact that read
     * that pull: the answer key is not in this repository's tree. **A slice that records no coverage row cannot supply
     * it**, and `governedLevel` below refuses rather than dividing by the pulls that happened to have one - which is
     * the §261.4 defect exactly, a curve whose denominator was quietly shrunk by the pulls it said nothing about.
     */
    const coverage = artifact?.coverage?.byPullRequest;
    if (Array.isArray(coverage)) {
      for (const pull of coverage) {
        const key = String(pull?.pr ?? '');
        if (!goldensByPull.has(key)) goldensByPull.set(key, Number(pull?.goldens ?? 0));
      }
      slice.goldensRecorded = coverage.length;
    } else slice.goldensRecorded = null;

    slices.push(slice);
    if (pool.length === 0) slice.silent = true;
  }

  // **In corpus order, then by run**, because the record of a union is read left to right: a list whose order depended
  // on the order the artifacts happened to be passed in would be a second thing the figure depends on.
  slices.sort((left, right) => left.skip - right.skip || left.runId.localeCompare(right.runId));
  const silent = slices
    .filter((slice) => slice.silent === true)
    .map((slice) => ({ runId: slice.runId, skip: slice.skip, requested: slice.requested }));
  for (const slice of slices) delete slice.silent;
  // **The version when every slice names the same one, and `null` when one of them predates the field** - a union that
  // reported `v1` for a slice that never said so would be the guess this module refuses.
  const corpusVersion =
    slices.every((slice) => slice.version === slices[0].version) && slices[0].version !== null
      ? String(slices[0].version)
      : null;
  for (const slice of slices) delete slice.version;
  const unrecorded = slices
    .filter((slice) => slice.goldensRecorded === null)
    .map((slice) => slice.runId);
  for (const slice of slices) delete slice.goldensRecorded;

  return {
    arm: JSON.parse(identity.arm),
    corpus: identity.corpus,
    corpusRows: Number.isFinite(identity.rows) ? identity.rows : null,
    corpusVersion,
    judge: JSON.parse(identity.judge),
    rows: rows.sort(order),
    pullRequests: new Set(rows.map((row) => String(row?.pr ?? ''))).size,
    pullRequestsReviewed: slices.reduce((total, slice) => total + slice.reviewed, 0),
    goldensByPull,
    slices,
    silent,
    // **A slice that recorded no coverage row is named here rather than discovered when a level is asked for**, because
    // the honest use of this union might not need a level at all and the reader should see the gap either way.
    slicesWithoutGoldens: unrecorded,
  };
}

/**
 * **A level over the union, scorable at $0 because the rows are the run's own verdicts.**
 *
 * **Which reading this is, said precisely, because there are two and only one of them is the artifact's headline.**
 * The level drawn here is `OUR_SHIPPED_CUT` - drop the `test` category, drop the test path class, keep the twelve
 * highest-scored findings of each pull request - over the corpus protocol. On run `48708326353` it reproduces the
 * artifact's own operating point *"drop test, drop path test, budget 12"* exactly: **570 comments, 278 true positives,
 * F1 40.17 %**, which is also the number its `precision`/`recall`/`f1` fields carry.
 *
 * **It is not the `governed` view** (615 comments, 230 true positives, F1 32.19 %). That reading is the lanes competing
 * for one budget at each pull request - the allocation the engine made during the run - and it cannot be recomputed
 * from a flattened pool without re-implementing that allocation. **Two readings, and a union that quietly used one to
 * describe a run whose headline was the other would be the §128 defect with a table around it** - so this function
 * names the reading it draws and the caller prints the same name beside it.
 *
 * **The denominator is the union's own coverage, never the pulls that happen to have findings.** A pull request the
 * reviewer said nothing about is a pull request whose goldens are still the answer key's, and §261.4 found a curve that
 * had quietly dropped exactly those. The invariant is asserted here: the coverage rows must name as many pull requests
 * as the slices say they reviewed.
 */
export function shippedFindings(rows) {
  const byPull = new Map();
  for (const row of rows) {
    const key = String(row?.pr ?? '');
    const bucket = byPull.get(key);
    if (bucket === undefined) byPull.set(key, [row]);
    else bucket.push(row);
  }
  const findings = [];
  for (const bucket of byPull.values())
    findings.push(...applyCut(bucket, parseCut(OUR_SHIPPED_CUT)));
  return findings;
}

export function shippedLevel({ rows, goldensByPull, pullRequestsReviewed }) {
  if (!(goldensByPull instanceof Map) || goldensByPull.size === 0)
    throw new Error(
      'a level needs a golden count for every pull request it is over, and this union records none; the denominator ' +
        'is the answer key, not the rows that happened to match it',
    );
  if (
    Number.isFinite(Number(pullRequestsReviewed)) &&
    goldensByPull.size !== Number(pullRequestsReviewed)
  )
    throw new Error(
      `the coverage rows name ${String(goldensByPull.size)} pull requests against ${String(pullRequestsReviewed)} ` +
        'reviewed, so the level would be over a smaller corpus than the reviewer read',
    );

  const withFindings = new Set(rows.map((row) => String(row?.pr ?? '')));
  const findings = shippedFindings(rows);

  let goldens = 0;
  for (const count of goldensByPull.values()) goldens += Number(count) || 0;

  const side = scoreSide({ findings, goldens });
  return {
    pullRequests: goldensByPull.size,
    pullsWithFindings: withFindings.size,
    goldens,
    ...side,
  };
}
