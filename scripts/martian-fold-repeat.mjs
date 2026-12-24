#!/usr/bin/env node
// @code-analyzer — The run-to-run spread of the confirmed fold arm, read from two judged matrices at $0
//
// **The measurement §376 pre-registered.** The §374 union prediction read all 0.4244 / Core 0.4316; the §375
// confirmation (run `51382718230`) read 0.4138 / 0.4204 - 1.06 / 1.12 points below it - and the §377 decomposition
// showed the miss is half denominator (175 comments against 171) and half credit (72 true positives against 73), with
// the confirmed run differing from the frozen prediction matrix in 31 of 50 pull requests. One reading cannot tell
// whether a 1.1-point miss is regeneration noise or a property of folded text, so §376 pre-registered a repeat of the
// identical arm with a decision rule fixed before the dispatch.
//
// **This file applies that rule.** It reads two judged matrices of the same arm (R2 and R3) with their fold-flag
// readings and the committed golden categories, calls no model, and publishes: each run's reading on all 173 and
// Core 158 goldens; the spread of F1 and of comment counts; how much of the two runs agrees (per-pull-request comment
// counts, commented-path Jaccard, and the overlap of the goldens each run's maximum matching covers); and the rule of
// §376 (A: spread at or below the miss, B: spread above the board's resolution 0.0388, C: between).
//
//     node scripts/martian-fold-repeat.mjs --out benchmarks/martian-fold-repeat.json
//     node scripts/martian-fold-repeat.mjs --check benchmarks/martian-fold-repeat.json
//     node scripts/martian-fold-repeat.mjs --assert benchmarks/martian-fold-repeat.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The §375 confirmation run `51382718230` and its judged matrix and fold flags. */
export const FIRST_MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent-fold.json';
export const FIRST_FLAGS_PATH = 'benchmarks/martian-fold-flags-agent-fold.json';

/** The §376 repeat (R3) and its judged matrix and fold flags. */
export const SECOND_MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent-fold-r3.json';
export const SECOND_FLAGS_PATH = 'benchmarks/martian-fold-flags-agent-fold-r3.json';

export const READING_VERSION = 'martian-fold-repeat-v1';

/** The unchanged target floors on this board. */
export const FLOORS = Object.freeze({ all: 0.3858, core: 0.3735 });

/** The §376 decision boundaries: Rule A at or below the predicted miss, Rule B at the board's resolution. */
export const MISS_BOUND = Object.freeze({ all: 0.0106, core: 0.0112 });
export const RESOLUTION = 0.0388;

const rate = (value) => Math.round(value * 10_000) / 10_000;
const points = (value) => Math.round(value * 10_000) / 100;

/** Emitted matrix rows of one pull request. */
function emittedRowsOf(pr) {
  const rows = pr?.tools?.['agentix-e']?.rows;
  if (!Array.isArray(rows))
    throw new Error('a curve matrix has no agentix-e rows for a pull request');
  return rows.filter((row) => row?.emitted !== false);
}

function remap(matches, profile, index) {
  const out = new Set();
  for (const golden of matches ?? []) {
    const mapped = profile === 'all' ? golden : index.get(golden);
    if (mapped !== undefined) out.add(mapped);
  }
  return [...out];
}

function reading(edges, goldens) {
  const comments = edges.length;
  const truePositives = matchingOf(edges.map((matches) => ({ matches }))).truePositives;
  const precision = comments === 0 ? 0 : truePositives / comments;
  const recall = goldens === 0 ? 0 : truePositives / goldens;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    comments,
    truePositives,
    goldens,
    precision: rate(precision),
    recall: rate(recall),
    f1: rate(f1),
  };
}

/**
 * **One run's reading over all pull requests: counts, per-pull-request paths, comments and matched goldens.**
 *
 * Matching is per pull request, so the matched sets are collected per pull request and the profile re-index is done
 * before the matching, exactly as the published records do.
 */
export function runReading({ matrix, flags, categories }) {
  const urls = Object.keys(matrix?.prs ?? {});
  if (urls.length === 0) throw new Error('the run matrix holds no pull requests');
  if (Object.keys(flags?.prs ?? {}).length !== urls.length)
    throw new Error('the fold flags and the run matrix cover a different number of pull requests');
  const total = { comments: 0, truePositives: 0, goldens: 0 };
  const core = { comments: 0, truePositives: 0, goldens: 0 };
  const paths = new Map();
  const commentCounts = new Map();
  const matched = new Map();
  for (const url of urls) {
    const cats = categories?.[url];
    if (!Array.isArray(cats))
      throw new Error(`the run matrix names ${url}, which the golden corpus does not hold`);
    const index = profileIndex(cats, 'core');
    const emitted = emittedRowsOf(matrix.prs[url]);
    const concerns = flags.prs[url];
    if (!Array.isArray(concerns) || concerns.length !== emitted.length)
      throw new Error(`${url}: the fold flags do not describe the emitted comments`);
    const allEdges = emitted.map((row) => remap(row.matches, 'all', index));
    const coreEdges = emitted.map((row) => remap(row.matches, 'core', index));
    const allRead = reading(allEdges, cats.length);
    const coreRead = reading(coreEdges, index.size);
    total.comments += allRead.comments;
    total.truePositives += allRead.truePositives;
    total.goldens += allRead.goldens;
    core.comments += coreRead.comments;
    core.truePositives += coreRead.truePositives;
    core.goldens += coreRead.goldens;
    paths.set(url, new Set(emitted.map((row) => row.path)));
    commentCounts.set(url, emitted.length);
    for (const golden of matchingOf(allEdges.map((matches) => ({ matches }))).owners.keys())
      matched.set(`${url}#${golden}`, true);
  }
  return {
    reading: {
      comments: total.comments,
      truePositives: total.truePositives,
      goldens: total.goldens,
      precision: rate(total.truePositives / Math.max(total.comments, 1)),
      recall: rate(total.truePositives / Math.max(total.goldens, 1)),
      f1: rate((2 * total.truePositives) / Math.max(total.comments + total.goldens, 1)),
      coreComments: core.comments,
      coreTruePositives: core.truePositives,
      coreGoldens: core.goldens,
      corePrecision: rate(core.truePositives / Math.max(core.comments, 1)),
      coreRecall: rate(core.truePositives / Math.max(core.goldens, 1)),
      coreF1: rate((2 * core.truePositives) / Math.max(core.comments + core.goldens, 1)),
    },
    paths,
    commentCounts,
    matched,
  };
}

const RULES = {
  A: 'the repeat lands within the predicted miss (|delta| <= 0.0106 all and <= 0.0112 Core): the prediction miss is inside the run-to-run band and is attributed to regeneration rather than to the judge',
  B: 'the repeat differs from the first reading by more than the board resolution (0.0388): the fold clearance is not reproducible at this resolution and the measured clearance stands as one-run evidence',
  C: 'the spread is between the predicted miss and the board resolution: it is reported as a measured band on the folded arm',
};

/** **The two runs, their spread and agreement, and the §376 rule.** */
export function repeatReading({ first, second, categories }) {
  const a = runReading({ matrix: first.matrix, flags: first.flags, categories });
  const b = runReading({ matrix: second.matrix, flags: second.flags, categories });
  const urls = [...a.paths.keys()];
  if (urls.length !== b.paths.size)
    throw new Error('the two runs cover a different number of pull requests');
  let same = 0;
  let different = 0;
  let absDelta = 0;
  let maxAbsDelta = 0;
  let sharedPaths = 0;
  let unionPaths = 0;
  for (const url of urls) {
    if (!b.paths.has(url)) throw new Error(`the second run has no row for ${url}`);
    const delta = (b.commentCounts.get(url) ?? 0) - (a.commentCounts.get(url) ?? 0);
    if (delta === 0) same += 1;
    else different += 1;
    absDelta += Math.abs(delta);
    maxAbsDelta = Math.max(maxAbsDelta, Math.abs(delta));
    const pa = a.paths.get(url) ?? new Set();
    const pb = b.paths.get(url) ?? new Set();
    for (const path of pa) if (pb.has(path)) sharedPaths += 1;
    unionPaths += new Set([...pa, ...pb]).size;
  }
  const matchedShared = [...a.matched.keys()].filter((key) => b.matched.has(key)).length;
  const matchedUnion = new Set([...a.matched.keys(), ...b.matched.keys()]).size;
  const spreadF1 = rate(b.reading.f1 - a.reading.f1);
  const spreadCore = rate(b.reading.coreF1 - a.reading.coreF1);
  const rule =
    Math.abs(spreadF1) <= MISS_BOUND.all && Math.abs(spreadCore) <= MISS_BOUND.core
      ? 'A'
      : Math.abs(spreadF1) > RESOLUTION || Math.abs(spreadCore) > RESOLUTION
        ? 'B'
        : 'C';
  const floors = { ...FLOORS };
  const clears = (r) => r.f1 >= floors.all && r.coreF1 >= floors.core;
  const record = {
    version: READING_VERSION,
    comment: [
      '**The run-to-run spread of the confirmed fold arm, applying the rule §376 pre-registered.** Inputs: the two',
      'judged matrices of the same arm (R2 and R3), their fold-flag readings and the committed golden categories. No',
      'model is called. The spread is the second run minus the first; agreement is per-pull-request comment counts,',
      "commented-path Jaccard and the overlap of the goldens each run's maximum matching covers.",
    ],
    source: {
      firstMatrix: FIRST_MATRIX_PATH,
      firstFlags: FIRST_FLAGS_PATH,
      secondMatrix: SECOND_MATRIX_PATH,
      secondFlags: SECOND_FLAGS_PATH,
      firstRun: String(first.flags?.run ?? ''),
      secondRun: String(second.flags?.run ?? ''),
      pullRequests: urls.length,
    },
    floors,
    missBound: { ...MISS_BOUND },
    resolution: RESOLUTION,
    first: { ...a.reading, clearsBothFloors: clears(a.reading) },
    second: { ...b.reading, clearsBothFloors: clears(b.reading) },
    spread: {
      f1: spreadF1,
      coreF1: spreadCore,
      comments: b.reading.comments - a.reading.comments,
      truePositives: b.reading.truePositives - a.reading.truePositives,
      coreTruePositives: b.reading.coreTruePositives - a.reading.coreTruePositives,
    },
    agreement: {
      sameCount: same,
      differentCount: different,
      meanAbsDelta: rate(absDelta / urls.length),
      maxAbsDelta,
      sharedPaths,
      unionPaths,
      pathJaccard: rate(sharedPaths / Math.max(unionPaths, 1)),
      matchedShared,
      matchedUnion,
      matchedJaccard: rate(matchedShared / Math.max(matchedUnion, 1)),
      shareOfFirstMatched: rate(matchedShared / Math.max(a.reading.truePositives, 1)),
    },
    rule: { name: rule, text: RULES[rule] },
    bothClearFloors: clears(a.reading) && clears(b.reading),
    verdict:
      `two runs of the folded arm: ${a.reading.f1.toFixed(4)} / ${a.reading.coreF1.toFixed(4)} and ` +
      `${b.reading.f1.toFixed(4)} / ${b.reading.coreF1.toFixed(4)}; spread ${points(spreadF1).toFixed(2)} / ` +
      `${points(spreadCore).toFixed(2)} points, comments ${String(b.reading.comments - a.reading.comments)}, ` +
      `path Jaccard ${rate(sharedPaths / Math.max(unionPaths, 1)).toFixed(4)}, matched-golden overlap ` +
      `${String(matchedShared)}/${String(matchedUnion)}; rule ${rule}`,
  };
  return record;
}

/** The record's own arithmetic, checked. */
export function assertRepeat(record) {
  if (record?.version !== READING_VERSION)
    throw new Error(`unknown reading version ${JSON.stringify(record?.version)}`);
  const { first, second, spread, agreement, rule, floors, source } = record;
  const ownF1 = (tp, comments, goldens) => rate((2 * tp) / (comments + goldens));
  for (const [name, row] of [
    ['first', first],
    ['second', second],
  ])
    if (row.f1 !== ownF1(row.truePositives, row.comments, row.goldens))
      throw new Error(`the ${name} all F1 is not its own two counts`);
  if (first.coreF1 !== ownF1(first.coreTruePositives, first.coreComments, first.coreGoldens))
    throw new Error('the first Core F1 is not its own two counts');
  if (second.coreF1 !== ownF1(second.coreTruePositives, second.coreComments, second.coreGoldens))
    throw new Error('the second Core F1 is not its own two counts');
  if (spread.f1 !== rate(second.f1 - first.f1))
    throw new Error('the F1 spread is not second minus first');
  if (spread.coreF1 !== rate(second.coreF1 - first.coreF1))
    throw new Error('the Core spread is not second minus first');
  if (spread.comments !== second.comments - first.comments)
    throw new Error('the comment spread is not second minus first');
  if (spread.truePositives !== second.truePositives - first.truePositives)
    throw new Error('the true-positive spread is not second minus first');
  if (agreement.sameCount + agreement.differentCount !== source.pullRequests)
    throw new Error('the comment-count agreement does not cover every pull request');
  if (agreement.pathJaccard !== rate(agreement.sharedPaths / Math.max(agreement.unionPaths, 1)))
    throw new Error('the path overlap is not shared over union');
  if (
    agreement.matchedJaccard !== rate(agreement.matchedShared / Math.max(agreement.matchedUnion, 1))
  )
    throw new Error('the matched overlap is not shared over union');
  if (agreement.matchedShared > Math.min(first.truePositives, second.truePositives))
    throw new Error('the matched overlap exceeds the smaller run');
  const expected =
    Math.abs(spread.f1) <= record.missBound.all && Math.abs(spread.coreF1) <= record.missBound.core
      ? 'A'
      : Math.abs(spread.f1) > record.resolution || Math.abs(spread.coreF1) > record.resolution
        ? 'B'
        : 'C';
  if (rule?.name !== expected) throw new Error('the rule named is not the rule the spread fires');
  for (const row of [first, second])
    if (row.clearsBothFloors !== (row.f1 >= floors.all && row.coreF1 >= floors.core))
      throw new Error('a run claims a floor verdict its own F1 denies');
  return (
    `fold repeat green: ${first.f1.toFixed(4)} / ${first.coreF1.toFixed(4)} and ${second.f1.toFixed(4)} / ` +
    `${second.coreF1.toFixed(4)}, spread ${String(spread.f1)} / ${String(spread.coreF1)}, rule ${String(rule?.name)}`
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    firstMatrix: FIRST_MATRIX_PATH,
    firstFlags: FIRST_FLAGS_PATH,
    secondMatrix: SECOND_MATRIX_PATH,
    secondFlags: SECOND_FLAGS_PATH,
    corpus: 'benchmarks/martian/golden_comments',
    out: '',
    check: '',
    assert: '',
  };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--first-matrix') options.firstMatrix = value;
    else if (flag === '--first-flags') options.firstFlags = value;
    else if (flag === '--second-matrix') options.secondMatrix = value;
    else if (flag === '--second-flags') options.secondFlags = value;
    else if (flag === '--corpus') options.corpus = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    at += 1;
  }
  return options;
}

function main(argv) {
  const options = argumentsOf(argv);
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-fold-repeat.mjs [--first-matrix <json>] [--first-flags <json>] ' +
        '[--second-matrix <json>] [--second-flags <json>] [--corpus <dir>] [--out <json>] [--check <json>] ' +
        '[--assert <json>]\n',
    );
    process.exit(2);
  }
  const record = repeatReading({
    first: {
      matrix: JSON.parse(readFileSync(local(options.firstMatrix), 'utf8')),
      flags: JSON.parse(readFileSync(local(options.firstFlags), 'utf8')),
    },
    second: {
      matrix: JSON.parse(readFileSync(local(options.secondMatrix), 'utf8')),
      flags: JSON.parse(readFileSync(local(options.secondFlags), 'utf8')),
    },
    categories: goldenCategoriesOf(local(options.corpus)),
  });
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-FOLD-REPEAT ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the two matrices, flags and corpus differ\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
    process.stdout.write(`${assertRepeat(JSON.parse(rendered))}\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertRepeat(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-FOLD-REPEAT ${record.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
