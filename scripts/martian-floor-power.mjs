#!/usr/bin/env node
// @code-analyzer — How many fresh runs a floor confirmation needs: the folded reading agent's three draws read as a
// sample, with PR-level bootstrap intervals and exact binomial rule tables at $0
//
// **The question R-336 left open.** The folded reading agent at emission budget 7 cleared both Martian floors in two of
// its three committed draws (R-328 0.4251 / 0.4326, R-329 0.3862 / 0.3795, the R-336 fresh run 0.3784 / 0.3899 — the
// last refused by §386's one-run rule), and at its own budget 12 also two of three (0.4138 / 0.4204, 0.3747 / 0.3678,
// 0.3862 / 0.3976). Three committed matrices are the only sample: this script reads them as one, without a model call,
// and answers three questions a one-run rule cannot: (1) how much of a draw's movement is PR sampling (PR-level
// bootstrap within each draw) against draw-to-draw regeneration; (2) how often a fresh draw clears both floors at each
// budget of the sweep, and how many draws a confirmation rule needs to reach 80% or 90% reliability; (3) how large a
// true lift the generation side must deliver before a single fresh run clears with 95% probability.
//
// **The arithmetic is not a new scoring protocol.** Each draw is read with `martian-agent-floor.mjs`'s own
// `readingAt`, the bootstrap only resamples whole pull requests from that draw's per-PR cells (the metric is pooled
// across pull requests, and F1 = 2·TP / (comments + goldens) is linear in the three sums), and the rule tables are
// exact binomial probabilities at the observed clearing fraction. The record states every rounded number it stores.
//
//     node scripts/martian-floor-power.mjs --out benchmarks/martian-floor-power.json
//     node scripts/martian-floor-power.mjs --check benchmarks/martian-floor-power.json
//     node scripts/martian-floor-power.mjs --assert benchmarks/martian-floor-power.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { BUDGETS, FLOORS, readingAt } from './martian-agent-floor.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The three committed folded draws the power reading is drawn from, in record order. */
export const DRAWS = Object.freeze([
  {
    key: 'R-328',
    run: '51382718230',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold.json',
  },
  {
    key: 'R-329',
    run: '51460296319',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-r3.json',
  },
  {
    key: 'R-336',
    run: '51567938800',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7.json',
  },
]);

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';
export const READING_VERSION = 'martian-floor-power-v1';

/** The two profiles the §386 record compares: the swept budget 7 and the folded arm's own budget 12. */
export const PROFILES = Object.freeze([7, 12]);

/** Bootstrap settings: fixed count and seed so the committed record is byte-reproducible. */
export const BOOTSTRAP_RESAMPLES = 1000;
export const BOOTSTRAP_SEED = 386;

/** The one-sided normal quantile for a 95% per-run clearance requirement. */
export const Z_95 = 1.6448536269514722;

const rate = (value) => Math.round(value * 10_000) / 10_000;

function remap(matches, profile, index) {
  const out = new Set();
  for (const golden of matches ?? []) {
    const mapped = profile === 'all' ? golden : index.get(golden);
    if (mapped !== undefined) out.add(mapped);
  }
  return [...out];
}

function emittedRows(matrix, url, budget) {
  const rows = matrix?.prs?.[url]?.tools?.['agentix-e']?.rows;
  if (!Array.isArray(rows)) throw new Error(`the matrix has no agentix-e rows for ${url}`);
  // **The pool-prefix semantics `martian-agent-floor.mjs` reads**: a numbered budget slices the arrival-ordered pool
  // directly (gate before budget), and only a null budget filters to the rows the run actually emitted.
  return budget === null ? rows.filter((row) => row?.emitted !== false) : rows.slice(0, budget);
}

/**
 * **One draw's pull requests as cells the bootstrap can resample.** Each cell holds the pull request's counts under
 * per-pull-request maximum matching on both denominators; the sum of the cells reproduces `readingAt`'s counts.
 */
export function cellsOf(matrix, categories, budget) {
  const urls = Object.keys(matrix?.prs ?? {});
  if (urls.length === 0) throw new Error('the matrix holds no pull requests');
  const cells = [];
  for (const url of urls) {
    const cats = categories?.[url];
    if (!Array.isArray(cats))
      throw new Error(`the matrix names ${url}, which the committed golden corpus does not hold`);
    const index = profileIndex(cats, 'core');
    const rows = emittedRows(matrix, url, budget);
    const truePositives = matchingOf(
      rows.map((row) => ({ matches: remap(row.matches, 'all', index) })),
    ).truePositives;
    const coreTruePositives = matchingOf(
      rows.map((row) => ({ matches: remap(row.matches, 'core', index) })),
    ).truePositives;
    cells.push({
      comments: rows.length,
      truePositives,
      goldens: Number(matrix.prs[url]?.goldens ?? cats.length),
      coreTruePositives,
      coreGoldens: index.size,
    });
  }
  return cells;
}

function f1FromCounts(truePositives, comments, goldens) {
  return comments + goldens === 0 ? 0 : (2 * truePositives) / (comments + goldens);
}

/** Deterministic 32-bit PRNG (mulberry32), so two runs of the bootstrap are the same record. */
function prng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleSd(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/**
 * **PR-level bootstrap of one draw.** Whole pull requests are resampled with replacement; counted rates are recomputed
 * from the resampled sums, so a percentile is the spread a different set of fifty pull requests from the same
 * distribution would have shown — corpus sampling, not regeneration.
 */
export function bootstrapOf(
  cells,
  { resamples = BOOTSTRAP_RESAMPLES, seed = BOOTSTRAP_SEED } = {},
) {
  if (!Array.isArray(cells) || cells.length === 0) throw new Error('no cells to resample');
  const next = prng(seed);
  const all = [];
  const core = [];
  for (let take = 0; take < resamples; take += 1) {
    let tp = 0;
    let comments = 0;
    let goldens = 0;
    let coreTp = 0;
    let coreGoldens = 0;
    for (let pick = 0; pick < cells.length; pick += 1) {
      const cell = cells[Math.floor(next() * cells.length)];
      tp += cell.truePositives;
      comments += cell.comments;
      goldens += cell.goldens;
      coreTp += cell.coreTruePositives;
      coreGoldens += cell.coreGoldens;
    }
    all.push(f1FromCounts(tp, comments, goldens));
    core.push(f1FromCounts(coreTp, comments, coreGoldens));
  }
  const summarise = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const low = sorted[Math.floor(0.025 * (sorted.length - 1))];
    const high = sorted[Math.ceil(0.975 * (sorted.length - 1))];
    return {
      low: rate(low),
      high: rate(high),
      sd: rate(sampleSd(values)),
    };
  };
  return { resamples, seed, all: summarise(all), core: summarise(core) };
}

/** Exact binomial probability of at least `k` successes in `n` trials at success probability `p`. */
export function atLeastKOfN(n, k, p) {
  if (k > n) return 0;
  if (k <= 0) return 1;
  const choose = (n0, k0) => {
    let out = 1;
    for (let i = 1; i <= k0; i += 1) out = (out * (n0 - k0 + i)) / i;
    return out;
  };
  let total = 0;
  for (let i = k; i <= n; i += 1) total += choose(n, i) * p ** i * (1 - p) ** (n - i);
  return total;
}

/**
 * **Confirmation rule tables at the observed clearing fraction.** `majority` requires at least `floor(n/2) + 1` of
 * `n` draws to clear; `any` requires at least one. `needed` names the smallest `n` whose probability reaches 0.80 and
 * 0.90, `table` lists `n = 1..6`.
 */
export function rulesOf(clears, draws) {
  if (
    !Number.isInteger(clears) ||
    !Number.isInteger(draws) ||
    draws < 1 ||
    clears < 0 ||
    clears > draws
  )
    throw new Error(`cannot build a rule table for ${String(clears)} of ${String(draws)}`);
  if (clears === 0) {
    return {
      majority: { needed: { '0.80': null, '0.90': null }, table: [] },
      any: { needed: { '0.80': null, '0.90': null }, table: [] },
    };
  }
  const p = clears / draws;
  const majorityOf = (n) => Math.floor(n / 2) + 1;
  const table = [];
  for (let n = 1; n <= 6; n += 1) {
    table.push({
      n,
      majority: { k: majorityOf(n), probability: rate(atLeastKOfN(n, majorityOf(n), p)) },
      any: { probability: rate(atLeastKOfN(n, 1, p)) },
    });
  }
  const needed = (rule, threshold) => {
    for (let n = 1; n <= 64; n += 1) {
      const k = rule === 'majority' ? majorityOf(n) : 1;
      if (atLeastKOfN(n, k, p) + 1e-12 >= threshold) return n;
    }
    return null;
  };
  return {
    majority: {
      needed: { '0.80': needed('majority', 0.8), '0.90': needed('majority', 0.9) },
      table,
    },
    any: { needed: { '0.80': needed('any', 0.8), '0.90': needed('any', 0.9) }, table },
  };
}

/**
 * **The lift a generation-side device must deliver.** `uniformToClearAll` is the smallest lift added to every draw that
 * makes all three clear both floors; `forNinetyFivePercent` is the mean the arm must reach so a single fresh draw
 * clears with 95% probability under the normal approximation with the observed draw-level sd —
 * `floor + 1.645·sd`, reported as the lift above the observed mean.
 */
export function liftOf({ draws, mean, sd }) {
  const uniformAll = Math.max(...draws.map((draw) => FLOORS.all - draw.f1), 0);
  const uniformCore = Math.max(...draws.map((draw) => FLOORS.core - draw.coreF1), 0);
  return {
    uniformToClearAll: rate(Math.max(uniformAll, uniformCore)),
    forNinetyFivePercent: {
      z: Z_95,
      all: rate(Math.max(0, FLOORS.all + Z_95 * sd.all - mean.all)),
      core: rate(Math.max(0, FLOORS.core + Z_95 * sd.core - mean.core)),
    },
  };
}

/** One profile (one emission budget) read across the three draws. */
export function powerProfile({ matrices, categories, budget, seed = BOOTSTRAP_SEED }) {
  const rows = DRAWS.map((draw) => {
    const matrix = matrices[draw.key];
    if (matrix === undefined) throw new Error(`no matrix was supplied for ${draw.key}`);
    const reading = readingAt({ matrix, categories, budget });
    const cells = cellsOf(matrix, categories, budget);
    const sums = cells.reduce(
      (total, cell) => ({
        comments: total.comments + cell.comments,
        truePositives: total.truePositives + cell.truePositives,
        goldens: total.goldens + cell.goldens,
        coreTruePositives: total.coreTruePositives + cell.coreTruePositives,
        coreGoldens: total.coreGoldens + cell.coreGoldens,
      }),
      { comments: 0, truePositives: 0, goldens: 0, coreTruePositives: 0, coreGoldens: 0 },
    );
    if (
      sums.comments !== reading.comments ||
      sums.truePositives !== reading.truePositives ||
      sums.coreTruePositives !== reading.coreTruePositives
    )
      throw new Error(
        `the PR cells of ${draw.key} at budget ${String(budget)} do not sum to its reading`,
      );
    return {
      draw: draw.key,
      comments: reading.comments,
      truePositives: reading.truePositives,
      goldens: reading.goldens,
      f1: reading.f1,
      coreTruePositives: reading.coreTruePositives,
      coreF1: reading.coreF1,
      clearsFloors: reading.clearsFloors,
      bootstrap: bootstrapOf(cells, { seed }),
    };
  });
  const f1s = rows.map((row) => row.f1);
  const coreF1s = rows.map((row) => row.coreF1);
  const meanAll = f1s.reduce((sum, value) => sum + value, 0) / f1s.length;
  const meanCore = coreF1s.reduce((sum, value) => sum + value, 0) / coreF1s.length;
  const sdAll = sampleSd(f1s);
  const sdCore = sampleSd(coreF1s);
  const clears = rows.filter((row) => row.clearsFloors).length;
  return {
    budget,
    draws: rows.map((row) => ({
      draw: row.draw,
      comments: row.comments,
      truePositives: row.truePositives,
      goldens: row.goldens,
      f1: row.f1,
      coreTruePositives: row.coreTruePositives,
      coreF1: row.coreF1,
      clearsFloors: row.clearsFloors,
      bootstrap: { all: row.bootstrap.all, core: row.bootstrap.core },
    })),
    mean: { all: rate(meanAll), core: rate(meanCore) },
    sd: { all: rate(sdAll), core: rate(sdCore) },
    range: {
      all: rate(Math.max(...f1s) - Math.min(...f1s)),
      core: rate(Math.max(...coreF1s) - Math.min(...coreF1s)),
    },
    clears,
    probability: rate(clears / rows.length),
    rules: rulesOf(clears, rows.length),
    lift: liftOf({
      draws: rows.map((row) => ({ f1: row.f1, coreF1: row.coreF1 })),
      mean: { all: meanAll, core: meanCore },
      sd: { all: sdAll, core: sdCore },
    }),
  };
}

/** The whole record: every budget of the sweep as a clearing count, the two named profiles in full. */
export function floorPowerRecord({ matrices, categories }) {
  const sweep = BUDGETS.map((budget) => {
    const readings = DRAWS.map((draw) => {
      const reading = readingAt({ matrix: matrices[draw.key], categories, budget });
      return {
        draw: draw.key,
        comments: reading.comments,
        truePositives: reading.truePositives,
        goldens: reading.goldens,
        f1: reading.f1,
        coreF1: reading.coreF1,
        clearsFloors: reading.clearsFloors,
      };
    });
    return {
      budget,
      clears: readings.filter((reading) => reading.clearsFloors).length,
      readings,
    };
  });
  const profiles = {};
  for (const budget of PROFILES) {
    profiles[`budget-${String(budget)}`] = powerProfile({ matrices, categories, budget });
  }
  const b7 = profiles['budget-7'];
  if (b7 === undefined) throw new Error('the budget-7 profile was not built');
  return {
    version: READING_VERSION,
    comment:
      'The folded reading agent across its three committed draws as one sample: per-draw clearing at every budget of ' +
      'the sweep, PR-level bootstrap intervals within each draw, exact binomial confirmation-rule tables at the ' +
      'observed clearing fraction, and the lift a single fresh run needs for 95% clearance. No model is called.',
    source: {
      runs: Object.fromEntries(DRAWS.map((draw) => [draw.key, draw.run])),
      matrices: Object.fromEntries(DRAWS.map((draw) => [draw.key, draw.matrix])),
      corpus: CORPUS_PATH,
      pullRequests: Object.keys(matrices[DRAWS[0].key]?.prs ?? {}).length,
    },
    floors: { ...FLOORS },
    budgets: [...BUDGETS],
    sweep,
    profiles,
    summary:
      `budget ${String(b7.budget)} clears both floors in ${String(b7.clears)} of ${String(b7.draws.length)} draws ` +
      `(mean ${b7.mean.all.toFixed(4)} all / ${b7.mean.core.toFixed(4)} Core; draw-to-draw sd ` +
      `${b7.sd.all.toFixed(4)} / ${b7.sd.core.toFixed(4)} against a PR-bootstrap sd of about ` +
      `${b7.draws[0].bootstrap.all.sd.toFixed(4)}); a fresh draw clears with probability ` +
      `${b7.probability.toFixed(4)}; one clearing draw of n needs ` +
      `${String(b7.rules.any.needed['0.80'])} draws for 80% and ${String(b7.rules.any.needed['0.90'])} for 90%, a ` +
      `majority needs ${String(b7.rules.majority.needed['0.80'])} and ` +
      `${String(b7.rules.majority.needed['0.90'])}; a single fresh run clears with 95% probability only after about ` +
      `+${b7.lift.forNinetyFivePercent.all.toFixed(4)} all ` +
      `(${b7.lift.forNinetyFivePercent.core.toFixed(4)} Core) of true lift`,
  };
}

/** The committed records the reading is taken from plus the committed golden corpus. */
export function readFloorPowerInputs({ root = ROOT, corpus = CORPUS_PATH } = {}) {
  return {
    matrices: Object.fromEntries(
      DRAWS.map((draw) => [draw.key, JSON.parse(readFileSync(join(root, draw.matrix), 'utf8'))]),
    ),
    categories: goldenCategoriesOf(join(root, corpus)),
  };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const close = (actual, expected, tolerance = 0.00011) =>
  typeof actual === 'number' && Math.abs(actual - expected) <= tolerance;

/**
 * **Hold the committed record to its own arithmetic, pins and rule tables.** Every derived number is recomputed from
 * the record's own readings; the three draws' readings at budget 7 and 12 and the sweep's clearing counts are pinned
 * so a different corpus reading cannot pass silently.
 */
export function assertFloorPower(record) {
  check(
    record?.version === READING_VERSION,
    `version is ${String(record?.version)}, not ${READING_VERSION}`,
  );
  check(record.floors?.all === FLOORS.all && record.floors?.core === FLOORS.core, 'floors differ');
  check(
    Array.isArray(record.budgets) &&
      record.budgets.length === BUDGETS.length &&
      record.budgets.every((value, at) => value === BUDGETS[at]),
    'budgets differ from the sweep',
  );
  check(
    Array.isArray(record.sweep) && record.sweep.length === BUDGETS.length,
    'sweep length differs',
  );
  const pinnedSweep = [
    [4, 1],
    [5, 1],
    [6, 1],
    [7, 2],
    [8, 2],
    [9, 2],
    [10, 2],
    [11, 2],
    [12, 2],
  ];
  for (const [budget, clears] of pinnedSweep) {
    const row = record.sweep.find((entry) => entry.budget === budget);
    check(row !== undefined, `sweep has no budget ${String(budget)}`);
    check(
      row.clears === clears,
      `budget ${String(budget)} clears ${String(row.clears)}, pinned ${String(clears)}`,
    );
    check(
      Array.isArray(row.readings) && row.readings.length === DRAWS.length,
      'sweep row has the wrong draws',
    );
    let recomputedClears = 0;
    for (const reading of row.readings) {
      const f1 = rate(f1FromCounts(reading.truePositives, reading.comments, reading.goldens));
      check(f1 === reading.f1, `budget ${String(budget)} ${reading.draw} f1 does not recompute`);
      const clearsFloors = reading.f1 >= FLOORS.all && reading.coreF1 >= FLOORS.core;
      check(
        reading.clearsFloors === clearsFloors,
        `budget ${String(budget)} ${reading.draw} clearsFloors differs`,
      );
      if (clearsFloors) recomputedClears += 1;
    }
    check(
      recomputedClears === clears,
      `budget ${String(budget)} clearing count does not recompute`,
    );
  }
  const pinned = {
    'budget-7': {
      draws: [
        ['R-328', 0.4251, 0.4326, true],
        ['R-329', 0.3862, 0.3795, true],
        ['R-336', 0.3784, 0.3899, false],
      ],
      mean: { all: 0.3966, core: 0.4007 },
      clears: 2,
      probability: 0.6667,
      uniform: 0.0074,
    },
    'budget-12': {
      draws: [
        ['R-328', 0.4138, 0.4204, true],
        ['R-329', 0.3747, 0.3678, false],
        ['R-336', 0.3862, 0.3976, true],
      ],
      mean: { all: 0.3916, core: 0.3953 },
      clears: 2,
      probability: 0.6667,
      uniform: 0.0111,
    },
  };
  for (const [name, expected] of Object.entries(pinned)) {
    const profile = record.profiles?.[name];
    check(profile !== undefined, `record has no profile ${name}`);
    check(
      profile.budget === Number(name.split('-')[1]),
      `${name} names budget ${String(profile.budget)}`,
    );
    check(
      Array.isArray(profile.draws) && profile.draws.length === expected.draws.length,
      `${name} draws differ`,
    );
    for (const [draw, f1, coreF1, clears] of expected.draws) {
      const row = profile.draws.find((entry) => entry.draw === draw);
      check(row !== undefined, `${name} has no draw ${draw}`);
      check(row.f1 === f1, `${name} ${draw} f1 is ${String(row.f1)}, pinned ${String(f1)}`);
      check(
        row.coreF1 === coreF1,
        `${name} ${draw} Core f1 is ${String(row.coreF1)}, pinned ${String(coreF1)}`,
      );
      check(row.clearsFloors === clears, `${name} ${draw} clearsFloors differs`);
      const recomputed = rate(f1FromCounts(row.truePositives, row.comments, row.goldens));
      check(recomputed === row.f1, `${name} ${draw} f1 does not recompute`);
    }
    const f1s = profile.draws.map((row) => row.f1);
    const coreF1s = profile.draws.map((row) => row.coreF1);
    const meanAll = f1s.reduce((sum, value) => sum + value, 0) / f1s.length;
    const meanCore = coreF1s.reduce((sum, value) => sum + value, 0) / coreF1s.length;
    check(close(profile.mean.all, meanAll), `${name} mean all does not recompute`);
    check(close(profile.mean.core, meanCore), `${name} mean core does not recompute`);
    const sdAll = sampleSd(f1s);
    const sdCore = sampleSd(coreF1s);
    check(close(profile.sd.all, sdAll), `${name} sd all does not recompute`);
    check(close(profile.sd.core, sdCore), `${name} sd core does not recompute`);
    check(
      close(profile.range.all, Math.max(...f1s) - Math.min(...f1s)),
      `${name} range all does not recompute`,
    );
    check(profile.clears === expected.clears, `${name} clears count differs`);
    check(
      close(profile.probability, expected.clears / expected.draws.length, 0.00005),
      `${name} probability does not recompute`,
    );
    const rules = rulesOf(expected.clears, expected.draws.length);
    check(
      JSON.stringify(profile.rules) === JSON.stringify(rules),
      `${name} rule tables do not recompute`,
    );
    const lift = liftOf({
      draws: profile.draws.map((row) => ({ f1: row.f1, coreF1: row.coreF1 })),
      mean: { all: meanAll, core: meanCore },
      sd: { all: sdAll, core: sdCore },
    });
    check(
      close(profile.lift.uniformToClearAll, expected.uniform, 0.00005),
      `${name} uniform lift is ${String(profile.lift.uniformToClearAll)}, pinned ${String(expected.uniform)}`,
    );
    check(
      close(profile.lift.forNinetyFivePercent.all, lift.forNinetyFivePercent.all),
      `${name} 95% lift all does not recompute`,
    );
    check(
      close(profile.lift.forNinetyFivePercent.core, lift.forNinetyFivePercent.core),
      `${name} 95% lift core does not recompute`,
    );
    for (const row of profile.draws) {
      check(
        row.bootstrap?.all !== undefined && row.bootstrap?.core !== undefined,
        `${name} ${row.draw} has no bootstrap interval`,
      );
      for (const [profileName, summary] of Object.entries(row.bootstrap)) {
        check(
          typeof summary.low === 'number' &&
            typeof summary.high === 'number' &&
            typeof summary.sd === 'number' &&
            summary.low <= summary.high,
          `${name} ${row.draw} ${profileName} bootstrap summary is malformed`,
        );
      }
    }
  }
  check(
    close(record.profiles['budget-7'].mean.all, 0.3966) &&
      close(record.profiles['budget-7'].mean.core, 0.4007),
    'budget-7 means differ from the pinned means',
  );
  return (
    `floor-power green: 3 draws x ${String(record.sweep.length)} budgets; budget 7 clears ${String(record.profiles['budget-7'].clears)}/3 ` +
    `(mean ${record.profiles['budget-7'].mean.all.toFixed(4)} / ${record.profiles['budget-7'].mean.core.toFixed(4)}), ` +
    `majority confirmation needs ${String(record.profiles['budget-7'].rules.majority.needed['0.80'])} draws for 80% ` +
    `and 95% clearance needs +${record.profiles['budget-7'].lift.forNinetyFivePercent.all.toFixed(4)} all lift`
  );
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
      'usage: node scripts/martian-floor-power.mjs [--corpus <dir>] [--out <json>] [--check <json>] ' +
        '[--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertFloorPower(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = floorPowerRecord(readFloorPowerInputs({ corpus: options.corpus }));
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-FLOOR-POWER ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed matrices\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-FLOOR-POWER ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertFloorPower(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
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
