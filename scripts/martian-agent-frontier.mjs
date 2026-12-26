#!/usr/bin/env node
// @code-analyzer — Whether any emission ceiling from four to twelve, spent in any named evidence order, clears the
// Martian floor on the committed folded draws - priced at $0 before a fresh paid pair could be bought.
//
// **What was still open after §416.** The evidence-order price held each pull request's comment count at what the run
// emitted (seven under the shipped budget) and asked whether re-spending those same slots on the strongest evidence
// closes the floor: both orders gained +1.17 / +1.37 points and sat inside the draw spread. That left a second lever
// unpriced - the ceiling itself. Raising the budget buys more slots (and pays for more comments); lowering it abstains
// on the tail. The frontier is the whole two-dimensional grid: budgets four through twelve, crossed with the shipped
// arrival order and the two named evidence orders, over the same three committed budget-7 folded draws (§416).
//
// **Every number is arithmetic over committed rows.** Each cell keeps the top `budget` rows per pull request of the
// pre-cap pool under its order and scores the slice with the board's own maximum matching, on all-173 and Core-158.
// Under the shipped order at budget seven the slice is the run itself (verified: the arrival-sliced rows equal the
// rows the run flagged emitted in all three draws), so the §416 baseline — mean all 0.3675 / Core 0.3702, spread
// 0.0211 / 0.0345 — is reproduced exactly and every cell's delta is measured against it.
//
// **The pre-registered rule (the same rule §416 fixed, applied to the grid).** A budget-and-order pair opens a fresh
// paid pair only when its mean over the three committed budget-7 draws clears both floors (all-173 >= 0.3858,
// Core-158 >= 0.3735) **and** its mean gain over the baseline exceeds the baseline draws' own spread on both axes.
// Otherwise the frontier closes: no budget, floor, default or target moves and nothing is dispatched.
//
// **What this file is not.** A price, not a measurement: a different ceiling is a different set of comments reaching
// the judge, and the judged pairs belong to the individual comments. The confirmation is what a dispatched fresh draw
// would buy; this record decides whether to ask.
//
//     node scripts/martian-agent-frontier.mjs --out benchmarks/martian-agent-frontier.json
//     node scripts/martian-agent-frontier.mjs --check benchmarks/martian-agent-frontier.json
//     node scripts/martian-agent-frontier.mjs --assert benchmarks/martian-agent-frontier.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { CAP_BUDGET, DRAWS, FLOORS, ORDERS } from './martian-agent-order.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const FRONTIER_VERSION = 'martian-agent-frontier-v1';

/** The ceilings the grid sweeps: every budget the harness accepts between four and twelve. */
export const BUDGETS = Object.freeze([4, 5, 6, 7, 8, 9, 10, 11, 12]);

/** The three committed draws taken at the shipped budget-7 arm; the two budget-12 draws are not part of this grid. */
export const FRONTIER_DRAWS = Object.freeze(DRAWS.filter((draw) => draw.budget === CAP_BUDGET));

const arrivalOf = (row) => Number(row?.arrival ?? 0);

/** The shipped order: arrival, which is what the ceiling spends when no evidence order is named. */
export const SHIPPED_ORDER = Object.freeze({
  key: 'shipped',
  rule: 'arrival asc',
  outranks: (left, right) => arrivalOf(left) - arrivalOf(right),
});

/** Every order the grid crosses the budgets with: the shipped order first, then the two evidence orders (§416). */
export const ALL_ORDERS = Object.freeze([SHIPPED_ORDER, ...ORDERS]);

const rate = (value) => Math.round(value * 10_000) / 10_000;
const points = (value) => Math.round(value * 10_000) / 100;

/** Score one pull request slice on all-173 and Core-158, by the board's own maximum matching. */
function readSlice(prs, categories, order, budget) {
  let comments = 0;
  let truePositives = 0;
  let goldens = 0;
  let coreTruePositives = 0;
  let coreGoldens = 0;
  for (const [url, pr] of Object.entries(prs)) {
    const cats = categories[url];
    if (!Array.isArray(cats))
      throw new Error(`the draw names ${url}, which the committed golden corpus does not hold`);
    const rows = [...(pr?.tools?.['agentix-e']?.rows ?? [])].sort(order.outranks).slice(0, budget);
    const core = profileIndex(cats, 'core');
    comments += rows.length;
    goldens += cats.length;
    coreGoldens += core.size;
    truePositives += matchingOf(
      rows.map((row) => ({ matches: [...new Set(row?.matches ?? [])] })),
    ).truePositives;
    coreTruePositives += matchingOf(
      rows.map((row) => ({
        matches: [
          ...new Set(
            (row?.matches ?? [])
              .map((golden) => core.get(golden))
              .filter((golden) => golden !== undefined),
          ),
        ],
      })),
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
    coreTruePositives,
    coreGoldens,
    f1: rate(precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)),
    coreF1: rate(
      corePrecision + coreRecall === 0
        ? 0
        : (2 * corePrecision * coreRecall) / (corePrecision + coreRecall),
    ),
  };
}

/**
 * **The whole frontier: every budget from four to twelve crossed with the shipped and two evidence orders, scored on
 * the three committed budget-7 folded draws, measured against the budget-7 arrival baseline and decided by the
 * pre-registered rule.**
 */
export function frontierCurve({ matrices, categories }) {
  for (const draw of FRONTIER_DRAWS) {
    if (matrices[draw.key] === undefined)
      throw new Error(`no matrix was supplied for draw ${draw.key}`);
  }
  const draws = FRONTIER_DRAWS.map((draw) => {
    const matrix = matrices[draw.key];
    const prs = matrix?.prs ?? {};
    const urls = Object.keys(prs);
    if (urls.length === 0) throw new Error(`the draw ${draw.key} holds no pull requests`);
    return {
      key: draw.key,
      run: draw.run,
      matrix: draw.matrix,
      budget: draw.budget,
      pullRequests: urls.length,
      rows: urls.reduce((sum, url) => sum + (prs[url]?.tools?.['agentix-e']?.rows ?? []).length, 0),
    };
  });
  const firstSlice = readSlice(
    matrices[FRONTIER_DRAWS[0].key].prs,
    categories,
    SHIPPED_ORDER,
    CAP_BUDGET,
  );

  const cells = [];
  for (const budget of BUDGETS) {
    for (const order of ALL_ORDERS) {
      const reads = FRONTIER_DRAWS.map((draw) => {
        const slice = readSlice(matrices[draw.key].prs, categories, order, budget);
        return {
          key: draw.key,
          comments: slice.comments,
          truePositives: slice.truePositives,
          f1: slice.f1,
          coreTruePositives: slice.coreTruePositives,
          coreF1: slice.coreF1,
          goldens: slice.goldens,
          coreGoldens: slice.coreGoldens,
        };
      });
      cells.push({
        budget,
        order: order.key,
        meanAll: rate(reads.reduce((sum, read) => sum + read.f1, 0) / reads.length),
        meanCore: rate(reads.reduce((sum, read) => sum + read.coreF1, 0) / reads.length),
        reads: reads.map(({ goldens: _goldens, coreGoldens: _coreGoldens, ...read }) => read),
      });
    }
  }

  const findCell = (budget, order) =>
    cells.find((cell) => cell.budget === budget && cell.order === order);
  const baselineCell = findCell(CAP_BUDGET, SHIPPED_ORDER.key);
  if (baselineCell === undefined) throw new Error('the grid holds no budget-7 shipped cell');
  const baseline = {
    meanAll: baselineCell.meanAll,
    meanCore: baselineCell.meanCore,
    spreadAll: rate(
      Math.max(...baselineCell.reads.map((read) => read.f1)) -
        Math.min(...baselineCell.reads.map((read) => read.f1)),
    ),
    spreadCore: rate(
      Math.max(...baselineCell.reads.map((read) => read.coreF1)) -
        Math.min(...baselineCell.reads.map((read) => read.coreF1)),
    ),
  };
  for (const cell of cells) {
    cell.deltaAll = rate(cell.meanAll - baseline.meanAll);
    cell.deltaCore = rate(cell.meanCore - baseline.meanCore);
    cell.clearsBothFloors = cell.meanAll >= FLOORS.all && cell.meanCore >= FLOORS.core;
    cell.beatsSpread = cell.deltaAll > baseline.spreadAll && cell.deltaCore > baseline.spreadCore;
    cell.opens = cell.clearsBothFloors && cell.beatsSpread;
  }
  const orderedCells = cells.map(
    ({
      budget,
      order,
      meanAll,
      meanCore,
      deltaAll,
      deltaCore,
      clearsBothFloors,
      beatsSpread,
      opens,
      reads,
    }) => ({
      budget,
      order,
      meanAll,
      meanCore,
      deltaAll,
      deltaCore,
      clearsBothFloors,
      beatsSpread,
      opens,
      reads,
    }),
  );
  const best = orderedCells.reduce((top, cell) => (cell.meanAll > top.meanAll ? cell : top));
  const open = orderedCells.filter((cell) => cell.opens);
  return {
    version: FRONTIER_VERSION,
    source: {
      corpus: 'benchmarks/martian/golden_comments',
      pullRequests: draws[0].pullRequests,
      goldens: firstSlice.goldens,
      coreGoldens: firstSlice.coreGoldens,
      draws: draws.map(({ key, run, matrix }) => ({ key, run, matrix })),
    },
    floors: { ...FLOORS },
    baselineBudget: CAP_BUDGET,
    budgets: [...BUDGETS],
    rule:
      "Keep each pull request's top `budget` rows of its pre-cap pool in the named order; a budget-and-order cell " +
      'opens a fresh paid pair only if its mean over the three committed budget-7 draws clears both floors ' +
      '(all-173 >= 0.3858, Core-158 >= 0.3735) and its mean gain over the budget-7 shipped baseline exceeds those ' +
      "draws' own spread (max - min) on both axes.",
    orders: ALL_ORDERS.map((order) => ({ key: order.key, rule: order.rule })),
    baseline,
    draws,
    cells: orderedCells,
    best: {
      budget: best.budget,
      order: best.order,
      meanAll: best.meanAll,
      meanCore: best.meanCore,
      deltaAll: best.deltaAll,
      deltaCore: best.deltaCore,
    },
    verdict:
      open.length > 0
        ? `frontier-open: budget ${open[0].budget} ${open[0].order} clears both floors on the committed budget-7 mean and beats the draw spread`
        : `frontier-closed: no budget-and-order pair clears both floors on the committed budget-7 mean and beats the ` +
          `draw spread (best budget ${best.budget} ${best.order} reads all ${best.meanAll.toFixed(4)} / Core ` +
          `${best.meanCore.toFixed(4)}, ${best.clearsBothFloors ? 'clears the floors' : 'misses the floors'}, gain ` +
          `+${points(best.deltaAll).toFixed(2)} / +${points(best.deltaCore).toFixed(2)} points against a ` +
          `${points(baseline.spreadAll).toFixed(2)} / ${points(baseline.spreadCore).toFixed(2)}-point draw spread)`,
  };
}

const badCount = (value) => !Number.isInteger(value) || value < 0;

/**
 * **The record's own arithmetic, checked.** Every cell must recompute from its own three readings; the baseline must
 * be the budget-7 shipped cell's mean and spread; the flags and the verdict must be what the rule says about those
 * numbers. A record that disagrees with itself is refused rather than printed.
 */
export function assertFrontier(record) {
  if (record?.version !== FRONTIER_VERSION)
    throw new Error(`unknown frontier version ${JSON.stringify(record?.version)}`);
  if (
    !Array.isArray(record.budgets) ||
    record.budgets.length !== BUDGETS.length ||
    record.budgets.some((budget, index) => budget !== BUDGETS[index])
  )
    throw new Error('the record does not sweep budgets four through twelve');
  if (!Array.isArray(record.draws) || record.draws.length !== FRONTIER_DRAWS.length)
    throw new Error('the record does not hold the three committed budget-7 draws');
  for (const draw of record.draws) {
    if (draw.budget !== CAP_BUDGET)
      throw new Error(`draw ${String(draw.key)} was not taken at budget ${String(CAP_BUDGET)}`);
  }
  if (!Array.isArray(record.cells) || record.cells.length !== BUDGETS.length * ALL_ORDERS.length)
    throw new Error('the grid does not hold one cell per budget and order');
  const allGoldens = record.source?.goldens;
  const coreGoldens = record.source?.coreGoldens;
  if (
    !Number.isInteger(allGoldens) ||
    allGoldens <= 0 ||
    !Number.isInteger(coreGoldens) ||
    coreGoldens <= 0
  )
    throw new Error('the record does not name its golden denominators');
  const keys = new Set();
  for (const cell of record.cells) {
    const key = `${String(cell.budget)}/${String(cell.order)}`;
    if (keys.has(key)) throw new Error(`the grid holds two cells for ${key}`);
    keys.add(key);
    if (!Array.isArray(cell.reads) || cell.reads.length !== record.draws.length)
      throw new Error(`cell ${key} does not read every draw`);
    for (const [at, read] of cell.reads.entries()) {
      if (read.key !== record.draws[at].key)
        throw new Error(`cell ${key} reads its draws in a different order`);
      for (const field of ['comments', 'truePositives', 'coreTruePositives'])
        if (badCount(read[field]))
          throw new Error(`cell ${key} draw ${String(read.key)} has a non-integer ${field}`);
      if (read.truePositives > read.comments)
        throw new Error(`cell ${key} claims more positives than rows`);
      if (read.coreTruePositives > read.truePositives)
        throw new Error(`cell ${key} has more Core positives than all positives`);
      if (read.f1 !== rate((2 * read.truePositives) / (read.comments + allGoldens)))
        throw new Error(`cell ${key} F1 is not its own two counts`);
      if (read.coreF1 !== rate((2 * read.coreTruePositives) / (read.comments + coreGoldens)))
        throw new Error(`cell ${key} Core F1 is not its own two counts`);
    }
    const meanAll = rate(cell.reads.reduce((sum, read) => sum + read.f1, 0) / cell.reads.length);
    const meanCore = rate(
      cell.reads.reduce((sum, read) => sum + read.coreF1, 0) / cell.reads.length,
    );
    if (cell.meanAll !== meanAll || cell.meanCore !== meanCore)
      throw new Error(`cell ${key} mean is not its draws' mean`);
  }
  const baselineCell = record.cells.find(
    (cell) => cell.budget === record.baselineBudget && cell.order === SHIPPED_ORDER.key,
  );
  if (baselineCell === undefined) throw new Error('the grid holds no baseline cell');
  const baseline = {
    meanAll: baselineCell.meanAll,
    meanCore: baselineCell.meanCore,
    spreadAll: rate(
      Math.max(...baselineCell.reads.map((read) => read.f1)) -
        Math.min(...baselineCell.reads.map((read) => read.f1)),
    ),
    spreadCore: rate(
      Math.max(...baselineCell.reads.map((read) => read.coreF1)) -
        Math.min(...baselineCell.reads.map((read) => read.coreF1)),
    ),
  };
  if (JSON.stringify(record.baseline) !== JSON.stringify(baseline))
    throw new Error('the baseline block is not the budget-7 shipped cell');
  for (const cell of record.cells) {
    const key = `${String(cell.budget)}/${String(cell.order)}`;
    if (cell.deltaAll !== rate(cell.meanAll - baseline.meanAll))
      throw new Error(`cell ${key} all delta is not from the baseline`);
    if (cell.deltaCore !== rate(cell.meanCore - baseline.meanCore))
      throw new Error(`cell ${key} Core delta is not from the baseline`);
    if (
      cell.clearsBothFloors !==
      (cell.meanAll >= record.floors.all && cell.meanCore >= record.floors.core)
    )
      throw new Error(`cell ${key} floor claim is not its own mean`);
    if (
      cell.beatsSpread !==
      (cell.deltaAll > baseline.spreadAll && cell.deltaCore > baseline.spreadCore)
    )
      throw new Error(`cell ${key} spread claim is not its own delta`);
    if (cell.opens !== (cell.clearsBothFloors && cell.beatsSpread))
      throw new Error(`cell ${key} open claim is not its own two clauses`);
  }
  const best = record.cells.reduce((top, cell) => (cell.meanAll > top.meanAll ? cell : top));
  if (
    record.best.budget !== best.budget ||
    record.best.order !== best.order ||
    record.best.meanAll !== best.meanAll ||
    record.best.meanCore !== best.meanCore ||
    record.best.deltaAll !== best.deltaAll ||
    record.best.deltaCore !== best.deltaCore
  )
    throw new Error('the best cell is not the highest all-173 mean in the grid');
  const open = record.cells.filter((cell) => cell.opens).length > 0;
  if (open !== record.verdict.startsWith('frontier-open'))
    throw new Error('the verdict claims an opening its own grid denies');
  return (
    `frontier green: ${String(record.cells.length)} cells ` +
    `(${String(record.budgets.length)} budgets x ${String(ALL_ORDERS.length)} orders), ` +
    `baseline ${baseline.meanAll.toFixed(4)} / ${baseline.meanCore.toFixed(4)} ` +
    `(spread ${points(baseline.spreadAll).toFixed(2)} / ${points(baseline.spreadCore).toFixed(2)}), ` +
    `best budget ${String(best.budget)} ${String(best.order)} ${best.meanAll.toFixed(4)} / ` +
    `${best.meanCore.toFixed(4)} (+${points(best.deltaAll).toFixed(2)} / +${points(best.deltaCore).toFixed(2)}), ` +
    `opens=${String(open)}`
  );
}

/**
 * **The record's canonical bytes.** The one primitive array in the record is written on one line, the way the
 * repository's formatter writes it, so the committed bytes are both the CLI's own output and `prettier --check`
 * clean without running a second formatter inside a dependency-free job.
 */
export function renderFrontier(reading) {
  const budgetsLine = `"budgets": ${JSON.stringify(reading.budgets).replaceAll(',', ', ')}`;
  return `${JSON.stringify(reading, null, 2).replace(
    /"budgets": \[[\s\S]*?\n  \]/u,
    budgetsLine,
  )}\n`;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

const ROOTED = (path) => (path.startsWith('/') ? path : join(ROOT, path));

function argumentsOf(argv) {
  const options = { corpus: 'benchmarks/martian/golden_comments', out: '', check: '', assert: '' };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--corpus') options.corpus = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    at += 1;
  }
  return options;
}

function readInputs(corpus) {
  const matrices = {};
  for (const draw of FRONTIER_DRAWS)
    matrices[draw.key] = JSON.parse(readFileSync(ROOTED(draw.matrix), 'utf8'));
  return { matrices, categories: goldenCategoriesOf(ROOTED(corpus)) };
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-agent-frontier.mjs [--corpus <dir>] [--out <file.json>] ' +
        '[--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }
  const reading = frontierCurve(readInputs(options.corpus));
  const rendered = renderFrontier(reading);
  if (options.out !== '') {
    writeFileSync(ROOTED(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-FRONTIER ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(ROOTED(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed matrices and golden corpus applied to this grid differ\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertFrontier(JSON.parse(readFileSync(ROOTED(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-FRONTIER ${reading.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
