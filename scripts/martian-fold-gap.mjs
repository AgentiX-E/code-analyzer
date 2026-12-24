#!/usr/bin/env node
// @code-analyzer — Why the fold confirmation read 1.06 / 1.12 points below the union prediction
//
// **The miss the paid confirmation left open.** §374 priced the reading agent's per-file fold by folding the R-320
// verdict table: one comment per path, carrying the union of its members' matched goldens, read all 0.4244 / Core
// 0.4316. The confirmation run `51382718230` (§375) judged the folded text itself and read 0.4138 / 0.4204 on 175
// comments: **1.06 / 1.12 points below the prediction**, while clearing both floors. §375 named two terms and could
// not size them from one reading: the confirmation is a *fresh generation* (175 comments where the frozen matrix
// folded to 171, and only 136 of the 210 commented paths are shared), and the judge reads *multi-concern text* rather
// than crediting the union of member verdicts.
//
// **What this reading is.** It is a $0 decomposition over three committed artifacts: the prediction
// (`benchmarks/martian-agent-fold.json`), the confirmed matrix (`benchmarks/martian-pool-matrix-agent-fold.json`) and
// the fold flags derived from the run's own comment bodies (`benchmarks/martian-fold-flags-agent-fold.json`). It
// answers three questions and calls no model:
//
//   1. How much of the gap is denominator (171 → 175 comments) and how much is credit (73 → 72 true positives)?
//   2. How far the confirmed run is from the frozen matrix the prediction folded — per pull request, by commented-path
//      overlap — which is the regeneration term.
//   3. Whether the judge credits folded comments at a lower rate than single-concern comments: the fold reading split
//      by concern count.
//
// **What it is not.** The confirmation's comments are different text from the frozen matrix and only that text was
// judged, so this reading reports the observed miss, its arithmetic decomposition, and the regeneration distance as
// evidence about which term is large; a repeat of the identical arm (R3) is the measurement that bounds the spread.
//
// Every number is a function of committed artifacts:
//
//     node scripts/martian-fold-gap.mjs --out benchmarks/martian-fold-gap.json
//     node scripts/martian-fold-gap.mjs --check benchmarks/martian-fold-gap.json
//     node scripts/martian-fold-gap.mjs --assert benchmarks/martian-fold-gap.json
//     node scripts/martian-fold-gap.mjs --flags-from /tmp/run-51382718230

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { clustersOf } from './martian-agent-fold.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The §374 prediction the confirmation tested, at its registered window. */
export const PREDICTION_PATH = 'benchmarks/martian-agent-fold.json';

/** The confirmed run's judged matrix. */
export const MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent-fold.json';

/** The per-comment concern counts read out of the confirmed run's own comment bodies. */
export const FLAGS_PATH = 'benchmarks/martian-fold-flags-agent-fold.json';

export const READING_VERSION = 'martian-fold-gap-v1';
export const FLAGS_VERSION = 'martian-fold-flags-v1';

/** The unchanged target floors on this board. */
export const FLOORS = Object.freeze({ all: 0.3858, core: 0.3735 });

const rate = (value) => Math.round(value * 10_000) / 10_000;
const points = (value) => Math.round(value * 10_000) / 100;

/** The tool row of one pull request, emitted rows only — the candidates the run could actually post. */
function emittedRowsOf(pr) {
  const rows = pr?.tools?.['agentix-e']?.rows;
  if (!Array.isArray(rows))
    throw new Error('the confirmed matrix has no agentix-e rows for a pull request');
  return rows.filter((row) => row?.emitted !== false);
}

/** The fold marker the reading agent writes for every further concern of one file (fold-file.ts). */
export const FOLD_MARKER = 'Also at line';
/**
 * **The concern count of every posted comment, keyed by pull request in matrix order.**
 *
 * A body carrying the fold's `Also at line` paragraph holds `1 + occurrences` concerns; any other body holds one.
 * This reads the run's own comment text, not the ledger's counters, so the two can be compared: the ledger records
 * `foldedSites`, `foldedConcerns` and `foldedRemoved`, and those numbers are published beside this reading.
 */
export function foldFlagsFrom({ benchmarkData, matrix, run }) {
  const prs = {};
  let comments = 0;
  let foldedSites = 0;
  let foldedConcerns = 0;
  let foldedRemoved = 0;
  for (const url of Object.keys(matrix?.prs ?? {})) {
    const reviews = benchmarkData?.[url]?.reviews;
    if (!Array.isArray(reviews)) throw new Error(`the benchmark data holds no reviews for ${url}`);
    const ours = reviews.find((review) => review?.tool === 'agentix-e');
    if (ours === undefined)
      throw new Error(`the benchmark data holds no agentix-e review for ${url}`);
    const bodies = (ours?.review_comments ?? []).map((comment) => String(comment?.body ?? ''));
    const rows = emittedRowsOf(matrix.prs[url]);
    if (bodies.length !== rows.length)
      throw new Error(
        `${url} holds ${String(bodies.length)} review comments and ${String(rows.length)} matrix rows`,
      );
    prs[url] = bodies.map((body) => {
      const further = body.split(FOLD_MARKER).length - 1;
      comments += 1;
      if (further > 0) {
        foldedSites += 1;
        foldedConcerns += 1 + further;
        foldedRemoved += further;
      }
      return 1 + further;
    });
  }
  return {
    version: FLAGS_VERSION,
    measuredAt: String(benchmarkData?.measuredAt ?? ''),
    run: String(run ?? ''),
    rule: "One entry per posted comment of the confirmed run: its concern count; a comment carrying the fold's `Also at line` paragraph holds 1 + occurrences concerns.",
    totals: { comments, foldedSites, foldedConcerns, foldedRemoved },
    prs,
  };
}

/** One profile's reading from a list of candidate match lists already on that profile's golden indices. */
function readProfile(edges, goldens) {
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

/** Map a row's matches onto one profile's indices, keeping only remapped goldens. */
function remap(matches, profile, index) {
  const out = new Set();
  for (const golden of matches ?? []) {
    const mapped = profile === 'all' ? golden : index.get(golden);
    if (mapped !== undefined) out.add(mapped);
  }
  return [...out];
}

/** The matrix the §374 prediction folded: the R-320 reading agent's pre-cap verdict table. */
export const PREDICTION_MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent.json';

/**
 * **The whole gap reading over the committed prediction, the confirmed matrix, its fold flags and golden corpus.**
 *
 * Every per-pull-request count is accumulated before any ratio is taken: matching is per pull request, so a summed
 * edge list across pull requests would let one pull request's comment claim another's golden.
 */
export function gapReading({ prediction, matrix, sourceMatrix, flags, categories }) {
  if (prediction?.version !== 'martian-agent-fold-v1')
    throw new Error('the prediction is not a martian-agent-fold-v1 record');
  if (flags?.version !== FLAGS_VERSION)
    throw new Error('the fold flags are not a martian-fold-flags-v1 record');
  const row = prediction.windows?.find((entry) => entry.window === 'file');
  if (row === undefined)
    throw new Error('the prediction holds no file window to compare the confirmation against');
  const predicted = {
    comments: row.comments,
    truePositives: row.truePositives,
    goldens: row.goldens,
    precision: row.precision,
    recall: row.recall,
    f1: row.f1,
    coreComments: row.coreComments,
    coreTruePositives: row.coreTruePositives,
    coreGoldens: row.coreGoldens,
    corePrecision: row.corePrecision,
    coreRecall: row.coreRecall,
    coreF1: row.coreF1,
  };
  const urls = Object.keys(matrix?.prs ?? {});
  if (urls.length === 0) throw new Error('the confirmed matrix holds no pull requests');
  if (Object.keys(flags?.prs ?? {}).length !== urls.length)
    throw new Error(
      'the fold flags and the confirmed matrix cover a different number of pull requests',
    );
  if (Object.keys(sourceMatrix?.prs ?? {}).length !== urls.length)
    throw new Error(
      'the prediction matrix and the confirmed matrix cover a different number of pull requests',
    );

  const total = { comments: 0, truePositives: 0, goldens: 0 };
  const core = { comments: 0, truePositives: 0, goldens: 0 };
  let folded = { comments: 0, credited: 0, sumMatches: 0, truePositives: 0 };
  let single = { comments: 0, credited: 0, sumMatches: 0, truePositives: 0 };
  let same = 0;
  let different = 0;
  let absDelta = 0;
  let maxAbsDelta = 0;
  let sharedPaths = 0;
  let unionPaths = 0;
  let commentsOnPredictedPaths = 0;
  const rows = [];

  for (const url of urls) {
    const cats = categories?.[url];
    if (!Array.isArray(cats))
      throw new Error(`the confirmed matrix names ${url}, which the golden corpus does not hold`);
    const index = profileIndex(cats, 'core');
    const emitted = emittedRowsOf(matrix.prs[url]);
    const concerns = flags.prs[url];
    if (!Array.isArray(concerns) || concerns.length !== emitted.length)
      throw new Error(`${url}: the fold flags do not describe the emitted comments`);
    const predictedPaths = new Set(emittedRowsOf(sourceMatrix.prs[url]).map((r) => r.path));
    const actualPaths = new Set(emitted.map((r) => r.path));
    for (const candidate of emitted)
      if (predictedPaths.has(candidate.path)) commentsOnPredictedPaths += 1;
    const shared = [...predictedPaths].filter((path) => actualPaths.has(path)).length;
    const union = new Set([...predictedPaths, ...actualPaths]).size;
    sharedPaths += shared;
    unionPaths += union;
    const delta = emitted.length - predictedPaths.size;
    if (delta === 0) same += 1;
    else different += 1;
    absDelta += Math.abs(delta);
    maxAbsDelta = Math.max(maxAbsDelta, Math.abs(delta));
    rows.push({ url, predicted: predictedPaths.size, confirmed: emitted.length, delta });

    const allEdges = [];
    const coreEdges = [];
    const foldedEdges = [];
    const singleEdges = [];
    for (const [at, candidate] of emitted.entries()) {
      const matches = remap(candidate.matches, 'all', index);
      const coreMatches = remap(candidate.matches, 'core', index);
      allEdges.push(matches);
      coreEdges.push(coreMatches);
      if (concerns[at] > 1) foldedEdges.push(matches);
      else singleEdges.push(matches);
    }
    const allRead = readProfile(allEdges, cats.length);
    const coreRead = readProfile(coreEdges, index.size);
    total.comments += allRead.comments;
    total.truePositives += allRead.truePositives;
    total.goldens += allRead.goldens;
    core.comments += coreRead.comments;
    core.truePositives += coreRead.truePositives;
    core.goldens += coreRead.goldens;

    const f = splitRead(foldedEdges);
    const s = splitRead(singleEdges);
    folded = addSplit(folded, f);
    single = addSplit(single, s);
  }
  return assembleGap({
    predicted,
    total,
    core,
    folded,
    single,
    regeneration: {
      sameCount: same,
      differentCount: different,
      meanAbsDelta: rate(absDelta / urls.length),
      maxAbsDelta,
      sharedPaths,
      unionPaths,
      pathJaccard: rate(sharedPaths / Math.max(unionPaths, 1)),
      commentsOnPredictedPaths,
      shareOnPredictedPaths: rate(commentsOnPredictedPaths / Math.max(total.comments, 1)),
      rows,
    },
    totals: flags.totals,
    run: flags.run,
    pullRequests: urls.length,
  });
}

/** One concern kind's reading: comments, how many were credited at all, raw matches, and maximum matching. */
function splitRead(edges) {
  let credited = 0;
  let sumMatches = 0;
  for (const matches of edges) {
    sumMatches += matches.length;
    if (matches.length > 0) credited += 1;
  }
  return {
    comments: edges.length,
    credited,
    sumMatches,
    truePositives: matchingOf(edges.map((matches) => ({ matches }))).truePositives,
  };
}

function addSplit(a, b) {
  return {
    comments: a.comments + b.comments,
    credited: a.credited + b.credited,
    sumMatches: a.sumMatches + b.sumMatches,
    truePositives: a.truePositives + b.truePositives,
  };
}

/** The published record: the two readings, the miss, its decomposition, the regeneration distance and the split. */
function assembleGap(input) {
  const { predicted, total, core, folded, single, regeneration, totals, run, pullRequests } = input;
  const confirmed = {
    comments: total.comments,
    truePositives: total.truePositives,
    falsePositives: total.comments - total.truePositives,
    falseNegatives: total.goldens - total.truePositives,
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
  };
  const gap = {
    f1: rate(confirmed.f1 - predicted.f1),
    coreF1: rate(confirmed.coreF1 - predicted.coreF1),
    comments: confirmed.comments - predicted.comments,
    truePositives: confirmed.truePositives - predicted.truePositives,
    coreTruePositives: confirmed.coreTruePositives - predicted.coreTruePositives,
  };
  const commentsOnly = {
    comments: confirmed.comments,
    truePositives: predicted.truePositives,
    f1: rate((2 * predicted.truePositives) / (confirmed.comments + predicted.goldens)),
  };
  const creditOnly = {
    comments: predicted.comments,
    truePositives: confirmed.truePositives,
    f1: rate((2 * confirmed.truePositives) / (predicted.comments + predicted.goldens)),
  };
  const decomposition = {
    commentsOnly: { ...commentsOnly, delta: rate(commentsOnly.f1 - predicted.f1) },
    creditOnly: { ...creditOnly, delta: rate(creditOnly.f1 - predicted.f1) },
    interaction:
      rate(gap.f1 - (commentsOnly.f1 - predicted.f1) - (creditOnly.f1 - predicted.f1)) + 0,
  };
  const split = (value) => ({
    ...value,
    creditRate: rate(value.credited / Math.max(value.comments, 1)),
  });
  const foldedReading = split(folded);
  const singleReading = split(single);
  const predictedClears = predicted.f1 >= FLOORS.all && predicted.coreF1 >= FLOORS.core;
  const confirmedClears = confirmed.f1 >= FLOORS.all && confirmed.coreF1 >= FLOORS.core;
  return {
    version: READING_VERSION,
    comment: [
      '**Why the fold confirmation read below its union prediction, and how far the confirmed run is from the matrix',
      'the prediction folded.** Inputs: the §374 prediction (`benchmarks/martian-agent-fold.json`), the confirmed',
      "matrix (`benchmarks/martian-pool-matrix-agent-fold.json`), the fold flags read out of the run's comment bodies",
      '(`benchmarks/martian-fold-flags-agent-fold.json`), the R-320 matrix the prediction folded',
      '(`benchmarks/martian-pool-matrix-agent.json`) and the committed golden categories. No model is called.',
      '',
      'The miss is decomposed arithmetically into a denominator term (171 predicted comments → 175 confirmed) and a',
      'credit term (73 → 72 true positives); the regeneration distance (per-pull-request counts and commented-path',
      "overlap against the frozen matrix) is reported beside it; and the judge's credit rate on folded against",
      'single-concern comments is split out. None of these is a re-judgement of the frozen matrix.',
    ],
    source: {
      prediction: PREDICTION_PATH,
      predictionMatrix: PREDICTION_MATRIX_PATH,
      matrix: MATRIX_PATH,
      flags: FLAGS_PATH,
      run,
      pullRequests,
    },
    floors: { ...FLOORS },
    predicted: { ...predicted, clearsBothFloors: predictedClears },
    confirmed: { ...confirmed, clearsBothFloors: confirmedClears },
    gap,
    decomposition,
    regeneration,
    folds: {
      sites: totals.foldedSites,
      concerns: totals.foldedConcerns,
      removed: totals.foldedRemoved,
      folded: foldedReading,
      single: singleReading,
    },
    verdict:
      `confirmed all ${confirmed.f1.toFixed(4)} / Core ${confirmed.coreF1.toFixed(4)} against predicted ` +
      `${predicted.f1.toFixed(4)} / ${predicted.coreF1.toFixed(4)}: ${points(gap.f1).toFixed(2)} / ` +
      `${points(gap.coreF1).toFixed(2)} points; denominator ${points(decomposition.commentsOnly.delta).toFixed(2)}, ` +
      `credit ${points(decomposition.creditOnly.delta).toFixed(2)}, interaction ` +
      `${points(decomposition.interaction).toFixed(2)}; ${String(regeneration.differentCount)}/${String(pullRequests)} ` +
      `pull requests differ in comment count, path Jaccard ${regeneration.pathJaccard.toFixed(4)}, folded comments ` +
      `credited ${foldedReading.creditRate.toFixed(4)} against single ${singleReading.creditRate.toFixed(4)}`,
  };
}

/** The record's own arithmetic, checked — a gap that does not add up, or a verdict its counts deny, is refused. */
export function assertGap(record) {
  if (record?.version !== READING_VERSION)
    throw new Error(`unknown reading version ${JSON.stringify(record?.version)}`);
  const { predicted, confirmed, gap, decomposition, regeneration, folds, source } = record;
  const ownF1 = (tp, comments, goldens) => rate((2 * tp) / (comments + goldens));
  if (confirmed.f1 !== ownF1(confirmed.truePositives, confirmed.comments, confirmed.goldens))
    throw new Error('the confirmed all F1 is not its own two counts');
  if (
    confirmed.coreF1 !==
    ownF1(confirmed.coreTruePositives, confirmed.coreComments, confirmed.coreGoldens)
  )
    throw new Error('the confirmed Core F1 is not its own two counts');
  if (gap.f1 !== rate(confirmed.f1 - predicted.f1))
    throw new Error('the gap is not the confirmed F1 minus the predicted F1');
  if (gap.coreF1 !== rate(confirmed.coreF1 - predicted.coreF1))
    throw new Error('the Core gap is not the two readings');
  if (gap.comments !== confirmed.comments - predicted.comments)
    throw new Error('the comment gap is not the difference of the two counts');
  if (gap.truePositives !== confirmed.truePositives - predicted.truePositives)
    throw new Error('the true-positive gap is not the difference of the two counts');
  if (
    decomposition.commentsOnly.f1 !==
    ownF1(predicted.truePositives, confirmed.comments, predicted.goldens)
  )
    throw new Error('the denominator-only counterfactual is not its own two counts');
  if (
    decomposition.creditOnly.f1 !==
    ownF1(confirmed.truePositives, predicted.comments, predicted.goldens)
  )
    throw new Error('the credit-only counterfactual is not its own two counts');
  if (decomposition.commentsOnly.delta !== rate(decomposition.commentsOnly.f1 - predicted.f1))
    throw new Error('the denominator-only delta is not from the predicted F1');
  if (decomposition.creditOnly.delta !== rate(decomposition.creditOnly.f1 - predicted.f1))
    throw new Error('the credit-only delta is not from the predicted F1');
  const parts = rate(
    decomposition.commentsOnly.delta + decomposition.creditOnly.delta + decomposition.interaction,
  );
  if (parts !== gap.f1) throw new Error('the gap decomposition does not sum to the gap');
  if (regeneration.sameCount + regeneration.differentCount !== source.pullRequests)
    throw new Error('the comment-count agreement does not cover every pull request');
  if (!Array.isArray(regeneration.rows) || regeneration.rows.length !== source.pullRequests)
    throw new Error('the regeneration rows do not cover every pull request');
  if (
    regeneration.pathJaccard !==
    rate(regeneration.sharedPaths / Math.max(regeneration.unionPaths, 1))
  )
    throw new Error('the path overlap is not the ratio of shared over union');
  if (folds.folded.comments + folds.single.comments !== confirmed.comments)
    throw new Error('the concern split does not cover every confirmed comment');
  if (folds.removed !== folds.concerns - folds.sites)
    throw new Error('the fold counts do not add up: removed is concerns minus sites');
  if (folds.folded.truePositives > folds.folded.credited)
    throw new Error('a concern split credits more folded true positives than credited comments');
  const { floors } = record;
  if (
    predicted.clearsBothFloors !== (predicted.f1 >= floors.all && predicted.coreF1 >= floors.core)
  )
    throw new Error('the predicted row claims a floor verdict its own F1 denies');
  if (
    confirmed.clearsBothFloors !== (confirmed.f1 >= floors.all && confirmed.coreF1 >= floors.core)
  )
    throw new Error('the confirmed row claims a floor verdict its own F1 denies');
  return (
    `fold gap green: predicted ${predicted.f1.toFixed(4)} / ${predicted.coreF1.toFixed(4)}, confirmed ` +
    `${confirmed.f1.toFixed(4)} / ${confirmed.coreF1.toFixed(4)}, gap ${String(gap.f1)} / ${String(gap.coreF1)}, ` +
    `denominator ${String(decomposition.commentsOnly.delta)}, credit ${String(decomposition.creditOnly.delta)}, ` +
    `path Jaccard ${regeneration.pathJaccard.toFixed(4)}`
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    prediction: PREDICTION_PATH,
    predictionMatrix: PREDICTION_MATRIX_PATH,
    matrix: MATRIX_PATH,
    flags: FLAGS_PATH,
    corpus: 'benchmarks/martian/golden_comments',
    out: '',
    check: '',
    assert: '',
    flagsFrom: '',
    flagsOut: FLAGS_PATH,
    run: '',
  };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--prediction') options.prediction = value;
    else if (flag === '--prediction-matrix') options.predictionMatrix = value;
    else if (flag === '--matrix') options.matrix = value;
    else if (flag === '--flags') options.flags = value;
    else if (flag === '--corpus') options.corpus = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else if (flag === '--flags-from') options.flagsFrom = value;
    else if (flag === '--flags-out') options.flagsOut = value;
    else if (flag === '--run') options.run = value;
    else continue;
    at += 1;
  }
  return options;
}

function main(argv) {
  const options = argumentsOf(argv);
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  const nothing =
    options.out === '' && options.check === '' && options.assert === '' && options.flagsFrom === '';
  if (nothing) {
    process.stderr.write(
      'usage: node scripts/martian-fold-gap.mjs [--flags-from <artifact dir> [--run <id>]] ' +
        '[--prediction <json>] [--prediction-matrix <json>] [--matrix <json>] [--flags <json>] ' +
        '[--corpus <dir>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.flagsFrom !== '') {
    const dir = local(options.flagsFrom);
    const flags = foldFlagsFrom({
      benchmarkData: JSON.parse(readFileSync(join(dir, 'martian-benchmark-data.json'), 'utf8')),
      matrix: JSON.parse(readFileSync(local(options.matrix), 'utf8')),
      run: options.run,
    });
    writeFileSync(local(options.flagsOut), `${JSON.stringify(flags, null, 2)}\n`);
    process.stdout.write(
      `MARTIAN-FOLD-GAP ${options.flagsOut} written: ${String(flags.totals.foldedSites)} folded sites, ` +
        `${String(flags.totals.foldedConcerns)} concerns, ${String(flags.totals.foldedRemoved)} removed\n`,
    );
  }
  if (options.out === '' && options.check === '' && options.assert === '') return;
  const reading = gapReading({
    prediction: JSON.parse(readFileSync(local(options.prediction), 'utf8')),
    matrix: JSON.parse(readFileSync(local(options.matrix), 'utf8')),
    sourceMatrix: JSON.parse(readFileSync(local(options.predictionMatrix), 'utf8')),
    flags: JSON.parse(readFileSync(local(options.flags), 'utf8')),
    categories: goldenCategoriesOf(local(options.corpus)),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-FOLD-GAP ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed prediction, matrices, flags and corpus differ\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertGap(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-FOLD-GAP ${reading.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
