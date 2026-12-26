#!/usr/bin/env node
// @code-analyzer — Whether a wider candidate pool or cross-draw consensus closes the Martian floor - priced at $0
// from the committed folded draw matrices before a fresh paid arm is bought.
//
// **What was still open after §418.** §416 and §417 closed how a pull request's slots are spent (evidence order,
// emission ceiling); §418 closed every device that *removes* rows before scoring (evidence gates, severity and score
// floors, path scopes, near-duplicate suppression, a directory cap, pull-request abstention). The one direction left
// unpriced is the one that *adds*: more candidates across the five committed folded draws (union), a candidate seen
// by more than one draw (consensus), and the upper bound a perfect selector over that pool would reach.
//
// **Every number is arithmetic over committed rows.** The starting draws are the five committed folded draws
// (three at budget 7 and two at budget 12); the baseline is the §416 / §417 / §418 baseline exactly: the three
// budget-7 draws' emitted mean all 0.3675 / Core 0.3702 with spread 0.0211 / 0.0345. The union pools every emitted
// row of a group and scores it once; the same pool with exact duplicate rows removed (same path, same line, same
// normalised text) is recorded beside it. Consensus keeps a row of one draw when at least `minSupport` draws of the
// group held a row on the same path whose word-set Jaccard with it is at least the threshold. Both devices read only
// the row's own recorded text and path, and never its matches. No model is called.
//
// **The ceiling is recorded and is not deployable.** If a selector knew which rows matched a golden, it would keep
// only those rows and buy precision at no recall cost: the ceiling of a draw is 2 * TP / (TP + goldens) and the
// ceiling of a pool is 2 * pool TP / (pool TP + goldens). A ceiling above the floor says the pool holds enough
// positive rows that a selector could clear it; it does not say any deployable signal can pick them. It never opens
// a paid pair.
//
// **The pre-registered rule (the same rule §416, §417 and §418 fixed).** A candidate-pool cell opens a fresh paid
// pair only when its mean over the group's draws clears both floors (all-173 >= 0.3858, Core-158 >= 0.3735) and its
// mean gain over the emitted baseline exceeds the three budget-7 draws' own spread on both axes.
//
//     node scripts/martian-agent-ensemble.mjs --out benchmarks/martian-agent-ensemble.json
//     node scripts/martian-agent-ensemble.mjs --check benchmarks/martian-agent-ensemble.json
//     node scripts/martian-agent-ensemble.mjs --assert benchmarks/martian-agent-ensemble.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { CAP_BUDGET, DRAWS, FLOORS } from './martian-agent-order.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const ENSEMBLE_VERSION = 'martian-agent-ensemble-v1';

/** Every committed folded draw, in the order they were run: two at budget 12, three at budget 7. */
export const ENSEMBLE_DRAWS = Object.freeze(
  DRAWS.map(({ key, run, matrix, budget }) => Object.freeze({ key, run, matrix, budget })),
);

/** The three committed budget-7 draws whose emitted mean is the baseline the rule is read against. */
export const ENSEMBLE_BASELINE_DRAWS = Object.freeze(
  ENSEMBLE_DRAWS.filter((draw) => draw.budget === CAP_BUDGET),
);

/** The candidate-pool groups: the three budget-7 draws and all five committed folded draws. */
export const ENSEMBLE_GROUPS = Object.freeze([
  Object.freeze({
    key: 'budget-7',
    draws: ENSEMBLE_BASELINE_DRAWS,
    rule: 'the three committed budget-7 draws',
  }),
  Object.freeze({
    key: 'all-five',
    draws: ENSEMBLE_DRAWS,
    rule: 'all five committed folded draws',
  }),
]);

/** The consensus grid: word-set Jaccard threshold x minimum number of draws that must hold a near-duplicate. */
export const CONSENSUS_GRID = Object.freeze({
  jaccard: Object.freeze([0.5, 0.6, 0.7, 0.8, 0.9]),
  minSupport: Object.freeze([2, 3]),
});

export const CONSENSUS_CELLS = Object.freeze(
  ENSEMBLE_GROUPS.flatMap((group) =>
    CONSENSUS_GRID.jaccard.flatMap((jaccard) =>
      CONSENSUS_GRID.minSupport.map((minSupport) =>
        Object.freeze({ group: group.key, jaccard, minSupport }),
      ),
    ),
  ),
);

const rate = (value) => Math.round(value * 10_000) / 10_000;
const points = (value) => Math.round(value * 10_000) / 100;

/** The word set of a comment's text: lower-cased alphanumeric words longer than three trim the stop-words out. */
export const wordsOf = (text) =>
  new Set(
    String(text ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/gu, ' ')
      .split(/\s+/u)
      .filter((word) => word.length > 3),
  );

/** Jaccard overlap of two word sets; two empty sets do not count as a near-duplicate. */
export const overlapOf = (left, right) => {
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  const union = left.size + right.size - shared;
  return union === 0 ? 0 : shared / union;
};

const arrivalOf = (row) => Number(row?.arrival ?? 0);

/** The rows a draw published for one pull request: everything not flagged as unemitted, in arrival order. */
export const emittedRowsOf = (pr) =>
  (pr?.tools?.['agentix-e']?.rows ?? [])
    .filter((row) => row?.emitted !== false)
    .sort((left, right) => arrivalOf(left) - arrivalOf(right));

/** Exact duplicate key of a row: same path, same line, same whitespace-normalised text. */
export const dedupeKeyOf = (row) =>
  [
    String(row?.path ?? ''),
    String(row?.line ?? ''),
    String(row?.text ?? '')
      .toLowerCase()
      .replace(/\s+/gu, ' ')
      .trim(),
  ].join('|');

const matchesOf = (rows, map = (golden) => golden) =>
  matchingOf(
    rows.map((row) => ({
      matches: [
        ...new Set(
          (row?.matches ?? [])
            .map((golden) => map(golden))
            .filter((golden) => golden !== undefined),
        ),
      ],
    })),
  ).truePositives;

/** Score one map of pull requests to rows on all-173 and Core-158, by the board's own maximum matching. */
function scoreRows(prs, categories) {
  let comments = 0;
  let truePositives = 0;
  let goldens = 0;
  let coreTruePositives = 0;
  let coreGoldens = 0;
  for (const [url, rows] of Object.entries(prs)) {
    const cats = categories[url];
    if (!Array.isArray(cats))
      throw new Error(`the draw names ${url}, which the committed golden corpus does not hold`);
    const core = profileIndex(cats, 'core');
    comments += rows.length;
    goldens += cats.length;
    coreGoldens += core.size;
    truePositives += matchesOf(rows);
    coreTruePositives += matchesOf(rows, (golden) => core.get(golden));
  }
  return {
    comments,
    truePositives,
    goldens,
    coreTruePositives,
    coreGoldens,
    f1: comments === 0 ? 0 : rate((2 * truePositives) / (comments + goldens)),
    coreF1: comments === 0 ? 0 : rate((2 * coreTruePositives) / (comments + coreGoldens)),
  };
}

const readOf = (slice) => ({
  comments: slice.comments,
  truePositives: slice.truePositives,
  f1: slice.f1,
  coreTruePositives: slice.coreTruePositives,
  coreF1: slice.coreF1,
});

const prsOf = (draw, matrices) => matrices[draw.key]?.prs ?? {};

/** One union cell: every emitted row of the group's draws pooled per pull request, and the same pool deduped. */
function unionOf(group, matrices, categories) {
  const pooled = {};
  for (const draw of group.draws) {
    for (const [url, pr] of Object.entries(prsOf(draw, matrices))) {
      pooled[url] ??= [];
      pooled[url].push(...emittedRowsOf(pr));
    }
  }
  const deduped = {};
  for (const [url, rows] of Object.entries(pooled)) {
    const seen = new Map();
    for (const row of rows) {
      const key = dedupeKeyOf(row);
      if (!seen.has(key)) seen.set(key, row);
    }
    deduped[url] = [...seen.values()];
  }
  return {
    key: group.key,
    rule: group.rule,
    draws: group.draws.map((draw) => draw.key),
    pooled: readOf(scoreRows(pooled, categories)),
    deduped: readOf(scoreRows(deduped, categories)),
  };
}

/**
 * One consensus cell: a row of one draw is kept when at least `minSupport` draws of the group (itself included)
 * hold a row on the same path whose word-set Jaccard with it is at least `jaccard`.
 */
function consensusCell(group, matrices, categories, jaccard, minSupport) {
  const urls = new Set();
  for (const draw of group.draws)
    for (const url of Object.keys(prsOf(draw, matrices))) urls.add(url);
  const totals = { goldens: 0, coreGoldens: 0 };
  for (const url of urls) {
    const cats = categories[url];
    if (!Array.isArray(cats))
      throw new Error(`the draw names ${url}, which the committed golden corpus does not hold`);
    totals.goldens += cats.length;
    totals.coreGoldens += profileIndex(cats, 'core').size;
  }
  const reads = group.draws.map((draw) => ({
    key: draw.key,
    comments: 0,
    truePositives: 0,
    coreTruePositives: 0,
  }));
  for (const url of urls) {
    const cats = categories[url];
    const core = profileIndex(cats, 'core');
    const perDraw = group.draws.map((draw) =>
      emittedRowsOf(prsOf(draw, matrices)[url]).map((row) => ({
        row,
        path: String(row?.path ?? ''),
        words: wordsOf(row?.text),
      })),
    );
    for (let at = 0; at < group.draws.length; at += 1) {
      const kept = [];
      for (const candidate of perDraw[at]) {
        let support = 1;
        for (let other = 0; other < group.draws.length; other += 1) {
          if (other === at) continue;
          const holds = perDraw[other].some(
            (row) =>
              row.path === candidate.path && overlapOf(candidate.words, row.words) >= jaccard,
          );
          if (holds) support += 1;
        }
        if (support >= minSupport) kept.push(candidate.row);
      }
      reads[at].comments += kept.length;
      reads[at].truePositives += matchesOf(kept);
      reads[at].coreTruePositives += matchesOf(kept, (golden) => core.get(golden));
    }
  }
  for (const read of reads) {
    read.f1 =
      read.comments === 0 ? 0 : rate((2 * read.truePositives) / (read.comments + totals.goldens));
    read.coreF1 =
      read.comments === 0
        ? 0
        : rate((2 * read.coreTruePositives) / (read.comments + totals.coreGoldens));
  }
  return { group: group.key, jaccard, minSupport, reads, totals };
}

const ceilingOf = (truePositives, coreTruePositives, goldens, coreGoldens) => ({
  truePositives,
  f1: rate((2 * truePositives) / (truePositives + goldens)),
  coreTruePositives,
  coreF1: rate((2 * coreTruePositives) / (coreTruePositives + coreGoldens)),
});

/**
 * **The candidate-pool curve: union, consensus and the perfect-selector ceilings over the committed folded draws.**
 * The baseline, the rule and the floors are those of §416 through §418, so every cell is comparable to the 22-cell
 * scope grid and the 27-cell frontier.
 */
export function ensembleCurve({ matrices, categories }) {
  for (const draw of ENSEMBLE_DRAWS) {
    if (matrices[draw.key] === undefined)
      throw new Error(`no matrix was supplied for draw ${draw.key}`);
  }
  const drawRows = {};
  for (const draw of ENSEMBLE_DRAWS) {
    const prs = prsOf(draw, matrices);
    const urls = Object.keys(prs);
    if (urls.length === 0) throw new Error(`the draw ${draw.key} holds no pull requests`);
    drawRows[draw.key] = urls.reduce((sum, url) => sum + emittedRowsOf(prs[url]).length, 0);
  }

  const baselineReads = ENSEMBLE_BASELINE_DRAWS.map((draw) => {
    const slice = scoreRows(
      Object.fromEntries(
        Object.entries(prsOf(draw, matrices)).map(([url, pr]) => [url, emittedRowsOf(pr)]),
      ),
      categories,
    );
    return {
      key: draw.key,
      goldens: slice.goldens,
      coreGoldens: slice.coreGoldens,
      ...readOf(slice),
    };
  });
  const meanOf = (reads, pick) =>
    rate(reads.reduce((sum, read) => sum + pick(read), 0) / reads.length);
  const spreadOf = (reads, pick) =>
    rate(Math.max(...reads.map(pick)) - Math.min(...reads.map(pick)));
  const baseline = {
    reads: baselineReads.map(({ goldens: _g, coreGoldens: _cg, ...read }) => read),
    meanAll: meanOf(baselineReads, (read) => read.f1),
    meanCore: meanOf(baselineReads, (read) => read.coreF1),
    spreadAll: spreadOf(baselineReads, (read) => read.f1),
    spreadCore: spreadOf(baselineReads, (read) => read.coreF1),
  };
  const allGoldens = baselineReads[0].goldens;
  const coreGoldens = baselineReads[0].coreGoldens;

  const unions = ENSEMBLE_GROUPS.map((group) => unionOf(group, matrices, categories));

  const cells = [];
  for (const group of ENSEMBLE_GROUPS) {
    for (const jaccard of CONSENSUS_GRID.jaccard) {
      for (const minSupport of CONSENSUS_GRID.minSupport) {
        const { reads, totals } = consensusCell(group, matrices, categories, jaccard, minSupport);
        const meanAll = meanOf(reads, (read) => read.f1);
        const meanCore = meanOf(reads, (read) => read.coreF1);
        const deltaAll = rate(meanAll - baseline.meanAll);
        const deltaCore = rate(meanCore - baseline.meanCore);
        const clearsBothFloors = meanAll >= FLOORS.all && meanCore >= FLOORS.core;
        const beatsSpread = deltaAll > baseline.spreadAll && deltaCore > baseline.spreadCore;
        cells.push({
          group: group.key,
          jaccard,
          minSupport,
          comments: reads.reduce((sum, read) => sum + read.comments, 0),
          truePositives: reads.reduce((sum, read) => sum + read.truePositives, 0),
          meanAll,
          meanCore,
          deltaAll,
          deltaCore,
          clearsBothFloors,
          beatsSpread,
          opens: clearsBothFloors && beatsSpread,
          reads: reads.map(({ key, comments, truePositives, f1, coreTruePositives, coreF1 }) => ({
            key,
            comments,
            truePositives,
            f1,
            coreTruePositives,
            coreF1,
          })),
        });
        if (totals.goldens !== allGoldens || totals.coreGoldens !== coreGoldens)
          throw new Error(`group ${group.key} does not cover the same golden set as the baseline`);
      }
    }
  }

  const drawCeilings = ENSEMBLE_DRAWS.map((draw) => {
    const slice = scoreRows(
      Object.fromEntries(
        Object.entries(prsOf(draw, matrices)).map(([url, pr]) => [url, emittedRowsOf(pr)]),
      ),
      categories,
    );
    return {
      key: draw.key,
      emitted: slice.comments,
      ...ceilingOf(slice.truePositives, slice.coreTruePositives, allGoldens, coreGoldens),
    };
  });
  const poolCeilings = unions.map((union) => ({
    key: union.key,
    ...ceilingOf(
      union.pooled.truePositives,
      union.pooled.coreTruePositives,
      allGoldens,
      coreGoldens,
    ),
  }));

  const best = cells.reduce((top, cell) => (cell.meanAll > top.meanAll ? cell : top));
  const open = cells.filter((cell) => cell.opens);
  return {
    version: ENSEMBLE_VERSION,
    source: {
      corpus: 'benchmarks/martian/golden_comments',
      pullRequests: Object.keys(prsOf(ENSEMBLE_BASELINE_DRAWS[0], matrices)).length,
      goldens: allGoldens,
      coreGoldens,
      draws: ENSEMBLE_DRAWS.map((draw) => ({
        key: draw.key,
        run: draw.run,
        matrix: draw.matrix,
        budget: draw.budget,
        rows: drawRows[draw.key],
      })),
    },
    floors: { ...FLOORS },
    baselineBudget: CAP_BUDGET,
    rule:
      "Pool each pull request's emitted rows across the draws of a group (union), or keep a row only when at " +
      'least minSupport draws hold a row on the same path whose word-set Jaccard with it is at least the ' +
      "threshold (consensus); a cell opens a fresh paid pair only if its mean over the group's draws clears both " +
      'floors (all-173 >= 0.3858, Core-158 >= 0.3735) and its mean gain over the emitted baseline exceeds the three ' +
      "budget-7 draws' own spread (max - min) on both axes. A device reads only the row's recorded text and path " +
      'and never its matches. The perfect-selector ceilings are recorded for the bound and never open a pair.',
    baseline,
    groups: ENSEMBLE_GROUPS.map((group) => ({
      key: group.key,
      rule: group.rule,
      draws: group.draws.map((draw) => draw.key),
    })),
    union: {
      pooled: unions.map(({ key, pooled }) => ({ key, ...pooled })),
      deduped: unions.map(({ key, deduped }) => ({ key, ...deduped })),
    },
    consensus: {
      grid: { jaccard: [...CONSENSUS_GRID.jaccard], minSupport: [...CONSENSUS_GRID.minSupport] },
      cells,
    },
    ceilings: { draws: drawCeilings, pools: poolCeilings },
    best: {
      group: best.group,
      jaccard: best.jaccard,
      minSupport: best.minSupport,
      meanAll: best.meanAll,
      meanCore: best.meanCore,
      deltaAll: best.deltaAll,
      deltaCore: best.deltaCore,
    },
    verdict:
      open.length > 0
        ? `ensemble-open: ${open[0].group} jaccard ${String(open[0].jaccard)} minSupport ` +
          `${String(open[0].minSupport)} clears both floors on the committed draw mean (${open[0].meanAll.toFixed(4)} / ` +
          `${open[0].meanCore.toFixed(4)}) and beats the draw spread — a fresh paid pair is warranted`
        : `ensemble-closed: no one of ${String(cells.length)} candidate-pool cells clears both floors on the ` +
          `committed draw mean and beats the draw spread (best ${best.group} jaccard ${String(best.jaccard)} ` +
          `minSupport ${String(best.minSupport)} reads all ${best.meanAll.toFixed(4)} / Core ` +
          `${best.meanCore.toFixed(4)}, gain ${best.deltaAll >= 0 ? '+' : ''}${points(best.deltaAll).toFixed(2)} / ` +
          `${best.deltaCore >= 0 ? '+' : ''}${points(best.deltaCore).toFixed(2)} points against a ` +
          `${points(baseline.spreadAll).toFixed(2)} / ${points(baseline.spreadCore).toFixed(2)}-point draw spread); ` +
          `the pool holds enough positive rows for a perfect selector to clear the floor, so the gap is a ` +
          `deployable selection signal, not the pool`,
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* The record's own arithmetic                                                                                       */
/* ---------------------------------------------------------------------------------------------------------------- */

const badCount = (value) => !Number.isInteger(value) || value < 0;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const checkRead = (label, read, goldens, coreGoldens) => {
  for (const field of ['comments', 'truePositives', 'coreTruePositives'])
    if (badCount(read?.[field])) throw new Error(`${label} has a non-integer ${field}`);
  if (read.truePositives > read.comments)
    throw new Error(`${label} claims more positives than rows`);
  if (read.coreTruePositives > read.truePositives)
    throw new Error(`${label} has more Core positives than all positives`);
  if (
    read.f1 !==
    (read.comments === 0 ? 0 : rate((2 * read.truePositives) / (read.comments + goldens)))
  )
    throw new Error(`${label} F1 is not its own two counts`);
  if (
    read.coreF1 !==
    (read.comments === 0 ? 0 : rate((2 * read.coreTruePositives) / (read.comments + coreGoldens)))
  )
    throw new Error(`${label} Core F1 is not its own two counts`);
};

const checkCeiling = (label, ceiling, goldens, coreGoldens) => {
  for (const field of ['truePositives', 'coreTruePositives'])
    if (badCount(ceiling?.[field])) throw new Error(`${label} has a non-integer ${field}`);
  if (ceiling.coreTruePositives > ceiling.truePositives)
    throw new Error(`${label} has more Core positives than all positives`);
  if (ceiling.f1 !== rate((2 * ceiling.truePositives) / (ceiling.truePositives + goldens)))
    throw new Error(`${label} ceiling F1 is not its own positives`);
  if (
    ceiling.coreF1 !==
    rate((2 * ceiling.coreTruePositives) / (ceiling.coreTruePositives + coreGoldens))
  )
    throw new Error(`${label} ceiling Core F1 is not its own positives`);
};

/** **The record's own arithmetic, rule and verdict, checked.** */
export function assertEnsemble(record) {
  if (record?.version !== ENSEMBLE_VERSION)
    throw new Error(`unknown ensemble version ${JSON.stringify(record?.version)}`);
  if (!Array.isArray(record.source?.draws) || record.source.draws.length !== ENSEMBLE_DRAWS.length)
    throw new Error('the record does not hold the five committed folded draws');
  for (const [at, draw] of record.source.draws.entries()) {
    const expected = ENSEMBLE_DRAWS[at];
    if (
      draw?.key !== expected.key ||
      draw.run !== expected.run ||
      draw.matrix !== expected.matrix ||
      draw.budget !== expected.budget ||
      badCount(draw.rows)
    )
      throw new Error(`draw ${String(draw?.key)} does not name its run, matrix, budget and rows`);
  }
  if (!Number.isInteger(record.source?.goldens) || record.source.goldens <= 0)
    throw new Error('the record does not name its all-173 denominator');
  if (!Number.isInteger(record.source?.coreGoldens) || record.source.coreGoldens <= 0)
    throw new Error('the record does not name its Core-158 denominator');
  const allGoldens = record.source.goldens;
  const coreGoldens = record.source.coreGoldens;

  if (
    !Array.isArray(record.baseline?.reads) ||
    record.baseline.reads.length !== ENSEMBLE_BASELINE_DRAWS.length
  )
    throw new Error('the baseline does not read the three committed budget-7 draws');
  for (const [at, read] of record.baseline.reads.entries()) {
    if (read.key !== ENSEMBLE_BASELINE_DRAWS[at].key)
      throw new Error('the baseline reads its draws in a different order');
    checkRead(`baseline draw ${String(read.key)}`, read, allGoldens, coreGoldens);
    if (read.comments <= 0) throw new Error(`baseline draw ${String(read.key)} emitted no rows`);
  }
  const baseline = {
    reads: record.baseline.reads,
    meanAll: rate(
      record.baseline.reads.reduce((sum, read) => sum + read.f1, 0) / record.baseline.reads.length,
    ),
    meanCore: rate(
      record.baseline.reads.reduce((sum, read) => sum + read.coreF1, 0) /
        record.baseline.reads.length,
    ),
    spreadAll: rate(
      Math.max(...record.baseline.reads.map((read) => read.f1)) -
        Math.min(...record.baseline.reads.map((read) => read.f1)),
    ),
    spreadCore: rate(
      Math.max(...record.baseline.reads.map((read) => read.coreF1)) -
        Math.min(...record.baseline.reads.map((read) => read.coreF1)),
    ),
  };
  if (JSON.stringify(record.baseline) !== JSON.stringify(baseline))
    throw new Error('the baseline block is not the three emitted draws' + "' mean and spread");

  if (!Array.isArray(record.groups) || record.groups.length !== ENSEMBLE_GROUPS.length)
    throw new Error('the record does not hold every candidate-pool group');
  for (const [at, group] of record.groups.entries()) {
    if (
      group?.key !== ENSEMBLE_GROUPS[at].key ||
      !same(
        group.draws,
        ENSEMBLE_GROUPS[at].draws.map((draw) => draw.key),
      )
    )
      throw new Error(`group ${String(group?.key)} does not name its draws`);
  }
  const rowsOf = Object.fromEntries(record.source.draws.map((draw) => [draw.key, draw.rows]));
  if (!Array.isArray(record.union?.pooled) || record.union.pooled.length !== ENSEMBLE_GROUPS.length)
    throw new Error('the record does not pool every group');
  if (
    !Array.isArray(record.union?.deduped) ||
    record.union.deduped.length !== ENSEMBLE_GROUPS.length
  )
    throw new Error('the record does not dedupe every pool');
  for (const [at, group] of ENSEMBLE_GROUPS.entries()) {
    const pooled = record.union.pooled[at];
    const deduped = record.union.deduped[at];
    if (pooled?.key !== group.key || deduped?.key !== group.key)
      throw new Error(`union ${String(pooled?.key)} reads a different group`);
    checkRead(`union ${group.key} pooled`, pooled, allGoldens, coreGoldens);
    checkRead(`union ${group.key} deduped`, deduped, allGoldens, coreGoldens);
    const expected = group.draws.reduce((sum, draw) => sum + rowsOf[draw.key], 0);
    if (pooled.comments !== expected)
      throw new Error(`union ${group.key} does not pool every emitted row of its draws`);
    if (deduped.comments > pooled.comments)
      throw new Error(`union ${group.key} deduped pool is larger than its pool`);
    if (deduped.truePositives > pooled.truePositives)
      throw new Error(`union ${group.key} deduped pool claims more positives than its pool`);
  }

  if (
    !same(record.consensus?.grid, {
      jaccard: [...CONSENSUS_GRID.jaccard],
      minSupport: [...CONSENSUS_GRID.minSupport],
    })
  )
    throw new Error('the record does not hold the consensus grid');
  if (
    !Array.isArray(record.consensus?.cells) ||
    record.consensus.cells.length !== CONSENSUS_CELLS.length
  )
    throw new Error('the record does not hold one consensus cell per named threshold and support');
  const cellKeys = new Set();
  for (const cell of record.consensus.cells) {
    const expected = CONSENSUS_CELLS.find(
      (known) =>
        known.group === cell.group &&
        known.jaccard === cell.jaccard &&
        known.minSupport === cell.minSupport,
    );
    if (expected === undefined)
      throw new Error(
        `unknown consensus cell ${String(cell.group)} ${String(cell.jaccard)} ${String(cell.minSupport)}`,
      );
    const key = `${cell.group}/${String(cell.jaccard)}/${String(cell.minSupport)}`;
    if (cellKeys.has(key)) throw new Error(`the grid holds two cells for ${key}`);
    cellKeys.add(key);
    const group = ENSEMBLE_GROUPS.find((known) => known.key === cell.group);
    if (!Array.isArray(cell.reads) || cell.reads.length !== group.draws.length)
      throw new Error(`cell ${key} does not read every draw of its group`);
    for (const [at, read] of cell.reads.entries()) {
      if (read.key !== group.draws[at].key)
        throw new Error(`cell ${key} reads its draws in a different order`);
      checkRead(`cell ${key} draw ${String(read.key)}`, read, allGoldens, coreGoldens);
    }
    if (cell.comments !== cell.reads.reduce((sum, read) => sum + read.comments, 0))
      throw new Error(`cell ${key} comments are not its draws' sum`);
    if (cell.truePositives !== cell.reads.reduce((sum, read) => sum + read.truePositives, 0))
      throw new Error(`cell ${key} positives are not its draws' sum`);
    const meanAll = rate(cell.reads.reduce((sum, read) => sum + read.f1, 0) / cell.reads.length);
    const meanCore = rate(
      cell.reads.reduce((sum, read) => sum + read.coreF1, 0) / cell.reads.length,
    );
    if (cell.meanAll !== meanAll || cell.meanCore !== meanCore)
      throw new Error(`cell ${key} mean is not its draws' mean`);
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

  if (
    !Array.isArray(record.ceilings?.draws) ||
    record.ceilings.draws.length !== ENSEMBLE_DRAWS.length
  )
    throw new Error('the record does not hold a ceiling for every committed draw');
  for (const [at, ceiling] of record.ceilings.draws.entries()) {
    if (ceiling?.key !== ENSEMBLE_DRAWS[at].key)
      throw new Error(`ceiling ${String(ceiling?.key)} reads a different draw`);
    if (badCount(ceiling.emitted) || ceiling.emitted <= 0)
      throw new Error(`ceiling ${ceiling.key} does not name its emitted rows`);
    checkCeiling(`ceiling ${ceiling.key}`, ceiling, allGoldens, coreGoldens);
  }
  if (
    !Array.isArray(record.ceilings?.pools) ||
    record.ceilings.pools.length !== ENSEMBLE_GROUPS.length
  )
    throw new Error('the record does not hold a ceiling for every pool');
  for (const [at, ceiling] of record.ceilings.pools.entries()) {
    if (ceiling?.key !== ENSEMBLE_GROUPS[at].key)
      throw new Error(`pool ceiling ${String(ceiling?.key)} reads a different group`);
    checkCeiling(`pool ceiling ${ceiling.key}`, ceiling, allGoldens, coreGoldens);
    if (ceiling.truePositives !== record.union.pooled[at].truePositives)
      throw new Error(`pool ceiling ${ceiling.key} is not its own pool's positives`);
    if (ceiling.coreTruePositives !== record.union.pooled[at].coreTruePositives)
      throw new Error(`pool ceiling ${ceiling.key} is not its own pool's Core positives`);
  }

  const best = record.consensus.cells.reduce((top, cell) =>
    cell.meanAll > top.meanAll ? cell : top,
  );
  if (
    record.best.group !== best.group ||
    record.best.jaccard !== best.jaccard ||
    record.best.minSupport !== best.minSupport ||
    record.best.meanAll !== best.meanAll ||
    record.best.meanCore !== best.meanCore ||
    record.best.deltaAll !== best.deltaAll ||
    record.best.deltaCore !== best.deltaCore
  )
    throw new Error('the best cell is not the highest all-173 consensus mean in the grid');
  const open = record.consensus.cells.filter((cell) => cell.opens).length > 0;
  if (open !== record.verdict.startsWith('ensemble-open'))
    throw new Error('the verdict claims an opening its own grid denies');
  return (
    `ensemble green: ${String(record.consensus.cells.length)} cells (${String(ENSEMBLE_GROUPS.length)} groups), ` +
    `baseline ${baseline.meanAll.toFixed(4)} / ${baseline.meanCore.toFixed(4)} ` +
    `(spread ${points(baseline.spreadAll).toFixed(2)} / ${points(baseline.spreadCore).toFixed(2)}), ` +
    `best ${best.group} ${String(best.jaccard)}/${String(best.minSupport)} ${best.meanAll.toFixed(4)} / ` +
    `${best.meanCore.toFixed(4)} (${best.deltaAll >= 0 ? '+' : ''}${points(best.deltaAll).toFixed(2)} / ` +
    `${best.deltaCore >= 0 ? '+' : ''}${points(best.deltaCore).toFixed(2)}), opens=${String(open)}`
  );
}

/**
 * **The record's canonical bytes.** Pretty-printed JSON with the two primitive grids written on one line the way
 * the repository's formatter writes them, so the committed bytes are both the CLI's own output and
 * `prettier --check` clean without running a second formatter inside a dependency-free job.
 */
export function renderEnsemble(reading) {
  const grids = JSON.stringify(reading, null, 2).replace(
    /"(draws|jaccard|minSupport)": \[[^\]]*\]/gu,
    (block) => {
      // `source.draws` holds objects and keeps its multi-line form; the primitive group, threshold and
      // support grids are written on one line the way the formatter writes them.
      if (block.includes('{')) return block;
      const name = /^"([^"]+)"/u.exec(block)?.[1] ?? '';
      const grid = JSON.parse(block.slice(block.indexOf(':') + 1).trim());
      const cells = grid.map((value) =>
        typeof value === 'string' ? JSON.stringify(value) : String(value),
      );
      return `"${name}": [${cells.join(', ')}]`;
    },
  );
  return `${grids}\n`;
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
  for (const draw of ENSEMBLE_DRAWS)
    matrices[draw.key] = JSON.parse(readFileSync(ROOTED(draw.matrix), 'utf8'));
  return { matrices, categories: goldenCategoriesOf(ROOTED(corpus)) };
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-agent-ensemble.mjs [--corpus <dir>] [--out <file.json>] ' +
        '[--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }
  const reading = ensembleCurve(readInputs(options.corpus));
  const rendered = renderEnsemble(reading);
  if (options.out !== '') {
    writeFileSync(ROOTED(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-ENSEMBLE ${options.out} written\n`);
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
        `${assertEnsemble(JSON.parse(readFileSync(ROOTED(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-ENSEMBLE ${reading.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
