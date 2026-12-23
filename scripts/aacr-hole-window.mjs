#!/usr/bin/env node
// @code-analyzer — Which contiguous dispatch window closes the most holes in the competitor record
//
// **A hole in the record is the only row a later run buys again.** `benchmarks/aacr/competitor-baseline.json` covers
// 165 of the AACR pool's 196 pull requests after the 2026-12-22 merge; the 31 that remain are named one by one in
// `provenance.knownAbsences`, and a window of the workflow's `skip_pull_requests` / `max_pull_requests` pair replays
// every row the file already holds and records only the holes it crosses.
//
//     node scripts/aacr-hole-window.mjs \
//       --pool benchmarks/aacr-pool-196.json \
//       --baseline benchmarks/aacr/competitor-baseline.json \
//       --corpus benchmarks/aacr/corpus-index.json \
//       --unreachable benchmarks/aacr/unreachable-rows.json \
//       --window 25
//
// **The answer key is not uniform across the holes**: a window that closes one pull request holding 21 reference
// comments buys more of the benchmark than a window that closes three holding six. So the windows are ranked on the
// goldens their holes hold, then holes closed, then fewer blocked rows, then the smaller skip - a total order over the
// committed files, so the recommendation is reproducible rather than a search over an unordered map. Blocked rows come
// before skip because a known-unreachable row inside a window is a retry with no purchase behind it: two windows that
// close the same holes are not equal when one of them also re-runs a row already written off.
//
// **A hole a remote no longer serves is not a purchase.** A corpus row pins a commit range; when GitHub rejects that
// range with `upload-pack: not our ref` the run artifact records `stage: range`. The optional `--unreachable` list
// names those rows with the same golden count, so they stay in the record's hole count but are not counted as a window
// it can close. Parse failures are not excluded: a later run can parse successfully.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const HOLE_WINDOW_VERSION = 'aacr-hole-window-v1';

/** The default window is the 25-pull-request slice the 2026-12-22 same-LLM run used. */
const DEFAULT_WINDOW = 25;

/** How many ranked windows the reading carries beside the best one. */
const DEFAULT_TOP = 5;

const USAGE =
  'usage: node scripts/aacr-hole-window.mjs --pool <pool.json> --baseline <record.json> ' +
  '--corpus <corpus-index.json> [--unreachable <rows.json>] [--window 25] [--top 5] [--json] [--out <file.json>]\n';

/**
 * **The corpus order the workflow slices by**, with each row's position in it.
 *
 * `entries` is an object keyed `'0'..'N'` in `benchmarks/aacr/corpus-index.json`; sorting the keys numerically is the
 * order `aacr-bench.mjs` reads with `allRows.slice(SKIP_PRS, SKIP_PRS + MAX_PRS)`. An array form is accepted for a
 * fixture, where the order is already the array's.
 */
function corpusRows(corpus) {
  const entries = corpus?.entries;
  if (entries === null || typeof entries !== 'object')
    throw new Error('the corpus index holds no `entries` object, so there is no order to slice');
  const keys = Array.isArray(entries)
    ? entries.map((_, index) => String(index))
    : Object.keys(entries).sort((left, right) => Number(left) - Number(right));
  return keys.map((key, index) => {
    const entry = entries[key];
    const url = entry?.githubPrUrl;
    if (typeof url !== 'string' || url === '')
      throw new Error(
        `the corpus entry at index ${String(index)} names no pull request, so a window there would be a hole with no key`,
      );
    return { index, url };
  });
}

/**
 * **The reading, from the three committed files and nothing else.**
 *
 * `pool` decides how many reference comments each pull request holds - the same `goldensByPull` denominator
 * `like-for-like.mjs` scores against - and its key set must be the corpus's, or a window over one would be a window
 * over the other. `baseline` decides which rows the record already holds. `window` is in pull requests.
 */
export function holeWindows({
  pool,
  baseline,
  corpus,
  unreachable = null,
  window = DEFAULT_WINDOW,
  top = DEFAULT_TOP,
}) {
  const rows = corpusRows(corpus);
  const total = rows.length;
  if (!Number.isInteger(window) || window < 1 || window > total)
    throw new Error(
      `the window is ${String(window)}; it must be a whole number between 1 and ${String(total)}, because a window ` +
        'outside the selection describes rows that do not exist',
    );
  if (!Number.isInteger(top) || top < 1)
    throw new Error(`top is ${String(top)}; it must be a positive whole number of ranked windows`);

  const goldensByPull = pool?.goldensByPull;
  if (goldensByPull === null || typeof goldensByPull !== 'object')
    throw new Error('the pool holds no `goldensByPull` object, so no hole carries a weight');
  const pulls = baseline?.pulls;
  if (pulls === null || typeof pulls !== 'object')
    throw new Error('the record has no `pulls` object to read, so every row would read as a hole');

  const poolKeys = Object.keys(goldensByPull).sort();
  const corpusKeys = rows.map((row) => row.url).sort();
  if (
    poolKeys.length !== corpusKeys.length ||
    poolKeys.some((key, index) => key !== corpusKeys[index])
  )
    throw new Error(
      `the corpus index holds ${String(corpusKeys.length)} pull requests and the pool holds ` +
        `${String(poolKeys.length)}, and they are not the same set, so a window over one would be a window over the other`,
    );

  const goldensOf = new Map(
    rows.map((row) => {
      const raw = goldensByPull[row.url];
      const goldens = Number(raw);
      if (!Number.isFinite(goldens) || goldens < 0 || !Number.isInteger(goldens))
        throw new Error(
          `the pool gives ${String(raw)} reference comments for ${row.url}, which is not a count`,
        );
      return [row.url, goldens];
    }),
  );

  const blocked = new Map();
  if (unreachable !== null && unreachable !== undefined) {
    const listed = unreachable?.rows;
    if (!Array.isArray(listed))
      throw new Error(
        'the unreachable list holds no `rows` array, so no row can be excluded safely',
      );
    const corpusUrls = new Set(rows.map((row) => row.url));
    for (const entry of listed) {
      const url = entry?.githubPrUrl;
      if (typeof url !== 'string' || url === '')
        throw new Error('an unreachable row names no pull request, so its exclusion has no key');
      if (!corpusUrls.has(url))
        throw new Error(
          `the unreachable list names ${url}, which is not a pull request in the corpus, so it excludes nothing`,
        );
      if (blocked.has(url)) throw new Error(`the unreachable list names ${url} more than once`);
      const goldens = Number(entry?.goldens);
      const poolGoldens = goldensOf.get(url);
      if (!Number.isInteger(goldens) || goldens !== poolGoldens)
        throw new Error(
          `the unreachable list gives ${String(entry?.goldens)} reference comments for ${url} while the pool ` +
            `gives ${String(poolGoldens)}, so the two files disagree on the row`,
        );
      blocked.set(url, { githubPrUrl: url, goldens, run: entry?.run ?? null });
    }
  }

  const holes = rows.filter((row) => !(row.url in pulls));
  const reachableHoles = holes.filter((row) => !blocked.has(row.url));
  const heldRows = rows.filter((row) => row.url in pulls);
  const sumOf = (rows_) => rows_.reduce((sum, row) => sum + (goldensOf.get(row.url) ?? 0), 0);

  const candidates = [];
  for (let skip = 0; skip + window <= total; skip += 1) {
    const slice = rows.slice(skip, skip + window);
    const sliceBlocked = slice.filter((row) => !(row.url in pulls) && blocked.has(row.url));
    const closes = slice
      .filter((row) => !(row.url in pulls) && !blocked.has(row.url))
      .map((row) => ({
        index: row.index,
        githubPrUrl: row.url,
        goldens: goldensOf.get(row.url) ?? 0,
      }));
    if (closes.length === 0) continue;
    candidates.push({
      skip,
      max: window,
      pullRequests: window,
      holesClosed: closes.length,
      holesOutOf: holes.length,
      goldensRecovered: closes.reduce((sum, row) => sum + row.goldens, 0),
      replayedRows: window - closes.length - sliceBlocked.length,
      blockedRows: sliceBlocked.length,
      blocked: sliceBlocked.map((row) => ({
        index: row.index,
        githubPrUrl: row.url,
        goldens: goldensOf.get(row.url) ?? 0,
        run: blocked.get(row.url)?.run ?? null,
      })),
      recordedRows: closes.length,
      closes,
      dispatch: {
        workflow: 'aacr-bench.yml',
        inputs: {
          dataset: 'aacr',
          competitor: 'record',
          skip_pull_requests: String(skip),
          max_pull_requests: String(window),
        },
      },
    });
  }
  candidates.sort(
    (left, right) =>
      right.goldensRecovered - left.goldensRecovered ||
      right.holesClosed - left.holesClosed ||
      left.blockedRows - right.blockedRows ||
      left.skip - right.skip,
  );

  const ranked = candidates.slice(0, top);
  return {
    version: HOLE_WINDOW_VERSION,
    comment: [
      '**Which contiguous dispatch window buys the most of the AACR answer key per row.**',
      '',
      'Read from `benchmarks/aacr-pool-196.json`, `benchmarks/aacr/competitor-baseline.json` and',
      "`benchmarks/aacr/corpus-index.json`; no model is called and nothing is bought. A window is the workflow's",
      '`skip_pull_requests` / `max_pull_requests` pair over the corpus order, so it replays every row the record',
      'already holds and records only the holes it crosses. Windows are ranked on the goldens their holes hold, then',
      'holes closed, then fewer blocked rows, then the smaller skip.',
    ],
    corpus: {
      rows: total,
      source: typeof corpus?.source === 'string' ? corpus.source : null,
      sha256: typeof corpus?.sourceSha256 === 'string' ? corpus.sourceSha256 : null,
    },
    record: {
      pullRequests: total,
      covered: heldRows.length,
      holes: holes.length,
      goldensHeld: sumOf(heldRows),
      goldensMissing: sumOf(holes),
      unreachableHoles: blocked.size,
      unreachableGoldens: sumOf(holes.filter((row) => blocked.has(row.url))),
      reachableHoles: reachableHoles.length,
      reachableGoldensMissing: sumOf(reachableHoles),
    },
    unreachable: {
      pullRequests: blocked.size,
      goldens: sumOf(holes.filter((row) => blocked.has(row.url))),
      rows: rows
        .filter((row) => blocked.has(row.url))
        .map((row) => ({
          index: row.index,
          githubPrUrl: row.url,
          goldens: goldensOf.get(row.url) ?? 0,
          run: blocked.get(row.url)?.run ?? null,
        })),
    },
    window,
    best: ranked[0] ?? null,
    candidates: ranked,
    whatThisIsNot: [
      'it does not price the window: a recorded row is what the bill is made of, and the bill is read from the run artifact, not from this arithmetic',
      "it does not buy anything or edit the record: merging a run's rows is `scripts/aacr-competitor-merge.mjs`",
      'a row is excluded as unreachable only when the committed list names it with the same golden count; a parse failure stays a hole because a retry can close it',
    ],
  };
}

/** The line a reader pastes into a dispatch, or the reason there is none. */
export function recommendationOf(reading) {
  const record = reading.record;
  const best = reading.best;
  if (best === null || best === undefined) {
    if (record.holes > 0)
      return (
        `AACR-HOLE-WINDOW ${String(record.holes)} hole(s) in ${String(record.pullRequests)} pull request(s) · ` +
        'every one is excluded as unreachable, so no window can close a row'
      );
    return `AACR-HOLE-WINDOW no hole in ${String(record.pullRequests)} pull request(s); every row has a verdict`;
  }
  const excluded =
    record.unreachableHoles > 0
      ? ` · ${String(record.unreachableHoles)} unreachable hole(s) excluded`
      : '';
  return (
    `AACR-HOLE-WINDOW ${String(record.holes)} hole(s) in ${String(record.pullRequests)} pull request(s) · best window ` +
    `skip ${String(best.skip)} max ${String(best.max)} closes ${String(best.holesClosed)} hole(s) for ` +
    `${String(best.goldensRecovered)} goldens (${String(best.replayedRows)} replay, ${String(best.recordedRows)} ` +
    `record) · dispatch ${best.dispatch.workflow} ` +
    Object.entries(best.dispatch.inputs)
      .map(([name, value]) => `${name}=${value}`)
      .join(' ') +
    excluded
  );
}

function parseArguments(argv) {
  const options = {
    pool: '',
    baseline: '',
    corpus: '',
    unreachable: '',
    window: null,
    top: null,
    json: false,
    out: '',
    help: false,
  };
  for (let at = 0; at < argv.length; at += 1) {
    const token = argv[at];
    if (token === '--pool') options.pool = argv[(at += 1)] ?? '';
    else if (token === '--baseline') options.baseline = argv[(at += 1)] ?? '';
    else if (token === '--corpus') options.corpus = argv[(at += 1)] ?? '';
    else if (token === '--unreachable') options.unreachable = argv[(at += 1)] ?? '';
    else if (token === '--window') options.window = Number(argv[(at += 1)] ?? '');
    else if (token === '--top') options.top = Number(argv[(at += 1)] ?? '');
    else if (token === '--out') options.out = argv[(at += 1)] ?? '';
    else if (token === '--json') options.json = true;
    else if (token === '--help' || token === '-h') options.help = true;
    else if (token.startsWith('-')) throw new Error(`unknown argument "${token}"`);
  }
  return options;
}

function main(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    process.stderr.write(`${String(error?.message ?? error)}\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }
  if (options.pool === '' || options.baseline === '' || options.corpus === '') {
    process.stderr.write(USAGE);
    process.exitCode = 2;
    return;
  }
  const read = (path) => JSON.parse(readFileSync(resolve(path), 'utf8'));
  const reading = holeWindows({
    pool: read(options.pool),
    baseline: read(options.baseline),
    corpus: read(options.corpus),
    ...(options.unreachable === '' ? {} : { unreachable: read(options.unreachable) }),
    ...(options.window === null ? {} : { window: options.window }),
    ...(options.top === null ? {} : { top: options.top }),
  });
  const text = `${JSON.stringify(reading, null, 2)}\n`;
  if (options.out !== '') writeFileSync(resolve(options.out), text);
  if (options.json) process.stdout.write(text);
  else process.stdout.write(`${recommendationOf(reading)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2));
