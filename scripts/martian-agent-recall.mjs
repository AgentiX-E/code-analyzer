#!/usr/bin/env node
// @code-analyzer — The wider per-group reading budget (six rounds) for the folded reading agent at emission budget 7,
// read at $0 against the incumbent's own three-draw mean
//
// **The question §389 pre-registered.** §388 read the folded reading agent's three committed draws as one sample: at
// emission budget 7 two of three clear both Martian floors, the mean is 0.3966 all-173 / 0.4007 Core-158 with a
// draw-to-draw sd of 0.0250 / 0.0281, and a single fresh run clears with 95 % probability only after +0.0304 all of true
// lift. §389 registered one generation-side device: the per-group round budget, which bound on every pull request of
// the §386 run (every PR spent all four rounds in its first group; the last round cannot read), raised from four to
// six so the agent reads five rounds before filing. This script reads the fresh matrix and its harness and field
// records, recomputes the reading and the incumbent means from the committed matrices and corpus, and applies the
// pre-registered table. No model is called.
//
//     node scripts/martian-agent-recall.mjs --out benchmarks/martian-agent-recall.json
//     node scripts/martian-agent-recall.mjs --check benchmarks/martian-agent-recall.json
//     node scripts/martian-agent-recall.mjs --assert benchmarks/martian-agent-recall.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The three committed folded draws the incumbent mean is read from (§388). */
export const INCUMBENT_DRAWS = Object.freeze([
  { draw: 'R-328', run: '51382718230', matrix: 'benchmarks/martian-pool-matrix-agent-fold.json' },
  {
    draw: 'R-329',
    run: '51460296319',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-r3.json',
  },
  {
    draw: 'R-336',
    run: '51567938800',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7.json',
  },
]);

/** The §388 incumbent means at budget 7, pinned so a different sample cannot pass as the same bar. */
export const INCUMBENT_PIN = Object.freeze({ all: 0.3966, core: 0.4007 });

/** The six-round fresh run §389 dispatches. */
export const RECALL_RUN = '51589771126';
export const RECALL_MATRIX_PATH = 'benchmarks/martian-pool-matrix-agent-fold-b7-r6.json';
export const RECALL_HARNESS_PATH = 'benchmarks/martian-harness-agent-fold-b7-r6.json';
export const RECALL_FIELD_PATH = 'benchmarks/martian-field-agent-fold-b7-r6.json';

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';
export const READING_VERSION = 'martian-agent-recall-v1';
export const PROFILE_BUDGET = 7;
export const PROFILE_ROUNDS = 6;

/** The fresh run's reading, pinned by `assertAgentRecall` once the matrix is committed. */
export const RUN_PIN = Object.freeze({
  comments: 165,
  truePositives: 62,
  f1: 0.3669,
  coreF1: 0.3653,
  verdict: 'refused',
});

const RULES = {
  'above-the-band':
    'the wider reading budget beats the incumbent’s own mean on both denominators: a single draw carries ±0.025 all / ±0.028 Core, so adoption requires a second pre-registered fresh draw of the same arm',
  'floor-clearing':
    'a floor-clearing draw inside the incumbent’s band: recorded, no promotion, no default moves',
  refused:
    'the device does not clear the floors: no default moves and the budget-7 folded profile closes',
};

const rate = (value) => Math.round(value * 10_000) / 10_000;

function emittedRows(matrix, url, budget) {
  const rows = matrix?.prs?.[url]?.tools?.['agentix-e']?.rows;
  if (!Array.isArray(rows)) throw new Error(`the matrix has no agentix-e rows for ${url}`);
  return budget === null ? rows.filter((row) => row?.emitted !== false) : rows.slice(0, budget);
}

/** Whether the emitted rows of every pull request are exactly its arrival-ordered budget-7 prefix. */
export function emittedAgreesWithSlice(matrix, budget) {
  for (const url of Object.keys(matrix?.prs ?? {})) {
    const rows = matrix.prs[url].tools['agentix-e']?.rows;
    if (!Array.isArray(rows)) return false;
    const emitted = emittedRows(matrix, url, null);
    const slice = emittedRows(matrix, url, budget);
    if (emitted.length !== slice.length) return false;
    if (!emitted.every((row, at) => row === slice[at])) return false;
  }
  return true;
}

/** The incumbent three-draw mean at budget 7, recomputed from the committed matrices and corpus. */
export function incumbentOf({ matrices, categories, budget = PROFILE_BUDGET }) {
  const draws = INCUMBENT_DRAWS.map((entry) => {
    const matrix = matrices[entry.draw];
    if (matrix === undefined) throw new Error(`no matrix was supplied for ${entry.draw}`);
    const reading = readingAt({ matrix, categories, budget });
    return {
      draw: entry.draw,
      run: entry.run,
      comments: reading.comments,
      truePositives: reading.truePositives,
      f1: reading.f1,
      coreF1: reading.coreF1,
      clearsFloors: reading.clearsFloors,
    };
  });
  const meanAll = draws.reduce((sum, draw) => sum + draw.f1, 0) / draws.length;
  const meanCore = draws.reduce((sum, draw) => sum + draw.coreF1, 0) / draws.length;
  return { draws, mean: { all: rate(meanAll), core: rate(meanCore) } };
}

/**
 * **The §389 reading.** The fresh matrix is read on its emitted budget-7 slice (which must be the arrival-ordered
 * prefix), the incumbent means are recomputed, and the pre-registered table decides the verdict:
 * `above-the-band` when both denominators strictly beat the incumbent means, `floor-clearing` when both floors clear
 * inside the band, `refused` when either floor is missed.
 */
export function agentRecallRecord({ fresh, matrices, categories, meta, harness, field }) {
  if (!emittedAgreesWithSlice(fresh, PROFILE_BUDGET))
    throw new Error('the fresh run’s emitted rows are not its arrival-ordered budget-7 prefix');
  const incumbent = incumbentOf({ matrices, categories });
  const reading = readingAt({ matrix: fresh, categories, budget: PROFILE_BUDGET });
  const verdict =
    reading.f1 > incumbent.mean.all && reading.coreF1 > incumbent.mean.core
      ? 'above-the-band'
      : reading.clearsFloors
        ? 'floor-clearing'
        : 'refused';
  const agent =
    harness === null || harness === undefined
      ? null
      : {
          call: String(harness?.configuration?.agent ?? 'off'),
          fold: String(harness?.configuration?.agentFold ?? 'off'),
          rounds: Number(harness?.configuration?.agentRounds ?? 0),
          emissionBudget: Number(harness?.configuration?.emissionBudget ?? 0),
          prsScored: Number(harness?.prsScored ?? 0),
          prsWithoutDiff: Number(harness?.prsWithoutDiff ?? 0),
          counters: {
            draftsFiled: Number(harness?.agentArm?.counters?.draftsFiled ?? 0),
            foldedSites: Number(harness?.agentArm?.counters?.foldedSites ?? 0),
            foldedConcerns: Number(harness?.agentArm?.counters?.foldedConcerns ?? 0),
            foldedRemoved: Number(harness?.agentArm?.counters?.foldedRemoved ?? 0),
            toolCalls: Number(harness?.agentArm?.counters?.toolCalls ?? 0),
            modelCalls: Number(harness?.agentArm?.counters?.modelCalls ?? 0),
          },
          costUsd: Number(harness?.generationSpend?.costUsd ?? 0),
          judgeUnanswered: Number(field?.judge?.unanswered ?? 0),
        };
  return {
    version: READING_VERSION,
    comment: [
      '**Whether a wider per-group reading budget moves the folded reading agent’s recall at budget 7, decided by the',
      'rule §389 pre-registered before dispatch.** The fresh six-round run’s emitted budget-7 slice is read beside the',
      'incumbent’s three-draw mean at the same budget (0.3966 all-173 / 0.4007 Core-158 from §388); the verdict is',
      'above-the-band when both denominators beat the mean, floor-clearing when the floors clear inside the band, and',
      'refused otherwise. No model is called.',
    ],
    source: {
      runs: {
        ...Object.fromEntries(INCUMBENT_DRAWS.map((entry) => [entry.draw, entry.run])),
        'R-337': String(meta?.run ?? RECALL_RUN),
      },
      matrices: {
        ...Object.fromEntries(INCUMBENT_DRAWS.map((entry) => [entry.draw, entry.matrix])),
        'R-337': String(meta?.matrix ?? RECALL_MATRIX_PATH),
      },
      harness: String(meta?.harness ?? RECALL_HARNESS_PATH),
      field: String(meta?.field ?? RECALL_FIELD_PATH),
      corpus: CORPUS_PATH,
      pullRequests: Object.keys(fresh?.prs ?? {}).length,
    },
    floors: { ...FLOORS },
    budget: PROFILE_BUDGET,
    rounds: PROFILE_ROUNDS,
    incumbent,
    reading: { ...reading, budget: PROFILE_BUDGET, emittedAgreesWithSlice: true },
    verdict,
    rule: { name: verdict, text: RULES[verdict] },
    agent,
    statement:
      `six rounds per group read all-173 ${reading.f1.toFixed(4)} / Core-158 ${reading.coreF1.toFixed(4)} against the ` +
      `incumbent mean ${incumbent.mean.all.toFixed(4)} / ${incumbent.mean.core.toFixed(4)} ` +
      `(floors ${FLOORS.all} / ${FLOORS.core}): ${verdict}`,
  };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const close = (actual, expected, tolerance = 0.00011) =>
  typeof actual === 'number' && Math.abs(actual - expected) <= tolerance;

/**
 * **Hold the committed record to its own arithmetic, the incumbent mean and the §389 rule.** Every derived number is
 * recomputed from the record's own readings; tampered readings, means, verdicts and pins are refused.
 */
export function assertAgentRecall(record) {
  check(
    record?.version === READING_VERSION,
    `version is ${String(record?.version)}, not ${READING_VERSION}`,
  );
  check(record.budget === PROFILE_BUDGET, `budget is ${String(record.budget)}`);
  check(record.rounds === PROFILE_ROUNDS, `rounds is ${String(record.rounds)}`);
  check(record.floors?.all === FLOORS.all && record.floors?.core === FLOORS.core, 'floors differ');
  const draws = record.incumbent?.draws;
  check(Array.isArray(draws) && draws.length === INCUMBENT_DRAWS.length, 'incumbent draws differ');
  for (const expected of INCUMBENT_DRAWS) {
    const row = draws.find((entry) => entry.draw === expected.draw);
    check(row !== undefined, `incumbent has no draw ${expected.draw}`);
    check(row.run === expected.run, `incumbent ${expected.draw} run differs`);
    check(
      close(row.f1, (2 * row.truePositives) / (row.comments + 173)),
      `${expected.draw} f1 does not recompute`,
    );
  }
  const meanAll = draws.reduce((sum, draw) => sum + draw.f1, 0) / draws.length;
  const meanCore = draws.reduce((sum, draw) => sum + draw.coreF1, 0) / draws.length;
  check(
    close(record.incumbent.mean.all, meanAll, 0.00005),
    'incumbent mean all does not recompute',
  );
  check(
    close(record.incumbent.mean.core, meanCore, 0.00005),
    'incumbent mean core does not recompute',
  );
  check(
    close(record.incumbent.mean.all, INCUMBENT_PIN.all, 0.00005) &&
      close(record.incumbent.mean.core, INCUMBENT_PIN.core, 0.00005),
    'incumbent mean differs from the §388 pin',
  );
  const reading = record.reading;
  check(reading !== undefined, 'reading is missing');
  check(reading.budget === PROFILE_BUDGET, 'reading names another budget');
  check(
    reading.emittedAgreesWithSlice === true,
    'the reading does not agree with its own budget slice',
  );
  check(reading.goldens === 173 && reading.coreGoldens === 158, 'goldens differ');
  check(
    close(reading.f1, (2 * reading.truePositives) / (reading.comments + reading.goldens)),
    'reading f1 does not recompute',
  );
  check(
    close(
      reading.coreF1,
      (2 * reading.coreTruePositives) / (reading.comments + reading.coreGoldens),
    ),
    'reading coreF1 does not recompute',
  );
  check(
    close(reading.precision, reading.truePositives / reading.comments),
    'reading precision does not recompute',
  );
  const clearsFloors = reading.f1 >= FLOORS.all && reading.coreF1 >= FLOORS.core;
  check(reading.clearsFloors === clearsFloors, 'reading clearsFloors differs from its own floors');
  const verdict =
    reading.f1 > record.incumbent.mean.all && reading.coreF1 > record.incumbent.mean.core
      ? 'above-the-band'
      : clearsFloors
        ? 'floor-clearing'
        : 'refused';
  check(
    record.verdict === verdict,
    `verdict is ${String(record.verdict)}, its own numbers give ${verdict}`,
  );
  check(record.rule?.name === verdict, 'rule name differs from the verdict');
  check(record.rule?.text === RULES[verdict], 'rule text is not the one its name gives');
  if (RUN_PIN.comments > 0) {
    check(
      reading.comments === RUN_PIN.comments &&
        reading.truePositives === RUN_PIN.truePositives &&
        reading.f1 === RUN_PIN.f1 &&
        reading.coreF1 === RUN_PIN.coreF1,
      'the reading differs from the committed run pin',
    );
    check(record.verdict === RUN_PIN.verdict, 'the verdict differs from the committed run pin');
  }
  return (
    `agent-recall green: ${record.rounds} rounds read ${String(reading.comments)} comments, all-173 ` +
    `${reading.f1.toFixed(4)} / Core-158 ${reading.coreF1.toFixed(4)} against the incumbent mean ` +
    `${record.incumbent.mean.all.toFixed(4)} / ${record.incumbent.mean.core.toFixed(4)}: ${record.verdict}`
  );
}

/** The committed matrices, corpus and (when present) the fresh run's harness and field records. */
export function readRecallInputs({
  root = ROOT,
  corpus = CORPUS_PATH,
  freshMatrix = RECALL_MATRIX_PATH,
  harnessPath = RECALL_HARNESS_PATH,
  fieldPath = RECALL_FIELD_PATH,
  meta = {
    run: RECALL_RUN,
    matrix: RECALL_MATRIX_PATH,
    harness: RECALL_HARNESS_PATH,
    field: RECALL_FIELD_PATH,
  },
} = {}) {
  const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
  return {
    matrices: Object.fromEntries(INCUMBENT_DRAWS.map((entry) => [entry.draw, read(entry.matrix)])),
    fresh: read(freshMatrix),
    harness: read(harnessPath),
    field: read(fieldPath),
    categories: goldenCategoriesOf(join(root, corpus)),
    meta,
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    corpus: CORPUS_PATH,
    freshMatrix: RECALL_MATRIX_PATH,
    harness: RECALL_HARNESS_PATH,
    field: RECALL_FIELD_PATH,
    run: RECALL_RUN,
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
    else if (flag === '--harness' && value !== undefined) options.harness = value;
    else if (flag === '--field' && value !== undefined) options.field = value;
    else if (flag === '--run' && value !== undefined) options.run = value;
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
      'usage: node scripts/martian-agent-recall.mjs [--corpus <dir>] [--fresh-matrix <json>] [--harness <json>] ' +
        '[--field <json>] [--run <id>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertAgentRecall(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = agentRecallRecord(
    readRecallInputs({
      corpus: options.corpus,
      freshMatrix: options.freshMatrix,
      harnessPath: options.harness,
      fieldPath: options.field,
      meta: {
        run: options.run,
        matrix: options.freshMatrix,
        harness: options.harness,
        field: options.field,
      },
    }),
  );
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-RECALL ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed inputs\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-AGENT-RECALL ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertAgentRecall(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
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
