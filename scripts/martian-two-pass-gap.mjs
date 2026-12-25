#!/usr/bin/env node
// @code-analyzer — Why the paid two-pass arm read below its $0 price, decomposed at $0, and the one challenger it names
//
// **The question §404 leaves behind.** The $402 price merged two committed one-pass draws per file and read 234
// comments / 84 credits -> all 0.4128 / Core 0.4082, `two-pass-open`. The paid two-pass arm then read 206 / 71
// (0.3747 / 0.3626) and 211 / 72 (0.3750 / 0.3740) and was refused. **Three explanations were on the table**: the arm
// emitted fewer comments, the merge lost credits, or the price measured a different cap. This file settles which one
// from the committed rows, with no model call.
//
// **What it finds, in one paragraph.** The price applied the per-pass budget of 7 to each pass *before* merging and
// never re-applied the single post-merge ceiling the product applies: its 234 comments include 15 over-budget rows on
// 11 pull requests, and re-capping it with the committed ranking keys reads 219 / 79 -> 0.4031 / 0.4085. The fresh
// draws did not emit fewer candidates — D1's pre-cap pool is 240 comments / 82 credits and D2's is 242 / 80, both
// larger than the price union — they were cut by the post-merge ceiling at 7: 34 and 31 comments and 11 and 8 credits
// were dropped, and **the cap tax is the whole of the shortfall** (D1 -0.0224 all / -0.0243 Core, D2 -0.0105 /
// -0.0110). **The challenger follows from the same rows**: a claim both passes reached (`agreement` two or more) is
// stronger evidence than a claim one pass reached, so ordering the corroborated comments first, at the same budget and
// the same comment count, reads D1 206 / 75 -> 0.3958 / 0.3846 and D2 211 / 75 -> 0.3906 / 0.3902 — both clear both
// floors without adding a comment or a call.
//
// **The rule, fixed before the record is written.** `two-pass-corroborated-first-open` when both fresh two-pass draws
// re-cut with corroborated comments first clear both Martian floors (all-173 F1 >= 0.3858 and Core-158 F1 >= 0.3735)
// at exactly the as-run comment counts, the mean margin over both floors exceeds the arm's own draw-to-draw spread at
// budget 7 on both dimensions, and the re-cut is not below the as-run draw on either; `two-pass-corroborated-first-closed`
// otherwise. Open is a price for a fresh pre-registered pair (§407), not a default change: no default, floor or target
// moves here.
//
//     node scripts/martian-two-pass-gap.mjs --out benchmarks/martian-two-pass-gap.json
//     node scripts/martian-two-pass-gap.mjs --check benchmarks/martian-two-pass-gap.json
//     node scripts/martian-two-pass-gap.mjs --assert benchmarks/martian-two-pass-gap.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { matchingOf } from './lib/judge-matrix.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';
import { mergePair, selectedRows } from './martian-two-pass-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const GAP_VERSION = 'martian-two-pass-gap-v1';

/** The emission budget every two-pass draw and the $0 price were taken at. */
export const BUDGET = 7;

/** The $402 price: two one-pass draws merged per file, each sliced to the budget before the merge. */
export const PRICE = Object.freeze({
  section: 402,
  draws: Object.freeze([
    { key: 'R-340', matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-discovery.json' },
    { key: 'R-341', matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-discovery-repeat.json' },
  ]),
});

/** The two fresh two-pass draws of §403/§404 whose gap this file explains. */
export const FRESH = Object.freeze([
  {
    key: 'D1',
    run: '51758416963',
    matrix: 'benchmarks/martian-pool-matrix-agent-two-pass.json',
  },
  {
    key: 'D2',
    run: '51758420660',
    matrix: 'benchmarks/martian-pool-matrix-agent-two-pass-repeat.json',
  },
]);

/** The single-pass folded budget-7 mean §402 read over five committed draws. */
export const INCUMBENT = Object.freeze({ all: 0.3946, core: 0.3969 });

export const CHALLENGER = 'two-pass-corroborated-first';

export const VERDICTS = Object.freeze({
  open: 'two-pass-corroborated-first-open',
  closed: 'two-pass-corroborated-first-closed',
});

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';

/** The committed ranking keys a merged file comment would be capped by: worst severity first, then breadth, score, arrival. */
export const RECAP_RULE =
  'severityRank desc, pathCrowding asc, score desc, pass (R-340 first) asc, arrival asc; merged file anchor = worst severity, first pass on a tie';

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The rows one pull request of one matrix holds, pre-cap, in the committed order. */
function rowsOf(matrix, url) {
  const rows = matrix?.prs?.[url]?.tools?.['agentix-e']?.rows;
  if (!Array.isArray(rows))
    throw new Error(`the matrix holds no agentix-e rows for ${String(url)}`);
  return rows;
}

/**
 * **The reading a set of rows scores on both Martian profiles**, computed from the committed matches with the
 * maximum matching `readingAt` uses: comments, credits, goldens, both F1s and both floor claims.
 */
export function gradeRows({ rowsByUrl, categories }) {
  let comments = 0;
  let truePositives = 0;
  let goldens = 0;
  let coreTruePositives = 0;
  let coreGoldens = 0;
  for (const [url, rows] of rowsByUrl) {
    const cats = categories?.[url];
    if (!Array.isArray(cats))
      throw new Error(`the matrix names ${String(url)}, which the golden corpus does not hold`);
    const all = profileIndex(cats, 'all');
    const core = profileIndex(cats, 'core');
    const owned = matchingOf(rows.map((row) => ({ matches: row?.matches ?? [] })));
    const coreOwned = matchingOf(
      rows.map((row) => ({
        matches: (row?.matches ?? [])
          .map((golden) => core.get(golden))
          .filter((golden) => golden !== undefined),
      })),
    );
    comments += rows.length;
    truePositives += owned.truePositives;
    coreTruePositives += coreOwned.truePositives;
    goldens += all.size;
    coreGoldens += core.size;
  }
  const precision = comments === 0 ? 0 : truePositives / comments;
  const recall = goldens === 0 ? 0 : truePositives / goldens;
  const corePrecision = comments === 0 ? 0 : coreTruePositives / comments;
  const coreRecall = coreGoldens === 0 ? 0 : coreTruePositives / coreGoldens;
  const f1 = rate((2 * truePositives) / Math.max(comments + goldens, 1));
  const coreF1 = rate((2 * coreTruePositives) / Math.max(comments + coreGoldens, 1));
  return {
    comments,
    truePositives,
    goldens,
    precision: rate(precision),
    recall: rate(recall),
    f1,
    coreComments: comments,
    coreTruePositives,
    coreGoldens,
    corePrecision: rate(corePrecision),
    coreRecall: rate(coreRecall),
    coreF1,
    clearsFloors: f1 >= FLOORS.all && coreF1 >= FLOORS.core,
  };
}

/** The whole pre-cap pool of one matrix, read before the per-pull-request ceiling is applied. */
export function preCapOf({ matrix, categories }) {
  const rowsByUrl = new Map(
    Object.keys(matrix?.prs ?? {}).map((url) => [url, rowsOf(matrix, url)]),
  );
  if (rowsByUrl.size === 0) throw new Error('the matrix holds no pull requests');
  return gradeRows({ rowsByUrl, categories });
}

/**
 * **The cap tax of one fresh two-pass draw**: its pre-cap pool against its budget-7 reading, with how many pull
 * requests were over the ceiling, how many comments and credits the ceiling removed, and both F1 differences.
 */
export function capTaxOf({ matrix, categories, budget = BUDGET }) {
  const preCap = preCapOf({ matrix, categories });
  const capped = readingAt({ matrix, categories, budget });
  const rows = Object.keys(matrix.prs).map((url) => rowsOf(matrix, url));
  const over = rows.filter((entry) => entry.length > budget);
  return {
    preCap,
    capped,
    droppedComments: preCap.comments - capped.comments,
    droppedCredits: preCap.truePositives - capped.truePositives,
    prsOverBudget: over.length,
    extraRows: over.reduce((sum, entry) => sum + entry.length - budget, 0),
    f1Delta: rate(capped.f1 - preCap.f1),
    coreF1Delta: rate(capped.coreF1 - preCap.coreF1),
  };
}

/** The distribution of the recorded `agreement` across one draw's pre-cap rows (absent reads as one). */
export function agreementOf({ matrix }) {
  const counts = {};
  let total = 0;
  for (const url of Object.keys(matrix.prs)) {
    for (const row of rowsOf(matrix, url)) {
      const value = Number(row?.evidence?.agreement ?? 1);
      counts[value] = (counts[value] ?? 0) + 1;
      total += 1;
    }
  }
  const atLeastTwo = Object.entries(counts)
    .filter(([value]) => Number(value) >= 2)
    .reduce((sum, [, count]) => sum + count, 0);
  return { counts, total, atLeastTwo };
}

/**
 * **The corroboration-first re-cut of one draw**: the same rows, the same budget, sorted stably by `agreement`
 * descending before the ceiling is applied, so the comments both passes reached spend the slots first.
 */
export function corroboratedRecutOf({ matrix, categories, budget = BUDGET }) {
  const rowsByUrl = new Map();
  let reorderedPrs = 0;
  for (const url of Object.keys(matrix.prs)) {
    const rows = rowsOf(matrix, url);
    const ordered = [...rows].sort(
      (left, right) => (right?.evidence?.agreement ?? 1) - (left?.evidence?.agreement ?? 1),
    );
    if (ordered.some((row, at) => row !== rows[at])) reorderedPrs += 1;
    rowsByUrl.set(url, ordered.slice(0, budget));
  }
  const reading = gradeRows({ rowsByUrl, categories });
  const capped = readingAt({ matrix, categories, budget });
  return {
    reading,
    sameComments: reading.comments === capped.comments,
    deltaTruePositives: reading.truePositives - capped.truePositives,
    deltaF1: rate(reading.f1 - capped.f1),
    deltaCoreF1: rate(reading.coreF1 - capped.coreF1),
    reorderedPrs,
  };
}

/** The anchor a merged file comment keeps: worse severity, the first price draw on a tie. */
function anchorOf(left, right) {
  const leftSeverity = Number((left?.row ?? left)?.severityRank ?? 0);
  const rightSeverity = Number((right?.row ?? right)?.severityRank ?? 0);
  return rightSeverity > leftSeverity ? right : left;
}

/** The committed-key order the post-merge ceiling spends: severity, breadth, score, pass, arrival. */
export function compareMerged(left, right) {
  return (
    Number(right.row?.severityRank ?? 0) - Number(left.row?.severityRank ?? 0) ||
    Number(left.row?.pathCrowding ?? 0) - Number(right.row?.pathCrowding ?? 0) ||
    Number(right.row?.score ?? 0) - Number(left.row?.score ?? 0) ||
    left.pass - right.pass ||
    Number(left.position ?? 0) - Number(right.position ?? 0)
  );
}

/**
 * **The $402 price union with the product's single post-merge ceiling re-applied.** Each pull request merges the
 * budget-7 slices of the two draws per file, carries the union of their matches, keeps the anchor comment of the
 * worse severity (first draw on a tie), and is cut to `budget` rows by the committed ranking keys. The uncapped
 * reading is `mergePair`'s own, so the two numbers differ only by the ceiling the price did not apply.
 */
export function priceRecapOf({ a, b, categories, budget = BUDGET }) {
  const uncapped = mergePair({ a, b, categories, budget });
  const urls = Object.keys(a.prs);
  const rowsByUrl = new Map();
  let prsOverBudget = 0;
  let extraRows = 0;
  for (const url of urls) {
    const rowsA = selectedRows(a, url, budget);
    const rowsB = selectedRows(b, url, budget);
    const byPath = new Map();
    const take = (pass, rows) => {
      rows.forEach((raw, position) => {
        const path = String(raw?.path ?? '');
        const matches = new Set(raw?.matches ?? []);
        const existing = byPath.get(path);
        if (existing === undefined) {
          byPath.set(path, {
            row: raw,
            pass,
            position,
            matches,
          });
          return;
        }
        const chosen = anchorOf(
          { row: existing.row, pass: existing.pass, position: existing.position },
          { row: raw, pass, position },
        );
        existing.row = chosen.row;
        existing.pass = chosen.pass;
        existing.position = chosen.position;
        for (const golden of matches) existing.matches.add(golden);
      });
    };
    take(0, rowsA);
    take(1, rowsB);
    const merged = [...byPath.values()]
      .map((entry) => ({
        row: entry.row,
        pass: entry.pass,
        position: entry.position,
        matches: [...entry.matches],
      }))
      .sort(compareMerged);
    if (merged.length > budget) {
      prsOverBudget += 1;
      extraRows += merged.length - budget;
    }
    rowsByUrl.set(
      url,
      merged.slice(0, budget).map((entry) => ({ matches: entry.matches })),
    );
  }
  const recap = gradeRows({ rowsByUrl, categories });
  return {
    uncapped: {
      comments: uncapped.comments,
      truePositives: uncapped.truePositives,
      goldens: uncapped.goldens,
      precision: uncapped.precision,
      recall: uncapped.recall,
      f1: uncapped.f1,
      coreComments: uncapped.comments,
      coreTruePositives: uncapped.coreTruePositives,
      coreGoldens: uncapped.coreGoldens,
      corePrecision: uncapped.corePrecision,
      coreRecall: uncapped.coreRecall,
      coreF1: uncapped.coreF1,
      clearsFloors: uncapped.clearsFloors,
    },
    recap,
    droppedComments: uncapped.comments - recap.comments,
    droppedCredits: uncapped.truePositives - recap.truePositives,
    prsOverBudget,
    extraRows,
  };
}

/**
 * **The challenger's $0 price and gate.** The re-cut must clear both floors on both committed draws at the as-run
 * comment counts, the mean margin over both floors must exceed the arm's own draw-to-draw spread at budget 7 on both
 * dimensions, and the re-cut must not read below the as-run draw on either. `two-pass-corroborated-first-open` if all
 * hold; `two-pass-corroborated-first-closed` otherwise.
 */
export function challengerOf({ draws }) {
  if (!Array.isArray(draws) || draws.length !== FRESH.length)
    throw new Error(`the challenger price needs ${String(FRESH.length)} draws`);
  const recuts = draws.map((draw) => ({
    key: draw.key,
    comments: draw.corroborated.reading.comments,
    truePositives: draw.corroborated.reading.truePositives,
    precision: draw.corroborated.reading.precision,
    recall: draw.corroborated.reading.recall,
    f1: draw.corroborated.reading.f1,
    coreTruePositives: draw.corroborated.reading.coreTruePositives,
    corePrecision: draw.corroborated.reading.corePrecision,
    coreRecall: draw.corroborated.reading.coreRecall,
    coreF1: draw.corroborated.reading.coreF1,
    clearsFloors: draw.corroborated.reading.clearsFloors,
    sameComments: draw.corroborated.sameComments,
    deltaTruePositives: draw.corroborated.deltaTruePositives,
    deltaF1: draw.corroborated.deltaF1,
    deltaCoreF1: draw.corroborated.deltaCoreF1,
  }));
  const mean = (pick) => rate(recuts.reduce((sum, draw) => sum + pick(draw), 0) / recuts.length);
  const meanF1 = mean((draw) => draw.f1);
  const meanCoreF1 = mean((draw) => draw.coreF1);
  const spread = {
    all: rate(Math.abs(recuts[0].f1 - recuts[1].f1)),
    core: rate(Math.abs(recuts[0].coreF1 - recuts[1].coreF1)),
  };
  const asRunSpread = {
    all: rate(Math.abs(draws[0].capped.f1 - draws[1].capped.f1)),
    core: rate(Math.abs(draws[0].capped.coreF1 - draws[1].capped.coreF1)),
  };
  const margins = {
    all: rate(meanF1 - FLOORS.all),
    core: rate(meanCoreF1 - FLOORS.core),
  };
  const gate = {
    bothClear: recuts.every((draw) => draw.clearsFloors),
    sameComments: recuts.every((draw) => draw.sameComments),
    notBelowAsRun: recuts.every(
      (draw, at) => draw.f1 >= draws[at].capped.f1 && draw.coreF1 >= draws[at].capped.coreF1,
    ),
    marginOverSpreadAll: margins.all > asRunSpread.all,
    marginOverSpreadCore: margins.core > asRunSpread.core,
  };
  const open =
    gate.bothClear &&
    gate.sameComments &&
    gate.notBelowAsRun &&
    gate.marginOverSpreadAll &&
    gate.marginOverSpreadCore;
  return {
    name: CHALLENGER,
    budget: BUDGET,
    rule: "two-pass-corroborated-first-open when both committed two-pass draws re-cut with corroborated comments first clear both Martian floors (all-173 F1 >= 0.3858, Core-158 F1 >= 0.3735) at the as-run comment counts, the mean margin over both floors exceeds the arm's own draw-to-draw spread at budget 7 on both dimensions, and no draw reads below its as-run reading; two-pass-corroborated-first-closed otherwise.",
    recuts,
    mean: { f1: meanF1, coreF1: meanCoreF1 },
    spread,
    asRunSpread,
    margins,
    gate,
    verdict: open ? VERDICTS.open : VERDICTS.closed,
  };
}

/** The whole record, derived from the committed matrices and the corpus. */
export function twoPassGapRecord({ matrices, categories }) {
  const a = matrices?.[PRICE.draws[0].key];
  const b = matrices?.[PRICE.draws[1].key];
  if (a === undefined) throw new Error(`the input holds no matrix for ${PRICE.draws[0].key}`);
  if (b === undefined) throw new Error(`the input holds no matrix for ${PRICE.draws[1].key}`);
  const recap = priceRecapOf({ a, b, categories });
  const draws = FRESH.map((entry) => {
    const matrix = matrices?.[entry.key];
    if (matrix === undefined) throw new Error(`the input holds no matrix for ${entry.key}`);
    const tax = capTaxOf({ matrix, categories });
    return {
      key: entry.key,
      run: entry.run,
      matrix: entry.matrix,
      preCap: tax.preCap,
      capped: tax.capped,
      capTax: {
        droppedComments: tax.droppedComments,
        droppedCredits: tax.droppedCredits,
        prsOverBudget: tax.prsOverBudget,
        extraRows: tax.extraRows,
        f1Delta: tax.f1Delta,
        coreF1Delta: tax.coreF1Delta,
      },
      agreement: agreementOf({ matrix }),
      corroborated: corroboratedRecutOf({ matrix, categories }),
    };
  });
  const challenger = challengerOf({ draws });
  return {
    version: GAP_VERSION,
    measuredAt: '2026-12-25',
    section: 406,
    budget: BUDGET,
    floors: { all: FLOORS.all, core: FLOORS.core },
    incumbent: { ...INCUMBENT },
    price: {
      section: PRICE.section,
      keys: PRICE.draws.map((entry) => entry.key),
      matrices: PRICE.draws.map((entry) => entry.matrix),
      recapRule: RECAP_RULE,
      uncapped: recap.uncapped,
      recap: recap.recap,
      droppedComments: recap.droppedComments,
      droppedCredits: recap.droppedCredits,
      prsOverBudget: recap.prsOverBudget,
      extraRows: recap.extraRows,
    },
    draws: draws.map((draw) => ({
      key: draw.key,
      run: draw.run,
      matrix: draw.matrix,
      preCap: draw.preCap,
      capped: draw.capped,
      capTax: draw.capTax,
      agreement: draw.agreement,
      corroborated: {
        comments: draw.corroborated.reading.comments,
        truePositives: draw.corroborated.reading.truePositives,
        precision: draw.corroborated.reading.precision,
        recall: draw.corroborated.reading.recall,
        f1: draw.corroborated.reading.f1,
        goldens: draw.corroborated.reading.goldens,
        coreTruePositives: draw.corroborated.reading.coreTruePositives,
        coreGoldens: draw.corroborated.reading.coreGoldens,
        corePrecision: draw.corroborated.reading.corePrecision,
        coreRecall: draw.corroborated.reading.coreRecall,
        coreF1: draw.corroborated.reading.coreF1,
        clearsFloors: draw.corroborated.reading.clearsFloors,
        sameComments: draw.corroborated.sameComments,
        deltaTruePositives: draw.corroborated.deltaTruePositives,
        deltaF1: draw.corroborated.deltaF1,
        deltaCoreF1: draw.corroborated.deltaCoreF1,
        reorderedPrs: draw.corroborated.reorderedPrs,
      },
    })),
    challenger,
    next:
      challenger.verdict === VERDICTS.open
        ? {
            verdict:
              'the corroboration-first re-cut clears both floors on both committed draws at the as-run comments',
            change:
              'the device is priced for a fresh pre-registered two-draw pair (§407): the option is built as ReviewAgent.corroboratedFirst (--corroborated-first, harness agent_corroborated_first), default off, and no default, floor or target moves until that pair reads',
          }
        : {
            verdict:
              'the corroboration-first re-cut does not clear the gate on the committed draws',
            change: 'the device closes; no default, floor or target moves',
          },
  };
}

/** **Every arithmetic claim in the record re-derived from its counts.** */
export function assertTwoPassGap(record) {
  if (record?.version !== GAP_VERSION)
    throw new Error(`not a ${GAP_VERSION} record: ${String(record?.version)}`);
  if (record.section !== 406) throw new Error('the section moved');
  if (record.budget !== BUDGET) throw new Error('the emission budget moved');
  if (record.floors?.all !== FLOORS.all || record.floors?.core !== FLOORS.core)
    throw new Error('the floors moved');
  if (JSON.stringify(record.price?.matrices) !== JSON.stringify(PRICE.draws.map((d) => d.matrix)))
    throw new Error('the price pins moved');
  if (JSON.stringify(record.incumbent) !== JSON.stringify(INCUMBENT))
    throw new Error('the incumbent mean moved');
  const checkReading = (label, reading) => {
    if (reading.comments <= 0 || reading.truePositives > reading.comments)
      throw new Error(`${label} counts are not a reading`);
    if (reading.goldens <= 0 || reading.coreGoldens <= 0)
      throw new Error(`${label} goldens are not a denominator`);
    if (reading.f1 !== rate((2 * reading.truePositives) / (reading.comments + reading.goldens)))
      throw new Error(`${label} f1 does not rebuild`);
    if (reading.precision !== rate(reading.truePositives / reading.comments))
      throw new Error(`${label} precision does not rebuild`);
    if (reading.recall !== rate(reading.truePositives / reading.goldens))
      throw new Error(`${label} recall does not rebuild`);
    if (
      reading.coreF1 !==
      rate((2 * reading.coreTruePositives) / (reading.comments + reading.coreGoldens))
    )
      throw new Error(`${label} core f1 does not rebuild`);
    if (reading.clearsFloors !== (reading.f1 >= FLOORS.all && reading.coreF1 >= FLOORS.core))
      throw new Error(`${label} floor claim moved`);
  };
  checkReading('price uncapped', record.price.uncapped);
  checkReading('price recap', record.price.recap);
  if (
    record.price.droppedComments !== record.price.uncapped.comments - record.price.recap.comments ||
    record.price.droppedCredits !==
      record.price.uncapped.truePositives - record.price.recap.truePositives
  )
    throw new Error('the price re-cap differences do not rebuild');
  if (!Array.isArray(record.draws) || record.draws.length !== FRESH.length)
    throw new Error(`expected ${String(FRESH.length)} draws`);
  for (const draw of record.draws) {
    const entry = FRESH.find((candidate) => candidate.key === draw.key);
    if (entry === undefined) throw new Error(`unknown draw ${String(draw.key)}`);
    if (draw.run !== entry.run || draw.matrix !== entry.matrix)
      throw new Error(`${draw.key} pins moved`);
    checkReading(`${draw.key} pre-cap`, draw.preCap);
    checkReading(`${draw.key} capped`, draw.capped);
    if (
      draw.capTax?.droppedComments !== draw.preCap.comments - draw.capped.comments ||
      draw.capTax?.droppedCredits !== draw.preCap.truePositives - draw.capped.truePositives ||
      draw.capTax?.f1Delta !== rate(draw.capped.f1 - draw.preCap.f1) ||
      draw.capTax?.coreF1Delta !== rate(draw.capped.coreF1 - draw.preCap.coreF1)
    )
      throw new Error(`${draw.key} cap tax does not rebuild`);
    const agreement = draw.agreement;
    if (
      agreement?.total !== draw.preCap.comments ||
      agreement?.atLeastTwo !==
        Object.entries(agreement?.counts ?? {})
          .filter(([value]) => Number(value) >= 2)
          .reduce((sum, [, count]) => sum + count, 0)
    )
      throw new Error(`${draw.key} agreement counts do not rebuild`);
    const corr = draw.corroborated;
    if (
      corr?.comments !== draw.capped.comments ||
      corr?.sameComments !== (corr?.comments === draw.capped.comments) ||
      corr?.deltaTruePositives !== corr?.truePositives - draw.capped.truePositives ||
      corr?.deltaF1 !== rate(corr?.f1 - draw.capped.f1) ||
      corr?.deltaCoreF1 !== rate(corr?.coreF1 - draw.capped.coreF1)
    )
      throw new Error(`${draw.key} corroborated re-cut does not rebuild`);
    if (
      corr?.f1 !== rate((2 * corr.truePositives) / (corr.comments + corr.goldens)) ||
      corr?.coreF1 !== rate((2 * corr.coreTruePositives) / (corr.comments + corr.coreGoldens)) ||
      corr?.goldens !== draw.preCap.goldens ||
      corr?.coreGoldens !== draw.preCap.coreGoldens
    )
      throw new Error(`${draw.key} corroborated f1 does not rebuild`);
    if (corr?.clearsFloors !== (corr.f1 >= FLOORS.all && corr.coreF1 >= FLOORS.core))
      throw new Error(`${draw.key} corroborated floor claim moved`);
  }
  const challenger = record.challenger;
  if (challenger?.name !== CHALLENGER) throw new Error('the challenger name moved');
  const recuts = challenger?.recuts ?? [];
  if (recuts.length !== FRESH.length) throw new Error('the challenger holds the wrong draw count');
  const meanF1 = rate(recuts.reduce((sum, draw) => sum + draw.f1, 0) / recuts.length);
  const meanCoreF1 = rate(recuts.reduce((sum, draw) => sum + draw.coreF1, 0) / recuts.length);
  if (challenger.mean?.f1 !== meanF1 || challenger.mean?.coreF1 !== meanCoreF1)
    throw new Error('the challenger mean does not rebuild');
  if (
    challenger.spread?.all !== rate(Math.abs(recuts[0].f1 - recuts[1].f1)) ||
    challenger.spread?.core !== rate(Math.abs(recuts[0].coreF1 - recuts[1].coreF1))
  )
    throw new Error('the challenger spread does not rebuild');
  if (
    challenger.asRunSpread?.all !==
      rate(Math.abs(record.draws[0].capped.f1 - record.draws[1].capped.f1)) ||
    challenger.asRunSpread?.core !==
      rate(Math.abs(record.draws[0].capped.coreF1 - record.draws[1].capped.coreF1))
  )
    throw new Error('the as-run spread does not rebuild');
  if (
    challenger.margins?.all !== rate(meanF1 - FLOORS.all) ||
    challenger.margins?.core !== rate(meanCoreF1 - FLOORS.core)
  )
    throw new Error('the challenger margins do not rebuild');
  const gate = challenger.gate ?? {};
  if (
    gate.bothClear !== recuts.every((draw) => draw.clearsFloors) ||
    gate.sameComments !== recuts.every((draw) => draw.sameComments) ||
    gate.notBelowAsRun !==
      recuts.every(
        (draw, at) =>
          draw.f1 >= record.draws[at].capped.f1 && draw.coreF1 >= record.draws[at].capped.coreF1,
      ) ||
    gate.marginOverSpreadAll !== challenger.margins.all > challenger.asRunSpread.all ||
    gate.marginOverSpreadCore !== challenger.margins.core > challenger.asRunSpread.core
  )
    throw new Error('the challenger gate does not rebuild');
  const open =
    gate.bothClear &&
    gate.sameComments &&
    gate.notBelowAsRun &&
    gate.marginOverSpreadAll &&
    gate.marginOverSpreadCore;
  if (challenger.verdict !== (open ? VERDICTS.open : VERDICTS.closed))
    throw new Error('the challenger verdict does not follow the gate');
  if (record.next?.verdict === undefined || record.next?.change === undefined)
    throw new Error('the record names no next step');
  const d1 = record.draws[0];
  const d2 = record.draws[1];
  return `two-pass gap green: price recap ${String(record.price.recap.comments)}/${String(record.price.recap.truePositives)} -> ${String(record.price.recap.f1.toFixed(4))} / ${String(record.price.recap.coreF1.toFixed(4))}, cap tax D1 ${String(d1.capTax.droppedComments)}c/${String(d1.capTax.droppedCredits)}tp, D2 ${String(d2.capTax.droppedComments)}c/${String(d2.capTax.droppedCredits)}tp, corroborated-first ${String(d1.corroborated.f1.toFixed(4))} / ${String(d2.corroborated.f1.toFixed(4))} -> ${challenger.verdict}`;
}

/** The committed inputs, read once. */
export function readTwoPassGapInputs({ corpus = CORPUS_PATH, matrices: matrixPaths = null } = {}) {
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  const categories = goldenCategoriesOf(local(corpus));
  const matrices = {};
  for (const entry of [...PRICE.draws, ...FRESH]) {
    const path = matrixPaths?.[entry.key] ?? entry.matrix;
    matrices[entry.key] = JSON.parse(readFileSync(local(path), 'utf8'));
  }
  return { categories, matrices };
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
      'usage: node scripts/martian-two-pass-gap.mjs [--corpus <dir>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertTwoPassGap(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const { categories, matrices } = readTwoPassGapInputs({ corpus: options.corpus });
  const record = twoPassGapRecord({ matrices, categories });
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-TWO-PASS-GAP ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed draws\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-TWO-PASS-GAP ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertTwoPassGap(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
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
