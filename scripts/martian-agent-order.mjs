#!/usr/bin/env node
// @code-analyzer — Whether spending a pull request's comment slots on the strongest evidence clears the Martian floor,
// priced at $0 on the committed folded draws before any arm is bought
//
// **The gap this file prices.** The single-pass folded reading agent at emission budget 7 emits at most seven
// comments per pull request, and the standing budget-7 draws read all-173 0.3784 / 0.3669 / 0.3573 (R-336, R-337,
// R-348): the ceiling spent its slots on the comments the model happened to file first, and the comments it dropped
// over budget are the tail of that arrival order (`martian-pool-matrix-agent-fold-b7-r7.json`: 14 rows dropped across
// five pull requests). An explanatory fact from the same committed rows: a comment whose suggestion names an action
// or shows a replacement is judged a true positive 42 of 56 times, a comment without one 285 of 808 times. **The
// ordering the ceiling spends is therefore a device, not a formatting choice** - and it can be priced without a model
// call because every judged row is already in the committed pool.
//
// **What is priced.** Two named evidence keys over the pre-cap rows of a folded draw, re-spending each pull request's
// own emitted count (`k` kept, same denominator as the draw, only which `k` changes):
//
//   * `proposal-first`     proposesChange desc, then severityRank desc, then score desc, then arrival asc
//   * `proposal-weighted`  severityRank + proposesChange - hedged desc, then arrival asc
//
// **The pre-registered rule.** An order opens a fresh paid pair only when its mean over the cap-binding draws clears
// both floors (all-173 >= 0.3858, Core-158 >= 0.3735) **and** its mean gain over the shipped order exceeds the
// cap-binding draws' own spread (max - min). A mean gain inside the spread is not distinguishable from the sampling
// noise the spread measures. Otherwise the order closes; no default, floor or target moves and nothing is dispatched.
//
// **What this file is not.** It is an arithmetic re-derivation of verdicts the runs already paid for - an estimate,
// not a measurement. A re-ordered slice is a new set of comments reaching the judge, and the judged pairs belong to
// the individual comments. The confirmation is what a dispatched fresh draw would buy; this record only decides
// whether to ask.
//
// Every number is a function of committed artifacts and the committed golden categories, so it recomputes at $0:
//
//     node scripts/martian-agent-order.mjs --out benchmarks/martian-agent-order.json
//     node scripts/martian-agent-order.mjs --check benchmarks/martian-agent-order.json
//     node scripts/martian-agent-order.mjs --assert benchmarks/martian-agent-order.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const READING_VERSION = 'martian-agent-order-v1';

/** The target floors on this board, unchanged since R-314. */
export const FLOORS = Object.freeze({ all: 0.3858, core: 0.3735 });

/** The emission budget the cap-binding draws were taken at: the per-pull-request comment ceiling. */
export const CAP_BUDGET = 7;

/**
 * **The committed folded draws, with the run and the per-pull-request budget each was taken at.** R-328 and R-329
 * were taken at the shipped budget twelve and the ceiling bound on one pull request in each; R-336, R-337 and R-348
 * at budget seven, where it bound on four, five and five pull requests - so the verdict is read over the cap-binding
 * budget-7 draws and the budget-12 draws are recorded beside them.
 */
export const DRAWS = Object.freeze([
  {
    key: 'R-328',
    run: '51382718230',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold.json',
    budget: 12,
  },
  {
    key: 'R-329',
    run: '51460296319',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-r3.json',
    budget: 12,
  },
  {
    key: 'R-336',
    run: '51567938800',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7.json',
    budget: 7,
  },
  {
    key: 'R-337',
    run: '51589771126',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-r6.json',
    budget: 7,
  },
  {
    key: 'R-348',
    run: '51872237905',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-r7.json',
    budget: 7,
  },
]);

/** Whether an evidence row proposes an action, as the harness recorded it. */
const proposesChangeOf = (row) => (row?.evidence?.proposesChange === true ? 1 : 0);
/** Whether an evidence row hedges its claim, as the harness recorded it. */
const hedgedOf = (row) => (row?.evidence?.hedged === true ? 1 : 0);
const severityRankOf = (row) => Number(row?.severityRank ?? 0);
const scoreOf = (row) => Number(row?.score ?? 0);
const arrivalOf = (row) => Number(row?.arrival ?? 0);

/**
 * **The named evidence keys, each a total order over a pull request's pre-cap rows.** A comparator returns a negative
 * number when `left` outranks `right`; ties fall back to arrival, which is what makes the order total and stable.
 */
export const ORDERS = Object.freeze([
  {
    key: 'proposal-first',
    rule: 'proposesChange desc, severityRank desc, score desc, arrival asc',
    outranks: (left, right) =>
      proposesChangeOf(right) - proposesChangeOf(left) ||
      severityRankOf(right) - severityRankOf(left) ||
      scoreOf(right) - scoreOf(left) ||
      arrivalOf(left) - arrivalOf(right),
  },
  {
    key: 'proposal-weighted',
    rule: 'severityRank + proposesChange - hedged desc, arrival asc',
    outranks: (left, right) =>
      severityRankOf(right) +
        proposesChangeOf(right) -
        hedgedOf(right) -
        (severityRankOf(left) + proposesChangeOf(left) - hedgedOf(left)) ||
      arrivalOf(left) - arrivalOf(right),
  },
]);

const rate = (value) => Math.round(value * 10_000) / 10_000;
const points = (value) => Math.round(value * 10_000) / 100;

/** Score one slice of rows per pull request on all-173 and Core-158, by the board's own maximum matching. */
function readSlice(prs, categories, keepRows) {
  let comments = 0;
  let truePositives = 0;
  let goldens = 0;
  let coreTruePositives = 0;
  let coreGoldens = 0;
  for (const [url, pr] of Object.entries(prs)) {
    const cats = categories[url];
    if (!Array.isArray(cats))
      throw new Error(`the draw names ${url}, which the committed golden corpus does not hold`);
    const rows = keepRows(pr?.tools?.['agentix-e']?.rows ?? []);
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

/**
 * **One draw under every order.** `shipped` is the rows the run actually emitted; an evidence order keeps the same
 * number of rows per pull request (`emitted.length`) in the order's ranking, so the denominator never moves and the
 * only difference is which rows the ceiling spends its slots on. `swaps` counts the rows a re-order puts in place of
 * ones the run emitted, which is how large the effect on that draw was.
 */
function readDraw(draw, matrix, categories) {
  const prs = matrix?.prs ?? {};
  const urls = Object.keys(prs);
  if (urls.length === 0) throw new Error(`the draw ${draw.key} holds no pull requests`);
  const shippedRowsOf = (rows) => rows.filter((row) => row?.emitted !== false);
  const orders = {
    shipped: readSlice(prs, categories, shippedRowsOf),
  };
  const swaps = { shipped: 0 };
  for (const order of ORDERS) {
    const keptByUrl = new Map();
    for (const url of urls) {
      const rows = prs[url]?.tools?.['agentix-e']?.rows ?? [];
      const budget = shippedRowsOf(rows).length;
      keptByUrl.set(url, new Set([...rows].sort(order.outranks).slice(0, budget)));
    }
    let moved = 0;
    for (const url of urls) {
      const shipped = shippedRowsOf(prs[url]?.tools?.['agentix-e']?.rows ?? []);
      for (const row of shipped) if (!keptByUrl.get(url).has(row)) moved += 1;
    }
    swaps[order.key] = moved;
    orders[order.key] = readSlice(prs, categories, (rows) =>
      [...rows].sort(order.outranks).slice(0, shippedRowsOf(rows).length),
    );
  }
  let overBudget = 0;
  let prsOverBudget = 0;
  for (const url of urls) {
    const rows = prs[url]?.tools?.['agentix-e']?.rows ?? [];
    const dropped = rows.length - shippedRowsOf(rows).length;
    if (dropped > 0) {
      overBudget += dropped;
      prsOverBudget += 1;
    }
  }
  return {
    key: draw.key,
    run: draw.run,
    matrix: draw.matrix,
    budget: draw.budget,
    pullRequests: urls.length,
    rows: urls.reduce((sum, url) => sum + (prs[url]?.tools?.['agentix-e']?.rows ?? []).length, 0),
    emitted: orders.shipped.comments,
    overBudget,
    prsOverBudget,
    swaps,
    orders,
  };
}

/** Whether a list of numbers holds a non-integer or a negative, the shape check the assertions share. */
const badCount = (value) => !Number.isInteger(value) || value < 0;

/**
 * **The whole curve: every committed draw under the shipped order and each named evidence order, the cap-binding
 * means, the pre-registered rule and the verdict it yields.**
 */
export function orderCurve({ matrices, categories }) {
  for (const draw of DRAWS) {
    if (matrices[draw.key] === undefined)
      throw new Error(`no matrix was supplied for draw ${draw.key}`);
  }
  const draws = DRAWS.map((draw) => readDraw(draw, matrices[draw.key], categories));
  const binding = draws.filter((draw) => draw.budget === CAP_BUDGET);
  if (binding.length === 0) throw new Error('no cap-binding draw was read');
  const meanOf = (rows, pick) => rate(rows.reduce((sum, row) => sum + pick(row), 0) / rows.length);
  const spread = (rows, pick) => rate(Math.max(...rows.map(pick)) - Math.min(...rows.map(pick)));

  const shipped = {
    meanAll: meanOf(binding, (draw) => draw.orders.shipped.f1),
    meanCore: meanOf(binding, (draw) => draw.orders.shipped.coreF1),
    spreadAll: spread(binding, (draw) => draw.orders.shipped.f1),
    spreadCore: spread(binding, (draw) => draw.orders.shipped.coreF1),
  };
  const priced = ORDERS.map((order) => {
    const meanAll = meanOf(binding, (draw) => draw.orders[order.key].f1);
    const meanCore = meanOf(binding, (draw) => draw.orders[order.key].coreF1);
    const deltaAll = rate(meanAll - shipped.meanAll);
    const deltaCore = rate(meanCore - shipped.meanCore);
    const clearsBothFloors = meanAll >= FLOORS.all && meanCore >= FLOORS.core;
    const beatsSpread = deltaAll > shipped.spreadAll && deltaCore > shipped.spreadCore;
    const extremes = binding.map((draw) => ({
      key: draw.key,
      f1: draw.orders[order.key].f1,
      coreF1: draw.orders[order.key].coreF1,
    }));
    return {
      key: order.key,
      rule: order.rule,
      meanAll,
      meanCore,
      deltaAll,
      deltaCore,
      swaps: binding.reduce((sum, draw) => sum + draw.swaps[order.key], 0),
      neverLower: extremes.every(
        (row, at) =>
          row.f1 >= binding[at].orders.shipped.f1 &&
          row.coreF1 >= binding[at].orders.shipped.coreF1,
      ),
      clearsBothFloors,
      beatsSpread,
      opens: clearsBothFloors && beatsSpread,
    };
  });
  const best = priced.reduce((top, row) => (row.meanAll > top.meanAll ? row : top), priced[0]);
  const open = priced.filter((row) => row.opens);
  return {
    version: READING_VERSION,
    source: {
      corpus: 'benchmarks/martian/golden_comments',
      pullRequests: binding[0].pullRequests,
      goldens: binding[0].orders.shipped.goldens,
      coreGoldens: binding[0].orders.shipped.coreGoldens,
      draws: DRAWS.map((draw) => ({ key: draw.key, run: draw.run, matrix: draw.matrix })),
    },
    floors: { ...FLOORS },
    budget: CAP_BUDGET,
    rule:
      "Re-spend each pull request's own emitted count by a named evidence order over its pre-cap rows; an order opens " +
      'a fresh paid pair only if its mean over the cap-binding budget-7 draws clears both floors (all-173 >= 0.3858, ' +
      "Core-158 >= 0.3735) and its mean gain over the shipped order exceeds those draws' own spread (max - min).",
    orders: ORDERS.map((order) => ({ key: order.key, rule: order.rule })),
    draws,
    shipped,
    priced,
    best: {
      key: best.key,
      meanAll: best.meanAll,
      meanCore: best.meanCore,
      deltaAll: best.deltaAll,
    },
    verdict:
      open.length > 0
        ? `evidence-order-open: ${open.map((row) => row.key).join(', ')} clears both floors on the cap-binding mean and beats the draw spread`
        : `evidence-order-closed: no evidence order clears both floors on the cap-binding mean and beats the draw spread ` +
          `(best ${best.key} reads all ${best.meanAll.toFixed(4)} / Core ${best.meanCore.toFixed(4)}, ` +
          `${best.clearsBothFloors ? 'clears the floors' : 'misses the floors'}, gain ` +
          `+${points(best.deltaAll).toFixed(2)} / +${points(best.deltaCore).toFixed(2)} points against a ` +
          `${points(shipped.spreadAll).toFixed(2)} / ${points(shipped.spreadCore).toFixed(2)}-point draw spread)`,
  };
}

/**
 * **The record's own arithmetic, checked.** A record whose counts do not produce its rates, whose means are not its
 * draws' means, whose spread is not its draws' spread or whose verdict its own rule denies is refused rather than
 * printed.
 */
export function assertOrder(record) {
  if (record?.version !== READING_VERSION)
    throw new Error(`unknown reading version ${JSON.stringify(record?.version)}`);
  if (!Array.isArray(record.draws) || record.draws.length !== DRAWS.length)
    throw new Error('the record does not hold one draw per committed matrix');
  const budget = record.budget;
  for (const draw of record.draws) {
    if (draw.budget !== DRAWS.find((entry) => entry.key === draw.key)?.budget)
      throw new Error(`draw ${draw.key} names a budget its matrix was not taken at`);
    if (draw.emitted !== draw.orders.shipped.comments)
      throw new Error(`draw ${draw.key} emitted a different count from its shipped slice`);
    for (const [key, order] of Object.entries(draw.orders)) {
      for (const field of [
        'comments',
        'truePositives',
        'goldens',
        'coreComments',
        'coreTruePositives',
        'coreGoldens',
      ])
        if (badCount(order[field]))
          throw new Error(`draw ${draw.key} order ${key} has a non-integer ${field}`);
      if (order.truePositives > order.comments || order.truePositives > order.goldens)
        throw new Error(`draw ${draw.key} order ${key} claims more positives than rows or goldens`);
      if (order.coreTruePositives > order.truePositives)
        throw new Error(`draw ${draw.key} order ${key} has more Core positives than all positives`);
      if (order.f1 !== rate((2 * order.truePositives) / (order.comments + order.goldens)))
        throw new Error(`draw ${draw.key} order ${key} F1 is not its own two counts`);
      if (
        order.coreF1 !==
        rate((2 * order.coreTruePositives) / (order.coreComments + order.coreGoldens))
      )
        throw new Error(`draw ${draw.key} order ${key} Core F1 is not its own two counts`);
    }
    if (draw.swaps.shipped !== 0) throw new Error(`draw ${draw.key} shipped order moved rows`);
    for (const order of ORDERS) {
      if (draw.swaps[order.key] > draw.emitted)
        throw new Error(`draw ${draw.key} order ${order.key} swapped more rows than it emitted`);
    }
  }
  const binding = record.draws.filter((draw) => draw.budget === budget);
  if (binding.length === 0) throw new Error('the record holds no cap-binding draw');
  const mean = (pick) => rate(binding.reduce((sum, draw) => sum + pick(draw), 0) / binding.length);
  const spread = (pick) => rate(Math.max(...binding.map(pick)) - Math.min(...binding.map(pick)));
  const shippedMeanAll = mean((draw) => draw.orders.shipped.f1);
  const shippedMeanCore = mean((draw) => draw.orders.shipped.coreF1);
  const shippedSpreadAll = spread((draw) => draw.orders.shipped.f1);
  const shippedSpreadCore = spread((draw) => draw.orders.shipped.coreF1);
  if (
    record.shipped.meanAll !== shippedMeanAll ||
    record.shipped.meanCore !== shippedMeanCore ||
    record.shipped.spreadAll !== shippedSpreadAll ||
    record.shipped.spreadCore !== shippedSpreadCore
  )
    throw new Error("the shipped block is not the cap-binding draws' own mean and spread");
  for (const order of ORDERS) {
    const row = record.priced.find((entry) => entry.key === order.key);
    if (row === undefined) throw new Error(`the priced table does not hold ${order.key}`);
    const meanAll = mean((draw) => draw.orders[order.key].f1);
    const meanCore = mean((draw) => draw.orders[order.key].coreF1);
    if (row.meanAll !== meanAll || row.meanCore !== meanCore)
      throw new Error(`order ${order.key} mean is not its draws' mean`);
    if (
      row.deltaAll !== rate(meanAll - shippedMeanAll) ||
      row.deltaCore !== rate(meanCore - shippedMeanCore)
    )
      throw new Error(`order ${order.key} delta is not from the shipped mean`);
    if (row.clearsBothFloors !== (meanAll >= record.floors.all && meanCore >= record.floors.core))
      throw new Error(`order ${order.key} floor claim is not its own mean`);
    if (row.beatsSpread !== (row.deltaAll > shippedSpreadAll && row.deltaCore > shippedSpreadCore))
      throw new Error(`order ${order.key} spread claim is not its own delta`);
    if (row.opens !== (row.clearsBothFloors && row.beatsSpread))
      throw new Error(`order ${order.key} open claim is not its own two clauses`);
  }
  const opens = record.priced.filter((row) => row.opens).length > 0;
  if (opens !== record.verdict.startsWith('evidence-order-open'))
    throw new Error('the verdict claims an opening its own priced table denies');
  return (
    `order green: ${String(record.draws.length)} draws (${String(binding.length)} at budget ${String(budget)}), ` +
    `shipped mean ${shippedMeanAll.toFixed(4)} / ${shippedMeanCore.toFixed(4)} ` +
    `(spread ${points(shippedSpreadAll).toFixed(2)} / ${points(shippedSpreadCore).toFixed(2)}), ` +
    `best ${record.best.key} ${record.best.meanAll.toFixed(4)} / ${record.best.meanCore.toFixed(4)} ` +
    `(+${points(record.best.deltaAll).toFixed(2)} / +${points(record.best.deltaCore).toFixed(2)}), ` +
    `opens=${String(opens)}`
  );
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

/** Read the committed draw matrices and golden categories into the curve's two inputs. */
function readInputs(corpus) {
  const matrices = {};
  for (const draw of DRAWS) {
    matrices[draw.key] = JSON.parse(readFileSync(ROOTED(draw.matrix), 'utf8'));
  }
  return { matrices, categories: goldenCategoriesOf(ROOTED(corpus)) };
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-agent-order.mjs [--corpus <dir>] [--out <file.json>] ' +
        '[--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }
  const reading = orderCurve(readInputs(options.corpus));
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(ROOTED(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-ORDER ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(ROOTED(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed matrices and golden corpus applied to this curve differ\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertOrder(JSON.parse(readFileSync(ROOTED(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-ORDER ${reading.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
