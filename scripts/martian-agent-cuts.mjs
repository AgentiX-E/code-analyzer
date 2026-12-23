#!/usr/bin/env node
// @code-analyzer — What no cut of the reading agent's own verdicts buys, priced at $0 before the fold is bought
//
// **The refusal this file makes reproducible.** The R-320 reading agent arm (run `51220834459`, §349) misses the
// Martian all-173 floor 0.3858 by 0.48 points (all 0.3810 / Core 0.3852). The cheapest answer would be a cut of the
// rows the run already posted - a severity band, a score threshold, a file class, a text feature, a smaller or larger
// per-pull-request budget. §374 asserts that no such cut clears 0.3858; this file is the table that assertion is read
// from, recomputed from the committed pre-cap matrix and golden corpus with no model call.
//
// **Every cut is a rule over the rows, not a search over labels.** The named cuts are the ones a reviewer would
// recognise (severity, hedging, tests, configuration, grounding, score) and the budget sweep is the harness's own
// arrival order - the agent arm's ranker is the identity, so slot `i` is row `i` (matching the committed baseline at
// budget 12 reads 247 comments / 80 true positives). Each cut is scored by the board's own maximum matching on all 173
// and Core 158 goldens. **A cut that cleared the floor would have been the device; none does.**
//
//     node scripts/martian-agent-cuts.mjs --out benchmarks/martian-agent-cuts.json
//     node scripts/martian-agent-cuts.mjs --check benchmarks/martian-agent-cuts.json
//     node scripts/martian-agent-cuts.mjs --assert benchmarks/martian-agent-cuts.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';
import { FLOORS, MATRIX_PATH } from './martian-agent-fold.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const READING_VERSION = 'martian-agent-cuts-v1';

/** The budgets the sweep reads: the shipped twelve, four below and eight above, to the whole pool. */
export const BUDGETS = Object.freeze([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);

/** The score thresholds the sweep reads, in hundredths. */
export const SCORE_THRESHOLDS = Object.freeze([0.2, 0.3, 0.35, 0.4, 0.45, 0.5]);

/** A path the repository classifies as a test file, by the names the agent's own corpus actually uses. */
export function isTestPath(path) {
  const lower = path.toLowerCase();
  return (
    lower.includes('test') ||
    lower.includes('spec') ||
    lower.includes('__tests__') ||
    lower.includes('/e2e') ||
    lower.includes('/playwright')
  );
}

/** A path the repository treats as documentation or configuration rather than a reviewed source file. */
export function isDocsOrConfigPath(path) {
  const lower = path.toLowerCase();
  return /\.(md|mdx|txt|rst|json|ya?ml|env|csv|lock|example)$/u.test(lower);
}

/** Whether a finding hedges its claim in words, which a confidence filter would drop. */
export function hedges(text) {
  return /\b(might|may|could|perhaps|possibly|consider|unclear|likely|potential)\b/iu.test(text);
}

/**
 * **The named cuts, each a predicate over an emitted row.** A cut is a rule, not a threshold chosen from the table:
 * the score cuts are the round numbers a product would name, and the budget cuts are the harness's own slot order.
 */
export const CUTS = Object.freeze([
  { key: 'baseline', keeps: () => true },
  { key: 'drop-low-severity', keeps: (row) => row.severity !== 'low' },
  {
    key: 'drop-hedged',
    keeps: (row) => row.evidence?.hedged !== true && !hedges(String(row.text ?? '')),
  },
  { key: 'drop-hedged-words', keeps: (row) => !hedges(String(row.text ?? '')) },
  { key: 'drop-test-paths', keeps: (row) => !isTestPath(String(row.path ?? '')) },
  { key: 'drop-docs-config', keeps: (row) => !isDocsOrConfigPath(String(row.path ?? '')) },
  { key: 'drop-ungrounded', keeps: (row) => row.evidence?.grounded !== false },
  ...SCORE_THRESHOLDS.map((threshold) => ({
    key: `score>=${threshold.toFixed(2)}`,
    keeps: (row) => Number(row.score ?? 0) >= threshold,
  })),
]);

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The maximum matching of a pull request's rows, on one profile. */
function matchingOfProfile(rows, index, profile) {
  const edges = rows.map((row) => {
    const matched = new Set();
    for (const golden of row.matches ?? []) {
      const remapped = profile === 'all' ? golden : index.get(golden);
      if (remapped !== undefined) matched.add(remapped);
    }
    return [...matched];
  });
  return matchingOf(edges.map((matches) => ({ matches }))).truePositives;
}

/** Score a set of rows per pull request on all-173 and Core-158. */
function score(prs, categories, keep) {
  let comments = 0;
  let truePositives = 0;
  let goldens = 0;
  let coreTruePositives = 0;
  let coreGoldens = 0;
  for (const [url, pr] of Object.entries(prs)) {
    const cats = categories[url];
    if (!Array.isArray(cats))
      throw new Error(`the matrix names ${url}, which the committed golden corpus does not hold`);
    const all = profileIndex(cats, 'all');
    const core = profileIndex(cats, 'core');
    const rows = (pr?.tools?.['agentix-e']?.rows ?? []).filter(keep);
    comments += rows.length;
    goldens += all.size;
    coreGoldens += core.size;
    truePositives += matchingOfProfile(rows, all, 'all');
    coreTruePositives += matchingOfProfile(rows, core, 'core');
  }
  const precision = comments === 0 ? 0 : truePositives / comments;
  const recall = goldens === 0 ? 0 : truePositives / goldens;
  const corePrecision = comments === 0 ? 0 : coreTruePositives / comments;
  const coreRecall = coreGoldens === 0 ? 0 : coreTruePositives / coreGoldens;
  return {
    comments,
    truePositives,
    goldens,
    precision: rate(precision),
    recall: rate(recall),
    f1: rate(precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)),
    coreTruePositives,
    coreGoldens,
    corePrecision: rate(corePrecision),
    coreRecall: rate(coreRecall),
    coreF1: rate(
      corePrecision + coreRecall === 0
        ? 0
        : (2 * corePrecision * coreRecall) / (corePrecision + coreRecall),
    ),
  };
}

/** **The whole refusal table**: named feature cuts, the score sweep and the arrival-order budget sweep. */
export function cutsReading({ matrix, categories }) {
  const prs = matrix?.prs ?? {};
  const urls = Object.keys(prs);
  if (urls.length === 0) throw new Error('the matrix holds no pull requests');
  const cuts = CUTS.map((cut) => ({
    key: cut.key,
    ...score(prs, categories, (row) => row?.emitted !== false && cut.keeps(row)),
  }));
  // **The budget cut reads the whole pre-cap pool in arrival order**, because the agent arm ranks by identity:
  // slot i is row i, so the budget is a prefix per pull request and not a property of a row.
  let pool = 0;
  let reachable = 0;
  let goldens = 0;
  let coreGoldens = 0;
  for (const url of urls) {
    const rows = prs[url]?.tools?.['agentix-e']?.rows ?? [];
    pool += rows.length;
    const all = profileIndex(categories[url], 'all');
    const core = profileIndex(categories[url], 'core');
    goldens += all.size;
    coreGoldens += core.size;
    reachable += matchingOfProfile(rows, all, 'all');
  }
  const sweep = BUDGETS.map((budget) => {
    let comments = 0;
    let truePositives = 0;
    let coreTruePositives = 0;
    for (const url of urls) {
      const rows = (prs[url]?.tools?.['agentix-e']?.rows ?? []).slice(0, budget);
      comments += rows.length;
      truePositives += matchingOfProfile(rows, profileIndex(categories[url], 'all'), 'all');
      coreTruePositives += matchingOfProfile(rows, profileIndex(categories[url], 'core'), 'core');
    }
    return {
      key: `budget:${String(budget)}`,
      budget,
      comments,
      truePositives,
      goldens,
      precision: rate(truePositives / comments),
      recall: rate(truePositives / goldens),
      f1: rate((2 * truePositives) / (comments + goldens)),
      coreTruePositives,
      coreGoldens,
      corePrecision: rate(coreTruePositives / comments),
      coreRecall: rate(coreTruePositives / coreGoldens),
      coreF1: rate((2 * coreTruePositives) / (comments + coreGoldens)),
    };
  });
  const table = [...cuts, ...sweep];
  for (const row of table) {
    row.clearsFloors = row.f1 >= FLOORS.all && row.coreF1 >= FLOORS.core;
  }
  const clears = table.filter((row) => row.clearsFloors);
  const best = table.reduce((top, row) => (row.f1 > top.f1 ? row : top), table[0]);
  return {
    version: READING_VERSION,
    source: { matrix: MATRIX_PATH, pullRequests: urls.length, goldens, coreGoldens },
    floors: { ...FLOORS },
    pool: { candidates: pool, reachableTruePositives: reachable },
    cuts: table,
    best: { key: best.key, f1: best.f1, coreF1: best.coreF1, clearsFloors: best.clearsFloors },
    clears: clears.map((row) => row.key),
    verdict:
      clears.length === 0
        ? `none of ${String(table.length)} cuts of the R-320 agent arm clears both floors; the best, ${best.key}, reads all ${best.f1.toFixed(4)} / Core ${best.coreF1.toFixed(4)} against ${FLOORS.all.toFixed(4)} / ${FLOORS.core.toFixed(4)}`
        : `${String(clears.length)} of ${String(table.length)} cuts clear both floors: ${clears.map((row) => row.key).join(', ')}`,
  };
}

/** The record's own arithmetic and its central claim, checked. */
export function assertCuts(record) {
  if (record?.version !== READING_VERSION)
    throw new Error(`unknown reading version ${JSON.stringify(record?.version)}`);
  if (!Array.isArray(record.cuts) || record.cuts.length !== CUTS.length + BUDGETS.length)
    throw new Error('the table does not hold one row per named cut and budget');
  const keys = new Set();
  for (const row of record.cuts) {
    if (keys.has(row.key)) throw new Error(`cut ${row.key} appears twice`);
    keys.add(row.key);
    if (row.truePositives > row.comments || row.coreTruePositives > row.truePositives)
      throw new Error(`cut ${row.key} claims more true positives than it has comments`);
    if (row.f1 !== rate((2 * row.truePositives) / (row.comments + row.goldens)))
      throw new Error(`cut ${row.key} F1 is not its own two counts`);
    if (row.clearsFloors !== (row.f1 >= record.floors.all && row.coreF1 >= record.floors.core))
      throw new Error(`cut ${row.key} claims a verdict its own floors deny`);
  }
  const baseline = record.cuts.find((row) => row.key === 'baseline');
  if (
    baseline === undefined ||
    baseline.comments !== 247 ||
    baseline.truePositives !== 80 ||
    baseline.f1 !== 0.381
  )
    throw new Error('the baseline cut does not reproduce the bought arm (247 / 80 / 0.3810)');
  const cleared = record.cuts.filter((row) => row.clearsFloors).map((row) => row.key);
  if (JSON.stringify(cleared) !== JSON.stringify(record.clears))
    throw new Error('the record lists a set of clearing cuts its own rows deny');
  const best = record.cuts.reduce((top, row) => (row.f1 > top.f1 ? row : top), record.cuts[0]);
  if (record.best.key !== best.key || record.best.f1 !== best.f1)
    throw new Error('the record names a best cut that is not its table’s maximum');
  return (
    `cuts green: ${String(record.cuts.length)} cuts from ${String(record.pool.candidates)} candidates ` +
    `(${String(record.pool.reachableTruePositives)} reachable true positives); none clears` +
    ` (clears=${String(record.clears.length)}); best ${best.key} ${best.f1.toFixed(4)} / ${best.coreF1.toFixed(4)}`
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
      'usage: node scripts/martian-agent-cuts.mjs [--matrix <matrix.json>] [--corpus <dir>] ' +
        '[--out <file.json>] [--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }
  const reading = cutsReading({
    matrix: JSON.parse(readFileSync(local(options.matrix), 'utf8')),
    categories: goldenCategoriesOf(local(options.corpus)),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-CUTS ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed matrix and golden corpus applied to these cuts differ\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertCuts(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-CUTS ${reading.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
