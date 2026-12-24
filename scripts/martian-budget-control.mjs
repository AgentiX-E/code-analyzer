#!/usr/bin/env node
// @code-analyzer — The volume-matched shipped control arm on the Martian Code Review Bench, read at $0
//
// **The question §385 pre-registered.** The corroborated refill arm (run `51008354459`, gate before budget) posted
// 245 comments and read all-173 F1 0.3780 / Core-158 F1 0.3772; the shipped twelve-comment reference posted 489 and
// read 0.2991 / 0.2844. Two things moved at once — an agreement gate and about half the volume — so the gain was not
// attributable to either alone. This script reads the paid control arm (shipped emission, budget 5, 244–245 comments
// on the committed matrix, one dispatch on the same 50 PRs, engine, judge and prompt) beside the corroborated refill
// matrix, recomputes all-173 and Core-158 from the committed corpus, and applies the pre-registered decision rule.
//
// It also re-cuts the committed shipped matrix at budgets 4 and 5 as the $0 forecast of the control, so the paid
// reading has a prediction to agree with or refute. No model is called.
//
//     node scripts/martian-budget-control.mjs --out benchmarks/martian-budget-control.json
//     node scripts/martian-budget-control.mjs --check benchmarks/martian-budget-control.json
//     node scripts/martian-budget-control.mjs --assert benchmarks/martian-budget-control.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The corroborated refill confirmation of R-314 (gate before budget, 245 comments). */
export const GATE_MATRIX_PATH = 'benchmarks/martian-pool-matrix-corroborated-refill.json';
export const GATE_RUN = '51008354459';

/** The volume-matched shipped control arm of R-335 (shipped emission, budget 5). */
export const CONTROL_MATRIX_PATH = 'benchmarks/martian-judge-matrix-shipped-at-five.json';
export const CONTROL_RUN = '51558075566';

/** The committed shipped matrix whose re-cut is the $0 forecast of the control. */
export const SHIPPED_MATRIX_PATH = 'benchmarks/martian-judge-matrix.json';

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';
export const READING_VERSION = 'martian-budget-control-v1';

/** The promotion rule's resolution: a gap smaller than this is a noise draw. */
export const RESOLUTION = 0.0281;

/** The unchanged Martian target floors. */
export const FLOORS = Object.freeze({ all: 0.3858, core: 0.3735 });

const RULES = {
  selection:
    'the gate selects better comments at matched volume: corroborated refill leads shipped@5 by at least the 0.0281 resolution on both all-173 and Core-158',
  volume:
    'volume alone accounts for the gain: the gap between corroborated refill and shipped@5 is below the 0.0281 resolution on both denominators',
  'gate-harms':
    'the corroborated gate harms at matched volume: shipped@5 leads by at least the 0.0281 resolution on both denominators',
  inconclusive:
    'inconclusive at this resolution: exactly one denominator clears the 0.0281 resolution',
};

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** Emitted rows of one pull request, in rank order, optionally cut to a per-pull-request budget. */
function emittedRows(matrix, url, budget) {
  const rows = matrix?.prs?.[url]?.tools?.['agentix-e']?.rows;
  if (!Array.isArray(rows)) throw new Error(`the matrix has no agentix-e rows for ${url}`);
  const kept = rows.filter((row) => row?.emitted !== false);
  return budget === null ? kept : kept.slice(0, budget);
}

function remap(matches, profile, index) {
  const out = new Set();
  for (const golden of matches ?? []) {
    const mapped = profile === 'all' ? golden : index.get(golden);
    if (mapped !== undefined) out.add(mapped);
  }
  return [...out];
}

/**
 * **One matrix read on both denominators from the committed corpus.** Matching is per pull request, the Core profile
 * re-indexes each pull request's goldens before matching, and the precision denominator is every emitted comment on
 * both profiles — the same arithmetic as `martian-pooled-price.mjs` and `martian-fold-repeat.mjs`.
 */
export function readingOf(matrix, categories, { budget = null } = {}) {
  const urls = Object.keys(matrix?.prs ?? {});
  if (urls.length === 0) throw new Error('the matrix holds no pull requests');
  let comments = 0;
  let truePositives = 0;
  let goldens = 0;
  let coreTruePositives = 0;
  let coreGoldens = 0;
  for (const url of urls) {
    const cats = categories?.[url];
    if (!Array.isArray(cats))
      throw new Error(`the matrix names ${url}, which the committed golden corpus does not hold`);
    const index = profileIndex(cats, 'core');
    const rows = emittedRows(matrix, url, budget);
    comments += rows.length;
    goldens += Number(matrix.prs[url]?.goldens ?? cats.length);
    coreGoldens += index.size;
    truePositives += matchingOf(
      rows.map((row) => ({ matches: remap(row.matches, 'all', index) })),
    ).truePositives;
    coreTruePositives += matchingOf(
      rows.map((row) => ({ matches: remap(row.matches, 'core', index) })),
    ).truePositives;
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
    coreComments: comments,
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

function clears(row, floors) {
  return row.f1 >= floors.all && row.coreF1 >= floors.core;
}

function ruleOf(delta, resolution) {
  const { all, core } = delta;
  if (all >= resolution && core >= resolution) return 'selection';
  if (all <= -resolution && core <= -resolution) return 'gate-harms';
  if (Math.abs(all) < resolution && Math.abs(core) < resolution) return 'volume';
  return 'inconclusive';
}

/**
 * **The pre-registered reading.** `gate` is the corroborated refill matrix, `control` the fresh shipped@5 matrix and
 * `shipped` the committed shipped matrix whose re-cut at budgets 4 and 5 is the $0 forecast.
 */
export function budgetControlReading({ gate, control, shipped, categories, source }) {
  const gateRow = readingOf(gate, categories);
  const controlRow = readingOf(control, categories);
  const shippedTwelve = readingOf(shipped, categories);
  const budget4 = readingOf(shipped, categories, { budget: 4 });
  const budget5 = readingOf(shipped, categories, { budget: 5 });
  const delta = {
    all: rate(gateRow.f1 - controlRow.f1),
    core: rate(gateRow.coreF1 - controlRow.coreF1),
  };
  const name = ruleOf(delta, RESOLUTION);
  const record = {
    version: READING_VERSION,
    comment: [
      '**Whether the corroborated profile’s Martian gain is selection or volume, decided by the control §385',
      'pre-registered.** Inputs: the corroborated refill matrix (gate before budget, 245 comments), the fresh shipped',
      'control matrix at budget 5 (five comments per pull request on the same 50 PRs, engine, judge and prompt), the committed',
      'shipped matrix and the committed golden corpus. No model is called. All-173 and Core-158 are recomputed from',
      'verdicts already paid for; the shipped matrix re-cut at budgets 4 and 5 is the $0 forecast of the control.',
    ],
    source: {
      gateMatrix: GATE_MATRIX_PATH,
      gateRun: String(source?.gateRun ?? GATE_RUN),
      controlMatrix: CONTROL_MATRIX_PATH,
      controlRun: String(source?.controlRun ?? CONTROL_RUN),
      shippedMatrix: SHIPPED_MATRIX_PATH,
      corpus: CORPUS_PATH,
      pullRequests: Object.keys(gate?.prs ?? {}).length,
    },
    resolution: RESOLUTION,
    floors: { ...FLOORS },
    gate: { ...gateRow, clearsBothFloors: clears(gateRow, FLOORS) },
    control: { ...controlRow, clearsBothFloors: clears(controlRow, FLOORS) },
    delta,
    rule: { name, text: RULES[name] },
    forecast: {
      matrix: SHIPPED_MATRIX_PATH,
      shippedAtTwelve: shippedTwelve,
      budget4,
      budget5,
    },
    verdict:
      `corroborated refill ${gateRow.f1.toFixed(4)} / ${gateRow.coreF1.toFixed(4)} against shipped@5 ` +
      `${controlRow.f1.toFixed(4)} / ${controlRow.coreF1.toFixed(4)} ` +
      `(${controlRow.comments} comments vs ${gateRow.comments}); delta ${delta.all.toFixed(4)} / ` +
      `${delta.core.toFixed(4)}; rule ${name}`,
  };
  return record;
}

/** The record's own arithmetic, checked. */
export function assertBudgetControl(record) {
  if (record?.version !== READING_VERSION)
    throw new Error(`unknown reading version ${JSON.stringify(record?.version)}`);
  const { gate, control, delta, rule, floors, source, forecast, resolution } = record;
  const ownF1 = (tp, comments, goldens) => rate((2 * tp) / (comments + goldens));
  const checkRow = (name, row) => {
    if (row.f1 !== ownF1(row.truePositives, row.comments, row.goldens))
      throw new Error(`the ${name} all F1 is not its own two counts`);
    if (row.coreF1 !== ownF1(row.coreTruePositives, row.coreComments, row.coreGoldens))
      throw new Error(`the ${name} Core F1 is not its own two counts`);
    if (row.precision !== rate(row.truePositives / Math.max(row.comments, 1)))
      throw new Error(`the ${name} precision is not its own counts`);
    if (row.recall !== rate(row.truePositives / Math.max(row.goldens, 1)))
      throw new Error(`the ${name} recall is not its own counts`);
    if (row.corePrecision !== rate(row.coreTruePositives / Math.max(row.coreComments, 1)))
      throw new Error(`the ${name} Core precision is not its own counts`);
    if (row.coreRecall !== rate(row.coreTruePositives / Math.max(row.coreGoldens, 1)))
      throw new Error(`the ${name} Core recall is not its own counts`);
    if (row.clearsBothFloors !== (row.f1 >= floors.all && row.coreF1 >= floors.core))
      throw new Error(`the ${name} floor verdict is not what its own F1 says`);
  };
  checkRow('gate', gate);
  checkRow('control', control);
  if (forecast?.budget4?.comments > forecast?.shippedAtTwelve?.comments)
    throw new Error('the budget-4 forecast emits more than the shipped matrix');
  if (forecast?.budget5?.comments < forecast?.budget4?.comments)
    throw new Error('the budget-5 forecast emits fewer than budget 4');
  for (const [name, row] of [
    ['shippedAtTwelve', forecast?.shippedAtTwelve],
    ['budget4', forecast?.budget4],
    ['budget5', forecast?.budget5],
  ]) {
    if (row === undefined || row === null) throw new Error(`the forecast is missing ${name}`);
    if (row.f1 !== ownF1(row.truePositives, row.comments, row.goldens))
      throw new Error(`the forecast ${name} all F1 is not its own two counts`);
    if (row.coreF1 !== ownF1(row.coreTruePositives, row.coreComments, row.coreGoldens))
      throw new Error(`the forecast ${name} Core F1 is not its own two counts`);
  }
  if (delta.all !== rate(gate.f1 - control.f1))
    throw new Error('the all-173 delta is not gate minus control');
  if (delta.core !== rate(gate.coreF1 - control.coreF1))
    throw new Error('the Core delta is not gate minus control');
  const expected = ruleOf(delta, resolution);
  if (rule?.name !== expected) throw new Error('the rule named is not the rule the delta fires');
  if (
    source?.pullRequests !== source?.pullRequests ||
    !Number.isInteger(source?.pullRequests) ||
    source.pullRequests < 1
  )
    throw new Error('the record does not name its pull requests');
  return (
    `budget control green: gate ${gate.f1.toFixed(4)} / ${gate.coreF1.toFixed(4)} vs control ` +
    `${control.f1.toFixed(4)} / ${control.coreF1.toFixed(4)}, delta ${String(delta.all)} / ${String(delta.core)}, ` +
    `rule ${String(rule?.name)}`
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    gateMatrix: GATE_MATRIX_PATH,
    controlMatrix: CONTROL_MATRIX_PATH,
    shippedMatrix: SHIPPED_MATRIX_PATH,
    corpus: CORPUS_PATH,
    out: '',
    check: '',
    assert: '',
  };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--gate-matrix') options.gateMatrix = value;
    else if (flag === '--control-matrix') options.controlMatrix = value;
    else if (flag === '--shipped-matrix') options.shippedMatrix = value;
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
      'usage: node scripts/martian-budget-control.mjs [--gate-matrix <json>] [--control-matrix <json>] ' +
        '[--shipped-matrix <json>] [--corpus <dir>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertBudgetControl(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = budgetControlReading({
    gate: JSON.parse(readFileSync(local(options.gateMatrix), 'utf8')),
    control: JSON.parse(readFileSync(local(options.controlMatrix), 'utf8')),
    shipped: JSON.parse(readFileSync(local(options.shippedMatrix), 'utf8')),
    categories: goldenCategoriesOf(local(options.corpus)),
  });
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-BUDGET-CONTROL ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the three matrices and corpus differ\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
    process.stdout.write(`${assertBudgetControl(JSON.parse(rendered))}\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertBudgetControl(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-BUDGET-CONTROL ${record.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
