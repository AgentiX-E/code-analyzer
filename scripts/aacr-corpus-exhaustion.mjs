// @code-analyzer — What is left of the corpus, once the pool has been unioned with every held-out dispatch
//
// **§273.6 said the next confirmation was "a hundred rows", and that sentence had a premise nobody had checked**: that a
// hundred rows of this corpus remained unread. They do not. The pool is `skip 0 / max 100` unioned with `skip 100 / max
// 96` - **196 rows, which is the corpus** - and the held-out dispatch is `skip 150 / max 50`, whose forty-six reviewed rows
// are a subset of it. So every future confirmation on AACR-Bench is an **emission-level** held-out and never a row-level
// one, and a document that says otherwise is claiming a disjointness the arithmetic does not have.
//
// **This file exists so that premise is a number instead of a paragraph.** It reads three artifacts and publishes
//
// - `rows`: the corpus, the pool, each held-out dispatch, and the set arithmetic between them (`unreadRows` is the one that
//   decides whether another *row* can be bought);
// - `emission`: how much of a held-out dispatch's emission the pool already contains, by comment position and by text -
//   because "held out" is only a claim about the emission if the emission is in fact new, and that is measured here rather
//   than asserted in a comment.
//
// **Neither figure is a verdict.** The verdict is §271's four sentences, applied by `aacr-grounded-confirm.mjs`. What this
// file adds is the **strength** of the population those sentences are read on: a held-out emission over rows the pool
// already priced is a weaker instrument than a held-out row would be, and the weakness has a size.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The corpus, as the index of golden comments rather than as a directory listing. */
export const CORPUS_PATH = 'benchmarks/aacr/corpus-index.json';

/** The pool §271 priced: two slices, unioned without re-scoring, 196 rows. */
export const POOL_PATH = 'benchmarks/aacr-pool-196.json';

/**
 * **Every held-out dispatch this campaign has bought**, in the order they were read.
 *
 * A list rather than a constant, because a second dispatch is a second reading and the set arithmetic is about the union
 * of all of them: a row is unread when no dispatch and no pool slice contains it, which is a statement about the union and
 * not about the newest file.
 */
export const HELD_OUT_PATHS = Object.freeze([
  'benchmarks/aacr-run-48980417269-heldout.json',
  'benchmarks/aacr-run-48992917578-heldout.json',
]);

export const EXHAUSTION_VERSION = 'aacr-corpus-exhaustion-v1';

/** The pull requests a corpus index names, in the index's own order. */
function corpusRows(index) {
  if (!Array.isArray(index?.entries))
    throw new Error('the corpus index carries no entries, so it is not an index of rows');
  const rows = index.entries.map((entry) => String(entry?.githubPrUrl ?? ''));
  if (rows.some((row) => row === ''))
    throw new Error(
      'a corpus entry carries no githubPrUrl, so the row it names cannot be looked up',
    );
  return rows;
}

/** The rows a run artifact reviewed, from `coverage.byPullRequest` - the shape both a run and a pool publish. */
function reviewedRows(json, name) {
  const byPullRequest = json?.coverage?.byPullRequest;
  if (!Array.isArray(byPullRequest))
    throw new Error(
      `${name} carries no coverage.byPullRequest, so its reviewed rows cannot be read`,
    );
  return byPullRequest.map((entry) => String(entry?.pr ?? ''));
}

/** The rows a pool names, which are its goldens' keys rather than a coverage table. */
function poolRows(json, name) {
  const byPull = json?.goldensByPull;
  if (byPull === null || typeof byPull !== 'object')
    throw new Error(`${name} carries no goldensByPull, so its rows cannot be read`);
  return Object.keys(byPull);
}

/** One comment's position, which is what a cut acts on and what two emissions can be compared by. */
function positionOf(finding) {
  return [
    String(finding?.pr ?? ''),
    String(finding?.path ?? ''),
    Number(finding?.startLine ?? 0),
    Number(finding?.endLine ?? 0),
  ].join('\u0000');
}

/** One comment's text, normalised the way a fingerprint would be - whitespace is not a difference of opinion. */
function textOf(finding) {
  return String(finding?.text ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * **How much of one dispatch's emission the pool already holds.**
 *
 * Two readings, because they answer different objections:
 *
 * - **positions** say whether the model looked at the same lines again. A high share means the dispatch is a re-reading of
 *   the same sites, which is not the same population a fresh emission would produce but is also not a replay;
 * - **texts** say whether the model said the same thing. A text that repeats byte-for-byte is a cached answer rather than
 *   a new draw, and a dispatch made of those would be a re-cut of the pool wearing a run id.
 *
 * The mean is taken over pull requests rather than over comments so that one large file cannot decide the figure.
 */
function emissionOverlap(poolFindings, heldOutFindings) {
  const byPull = (findings) => {
    const map = new Map();
    for (const finding of findings) {
      const pr = String(finding?.pr ?? '');
      if (!map.has(pr)) map.set(pr, { positions: new Set(), texts: new Set() });
      map.get(pr).positions.add(positionOf(finding));
      map.get(pr).texts.add(textOf(finding));
    }
    return map;
  };
  const left = byPull(poolFindings);
  const right = byPull(heldOutFindings);

  let jaccardSum = 0;
  let textSum = 0;
  let shared = 0;
  let identical = 0;
  const perPull = [];
  for (const [pr, mine] of right) {
    const theirs = left.get(pr);
    if (theirs === undefined) {
      perPull.push({
        pr,
        poolPositions: 0,
        heldOutPositions: mine.positions.size,
        jaccard: 0,
        textOverlap: 0,
      });
      continue;
    }
    shared += 1;
    const union = new Set([...mine.positions, ...theirs.positions]);
    const intersection = [...mine.positions].filter((key) => theirs.positions.has(key)).length;
    const jaccard = union.size === 0 ? 1 : intersection / union.size;
    const texts = [...mine.texts].filter((text) => theirs.texts.has(text)).length;
    const textOverlap = mine.texts.size === 0 ? 1 : texts / mine.texts.size;
    jaccardSum += jaccard;
    textSum += textOverlap;
    if (jaccard === 1 && textOverlap === 1) identical += 1;
    perPull.push({
      pr,
      poolPositions: theirs.positions.size,
      heldOutPositions: mine.positions.size,
      jaccard: Math.round(jaccard * 10_000) / 10_000,
      textOverlap: Math.round(textOverlap * 10_000) / 10_000,
    });
  }

  return {
    pullsCompared: shared,
    pullsOnlyInHeldOut: right.size - shared,
    /** **The figure that says the dispatch is not a replay**: 1 would mean every comment sits where the pool's does. */
    meanPositionJaccard: shared === 0 ? null : Math.round((jaccardSum / shared) * 10_000) / 10_000,
    meanTextOverlap: shared === 0 ? null : Math.round((textSum / shared) * 10_000) / 10_000,
    /** **The figure that says the dispatch is not a cached answer**: byte-identical emission on a pull request. */
    identicalPulls: identical,
    perPull: perPull.sort((a, b) => a.jaccard - b.jaccard),
  };
}

/**
 * **The set arithmetic, and the sentence it licenses.**
 *
 * `unreadRows` is `corpus \ (pool ∪ held-out)` and it is the only number that decides whether a future dispatch can buy a
 * row. Zero is not a failure - it is the finding: on this corpus the confirmation is an emission-level instrument, and the
 * price of a row-level one is a corpus this project does not have.
 */
export function corpusExhaustion({
  corpus = CORPUS_PATH,
  pool = POOL_PATH,
  heldOut = HELD_OUT_PATHS,
} = {}) {
  const index = JSON.parse(readFileSync(corpus, 'utf8'));
  const poolJson = JSON.parse(readFileSync(pool, 'utf8'));
  const corpusKeys = corpusRows(index);
  const corpusSet = new Set(corpusKeys);
  const poolKeys = poolRows(poolJson, pool);
  const poolSet = new Set(poolKeys);

  const dispatches = heldOut.map((path) => {
    const json = JSON.parse(readFileSync(path, 'utf8'));
    const rows = reviewedRows(json, path);
    const within = rows.filter((row) => poolSet.has(row)).length;
    const inCorpus = rows.filter((row) => corpusSet.has(row)).length;
    return {
      path,
      runId: String(json?.provenance?.runId ?? json?.corpusSlice?.runId ?? 'run'),
      slice: json?.corpusSlice ?? null,
      rows: rows.length,
      inCorpus,
      withinPool: within,
      newToPool: rows.length - within,
      /** An emission-level held-out is only a claim if the emission is new; this is its size. */
      emission: emissionOverlap(poolJson.rankedFindings ?? [], json.rankedFindings ?? []),
    };
  });

  const rowSet = new Set([
    ...poolKeys,
    ...dispatches.flatMap((dispatch) =>
      reviewedRows(JSON.parse(readFileSync(dispatch.path, 'utf8')), dispatch.path),
    ),
  ]);
  const unread = corpusKeys.filter((row) => !rowSet.has(row));
  const outsideCorpus = [...rowSet].filter((row) => !corpusSet.has(row));

  const reading = {
    version: EXHAUSTION_VERSION,
    /**
     * **The corpus index, named as an index and not as a `corpus` block.** A top-level `corpus` object is the shape
     * `corpus-provenance-gate.js` reads for a snapshot state, and this file is not a snapshot of a directory: it is a set
     * union over an index whose own bytes are pinned by `sourceSha256`. Two meanings for one key is how a gate starts
     * reporting on something it was never written for.
     */
    corpusIndex: {
      path: corpus,
      rows: corpusKeys.length,
      source: String(index?.source ?? ''),
      sourceSha256: String(index?.sourceSha256 ?? ''),
    },
    pool: {
      path: pool,
      rows: poolKeys.length,
      inCorpus: poolKeys.filter((row) => corpusSet.has(row)).length,
      missing: corpusKeys.filter((row) => !poolSet.has(row)),
    },
    dispatches,
    union: {
      rows: rowSet.size,
      /** **The number §273.6's premise needed**: corpus rows no artifact has read. */
      unreadRows: unread.length,
      unread,
      /** Rows an artifact reviewed that the corpus index does not name - a denominator that left the corpus. */
      outsideCorpus,
    },
    consequence: {
      rowLevelHeldOutAvailable: unread.length > 0,
      statement:
        unread.length > 0
          ? `A row-level held-out is still available: ${String(unread.length)} corpus rows are in no artifact.`
          : 'No row-level held-out is available on this corpus: every row is in the pool, so a confirmation is an emission-level instrument and its strength must be stated as one.',
      emissionStrength:
        dispatches.length === 0
          ? null
          : 'The emission is new when meanPositionJaccard < 1 and identicalPulls is 0; the gap from 1 is the size of the sampling variance on a row the pool already priced.',
    },
  };
  assertCorpusExhaustion(reading);
  return reading;
}

/**
 * **The identities, and the one a future round is most likely to break.**
 *
 * A later dispatch that reads a row outside the corpus would change the denominator without changing the index, and the
 * `outsideCorpus` list is how that is caught. A pool that stopped covering the corpus would make `unreadRows` positive and
 * the consequence sentence false while looking like progress.
 */
export function assertCorpusExhaustion(reading) {
  if (reading?.version !== EXHAUSTION_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this file's version`,
    );
  if (reading.corpusIndex.rows <= 0) throw new Error('a corpus with no rows prices nothing');
  if (reading.pool.inCorpus !== reading.pool.rows)
    throw new Error(
      `${String(reading.pool.rows - reading.pool.inCorpus)} pool rows are not corpus rows, so the pool is a different corpus`,
    );
  for (const dispatch of reading.dispatches) {
    if (dispatch.inCorpus !== dispatch.rows)
      throw new Error(
        `${dispatch.path} reviewed ${String(dispatch.rows - dispatch.inCorpus)} rows outside the corpus`,
      );
    if (dispatch.emission.identicalPulls !== 0)
      throw new Error(
        `${dispatch.path} repeats ${String(dispatch.emission.identicalPulls)} pull requests byte for byte, so it is a re-cut and not an emission`,
      );
    if (
      dispatch.emission.meanPositionJaccard !== null &&
      dispatch.emission.meanPositionJaccard >= 1
    )
      throw new Error(
        `${dispatch.path} emits every comment where the pool emits it, so it holds nothing out`,
      );
  }
  const claimed = reading.corpusIndex.rows - reading.union.unreadRows;
  if (reading.union.rows !== claimed)
    throw new Error(
      `the union says ${String(reading.union.rows)} rows and the corpus minus unread says ${String(claimed)}`,
    );
  if (reading.union.outsideCorpus.length !== 0)
    throw new Error(
      `${String(reading.union.outsideCorpus.length)} rows were reviewed that the corpus does not name`,
    );
  if (reading.consequence.rowLevelHeldOutAvailable !== reading.union.unreadRows > 0)
    throw new Error('the consequence sentence disagrees with the arithmetic beside it');
  return `${String(reading.corpusIndex.rows)} corpus rows, ${String(reading.pool.rows)} in the pool, ${String(
    reading.union.unreadRows,
  )} unread`;
}

function main() {
  const args = process.argv.slice(2);
  const wants = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? null : args[at + 1];
  };
  const reading = corpusExhaustion();
  const out = wants('--out');
  if (out !== null) writeFileSync(out, `${JSON.stringify(reading, null, 2)}\n`);
  const check = wants('--check');
  if (check !== null && readFileSync(check, 'utf8') !== `${JSON.stringify(reading, null, 2)}\n`)
    throw new Error(`the bytes of ${check} are not this run's`);
  const assert = wants('--assert');
  if (assert !== null) assertCorpusExhaustion(JSON.parse(readFileSync(assert, 'utf8')));
  process.stdout.write(`${assertCorpusExhaustion(reading)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
