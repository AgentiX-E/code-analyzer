#!/usr/bin/env node
// @code-analyzer — Whether any device that changes what is reviewed, rather than how a pull request's slots are
// spent, closes the Martian floor on the committed folded draws - priced at $0 before a fresh paid pair is bought.
//
// **What was still open after §417.** The budget-and-order frontier spent the same evidence table two ways: it
// re-ordered a pull request's pre-cap rows, and it moved the ceiling. Both closed: no ceiling from four to twelve in
// any evidence order reached the all-173 floor. The one direction neither priced is the set itself - a device that
// removes rows (or a whole pull request) from what the reviewer publishes: an evidence gate, a severity band, a score
// threshold, a path scope, near-duplicate suppression, a directory cap, or abstaining on a pull request whose best row
// is below a threshold. Every one of those is a reduction, so the question is whether any reduction removes false
// positives faster than true positives; the floor is a ratio, and a reducer only gains when it beats the arm's own
// precision.
//
// **Every number is arithmetic over committed rows.** The starting set is the rows the three committed budget-7
// folded draws actually emitted (`emitted !== false`), so the baseline is the §416 / §417 baseline exactly: mean all
// 0.3675 / Core 0.3702, spread 0.0211 / 0.0345. Each cell applies one named device at one parameter to each pull
// request's emitted rows and scores the result with the board's own maximum matching on all-173 and Core-158. No
// model is called; no label is read by the device - a device sees only the row's own recorded fields (severity rank,
// score, evidence flags, path, text, arrival), never its matches.
//
// **The pre-registered rule (the same rule §416 and §417 fixed, applied to the scope grid).** A scope cell opens a
// fresh paid pair only when its mean over the three committed budget-7 draws clears both floors (all-173 >= 0.3858,
// Core-158 >= 0.3735) **and** its mean gain over the baseline exceeds the baseline draws' own spread on both axes.
// Otherwise the scope grid closes: no device, default, floor or target moves and nothing is dispatched.
//
// **What this file is not.** A price, not a measurement: a different set is a different collection of comments, and
// the judged pairs belong to the individual comments. The confirmation is what a dispatched fresh draw would buy;
// this record decides whether to ask.
//
//     node scripts/martian-agent-scope.mjs --out benchmarks/martian-agent-scope.json
//     node scripts/martian-agent-scope.mjs --check benchmarks/martian-agent-scope.json
//     node scripts/martian-agent-scope.mjs --assert benchmarks/martian-agent-scope.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { CAP_BUDGET, DRAWS, FLOORS } from './martian-agent-order.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const SCOPE_VERSION = 'martian-agent-scope-v1';

/** The three committed draws taken at the shipped budget-7 arm; the two budget-12 draws are not part of this grid. */
export const SCOPE_DRAWS = Object.freeze(DRAWS.filter((draw) => draw.budget === CAP_BUDGET));

/* ---------------------------------------------------------------------------------------------------------------- */
/* The devices                                                                                                       */
/* ---------------------------------------------------------------------------------------------------------------- */

const wordsOf = (text) =>
  new Set(
    String(text ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 3),
  );

const overlapOf = (left, right) => {
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  const union = left.size + right.size - shared;
  return union === 0 ? 0 : shared / union;
};

const directoryOf = (path) => {
  const parts = String(path ?? '').split('/');
  return parts.slice(0, Math.max(1, parts.length - 1)).join('/');
};

const scoreOf = (row) => Number(row?.score ?? 0);
const arrivalOf = (row) => Number(row?.arrival ?? 0);
const severityRankOf = (row) => Number(row?.severityRank ?? 0);

/**
 * **Seven families, twenty-two cells.** Each family names the rule a reader can check by hand and carries the
 * parameters it is priced at. `select(rows, param)` receives one pull request's emitted rows and returns the rows the
 * device publishes; it never reads `matches`.
 */
export const SCOPE_FAMILIES = Object.freeze([
  Object.freeze({
    key: 'evidenceGate',
    rule: 'keep only rows whose recorded evidence flag holds: grounded, unhedged, grounded-and-unhedged, or namesSymbol',
    grid: Object.freeze(['grounded', 'unhedged', 'grounded-unhedged', 'names-symbol']),
    select: (rows, gate) => {
      const keep = {
        grounded: (row) => row?.evidence?.grounded === true,
        unhedged: (row) => row?.evidence?.hedged !== true,
        'grounded-unhedged': (row) =>
          row?.evidence?.grounded === true && row?.evidence?.hedged !== true,
        'names-symbol': (row) => row?.evidence?.namesSymbol === true,
      }[gate];
      if (keep === undefined) throw new Error(`unknown evidence gate ${String(gate)}`);
      return rows.filter(keep);
    },
  }),
  Object.freeze({
    key: 'severityFloor',
    rule: 'keep only rows at or above severity rank k (low is 1, medium 2, high 3, critical 4)',
    grid: Object.freeze([2, 3, 4]),
    select: (rows, floor) => rows.filter((row) => severityRankOf(row) >= floor),
  }),
  Object.freeze({
    key: 'scoreFloor',
    rule: 'keep only rows whose scorer value is at or above t',
    grid: Object.freeze([0.45, 0.5, 0.53, 0.55]),
    select: (rows, floor) => rows.filter((row) => scoreOf(row) >= floor),
  }),
  Object.freeze({
    key: 'pathScope',
    rule: 'drop rows whose path is a test file, or a documentation or configuration file, by the named path rule',
    grid: Object.freeze(['drop-tests', 'drop-docs-config']),
    select: (rows, scope) => {
      const drop = {
        'drop-tests': /^(?:(?:.*\/)?(?:__tests__|tests?|spec)\/.*|.*\.(?:test|spec)\.[a-z]+)$/i,
        'drop-docs-config':
          /^(?:(?:.*\/)?(?:docs?|README[^/]*)(?:\/.*)?|.*\.(?:md|json|ya?ml|toml|lock))$/i,
      }[scope];
      if (drop === undefined) throw new Error(`unknown path scope ${String(scope)}`);
      return rows.filter((row) => !drop.test(String(row?.path ?? '')));
    },
  }),
  Object.freeze({
    key: 'textDedup',
    rule: 'walk the rows in arrival order and drop a row whose word set overlaps a kept row at Jaccard >= t',
    grid: Object.freeze([0.5, 0.6, 0.7, 0.8]),
    select: (rows, threshold) => {
      const kept = [];
      const seen = [];
      for (const row of rows) {
        const words = wordsOf(row?.text);
        if (seen.some((earlier) => overlapOf(earlier, words) >= threshold)) continue;
        seen.push(words);
        kept.push(row);
      }
      return kept;
    },
  }),
  Object.freeze({
    key: 'directoryCap',
    rule: 'keep at most n rows per directory of one pull request, chosen by score descending then arrival',
    grid: Object.freeze([1, 2]),
    select: (rows, cap) => {
      const counted = new Map();
      const kept = [];
      const ranked = [...rows].sort(
        (left, right) => scoreOf(right) - scoreOf(left) || arrivalOf(left) - arrivalOf(right),
      );
      for (const row of ranked) {
        const directory = directoryOf(row?.path);
        const seen = (counted.get(directory) ?? 0) + 1;
        counted.set(directory, seen);
        if (seen <= cap) kept.push(row);
      }
      return kept;
    },
  }),
  Object.freeze({
    key: 'pullRequestAbstain',
    rule: 'publish nothing for a pull request whose highest scorer value is below t, and everything otherwise',
    grid: Object.freeze([0.45, 0.5, 0.53]),
    select: (rows, floor) => (rows.some((row) => scoreOf(row) >= floor) ? rows : []),
  }),
]);

/** Every (family, parameter) pair the grid prices, in grid order. */
export const SCOPE_CELLS = Object.freeze(
  SCOPE_FAMILIES.flatMap((family) =>
    family.grid.map((param) => Object.freeze({ family: family.key, param })),
  ),
);

const rate = (value) => Math.round(value * 10_000) / 10_000;
const points = (value) => Math.round(value * 10_000) / 100;

/** The rows the run published for one pull request of one draw: everything that was not flagged as unemitted. */
const emittedRowsOf = (pr) =>
  (pr?.tools?.['agentix-e']?.rows ?? [])
    .filter((row) => row?.emitted !== false)
    .sort((left, right) => arrivalOf(left) - arrivalOf(right));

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
  return {
    comments,
    truePositives,
    goldens,
    coreTruePositives,
    coreGoldens,
    // F1 of (tp / comments, tp / goldens) is 2*tp / (comments + goldens); the closed form is written so the record
    // and the check that reads it back cannot round apart.
    f1: comments === 0 ? 0 : rate((2 * truePositives) / (comments + goldens)),
    coreF1: comments === 0 ? 0 : rate((2 * coreTruePositives) / (comments + coreGoldens)),
  };
}

/** One draw's pull requests mapped to the rows the device publishes. */
function scopeOne(prs, family, param) {
  return Object.fromEntries(
    Object.entries(prs).map(([url, pr]) => [url, family.select(emittedRowsOf(pr), param)]),
  );
}

/**
 * **The scope grid: seven device families at twenty-two named parameters, each scored on the three committed
 * budget-7 folded draws, measured against the rows those draws actually emitted, and decided by the pre-registered
 * rule.**
 */
export function scopeCurve({ matrices, categories }) {
  for (const draw of SCOPE_DRAWS) {
    if (matrices[draw.key] === undefined)
      throw new Error(`no matrix was supplied for draw ${draw.key}`);
  }
  const draws = SCOPE_DRAWS.map((draw) => {
    const prs = matrices[draw.key]?.prs ?? {};
    const urls = Object.keys(prs);
    if (urls.length === 0) throw new Error(`the draw ${draw.key} holds no pull requests`);
    return {
      key: draw.key,
      run: draw.run,
      matrix: draw.matrix,
      prs,
      pullRequests: urls.length,
      rows: urls.reduce((sum, url) => sum + emittedRowsOf(prs[url]).length, 0),
    };
  });

  const baselineReads = draws.map((draw) => {
    const slice = scoreRows(
      Object.fromEntries(Object.entries(draw.prs).map(([url, pr]) => [url, emittedRowsOf(pr)])),
      categories,
    );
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

  const cells = [];
  for (const family of SCOPE_FAMILIES) {
    for (const param of family.grid) {
      const reads = draws.map((draw) => {
        const slice = scoreRows(scopeOne(draw.prs, family, param), categories);
        return {
          key: draw.key,
          comments: slice.comments,
          truePositives: slice.truePositives,
          f1: slice.f1,
          coreTruePositives: slice.coreTruePositives,
          coreF1: slice.coreF1,
        };
      });
      const meanAll = meanOf(reads, (read) => read.f1);
      const meanCore = meanOf(reads, (read) => read.coreF1);
      const deltaAll = rate(meanAll - baseline.meanAll);
      const deltaCore = rate(meanCore - baseline.meanCore);
      const clearsBothFloors = meanAll >= FLOORS.all && meanCore >= FLOORS.core;
      const beatsSpread = deltaAll > baseline.spreadAll && deltaCore > baseline.spreadCore;
      cells.push({
        family: family.key,
        param,
        comments: reads.reduce((sum, read) => sum + read.comments, 0),
        truePositives: reads.reduce((sum, read) => sum + read.truePositives, 0),
        meanAll,
        meanCore,
        deltaAll,
        deltaCore,
        clearsBothFloors,
        beatsSpread,
        opens: clearsBothFloors && beatsSpread,
        reads,
      });
    }
  }

  const best = cells.reduce((top, cell) => (cell.meanAll > top.meanAll ? cell : top));
  const open = cells.filter((cell) => cell.opens);
  return {
    version: SCOPE_VERSION,
    source: {
      corpus: 'benchmarks/martian/golden_comments',
      pullRequests: draws[0].pullRequests,
      goldens: baselineReads[0].goldens,
      coreGoldens: baselineReads[0].coreGoldens,
      draws: draws.map(({ key, run, matrix, rows }) => ({ key, run, matrix, rows })),
    },
    floors: { ...FLOORS },
    baselineBudget: CAP_BUDGET,
    rule:
      "Apply one named device to each pull request's emitted rows of the three committed budget-7 folded draws; a " +
      'cell opens a fresh paid pair only if its mean over those draws clears both floors (all-173 >= 0.3858, ' +
      "Core-158 >= 0.3735) and its mean gain over the emitted baseline exceeds those draws' own spread (max - min) " +
      "on both axes. A device reads only the row's recorded fields and never its matches.",
    devices: SCOPE_FAMILIES.map((family) => ({
      key: family.key,
      rule: family.rule,
      grid: [...family.grid],
    })),
    baseline,
    cells,
    best: {
      family: best.family,
      param: best.param,
      meanAll: best.meanAll,
      meanCore: best.meanCore,
      deltaAll: best.deltaAll,
      deltaCore: best.deltaCore,
    },
    verdict:
      open.length > 0
        ? `scope-open: ${open[0].family} ${String(open[0].param)} clears both floors on the committed budget-7 mean ` +
          `and beats the draw spread`
        : `scope-closed: no one of ${cells.length} scope cells clears both floors on the committed budget-7 mean ` +
          `and beats the draw spread (best ${best.family} ${String(best.param)} reads all ${best.meanAll.toFixed(4)} / ` +
          `Core ${best.meanCore.toFixed(4)}, ${best.clearsBothFloors ? 'clears the floors' : 'misses the floors'}, ` +
          `gain ${best.deltaAll >= 0 ? '+' : ''}${points(best.deltaAll).toFixed(2)} / ` +
          `${best.deltaCore >= 0 ? '+' : ''}${points(best.deltaCore).toFixed(2)} points against a ` +
          `${points(baseline.spreadAll).toFixed(2)} / ${points(baseline.spreadCore).toFixed(2)}-point draw spread)`,
  };
}

const badCount = (value) => !Number.isInteger(value) || value < 0;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/** Whether a parameter is one of a family's own grid values, compared as the JSON they are. */
const inGrid = (family, param) => family.grid.some((value) => same(value, param));

/**
 * **The record's own arithmetic, checked.** Every cell must recompute from its three readings; the baseline must be
 * the three emitted draws' mean and spread; the flags and the verdict must be what the rule says about those
 * numbers. A record that disagrees with itself is refused rather than printed.
 */
export function assertScope(record) {
  if (record?.version !== SCOPE_VERSION)
    throw new Error(`unknown scope version ${JSON.stringify(record?.version)}`);
  if (!Array.isArray(record.devices) || record.devices.length !== SCOPE_FAMILIES.length)
    throw new Error('the record does not hold every scope device');
  for (const [at, family] of SCOPE_FAMILIES.entries()) {
    const device = record.devices[at];
    if (device?.key !== family.key || !same(device.grid, [...family.grid]))
      throw new Error(`device ${String(device?.key)} is not the grid's device ${family.key}`);
  }
  if (!Array.isArray(record.source?.draws) || record.source.draws.length !== SCOPE_DRAWS.length)
    throw new Error('the record does not hold the three committed budget-7 draws');
  for (const draw of record.source.draws) {
    const keyed = SCOPE_DRAWS.find((known) => known.key === draw.key);
    if (keyed === undefined)
      throw new Error(`draw ${String(draw.key)} is not a committed budget-7 draw`);
    if (draw.matrix !== keyed.matrix || draw.run !== keyed.run || badCount(draw.rows))
      throw new Error(`draw ${String(draw.key)} does not name its matrix, run and row count`);
  }
  if (!Number.isInteger(record.source?.goldens) || record.source.goldens <= 0)
    throw new Error('the record does not name its all-173 denominator');
  if (!Number.isInteger(record.source?.coreGoldens) || record.source.coreGoldens <= 0)
    throw new Error('the record does not name its Core-158 denominator');
  const allGoldens = record.source.goldens;
  const coreGoldens = record.source.coreGoldens;

  if (!Array.isArray(record.baseline?.reads) || record.baseline.reads.length !== SCOPE_DRAWS.length)
    throw new Error('the baseline does not read every draw');
  for (const [at, read] of record.baseline.reads.entries()) {
    if (read.key !== SCOPE_DRAWS[at].key)
      throw new Error(`the baseline reads its draws in a different order`);
    for (const field of ['comments', 'truePositives', 'coreTruePositives'])
      if (badCount(read[field]))
        throw new Error(`baseline draw ${String(read.key)} has a non-integer ${field}`);
    if (read.comments <= 0) throw new Error(`baseline draw ${String(read.key)} emitted no rows`);
    if (read.truePositives > read.comments)
      throw new Error(`baseline draw ${String(read.key)} claims more positives than rows`);
    if (read.coreTruePositives > read.truePositives)
      throw new Error(
        `baseline draw ${String(read.key)} has more Core positives than all positives`,
      );
    if (read.f1 !== rate((2 * read.truePositives) / (read.comments + allGoldens)))
      throw new Error(`baseline draw ${String(read.key)} F1 is not its own two counts`);
    if (read.coreF1 !== rate((2 * read.coreTruePositives) / (read.comments + coreGoldens)))
      throw new Error(`baseline draw ${String(read.key)} Core F1 is not its own two counts`);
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

  if (!Array.isArray(record.cells) || record.cells.length !== SCOPE_CELLS.length)
    throw new Error('the grid does not hold one cell per named device and parameter');
  const keys = new Set();
  for (const cell of record.cells) {
    const family = SCOPE_FAMILIES.find((known) => known.key === cell.family);
    if (family === undefined) throw new Error(`unknown scope family ${String(cell.family)}`);
    if (!inGrid(family, cell.param))
      throw new Error(`family ${family.key} has no parameter ${JSON.stringify(cell.param)}`);
    const key = `${family.key}/${String(cell.param)}`;
    if (keys.has(key)) throw new Error(`the grid holds two cells for ${key}`);
    keys.add(key);
    if (!Array.isArray(cell.reads) || cell.reads.length !== record.source.draws.length)
      throw new Error(`cell ${key} does not read every draw`);
    for (const [at, read] of cell.reads.entries()) {
      if (read.key !== record.source.draws[at].key)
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
  const best = record.cells.reduce((top, cell) => (cell.meanAll > top.meanAll ? cell : top));
  if (
    record.best.family !== best.family ||
    !same(record.best.param, best.param) ||
    record.best.meanAll !== best.meanAll ||
    record.best.meanCore !== best.meanCore ||
    record.best.deltaAll !== best.deltaAll ||
    record.best.deltaCore !== best.deltaCore
  )
    throw new Error('the best cell is not the highest all-173 mean in the grid');
  const open = record.cells.filter((cell) => cell.opens).length > 0;
  if (open !== record.verdict.startsWith('scope-open'))
    throw new Error('the verdict claims an opening its own grid denies');
  return (
    `scope green: ${String(record.cells.length)} cells ` +
    `(${String(record.devices.length)} families), ` +
    `baseline ${baseline.meanAll.toFixed(4)} / ${baseline.meanCore.toFixed(4)} ` +
    `(spread ${points(baseline.spreadAll).toFixed(2)} / ${points(baseline.spreadCore).toFixed(2)}), ` +
    `best ${best.family} ${String(best.param)} ${best.meanAll.toFixed(4)} / ` +
    `${best.meanCore.toFixed(4)} (${best.deltaAll >= 0 ? '+' : ''}${points(best.deltaAll).toFixed(2)} / ` +
    `${best.deltaCore >= 0 ? '+' : ''}${points(best.deltaCore).toFixed(2)}), ` +
    `opens=${String(open)}`
  );
}

/**
 * **The record's canonical bytes.** Each device's parameter grid is written on one line, the way the repository's
 * formatter writes it, so the committed bytes are both the CLI's own output and `prettier --check` clean without
 * running a second formatter inside a dependency-free job.
 */
export function renderScope(reading) {
  const grids = JSON.stringify(reading, null, 2).replace(/"grid": \[[^\]]*\]/gu, (block) => {
    const grid = JSON.parse(block.slice('"grid": '.length));
    return `"grid": ${JSON.stringify(grid).replaceAll(',', ', ')}`;
  });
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
  for (const draw of SCOPE_DRAWS)
    matrices[draw.key] = JSON.parse(readFileSync(ROOTED(draw.matrix), 'utf8'));
  return { matrices, categories: goldenCategoriesOf(ROOTED(corpus)) };
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-agent-scope.mjs [--corpus <dir>] [--out <file.json>] ' +
        '[--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }
  const reading = scopeCurve(readInputs(options.corpus));
  const rendered = renderScope(reading);
  if (options.out !== '') {
    writeFileSync(ROOTED(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-SCOPE ${options.out} written\n`);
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
        `${assertScope(JSON.parse(readFileSync(ROOTED(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-SCOPE ${reading.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
