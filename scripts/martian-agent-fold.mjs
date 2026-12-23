#!/usr/bin/env node
// @code-analyzer — What the reading agent's comments would read if folded per file, priced before the device is bought
//
// **The gap this file prices.** The reading agent arm (`agent: on`, run `51220834459`, §349) reads all 50 Martian pull
// requests at all F1 0.3810 / Core 0.3852: the Core floor 0.3735 is cleared by 1.17 points, **all is 0.48 points short**
// (0.3810 against 0.3858). Its 247 comments earn 80 true positives and carry 167 false ones. No cut of the same rows
// closes that gap: the R-320 artifact judged the whole pre-cap pool (258 rows, 82 true positives reachable), and neither
// dropping a severity band, a score band, a text feature, a file class nor raising the per-pull-request budget clears
// 0.3858 - the best of them, dropping the 3 configuration rows, reads 0.3837.
//
// **A fold is not a cut.** `foldSites` (`packages/intelligence/src/review/llm/fold-same-site.ts`) already merges the
// concerns on one site into one comment for the five-lane reviewer - *"the second concern at a site costs 0.164 a
// comment as an append and nothing at all as part of a comment"* - and this repository's own rule for a fold is that it
// credits the union of its members' verdicts. The reading agent does not fold: it files per finding, so two comments
// on one file cost two denominators and can lose one to the per-pull-request cap. **Folding every comment of a path
// into one comment keeps every claim and removes one denominator per merge.** Under the board's own maximum matching a
// folded comment is still at most one true positive, so the fold trades a covered golden for a false positive: it wins
// when the members it merges covered fewer goldens than the comments it removes.
//
// **What this file is not.** It is an arithmetic re-derivation of verdicts the run already paid for, with the same
// union rule the AACR fold is read by - an estimate, not a measurement. The judged pairs belong to the individual
// comments; a folded comment is new text and its verdicts would be new questions. So the window curve below is the
// prediction a paid confirmation (`agent_fold: file`) tests, and the confirmation alone moves a floor.
//
// Every number is a function of committed artifacts and the committed golden categories, so it recomputes at $0:
//
//     node scripts/martian-agent-fold.mjs --out benchmarks/martian-agent-fold.json
//     node scripts/martian-agent-fold.mjs --check benchmarks/martian-agent-fold.json
//     node scripts/martian-agent-fold.mjs --assert benchmarks/martian-agent-fold.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The artifact this reading stands on: the R-320 agent arm's pre-cap judged pool. */
export const MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent.json';

/**
 * **The line window a fold merges across, in the order the curve is published.** `0` is the shipped arm (nothing is
 * folded, since no two emitted comments share a line) and `'file'` folds every comment of a path. A window is the
 * largest line gap between two consecutive comments of one path that still merge.
 */
export const FOLD_WINDOWS = Object.freeze([0, 1, 2, 3, 4, 6, 8, 12, 24, 'file']);

/** The arm the paid confirmation is pre-registered to buy: one comment per file. */
export const REGISTERED_WINDOW = 'file';

/** The target floors on this board, unchanged since R-314. */
export const FLOORS = Object.freeze({ all: 0.3858, core: 0.3735 });

export const READING_VERSION = 'martian-agent-fold-v1';

const rate = (value) => Math.round(value * 10_000) / 10_000;
const points = (value) => Math.round(value * 10_000) / 100;

/**
 * **Group one pull request's emitted comments into the comments a fold would post.**
 *
 * Rows are ordered by path and then by line, because a fold merges a path's line-ordered comments and the artifact's
 * order is arrival order, not line order. A cluster is consecutive on one path, so the fold never reorders comments
 * across files: the first comment of a cluster is its anchor and keeps the anchor's line, severity, category and voice.
 */
export function clustersOf(rows, window) {
  const ordered = rows
    .map((row, at) => ({ row, at }))
    .sort((a, b) =>
      a.row.path < b.row.path
        ? -1
        : a.row.path > b.row.path
          ? 1
          : a.row.line - b.row.line || a.at - b.at,
    );
  const clusters = [];
  for (const { row } of ordered) {
    const last = clusters[clusters.length - 1];
    const joins =
      last !== undefined &&
      last[0].path === row.path &&
      (window === 'file' || row.line - last[last.length - 1].line <= window);
    if (joins) last.push(row);
    else clusters.push([row]);
  }
  return clusters;
}

/** One fold's reading on one profile: comments posted, goldens covered by maximum matching, and the three metrics. */
function readProfile(clusters, categories, profile) {
  const index = profileIndex(categories, profile);
  const edges = clusters.map((members) => {
    const matched = new Set();
    for (const member of members)
      for (const golden of member.matches ?? []) {
        const remapped = profile === 'all' ? golden : index.get(golden);
        if (remapped !== undefined) matched.add(remapped);
      }
    return [...matched];
  });
  const comments = edges.length;
  const truePositives = matchingOf(edges.map((matches) => ({ matches }))).truePositives;
  const goldens = profile === 'all' ? categories.length : index.size;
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
 * **The whole curve over one pre-cap agent matrix.** Every pull request's emitted rows are folded at each window and
 * scored on both denominators from the same verdict table - no model, no re-judgement, no rounding before the sum.
 */
export function foldCurve({ matrix, categories }) {
  const prs = matrix?.prs ?? {};
  const urls = Object.keys(prs);
  if (urls.length === 0) throw new Error('the matrix holds no pull requests');
  const windows = [];
  for (const window of FOLD_WINDOWS) {
    let all = null;
    let core = null;
    const folded = { sites: 0, concerns: 0, removed: 0 };
    for (const url of urls) {
      const cats = categories[url];
      if (!Array.isArray(cats))
        throw new Error(`the matrix names ${url}, which the committed golden corpus does not hold`);
      const rows = (prs[url]?.tools?.['agentix-e']?.rows ?? []).filter(
        (row) => row?.emitted !== false,
      );
      const clusters = clustersOf(rows, window);
      for (const cluster of clusters) {
        if (cluster.length < 2) continue;
        folded.sites += 1;
        folded.concerns += cluster.length;
        folded.removed += cluster.length - 1;
      }
      const a = readProfile(clusters, cats, 'all');
      const c = readProfile(clusters, cats, 'core');
      all = all === null ? a : addAll(all, a);
      core = core === null ? c : addAll(core, c);
    }
    if (all === null || core === null) throw new Error('no pull request produced a reading');
    windows.push({
      window,
      comments: all.comments,
      truePositives: all.truePositives,
      goldens: all.goldens,
      precision: rate(all.truePositives / all.comments),
      recall: rate(all.truePositives / all.goldens),
      f1: rate((2 * all.truePositives) / (all.comments + all.goldens)),
      coreComments: core.comments,
      coreTruePositives: core.truePositives,
      coreGoldens: core.goldens,
      corePrecision: rate(core.truePositives / core.comments),
      coreRecall: rate(core.truePositives / core.goldens),
      coreF1: rate((2 * core.truePositives) / (core.comments + core.goldens)),
      folded,
    });
  }
  const shipped = windows.find((row) => row.window === 0);
  const arm = windows.find((row) => row.window === REGISTERED_WINDOW);
  if (shipped === undefined || arm === undefined)
    throw new Error('the curve does not hold both the shipped and the registered window');
  const clears = arm.f1 >= FLOORS.all && arm.coreF1 >= FLOORS.core;
  const deltaAll = rate(arm.f1 - shipped.f1);
  const deltaCore = rate(arm.coreF1 - shipped.coreF1);
  const best = windows.reduce((top, row) => (row.f1 > top.f1 ? row : top), windows[0]);
  return {
    version: READING_VERSION,
    source: {
      matrix: MATRIX_PATH,
      pullRequests: urls.length,
      goldens: shipped.goldens,
      coreGoldens: shipped.coreGoldens,
    },
    rule: "Fold every emitted comment of a path into one comment whose claims are the union of its members: consecutive comments on a path merge while the line gap is at most the window, and 'file' merges a whole path.",
    floors: { ...FLOORS },
    windows,
    arm: {
      window: REGISTERED_WINDOW,
      comments: arm.comments,
      truePositives: arm.truePositives,
      f1: arm.f1,
      coreF1: arm.coreF1,
      deltaAll,
      deltaCore,
      marginAll: rate(arm.f1 - FLOORS.all),
      marginCore: rate(arm.coreF1 - FLOORS.core),
      clearsBothFloors: clears,
    },
    best: { window: best.window, f1: best.f1, coreF1: best.coreF1 },
    verdict: clears
      ? `folding every path into one comment reads all ${arm.f1.toFixed(4)} / Core ${arm.coreF1.toFixed(4)} on the same verdicts: +${points(deltaAll).toFixed(2)} / +${points(deltaCore).toFixed(2)} points, clearing both floors by ${points(arm.f1 - FLOORS.all).toFixed(2)} / ${points(arm.coreF1 - FLOORS.core).toFixed(2)} points, and it is a prediction a paid confirmation has to buy`
      : `the ${String(REGISTERED_WINDOW)} fold reads all ${arm.f1.toFixed(4)} / Core ${arm.coreF1.toFixed(4)} and does not clear both floors on the same verdicts`,
  };
}

/** Sum two partial readings before any ratio is taken, so the curve is not an average of rounded numbers. */
function addAll(a, b) {
  return {
    comments: a.comments + b.comments,
    truePositives: a.truePositives + b.truePositives,
    goldens: a.goldens + b.goldens,
  };
}

/**
 * **The record's own arithmetic, checked.** A record that names a window its curve does not hold, quotes an arm that
 * is not the row at its window, or claims a verdict its own floors deny is refused rather than printed.
 */
export function assertFold(record) {
  if (record?.version !== READING_VERSION)
    throw new Error(`unknown reading version ${JSON.stringify(record?.version)}`);
  const { windows, arm, floors } = record;
  if (!Array.isArray(windows) || windows.length !== FOLD_WINDOWS.length)
    throw new Error('the curve does not hold one row per window');
  const seen = new Set();
  for (const row of windows) {
    if (!FOLD_WINDOWS.includes(row.window))
      throw new Error(
        `the curve holds window ${JSON.stringify(row.window)}, which is not registered`,
      );
    if (seen.has(row.window)) throw new Error(`window ${String(row.window)} appears twice`);
    seen.add(row.window);
    for (const key of ['comments', 'truePositives', 'goldens', 'coreComments', 'coreTruePositives'])
      if (!Number.isInteger(row[key]) || row[key] < 0)
        throw new Error(`window ${String(row.window)} has a non-integer ${key}`);
    if (row.truePositives > row.comments || row.truePositives > row.goldens)
      throw new Error(
        `window ${String(row.window)} claims more true positives than it has comments`,
      );
    if (row.coreTruePositives > row.truePositives)
      throw new Error(`window ${String(row.window)} has more Core positives than all positives`);
    if (row.f1 !== rate((2 * row.truePositives) / (row.comments + row.goldens)))
      throw new Error(`window ${String(row.window)} F1 is not its own two counts`);
    if (row.coreF1 !== rate((2 * row.coreTruePositives) / (row.comments + row.coreGoldens)))
      throw new Error(`window ${String(row.window)} Core F1 is not its own two counts`);
    if (row.folded.removed !== row.folded.concerns - row.folded.sites)
      throw new Error(`window ${String(row.window)} fold counts do not add up`);
  }
  const at = windows.find((row) => row.window === arm?.window);
  if (at === undefined) throw new Error('the arm names a window the curve does not hold');
  if (arm.f1 !== at.f1 || arm.comments !== at.comments)
    throw new Error('the arm quotes a reading that is not its window row');
  if (arm.clearsBothFloors !== (at.f1 >= floors.all && at.coreF1 >= floors.core))
    throw new Error('the arm claims a verdict its own floors deny');
  if (
    arm.deltaAll !== rate(at.f1 - windows[0].f1) ||
    arm.deltaCore !== rate(at.coreF1 - windows[0].coreF1)
  )
    throw new Error('the arm delta is not the difference from the shipped window');
  return (
    `fold green: ${String(windows.length)} windows, shipped ${windows[0].f1.toFixed(4)} / ${windows[0].coreF1.toFixed(4)}, ` +
    `${String(REGISTERED_WINDOW)} ${at.f1.toFixed(4)} / ${at.coreF1.toFixed(4)} ` +
    `(+${points(arm.deltaAll).toFixed(2)} / +${points(arm.deltaCore).toFixed(2)} points), clearsBothFloors=${String(arm.clearsBothFloors)}`
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    matrix: MATRIX_PATH,
    corpus: 'benchmarks/martian/golden_comments',
    out: '',
    check: '',
    assert: '',
  };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--matrix') options.matrix = value;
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
      'usage: node scripts/martian-agent-fold.mjs [--matrix <matrix.json>] [--corpus <dir>] ' +
        '[--out <file.json>] [--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }
  const reading = foldCurve({
    matrix: JSON.parse(readFileSync(local(options.matrix), 'utf8')),
    categories: goldenCategoriesOf(local(options.corpus)),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-FOLD ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed matrix and golden corpus applied to this fold differ\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertFold(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-FOLD ${reading.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
