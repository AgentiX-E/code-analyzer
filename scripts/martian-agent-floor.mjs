#!/usr/bin/env node
// @code-analyzer — The reading agent's folded arm at emission budget 7: the only budget that clears both Martian
// floors on both committed folded pools, priced at $0 before a fresh run is bought
//
// **The question §386 pre-registered.** The R-320 reading agent arm (unfolded, run `51220834459`) reads all-173 F1
// 0.3810 / Core 0.3852 — 0.48 points short of the 0.3858 all-173 floor — and the 26 single cuts of its pool clear
// nothing (`benchmarks/martian-agent-cuts.json`, best 0.3850). The per-file fold cleared both floors on one run
// (R-328, `51382718230`, 0.4138 / 0.4204) and missed on its pre-registered repeat (R-329, `51460296319`, 0.3747 /
// 0.3678), which is why §378 withdrew it to opt-in. The queued question is whether a *profile* of this arm clears both
// floors in more than one independent reading.
//
// **What this file reads.** Three committed agent matrices on the same 50 pull requests, the same judge and the same
// golden corpus: the unfolded R-320 pool, the folded R-328 pool and the folded R-329 repeat pool. Each pool is re-cut
// at every per-pull-request emission budget of the sweep in arrival order — the harness's own order, gate before
// budget, `agent_fold: file` — and scored on all-173 and Core-158 by per-pull-request maximum matching. **Budget 7 is
// the only budget that clears both floors on both folded pools**, which is the claim the record asserts; the fresh
// run §386 dispatches is the confirmation, and its reading is verified against the same slice when it is committed.
// No model is called.
//
//     node scripts/martian-agent-floor.mjs --out benchmarks/martian-agent-floor.json
//     node scripts/martian-agent-floor.mjs --check benchmarks/martian-agent-floor.json
//     node scripts/martian-agent-floor.mjs --assert benchmarks/martian-agent-floor.json

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The R-320 reading-agent arm, unfolded (run `51220834459`, §349). */
export const UNFOLDED_MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent.json';
export const UNFOLDED_RUN = '51220834459';

/** The R-328 fold confirmation (run `51382718230`, §375). */
export const FOLDED_MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent-fold.json';
export const FOLDED_RUN = '51382718230';

/** The R-329 fold repeat (run `51460296319`, §378). */
export const FOLDED_REPEAT_MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent-fold-r3.json';
export const FOLDED_REPEAT_RUN = '51460296319';

/** The fresh confirmation §386 dispatches (folded arm, emission budget 7). */
export const FRESH_MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent-fold-b7.json';
export const FRESH_RUN = '51567938800';
export const FRESH_HEAD = '64fbc03cb4b5029f6e1b1dc009647c71a300d425';
export const FRESH_PRE_REGISTRATION = '64fbc03cb4b5029f6e1b1dc009647c71a300d425';
export const FRESH_HARNESS_PATH = 'benchmarks/martian-harness-agent-fold-b7.json';
export const FRESH_FIELD_PATH = 'benchmarks/martian-field-agent-fold-b7.json';

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';
export const READING_VERSION = 'martian-agent-floor-v1';

/** The unchanged Martian target floors. */
export const FLOORS = Object.freeze({ all: 0.3858, core: 0.3735 });

/** The per-pull-request emission budgets the sweep reads. */
export const BUDGETS = Object.freeze([4, 5, 6, 7, 8, 9, 10, 11, 12]);

/** The profile the sweep names: the only budget clearing both floors on both folded pools. */
export const PROFILE_BUDGET = 7;

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The runs the discovery is read from, in the order the record lists them. */
export const RUNS = Object.freeze([
  { key: 'R-320', fold: false, run: UNFOLDED_RUN, matrix: UNFOLDED_MATRIX_PATH },
  { key: 'R-328', fold: true, run: FOLDED_RUN, matrix: FOLDED_MATRIX_PATH },
  { key: 'R-329', fold: true, run: FOLDED_REPEAT_RUN, matrix: FOLDED_REPEAT_MATRIX_PATH },
]);

function remap(matches, profile, index) {
  const out = new Set();
  for (const golden of matches ?? []) {
    const mapped = profile === 'all' ? golden : index.get(golden);
    if (mapped !== undefined) out.add(mapped);
  }
  return [...out];
}

function matchingFor(rows, profile, index) {
  return matchingOf(rows.map((row) => ({ matches: remap(row.matches, profile, index) })))
    .truePositives;
}

/**
 * **One matrix read at one emission budget.** `budget === null` reads the rows the run actually emitted
 * (`emitted !== false`); a number re-cuts the committed pool at `rows.slice(0, budget)` — the harness's own gate-then-
 * budget slice in arrival order. Both denominators are matched per pull request from the committed golden corpus.
 */
export function readingAt({ matrix, categories, budget }) {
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
      throw new Error(`the matrix names ${url}, which the golden corpus does not hold`);
    const rows = matrix.prs[url]?.tools?.['agentix-e']?.rows;
    if (!Array.isArray(rows)) throw new Error(`the matrix holds no agentix-e rows for ${url}`);
    const selected =
      budget === null ? rows.filter((row) => row?.emitted !== false) : rows.slice(0, budget);
    const all = profileIndex(cats, 'all');
    const core = profileIndex(cats, 'core');
    comments += selected.length;
    goldens += all.size;
    coreGoldens += core.size;
    truePositives += matchingFor(selected, 'all', new Map());
    coreTruePositives += matchingFor(selected, 'core', core);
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

/** One matrix's budget curve over the sweep. */
export function curveOf({ matrix, categories, budgets = BUDGETS }) {
  return budgets.map((budget) => ({ budget, ...readingAt({ matrix, categories, budget }) }));
}

/** The budgets of one curve that clear both floors. */
function clearingOf(points) {
  return points.filter((point) => point.clearsFloors).map((point) => point.budget);
}

/**
 * **The $0 discovery record.** The three committed pools are read at every budget of the sweep; the record names, per
 * pool, the clearing budgets, and names the profile only when exactly one budget clears both floors on both folded
 * pools. A sweep that cleared nothing, or more than one, would be a different discovery and the record says so.
 */
export function floorDiscovery({
  unfolded,
  folded,
  foldedRepeat,
  categories,
  budgets = BUDGETS,
  runs = RUNS,
}) {
  const matrices = { 'R-320': unfolded, 'R-328': folded, 'R-329': foldedRepeat };
  const curves = runs.map((entry) => ({
    key: entry.key,
    fold: entry.fold,
    run: entry.run,
    points: curveOf({ matrix: matrices[entry.key], categories, budgets }),
  }));
  const clearing = Object.fromEntries(curves.map((curve) => [curve.key, clearingOf(curve.points)]));
  const foldedCurves = curves.filter((curve) => curve.fold);
  const dualClearing = budgets.filter((budget) =>
    foldedCurves.every((curve) => clearing[curve.key].includes(budget)),
  );
  const only = dualClearing.length === 1 ? dualClearing[0] : null;
  const profile = only;
  let statement;
  if (profile === null) {
    statement =
      dualClearing.length === 0
        ? `no budget of the sweep (${String(budgets[0])}–${String(budgets[budgets.length - 1])}) clears both floors on both folded pools`
        : `more than one budget clears both floors on both folded pools: ${dualClearing.join(', ')}`;
  } else {
    const points = Object.fromEntries(
      curves
        .filter((curve) => curve.fold)
        .map((curve) => [curve.key, curve.points.find((point) => point.budget === profile)]),
    );
    statement =
      `budget ${String(profile)} is the only budget of ${String(budgets.length)} that clears both floors on both ` +
      `folded pools (R-328 ${String(points['R-328'].f1.toFixed(4))} / ${String(points['R-328'].coreF1.toFixed(4))}, ` +
      `R-329 ${String(points['R-329'].f1.toFixed(4))} / ${String(points['R-329'].coreF1.toFixed(4))}); ` +
      `the unfolded pool clears at ${clearing['R-320'].length === 0 ? 'no budget' : 'budget ' + clearing['R-320'].join(', ')}`;
  }
  const first = curves[0].points[0];
  return {
    version: READING_VERSION,
    comment: [
      "What the reading agent's folded arm clears at each per-pull-request emission budget, read at $0 from the three",
      'committed agent matrices. Regenerate with `node scripts/martian-agent-floor.mjs --out benchmarks/martian-agent-floor.json`;',
      'CI holds the record to its inputs in `tests/e2e/the-agent-floor-profile-is-read-from-committed-matrices.test.ts`.',
    ],
    source: {
      matrices: Object.fromEntries(runs.map((entry) => [entry.key, entry.matrix])),
      runs: Object.fromEntries(runs.map((entry) => [entry.key, entry.run])),
      corpus: CORPUS_PATH,
      pullRequests: Object.keys(unfolded?.prs ?? {}).length,
      goldens: first.goldens,
      coreGoldens: first.coreGoldens,
    },
    floors: { ...FLOORS },
    budgets: [...budgets],
    curves,
    discovery: {
      clearing,
      dualClearing,
      profile,
      statement,
    },
    confirmation: null,
  };
}

/**
 * **What the fresh run §386 bought reads.** The fresh run posted the rows its budget admitted; its reading is computed
 * from those emitted rows and must agree with the budget-7 slice of the same pool (the harness applies gate before
 * budget, and the pool is committed in that order). The record carries the fresh pool's own curve beside the reading.
 */
export function confirmationOf({ record, fresh, categories, meta }) {
  if (meta === null || meta === undefined)
    throw new Error(
      'the fresh matrix is present but no run metadata was given (`--fresh-run <id>`)',
    );
  const profile = record?.discovery?.profile;
  if (profile === null || profile === undefined)
    throw new Error('the discovery names no profile; a confirmation needs one');
  const reading = readingAt({ matrix: fresh, categories, budget: null });
  const sliced = readingAt({ matrix: fresh, categories, budget: profile });
  if (
    reading.comments !== sliced.comments ||
    reading.truePositives !== sliced.truePositives ||
    reading.coreTruePositives !== sliced.coreTruePositives
  )
    throw new Error(
      `the fresh run's emitted rows do not equal its budget-${String(profile)} slice ` +
        `(${String(reading.comments)}/${String(reading.truePositives)} against ` +
        `${String(sliced.comments)}/${String(sliced.truePositives)})`,
    );
  const curve = curveOf({ matrix: fresh, categories, budgets: record.budgets });
  const clears = reading.clearsFloors;
  const statement = clears
    ? `the folded reading agent at emission budget ${String(profile)} clears both Martian floors on the fresh run ` +
      `${meta.run}: all ${reading.f1.toFixed(4)} / Core ${reading.coreF1.toFixed(4)} (${String(reading.comments)} comments, ` +
      `${String(reading.truePositives)} / ${String(reading.coreTruePositives)} TP)`
    : `the folded reading agent at emission budget ${String(profile)} misses the floors on the fresh run ${meta.run}: ` +
      `all ${reading.f1.toFixed(4)} / Core ${reading.coreF1.toFixed(4)} against ${FLOORS.all.toFixed(4)} / ${FLOORS.core.toFixed(4)} ` +
      `(${String(reading.comments)} comments, ${String(reading.truePositives)} / ${String(reading.coreTruePositives)} TP)`;
  return {
    source: {
      run: meta.run,
      head: meta.head,
      preRegistration: meta.preRegistration,
      matrix: FRESH_MATRIX_PATH,
      harness: FRESH_HARNESS_PATH,
      field: FRESH_FIELD_PATH,
    },
    reading: { ...reading, budget: profile },
    emittedAgreesWithSlice: true,
    curve,
    verdict: clears ? 'clears-floors' : 'refused',
    statement,
  };
}

/** The whole record: the discovery, plus the fresh confirmation when the fresh matrix is present. */
export function agentFloorRecord({
  unfolded,
  folded,
  foldedRepeat,
  categories,
  fresh = null,
  meta = null,
  budgets = BUDGETS,
}) {
  const record = floorDiscovery({ unfolded, folded, foldedRepeat, categories, budgets });
  if (fresh !== null) {
    if (meta === null || meta === undefined)
      throw new Error(
        'the fresh matrix is present but no run metadata was given (`--fresh-run <id>`)',
      );
    record.confirmation = confirmationOf({ record, fresh, categories, meta });
  }
  return record;
}

/** The record's own arithmetic and its central claim, checked. */
export function assertAgentFloor(record) {
  if (record?.version !== READING_VERSION)
    throw new Error(`unknown reading version ${JSON.stringify(record?.version)}`);
  if (!Array.isArray(record.curves) || record.curves.length !== RUNS.length)
    throw new Error('the record does not hold one curve per committed pool');
  if (!Array.isArray(record.budgets) || record.budgets.length !== BUDGETS.length)
    throw new Error('the record does not hold the whole budget sweep');
  const floors = record.floors;
  if (floors?.all !== FLOORS.all || floors?.core !== FLOORS.core)
    throw new Error('the record does not carry the unchanged Martian floors');
  const clearing = {};
  for (const curve of record.curves) {
    if (!Array.isArray(curve.points) || curve.points.length !== record.budgets.length)
      throw new Error(`curve ${String(curve.key)} does not hold one point per budget`);
    for (const [at, point] of curve.points.entries()) {
      if (point.budget !== record.budgets[at])
        throw new Error(`curve ${String(curve.key)} lists budgets out of order`);
      if (point.truePositives > point.comments || point.coreTruePositives > point.truePositives)
        throw new Error(
          `curve ${String(curve.key)} budget ${String(point.budget)} claims more true positives than it has rows`,
        );
      if (point.f1 !== rate((2 * point.truePositives) / (point.comments + point.goldens)))
        throw new Error(
          `curve ${String(curve.key)} budget ${String(point.budget)} F1 is not its own two counts`,
        );
      if (
        point.coreF1 !==
        rate((2 * point.coreTruePositives) / (point.coreComments + point.coreGoldens))
      )
        throw new Error(
          `curve ${String(curve.key)} budget ${String(point.budget)} Core F1 is not its own two counts`,
        );
      if (point.clearsFloors !== (point.f1 >= floors.all && point.coreF1 >= floors.core))
        throw new Error(
          `curve ${String(curve.key)} budget ${String(point.budget)} claims a verdict its own floors deny`,
        );
    }
    clearing[curve.key] = clearingOf(curve.points);
  }
  const discovery = record.discovery;
  if (JSON.stringify(discovery?.clearing) !== JSON.stringify(clearing))
    throw new Error('the record lists clearing budgets its own curves deny');
  const foldedKeys = record.curves.filter((curve) => curve.fold).map((curve) => curve.key);
  if (foldedKeys.length !== 2) throw new Error('the record does not hold two folded curves');
  const dualClearing = record.budgets.filter((budget) =>
    foldedKeys.every((key) => clearing[key].includes(budget)),
  );
  if (JSON.stringify(discovery.dualClearing) !== JSON.stringify(dualClearing))
    throw new Error('the record lists dual-clearing budgets its own curves deny');
  if (discovery.profile !== (dualClearing.length === 1 ? dualClearing[0] : null))
    throw new Error('the record names a profile its own sweep does not single out');
  if (
    discovery.profile !== PROFILE_BUDGET ||
    JSON.stringify(dualClearing) !== JSON.stringify([PROFILE_BUDGET])
  )
    throw new Error(
      `the discovery no longer singles out budget ${String(PROFILE_BUDGET)}: dual-clearing ${JSON.stringify(dualClearing)}`,
    );
  const pinned = [
    ['R-320', 12, 247, 80, 0.381, 0.3852],
    ['R-328', 12, 175, 72, 0.4138, 0.4204],
    ['R-329', 12, 190, 68, 0.3747, 0.3678],
  ];
  for (const [key, budget, comments, truePositives, f1, coreF1] of pinned) {
    const point = record.curves
      .find((curve) => curve.key === key)
      ?.points.find((entry) => entry.budget === budget);
    if (
      point === undefined ||
      point.comments !== comments ||
      point.truePositives !== truePositives ||
      point.f1 !== f1 ||
      point.coreF1 !== coreF1
    )
      throw new Error(`${key} budget ${String(budget)} does not reproduce the published reading`);
  }
  const confirmation = record.confirmation;
  if (confirmation !== null && confirmation !== undefined) {
    const reading = confirmation.reading;
    if (reading?.budget !== PROFILE_BUDGET)
      throw new Error('the confirmation does not read the named profile budget');
    if (reading.f1 !== rate((2 * reading.truePositives) / (reading.comments + reading.goldens)))
      throw new Error('the confirmation F1 is not its own two counts');
    if (
      reading.coreF1 !==
      rate((2 * reading.coreTruePositives) / (reading.coreComments + reading.coreGoldens))
    )
      throw new Error('the confirmation Core F1 is not its own two counts');
    const clears = reading.f1 >= floors.all && reading.coreF1 >= floors.core;
    if (reading.clearsFloors !== clears)
      throw new Error('the confirmation claims a floor verdict its own counts deny');
    if (confirmation.verdict !== (clears ? 'clears-floors' : 'refused'))
      throw new Error('the confirmation verdict is not the one its own reading gives');
    const point = confirmation.curve?.find((entry) => entry.budget === PROFILE_BUDGET);
    if (
      point === undefined ||
      point.comments !== reading.comments ||
      point.truePositives !== reading.truePositives ||
      point.coreTruePositives !== reading.coreTruePositives
    )
      throw new Error('the confirmation reading is not its own curve at the profile budget');
  }
  const foldedAt = (key) =>
    record.curves
      .find((curve) => curve.key === key)
      .points.find((entry) => entry.budget === PROFILE_BUDGET);
  const r328 = foldedAt('R-328');
  const r329 = foldedAt('R-329');
  const verdict =
    confirmation === null || confirmation === undefined
      ? 'discovery only (confirmation pending)'
      : `${confirmation.source.run} ${confirmation.verdict}`;
  return (
    `agent-floor green: 3 pools x ${String(record.budgets.length)} budgets; budget ${String(PROFILE_BUDGET)} is the only ` +
    `dual-clearing budget (R-328 ${r328.f1.toFixed(4)} / ${r328.coreF1.toFixed(4)}, R-329 ${r329.f1.toFixed(4)} / ` +
    `${r329.coreF1.toFixed(4)}); ${verdict}`
  );
}

/** The committed discovery pools plus the fresh confirmation files when they exist. */
export function readAgentFloorInputs({
  root = ROOT,
  corpus = CORPUS_PATH,
  freshMatrix = FRESH_MATRIX_PATH,
  freshMeta = {
    run: FRESH_RUN,
    head: FRESH_HEAD,
    preRegistration: FRESH_PRE_REGISTRATION,
  },
} = {}) {
  const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
  const freshPath = join(root, freshMatrix);
  return {
    unfolded: read(UNFOLDED_MATRIX_PATH),
    folded: read(FOLDED_MATRIX_PATH),
    foldedRepeat: read(FOLDED_REPEAT_MATRIX_PATH),
    fresh: existsSync(freshPath) ? JSON.parse(readFileSync(freshPath, 'utf8')) : null,
    meta: freshMeta,
    categories: goldenCategoriesOf(join(root, corpus)),
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    corpus: CORPUS_PATH,
    freshMatrix: FRESH_MATRIX_PATH,
    freshRun: FRESH_RUN,
    freshHead: FRESH_HEAD,
    freshPreRegistration: FRESH_PRE_REGISTRATION,
    out: '',
    check: '',
    assert: '',
  };
  let at = 0;
  while (at < argv.length) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (flag === '--corpus' && value !== undefined) options.corpus = value;
    else if (flag === '--fresh-matrix' && value !== undefined) options.freshMatrix = value;
    else if (flag === '--fresh-run' && value !== undefined) options.freshRun = value;
    else if (flag === '--fresh-head' && value !== undefined) options.freshHead = value;
    else if (flag === '--fresh-pre-registration' && value !== undefined)
      options.freshPreRegistration = value;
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
      'usage: node scripts/martian-agent-floor.mjs [--corpus <dir>] [--fresh-matrix <json>] ' +
        '[--fresh-run <id>] [--fresh-head <sha>] [--fresh-pre-registration <sha>] ' +
        '[--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertAgentFloor(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const meta = {
    run: options.freshRun,
    head: options.freshHead,
    preRegistration: options.freshPreRegistration,
  };
  const record = agentFloorRecord(
    readAgentFloorInputs({
      corpus: options.corpus,
      freshMatrix: options.freshMatrix,
      freshMeta: meta,
    }),
  );
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-FLOOR ${options.out} written\n`);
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
    process.stdout.write(`${assertAgentFloor(JSON.parse(rendered))}\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertAgentFloor(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-FLOOR ${record.discovery.statement}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
