#!/usr/bin/env node
// @code-analyzer — A second volume-matched shipped control arm at budget 5 on the Martian Code Review Bench, read at $0
//
// **The question §387 pre-registered.** R-335's shipped@5 control (run `51558075566`, 243 comments) read all-173 F1
// 0.3558 / Core-158 0.3491 against the corroborated refill arm's 0.3780 / 0.3772 — `D_all = 0.0222`, `D_core = 0.0281`
// at the promotion rule's 0.0281 resolution: exactly one denominator cleared, which was inconclusive. §387 dispatched
// one identical repeat (same 50 PRs, engine, judge, prompt and budget) and fixed the rule over the **unweighted mean
// of the two control draws**. This script recomputes both controls and the gate arm from their committed matrices and
// the committed golden corpus, pins control 1 to its §385 reading, applies the rule and records the draw-to-draw
// spread and the pooled-count reading as secondary numbers. No model is called.
//
//     node scripts/martian-budget-control-repeat.mjs --out benchmarks/martian-budget-control-repeat.json
//     node scripts/martian-budget-control-repeat.mjs --check benchmarks/martian-budget-control-repeat.json
//     node scripts/martian-budget-control-repeat.mjs --assert benchmarks/martian-budget-control-repeat.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, RESOLUTION, readingOf } from './martian-budget-control.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The corroborated refill confirmation of R-314 (gate before budget, 245 comments). */
export const GATE_MATRIX_PATH = 'benchmarks/martian-pool-matrix-corroborated-refill.json';
export const GATE_RUN = '51008354459';

/** The first volume-matched shipped control arm of R-335 (shipped emission, budget 5, 243 comments). */
export const CONTROL1_MATRIX_PATH = 'benchmarks/martian-judge-matrix-shipped-at-five.json';
export const CONTROL1_RUN = '51558075566';

/** The identical repeat §387 dispatches (shipped emission, budget 5). */
export const CONTROL2_MATRIX_PATH = 'benchmarks/martian-judge-matrix-shipped-at-five-r2.json';
export const CONTROL2_RUN = '51588128433';

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';
export const READING_VERSION = 'martian-budget-control-repeat-v1';

/** Control 1's §385 reading, pinned so a different input cannot pass as the same control. */
export const CONTROL1_PIN = Object.freeze({
  comments: 243,
  truePositives: 74,
  f1: 0.3558,
  coreF1: 0.3491,
});

const RULES = {
  selection:
    'the gate selects better comments at matched volume: corroborated refill leads the two-control mean by at least the 0.0281 resolution on both all-173 and Core-158',
  volume:
    'volume alone accounts for the gain: the gap between corroborated refill and the two-control mean is below the 0.0281 resolution on both denominators',
  'gate-harms':
    'the corroborated gate harms at matched volume: the two-control mean leads corroborated refill by at least the 0.0281 resolution on both denominators',
  inconclusive:
    'inconclusive at this resolution: exactly one denominator clears 0.0281 against the two-control mean',
};

const rate = (value) => Math.round(value * 10_000) / 10_000;

function ruleOf(delta, resolution) {
  const { all, core } = delta;
  if (all >= resolution && core >= resolution) return 'selection';
  if (all <= -resolution && core <= -resolution) return 'gate-harms';
  if (Math.abs(all) < resolution && Math.abs(core) < resolution) return 'volume';
  return 'inconclusive';
}

/** The pooled-count reading of two controls (secondary, does not decide): counts summed across both draws. */
function pooledOf(control1, control2) {
  const comments = control1.comments + control2.comments;
  const goldens = control1.goldens + control2.goldens;
  const truePositives = control1.truePositives + control2.truePositives;
  const coreGoldens = control1.coreGoldens + control2.coreGoldens;
  const coreTruePositives = control1.coreTruePositives + control2.coreTruePositives;
  return {
    comments,
    truePositives,
    goldens,
    f1: rate(comments + goldens === 0 ? 0 : (2 * truePositives) / (comments + goldens)),
    coreTruePositives,
    coreGoldens,
    coreF1: rate(
      comments + coreGoldens === 0 ? 0 : (2 * coreTruePositives) / (comments + coreGoldens),
    ),
  };
}

/**
 * **The §387 reading.** `gate` is the corroborated refill matrix, `control1` the R-335 control and `control2` the
 * repeat; every count and rate is recomputed from the committed corpus and matching.
 */
export function repeatReading({ gate, control1, control2, categories, source }) {
  const gateRow = readingOf(gate, categories);
  const first = readingOf(control1, categories);
  const second = readingOf(control2, categories);
  if (
    first.comments !== CONTROL1_PIN.comments ||
    first.truePositives !== CONTROL1_PIN.truePositives ||
    first.f1 !== CONTROL1_PIN.f1 ||
    first.coreF1 !== CONTROL1_PIN.coreF1
  )
    throw new Error(
      `control 1 reads ${first.comments} comments / ${String(first.truePositives)} TP / ${first.f1.toFixed(4)} / ` +
        `${first.coreF1.toFixed(4)}, which does not reproduce its §385 pin`,
    );
  const mean = {
    all: rate((first.f1 + second.f1) / 2),
    core: rate((first.coreF1 + second.coreF1) / 2),
  };
  const delta = {
    all: rate(gateRow.f1 - mean.all),
    core: rate(gateRow.coreF1 - mean.core),
  };
  const name = ruleOf(delta, RESOLUTION);
  const pooled = pooledOf(first, second);
  const spread = {
    all: rate(Math.abs(first.f1 - second.f1)),
    core: rate(Math.abs(first.coreF1 - second.coreF1)),
  };
  return {
    version: READING_VERSION,
    comment: [
      '**Whether the corroborated profile’s matched-volume residual survives a second identical control draw, decided by',
      'the rule §387 pre-registered before dispatch.** Inputs: the corroborated refill matrix (245 comments), two',
      'shipped@5 control matrices on the same 50 PRs, engine, judge and prompt, and the committed golden corpus. The',
      'decisive statistic is the unweighted mean of the two pre-registered draws; the pooled-count reading is recorded',
      'as a secondary number and does not decide. No model is called.',
    ],
    source: {
      gateMatrix: GATE_MATRIX_PATH,
      gateRun: String(source?.gateRun ?? GATE_RUN),
      control1Matrix: CONTROL1_MATRIX_PATH,
      control1Run: String(source?.control1Run ?? CONTROL1_RUN),
      control2Matrix: CONTROL2_MATRIX_PATH,
      control2Run: String(source?.control2Run ?? CONTROL2_RUN),
      corpus: CORPUS_PATH,
      pullRequests: Object.keys(gate?.prs ?? {}).length,
    },
    resolution: RESOLUTION,
    floors: { ...FLOORS },
    gate: {
      ...gateRow,
      clearsBothFloors: gateRow.f1 >= FLOORS.all && gateRow.coreF1 >= FLOORS.core,
    },
    controls: [
      { run: String(source?.control1Run ?? CONTROL1_RUN), ...first },
      { run: String(source?.control2Run ?? CONTROL2_RUN), ...second },
    ],
    mean,
    delta,
    spread,
    rule: { name, text: RULES[name] },
    secondary: {
      pooled,
      delta: {
        all: rate(gateRow.f1 - pooled.f1),
        core: rate(gateRow.coreF1 - pooled.coreF1),
      },
    },
    verdict:
      `corroborated refill ${gateRow.f1.toFixed(4)} / ${gateRow.coreF1.toFixed(4)} against the two-control mean ` +
      `${mean.all.toFixed(4)} / ${mean.core.toFixed(4)} (controls ${first.f1.toFixed(4)} and ${second.f1.toFixed(4)} ` +
      `all-173); delta ${delta.all.toFixed(4)} / ${delta.core.toFixed(4)}; rule ${name}`,
  };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const close = (actual, expected, tolerance = 0.00011) =>
  typeof actual === 'number' && Math.abs(actual - expected) <= tolerance;

/**
 * **Hold the committed record to its own arithmetic, the control-1 pin and the §387 rule.** Every derived number is
 * recomputed from the record's own readings; a tampered reading, mean, delta, spread, pooled number or verdict is
 * refused.
 */
export function assertRepeat(record) {
  check(
    record?.version === READING_VERSION,
    `version is ${String(record?.version)}, not ${READING_VERSION}`,
  );
  check(record.resolution === RESOLUTION, 'resolution differs from the promotion rule');
  check(record.floors?.all === FLOORS.all && record.floors?.core === FLOORS.core, 'floors differ');
  const rowsOf = (row, name) => {
    check(row !== undefined, `${name} is missing`);
    check(row.goldens === 173, `${name} goldens differ`);
    check(
      close(row.f1, (2 * row.truePositives) / (row.comments + row.goldens)),
      `${name} f1 does not recompute`,
    );
    check(
      close(row.coreF1, (2 * row.coreTruePositives) / (row.comments + row.coreGoldens)),
      `${name} coreF1 does not recompute`,
    );
    check(
      close(row.precision, row.truePositives / row.comments),
      `${name} precision does not recompute`,
    );
  };
  rowsOf(record.gate, 'gate');
  check(
    Array.isArray(record.controls) && record.controls.length === 2,
    'two controls are required',
  );
  rowsOf(record.controls[0], 'control 1');
  rowsOf(record.controls[1], 'control 2');
  const first = record.controls[0];
  check(
    first.comments === CONTROL1_PIN.comments &&
      first.truePositives === CONTROL1_PIN.truePositives &&
      first.f1 === CONTROL1_PIN.f1 &&
      first.coreF1 === CONTROL1_PIN.coreF1,
    'control 1 does not reproduce the §385 pin',
  );
  const second = record.controls[1];
  const meanAll = (first.f1 + second.f1) / 2;
  const meanCore = (first.coreF1 + second.coreF1) / 2;
  check(
    close(record.mean?.all, meanAll, 0.00005),
    'mean all does not recompute from the two draws',
  );
  check(
    close(record.mean?.core, meanCore, 0.00005),
    'mean core does not recompute from the two draws',
  );
  const deltaAll = record.gate.f1 - record.mean.all;
  const deltaCore = record.gate.coreF1 - record.mean.core;
  check(close(record.delta?.all, deltaAll, 0.00005), 'delta all does not recompute');
  check(close(record.delta?.core, deltaCore, 0.00005), 'delta core does not recompute');
  const name = ruleOf(record.delta, record.resolution);
  check(
    record.rule?.name === name,
    `verdict rule is ${String(record.rule?.name)}, its own deltas give ${name}`,
  );
  check(record.rule?.text === RULES[name], 'rule text is not the one its name gives');
  check(
    close(record.spread?.all, Math.abs(first.f1 - second.f1), 0.00005),
    'spread all does not recompute',
  );
  check(
    close(record.spread?.core, Math.abs(first.coreF1 - second.coreF1), 0.00005),
    'spread core does not recompute',
  );
  const pooled = pooledOf(first, second);
  check(close(record.secondary?.pooled?.f1, pooled.f1), 'pooled all does not recompute');
  check(close(record.secondary?.pooled?.coreF1, pooled.coreF1), 'pooled core does not recompute');
  check(
    close(record.secondary?.delta?.all, record.gate.f1 - pooled.f1),
    'pooled delta all does not recompute',
  );
  check(
    close(record.secondary?.delta?.core, record.gate.coreF1 - pooled.coreF1),
    'pooled delta core does not recompute',
  );
  return (
    `budget-control-repeat green: controls ${String(first.f1)} / ${String(second.f1)} (mean ` +
    `${record.mean.all.toFixed(4)} / ${record.mean.core.toFixed(4)}); delta ` +
    `${record.delta.all.toFixed(4)} / ${record.delta.core.toFixed(4)}; rule ${name}`
  );
}

/** The three committed matrices plus the committed golden corpus. */
export function readRepeatInputs({
  root = ROOT,
  corpus = CORPUS_PATH,
  control1 = CONTROL1_MATRIX_PATH,
  control2 = CONTROL2_MATRIX_PATH,
} = {}) {
  const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
  return {
    gate: read(GATE_MATRIX_PATH),
    control1: read(control1),
    control2: read(control2),
    categories: goldenCategoriesOf(join(root, corpus)),
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    corpus: CORPUS_PATH,
    control1: CONTROL1_MATRIX_PATH,
    control2: CONTROL2_MATRIX_PATH,
    control1Run: CONTROL1_RUN,
    control2Run: CONTROL2_RUN,
    out: '',
    check: '',
    assert: '',
  };
  let at = 0;
  while (at < argv.length) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (flag === '--corpus' && value !== undefined) options.corpus = value;
    else if (flag === '--control1' && value !== undefined) options.control1 = value;
    else if (flag === '--control2' && value !== undefined) options.control2 = value;
    else if (flag === '--control1-run' && value !== undefined) options.control1Run = value;
    else if (flag === '--control2-run' && value !== undefined) options.control2Run = value;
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
      'usage: node scripts/martian-budget-control-repeat.mjs [--corpus <dir>] [--control1 <json>] ' +
        '[--control2 <json>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertRepeat(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = repeatReading({
    ...readRepeatInputs({
      corpus: options.corpus,
      control1: options.control1,
      control2: options.control2,
    }),
    source: { control1Run: options.control1Run, control2Run: options.control2Run },
  });
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-BUDGET-CONTROL-REPEAT ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed matrices\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-BUDGET-CONTROL-REPEAT ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertRepeat(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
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
