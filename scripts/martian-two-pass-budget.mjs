#!/usr/bin/env node
// @code-analyzer — The per-pass emission budget a two-pass arm needs, priced at $0 from the committed pair
//
// **The stage-two question §402 leaves open.** The two-pass device was priced at emission budget 7 because every
// folded draw was taken at 7: the file-merged union of R-340 and R-341 read 234 comments / 84 credits -> all 0.4128,
// Core 0.4082. A second pass doubles the reading loop, and the emission budget is what sets how many comments each
// pass files - so the cost of the device is not fixed by the price. **This file asks the cheaper question on the same
// verdicts:** re-cut both committed draws at every per-pass budget from 1 to 7, merge per file, and read which budget
// is the smallest whose union still clears both floors. No verdict is re-made, no model is called.
//
// **The rule, fixed before the record is written.** `two-pass-budget-open` when a per-pass budget below 7 clears
// both floors on the merged union (all-173 F1 >= 0.3858 and Core-158 F1 >= 0.3735) and saves comments against budget
// 7; `two-pass-budget-closed` otherwise. An open verdict is a price for a paid arm, not a default change: the arm that
// buys it carries its own repeat (§402), and no default, floor or target moves here.
//
//     node scripts/martian-two-pass-budget.mjs --out benchmarks/martian-two-pass-budget.json
//     node scripts/martian-two-pass-budget.mjs --check benchmarks/martian-two-pass-budget.json
//     node scripts/martian-two-pass-budget.mjs --assert benchmarks/martian-two-pass-budget.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import { mergePair } from './martian-two-pass-price.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const BUDGET_VERSION = 'martian-two-pass-budget-v1';

/** The budgets re-cut on both draws; 7 is the budget the §402 price was taken at. */
export const BUDGETS = Object.freeze([1, 2, 3, 4, 5, 6, 7]);

/** The budget the §402 price was taken at. */
export const REFERENCE_BUDGET = 7;

/** The two committed one-pass draws of the same folded arm that §402 merged. */
export const PAIR = Object.freeze([
  { key: 'R-340', matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-discovery.json' },
  { key: 'R-341', matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-discovery-repeat.json' },
]);

export const VERDICTS = Object.freeze({
  open: 'two-pass-budget-open',
  closed: 'two-pass-budget-closed',
});

/** The two fresh two-pass draws of §403, whose matrices are re-cut at the budget the pair names (§405). */
export const FRESH_ARMS = Object.freeze([
  { key: 'D1', run: '51758416963', matrix: 'benchmarks/martian-pool-matrix-agent-two-pass.json' },
  {
    key: 'D2',
    run: '51758420660',
    matrix: 'benchmarks/martian-pool-matrix-agent-two-pass-repeat.json',
  },
]);

export const FRESH_VERDICTS = Object.freeze({
  open: 'two-pass-budget-fresh-open',
  closed: 'two-pass-budget-fresh-closed',
});

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** One budget's merged reading with the shared-file and single-file credit rates beside its counts. */
export function budgetPoint({ a, b, categories, budget }) {
  const merged = mergePair({ a, b, categories, budget });
  return {
    budget,
    comments: merged.comments,
    truePositives: merged.truePositives,
    goldens: merged.goldens,
    precision: merged.precision,
    recall: merged.recall,
    f1: merged.f1,
    coreTruePositives: merged.coreTruePositives,
    coreGoldens: merged.coreGoldens,
    corePrecision: merged.corePrecision,
    coreRecall: merged.coreRecall,
    coreF1: merged.coreF1,
    clearsFloors: merged.clearsFloors,
    bothCreditRate: merged.partition.both.creditRate,
    singleCreditRate: rate(
      (merged.partition.aOnly.credits + merged.partition.bOnly.credits) /
        Math.max(merged.partition.aOnly.files + merged.partition.bOnly.files, 1),
    ),
  };
}

/** The curve of a pair over the budgets. */
export function budgetCurve({ a, b, categories, budgets = BUDGETS }) {
  return budgets.map((budget) => budgetPoint({ a, b, categories, budget }));
}

/** The smallest budget that clears both floors, or null when none does. */
export function minimumClearingOf(curve) {
  const hit = curve.find((point) => point.clearsFloors);
  return hit === undefined ? null : hit.budget;
}

/** The best clearing budget by all-173 F1, ties to the smaller budget. */
export function bestClearingOf(curve) {
  let best = null;
  for (const point of curve) {
    if (!point.clearsFloors) continue;
    if (best === null || point.f1 > best.f1) best = point;
  }
  return best === null ? null : { budget: best.budget, f1: best.f1, coreF1: best.coreF1 };
}

/** **The rule**: open when a budget strictly below the reference clears both floors and saves comments against it. */
export function decisionOf(curve) {
  const minimum = minimumClearingOf(curve);
  const reference = curve.find((point) => point.budget === REFERENCE_BUDGET);
  if (minimum === null || reference === undefined) return VERDICTS.closed;
  const atMinimum = curve.find((point) => point.budget === minimum);
  const saves = atMinimum !== undefined && atMinimum.comments < reference.comments;
  return minimum < REFERENCE_BUDGET && saves ? VERDICTS.open : VERDICTS.closed;
}

/** The budgets of one fresh two-pass matrix that clear both floors. */
export function clearingOfFresh(curve) {
  return curve.filter((point) => point.clearsFloors).map((point) => point.budget);
}

/** One fresh two-pass matrix re-cut at every budget: the emission budget slices the committed rows per pull request. */
export function freshArmOf({ entry, matrix, categories }) {
  if (matrix === undefined) throw new Error(`the input holds no matrix for ${entry.key}`);
  const curve = BUDGETS.map((budget) => ({ budget, ...readingAt({ matrix, categories, budget }) }));
  return { key: entry.key, run: entry.run, matrix: entry.matrix, curve };
}

/** **The fresh re-cut rule**: the pair's best clearing budget applied to both draws; open when both clear both floors. */
export function freshOf({ curve, arms }) {
  const best = bestClearingOf(curve);
  const budget = best === null ? null : best.budget;
  if (budget === null)
    return {
      budget: null,
      readings: arms.map((arm) => ({ key: arm.key, reading: null, clears: false })),
      bothClear: false,
      verdict: FRESH_VERDICTS.closed,
    };
  const rows = arms.map((arm) => {
    const point = arm.curve.find((entry) => entry.budget === budget);
    return { key: arm.key, point, clears: point !== undefined && point.clearsFloors === true };
  });
  const bothClear = rows.every((row) => row.clears);
  return {
    budget,
    readings: rows.map((row) => ({
      key: row.key,
      reading:
        row.point === undefined
          ? null
          : {
              budget: row.point.budget,
              comments: row.point.comments,
              truePositives: row.point.truePositives,
              precision: row.point.precision,
              recall: row.point.recall,
              f1: row.point.f1,
              coreTruePositives: row.point.coreTruePositives,
              corePrecision: row.point.corePrecision,
              coreRecall: row.point.coreRecall,
              coreF1: row.point.coreF1,
              clearsFloors: row.point.clearsFloors,
            },
      clears: row.clears,
    })),
    bothClear,
    verdict: bothClear ? FRESH_VERDICTS.open : FRESH_VERDICTS.closed,
  };
}

/** The comments and judge pairs a cheaper clearing budget saves against the reference budget. */
export function costOf(curve, minimum, best) {
  const reference = curve.find((point) => point.budget === REFERENCE_BUDGET);
  const atMinimum = curve.find((point) => point.budget === minimum);
  const atBest = best === null ? undefined : curve.find((point) => point.budget === best.budget);
  if (reference === undefined)
    throw new Error(`the curve does not hold the reference budget ${String(REFERENCE_BUDGET)}`);
  return {
    referenceBudget: REFERENCE_BUDGET,
    referenceComments: reference.comments,
    minimumClearingBudget: minimum,
    minimumClearingComments: atMinimum === undefined ? null : atMinimum.comments,
    commentsSavedAtMinimum:
      atMinimum === undefined ? null : reference.comments - atMinimum.comments,
    bestBudget: best === null ? null : best.budget,
    bestComments: atBest === undefined ? null : atBest.comments,
    commentsSavedAtBest: atBest === undefined ? null : reference.comments - atBest.comments,
    savedShareAtBest:
      atBest === undefined
        ? null
        : rate((reference.comments - atBest.comments) / reference.comments),
  };
}

/** The whole record, derived from the two matrices and the corpus. */
export function twoPassBudgetRecord({ matrices, categories, fresh = null }) {
  const a = matrices?.[PAIR[0].key];
  const b = matrices?.[PAIR[1].key];
  if (a === undefined) throw new Error(`the input holds no matrix for ${PAIR[0].key}`);
  if (b === undefined) throw new Error(`the input holds no matrix for ${PAIR[1].key}`);
  const curve = budgetCurve({ a, b, categories });
  const minimum = minimumClearingOf(curve);
  const best = bestClearingOf(curve);
  const decision = decisionOf(curve);
  const freshArms =
    fresh === null
      ? null
      : FRESH_ARMS.map((entry) => freshArmOf({ entry, matrix: fresh?.[entry.key], categories }));
  return {
    version: BUDGET_VERSION,
    measuredAt: '2026-12-25',
    section: 405,
    floors: { all: FLOORS.all, core: FLOORS.core },
    rule: 'two-pass-budget-open when a per-pass emission budget below 7 clears both Martian floors on the file-merged union of the two committed draws (all-173 F1 >= 0.3858, Core-158 F1 >= 0.3735) and files fewer comments than budget 7; two-pass-budget-closed otherwise. A paid arm at the named budget carries its own repeat (§402).',
    pair: { keys: PAIR.map((entry) => entry.key), matrices: PAIR.map((entry) => entry.matrix) },
    budgets: [...BUDGETS],
    referenceBudget: REFERENCE_BUDGET,
    curve,
    minimumClearing: minimum,
    best,
    cost: costOf(curve, minimum, best),
    decision,
    fresh:
      freshArms === null
        ? null
        : {
            rule: 'two-pass-budget-fresh-open when both fresh two-pass draws (D1, D2) re-cut at the best clearing budget the pair names clear both Martian floors; two-pass-budget-fresh-closed otherwise.',
            arms: freshArms,
            ...freshOf({ curve, arms: freshArms }),
          },
    next:
      decision === VERDICTS.open
        ? {
            verdict: 'a per-pass budget below 7 clears both floors on the merged union',
            change:
              'the named budget is a candidate for the next paid two-pass arm, which must carry its own repeat; no default, floor or target moves in this round',
          }
        : {
            verdict: 'no per-pass budget below 7 clears both floors on the merged union',
            change: 'the two-pass arm stays at budget 7; no default, floor or target moves',
          },
  };
}

/** **Every arithmetic claim in the record re-derived from its counts**, with the pins checked. */
export function assertTwoPassBudget(record) {
  if (record?.version !== BUDGET_VERSION)
    throw new Error(`not a ${BUDGET_VERSION} record: ${String(record?.version)}`);
  if (record.section !== 405) throw new Error('the section moved');
  if (record.floors?.all !== FLOORS.all || record.floors?.core !== FLOORS.core)
    throw new Error('the floors moved');
  if (record.referenceBudget !== REFERENCE_BUDGET) throw new Error('the reference budget moved');
  if (JSON.stringify(record.pair?.matrices) !== JSON.stringify(PAIR.map((entry) => entry.matrix)))
    throw new Error('the pair pins moved');
  const curve = record.curve;
  if (!Array.isArray(curve) || curve.length !== BUDGETS.length)
    throw new Error(`expected ${String(BUDGETS.length)} budget points`);
  if (JSON.stringify(curve.map((point) => point.budget)) !== JSON.stringify([...BUDGETS]))
    throw new Error('the budgets moved');
  for (const point of curve) {
    if (point.comments <= 0 || point.truePositives > point.comments)
      throw new Error(`budget ${String(point.budget)} counts are not a reading`);
    if (point.f1 !== rate((2 * point.truePositives) / (point.comments + point.goldens)))
      throw new Error(`budget ${String(point.budget)} f1 does not rebuild`);
    if (point.precision !== rate(point.truePositives / point.comments))
      throw new Error(`budget ${String(point.budget)} precision does not rebuild`);
    if (point.recall !== rate(point.truePositives / point.goldens))
      throw new Error(`budget ${String(point.budget)} recall does not rebuild`);
    if (point.coreF1 !== rate((2 * point.coreTruePositives) / (point.comments + point.coreGoldens)))
      throw new Error(`budget ${String(point.budget)} core f1 does not rebuild`);
    if (point.clearsFloors !== (point.f1 >= FLOORS.all && point.coreF1 >= FLOORS.core))
      throw new Error(`budget ${String(point.budget)} floor claim moved`);
  }
  const minimum = minimumClearingOf(curve);
  if (record.minimumClearing !== minimum)
    throw new Error('the minimum clearing budget does not rebuild');
  const best = bestClearingOf(curve);
  if (JSON.stringify(record.best) !== JSON.stringify(best))
    throw new Error('the best clearing budget does not rebuild');
  const cost = costOf(curve, minimum, best);
  if (JSON.stringify(record.cost) !== JSON.stringify(cost))
    throw new Error('the cost block does not rebuild');
  if (record.decision !== decisionOf(curve))
    throw new Error('the decision does not follow the rule');
  const fresh = record.fresh;
  if (fresh === null || fresh === undefined) throw new Error('the record holds no fresh re-cut');
  if (!Array.isArray(fresh.arms) || fresh.arms.length !== FRESH_ARMS.length)
    throw new Error(`expected ${String(FRESH_ARMS.length)} fresh arms`);
  if (
    JSON.stringify(fresh.arms.map((arm) => [arm.key, arm.run, arm.matrix])) !==
    JSON.stringify(FRESH_ARMS.map((entry) => [entry.key, entry.run, entry.matrix]))
  )
    throw new Error('the fresh arm pins moved');
  for (const arm of fresh.arms) {
    if (!Array.isArray(arm.curve) || arm.curve.length !== BUDGETS.length)
      throw new Error(`${arm.key} curve does not hold ${String(BUDGETS.length)} budgets`);
    if (JSON.stringify(arm.curve.map((point) => point.budget)) !== JSON.stringify([...BUDGETS]))
      throw new Error(`${arm.key} budgets moved`);
    for (const point of arm.curve) {
      if (point.comments < 0 || point.truePositives > point.comments)
        throw new Error(`${arm.key} budget ${String(point.budget)} counts are not a reading`);
      if (
        point.f1 !== rate((2 * point.truePositives) / Math.max(point.comments + point.goldens, 1))
      )
        throw new Error(`${arm.key} budget ${String(point.budget)} f1 does not rebuild`);
      if (
        point.coreF1 !==
        rate((2 * point.coreTruePositives) / Math.max(point.comments + point.coreGoldens, 1))
      )
        throw new Error(`${arm.key} budget ${String(point.budget)} core f1 does not rebuild`);
      if (point.clearsFloors !== (point.f1 >= FLOORS.all && point.coreF1 >= FLOORS.core))
        throw new Error(`${arm.key} budget ${String(point.budget)} floor claim moved`);
    }
  }
  const freshRule = freshOf({ curve, arms: fresh.arms });
  if (
    JSON.stringify({
      budget: fresh.budget,
      readings: fresh.readings,
      bothClear: fresh.bothClear,
      verdict: fresh.verdict,
    }) !== JSON.stringify(freshRule)
  )
    throw new Error('the fresh re-cut does not rebuild from the curves');
  if (record.next?.verdict === undefined || record.next?.change === undefined)
    throw new Error('the record names no next step');
  const atMinimum = curve.find((point) => point.budget === minimum);
  return `two-pass budget green: minimum clearing ${String(minimum)} (${String(atMinimum?.f1.toFixed(4))} / ${String(atMinimum?.coreF1.toFixed(4))}), best ${String(best?.budget)} (${String(best?.f1.toFixed(4))}), saves ${String(cost.commentsSavedAtBest)} comments -> ${record.decision} · fresh ${String(fresh.verdict)}`;
}

/** The committed inputs, read once. */
export function readTwoPassBudgetInputs({
  corpus = CORPUS_PATH,
  matrices: matrixPaths = null,
} = {}) {
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  const categories = goldenCategoriesOf(local(corpus));
  const matrices = {};
  for (const entry of PAIR) {
    const path = matrixPaths?.[entry.key] ?? entry.matrix;
    matrices[entry.key] = JSON.parse(readFileSync(local(path), 'utf8'));
  }
  const fresh = {};
  for (const entry of FRESH_ARMS) {
    const path = matrixPaths?.[entry.key] ?? entry.matrix;
    fresh[entry.key] = JSON.parse(readFileSync(local(path), 'utf8'));
  }
  return { categories, matrices, fresh };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = { corpus: CORPUS_PATH, out: '', check: '', assert: '' };
  let at = 0;
  while (at < argv.length) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (flag === '--corpus' && value !== undefined) options.corpus = value;
    else if (flag === '--out' && value !== undefined) options.out = value;
    else if (flag === '--check' && value !== undefined) options.check = value;
    else if (flag === '--assert' && value !== undefined) options.assert = value;
    else {
      at += 1;
      continue;
    }
    at += 2;
  }
  return options;
}

function main(argv) {
  const options = argumentsOf(argv);
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-two-pass-budget.mjs [--corpus <dir>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertTwoPassBudget(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const { categories, matrices, fresh } = readTwoPassBudgetInputs({ corpus: options.corpus });
  const record = twoPassBudgetRecord({ matrices, categories, fresh });
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-TWO-PASS-BUDGET ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed draws\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-TWO-PASS-BUDGET ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertTwoPassBudget(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
