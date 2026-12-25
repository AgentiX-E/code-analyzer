#!/usr/bin/env node
// @code-analyzer — The paid two-pass arm read from its two fresh draws, under the decision rule fixed before they ran
//
// **The question §403 pre-registered.** §402 priced a second independent reading pass merged per file at $0 from two
// committed draws: the merged union cleared both Martian floors (234 comments / 84 credits -> all 0.4128, Core 0.4082)
// and files both passes named carried a much higher credit rate than files only one pass named. `two-pass-open` is a
// price, not a product change: the rule written before the dispatch is that the paid two-pass arm must clear both
// floors on **both** fresh draws, each draw passing every acceptance check, and any miss closes the device.
//
// **This file applies that rule.** It reads two judged matrices of the two-pass arm (D1 and D2, runs `51758416963`
// and `51758420660`) beside their harness artifacts and field records, re-derives each draw's budget-7 reading on
// all-173 and Core-158 goldens, runs the twelve acceptance checks §403 fixed, and names `two-pass-confirmed` only
// when both draws clear both floors and both pass acceptance. It calls no model. The device is already the product
// option `ReviewAgent.passes`; confirming it is the paid evidence the next promotion reads, refusing it closes the
// device as the discovery repeat did.
//
//     node scripts/martian-two-pass-arm.mjs --out benchmarks/martian-two-pass-arm.json
//     node scripts/martian-two-pass-arm.mjs --check benchmarks/martian-two-pass-arm.json
//     node scripts/martian-two-pass-arm.mjs --assert benchmarks/martian-two-pass-arm.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const ARM_VERSION = 'martian-two-pass-arm-v1';

/** The emission budget the arm ran at, the same budget every folded reading draw was taken at. */
export const BUDGET = 7;

/** The rule's section and the commit the two dispatches ran on (§403). */
export const PRE_REGISTRATION = Object.freeze({
  section: 403,
  commit: '24bbb63d7e014d94249587df6a70de60375c0c70',
});

export const VERDICTS = Object.freeze({
  confirmed: 'two-pass-confirmed',
  refused: 'two-pass-refused',
});

/** The two fresh draws of the same arm, one commit apart and otherwise identical in inputs. */
export const DRAWS = Object.freeze([
  {
    key: 'D1',
    run: '51758416963',
    matrix: 'benchmarks/martian-pool-matrix-agent-two-pass.json',
    harness: 'benchmarks/martian-harness-agent-two-pass.json',
    field: 'benchmarks/martian-field-agent-two-pass.json',
  },
  {
    key: 'D2',
    run: '51758420660',
    matrix: 'benchmarks/martian-pool-matrix-agent-two-pass-repeat.json',
    harness: 'benchmarks/martian-harness-agent-two-pass-repeat.json',
    field: 'benchmarks/martian-field-agent-two-pass-repeat.json',
  },
]);

/** The $0 price §402 read, kept beside the paid arm so the record says what was bought. */
export const PRICE = Object.freeze({
  section: 402,
  merged: { all: 0.4128, core: 0.4082 },
  fiveDrawMean: { all: 0.3946, core: 0.3969 },
});

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The counters a two-pass draw reports, copied in this order so two draws compare line by line. */
export const COUNTER_KEYS = Object.freeze([
  'modelCalls',
  'toolCalls',
  'readChars',
  'draftsFiled',
  'filtered',
  'groundingReads',
  'checkoutFailures',
  'noRepository',
  'foldedSites',
  'foldedConcerns',
  'foldedRemoved',
  'discoveryCalls',
  'discoveryFiled',
  'discoveryCapped',
  'passes',
  'passDrafts',
]);

function readCounters(harness, key) {
  const counters = harness?.agentArm?.counters;
  if (counters === undefined || counters === null)
    throw new Error(
      `${key} holds no agent counters: a two-pass draw without its ledger is not this arm`,
    );
  const out = {};
  for (const name of COUNTER_KEYS) {
    if (counters[name] === undefined) continue;
    out[name] = counters[name];
  }
  return out;
}

/**
 * **The acceptance checks §403 fixed before the dispatches.** Every check is a name, what was required and what the
 * artifact held; `ok` is the conjunction, so a record can be read without trusting a single boolean.
 */
export function acceptanceOf({ harness, field, key = 'draw' }) {
  const configuration = harness?.configuration;
  const options = harness?.agentArm?.options;
  const counters = harness?.agentArm?.counters;
  if (configuration === undefined || options === undefined || counters === undefined)
    throw new Error(`${key} harness artifact is not a reading-agent arm`);
  if (field?.judge === undefined) throw new Error(`${key} field record holds no judge`);
  const check = (name, ok, expected, actual) => ({ name, ok: Boolean(ok), expected, actual });
  const checks = [
    check('prsScored', harness.prsScored === 50, '50', harness.prsScored ?? null),
    check(
      'checkoutFailures',
      counters.checkoutFailures === 0,
      '0',
      counters.checkoutFailures ?? null,
    ),
    check('noRepository', counters.noRepository === 0, '0', counters.noRepository ?? null),
    check('agent', configuration.agent === 'on', 'on', configuration.agent ?? null),
    check('agentFold', configuration.agentFold === 'file', 'file', configuration.agentFold ?? null),
    check('agentRounds', configuration.agentRounds === 4, '4', configuration.agentRounds ?? null),
    check(
      'agentDiscovery',
      configuration.agentDiscovery === 2,
      '2',
      configuration.agentDiscovery ?? null,
    ),
    check('agentPasses', configuration.agentPasses === 2, '2', configuration.agentPasses ?? null),
    check(
      'emissionBudget',
      configuration.emissionBudget === BUDGET,
      String(BUDGET),
      configuration.emissionBudget ?? null,
    ),
    check('optionsPasses', options.passes === 2, '2', options.passes ?? null),
    check(
      'discoveryCalls',
      Number(counters.discoveryCalls) >= 50,
      '>= 50',
      counters.discoveryCalls ?? null,
    ),
    check('judgeUnanswered', field.judge.unanswered === 0, '0', field.judge.unanswered ?? null),
  ];
  return { ok: checks.every((entry) => entry.ok), checks };
}

/** One draw's field row for our arm, when the field record carries it. */
function ourFieldRow(field) {
  const row = (field?.rows ?? []).find((entry) => entry?.isOurs === true);
  return row === undefined
    ? null
    : { precision: row.precision, recall: row.recall, f1: row.f1, candidates: row.candidates };
}

/** One draw read: the budget-7 reading on both profiles, acceptance and counters. */
export function drawOf({ entry, matrix, harness, field, categories }) {
  if (matrix === undefined) throw new Error(`the input holds no matrix for ${entry.key}`);
  if (harness === undefined)
    throw new Error(`the input holds no harness artifact for ${entry.key}`);
  if (field === undefined) throw new Error(`the input holds no field record for ${entry.key}`);
  const reading = readingAt({ matrix, categories, budget: BUDGET });
  const row = ourFieldRow(field);
  return {
    key: entry.key,
    run: entry.run,
    matrix: entry.matrix,
    harness: entry.harness,
    field: entry.field,
    reading,
    fieldReading: row,
    fieldMatchesReading: row !== null && row.f1 === reading.f1,
    acceptance: acceptanceOf({ harness, field, key: entry.key }),
    counters: readCounters(harness, entry.key),
  };
}

/** The pair's mean of the two draws' readings, at one decimal place of the four the board reports. */
function pairOf(draws) {
  const n = draws.length;
  if (n === 0) throw new Error('the record holds no draws');
  const mean = (pick) => rate(draws.reduce((sum, draw) => sum + pick(draw.reading), 0) / n);
  return {
    draws: n,
    mean: {
      comments: mean((r) => r.comments),
      truePositives: mean((r) => r.truePositives),
      f1: mean((r) => r.f1),
      coreF1: mean((r) => r.coreF1),
    },
    clearing: {
      all: draws.filter((draw) => draw.reading.f1 >= FLOORS.all).map((draw) => draw.key),
      core: draws.filter((draw) => draw.reading.coreF1 >= FLOORS.core).map((draw) => draw.key),
    },
    allClear: draws.every((draw) => draw.reading.clearsFloors),
    allAccepted: draws.every((draw) => draw.acceptance.ok),
  };
}

/** **The §403 rule**: confirmed only when both fresh draws clear both floors and both pass acceptance. */
export function decisionOf(draws) {
  if (draws.length !== DRAWS.length)
    throw new Error(
      `the rule needs ${String(DRAWS.length)} fresh draws, received ${String(draws.length)}`,
    );
  const pair = pairOf(draws);
  return pair.allClear && pair.allAccepted ? VERDICTS.confirmed : VERDICTS.refused;
}

/** The whole record, derived from the matrices, harness artifacts, field records and the corpus. */
export function twoPassArmRecord({ inputs, categories }) {
  const draws = DRAWS.map((entry) =>
    drawOf({
      entry,
      matrix: inputs?.[entry.key]?.matrix,
      harness: inputs?.[entry.key]?.harness,
      field: inputs?.[entry.key]?.field,
      categories,
    }),
  );
  const decision = decisionOf(draws);
  return {
    version: ARM_VERSION,
    measuredAt: '2026-12-25',
    section: 404,
    budget: BUDGET,
    floors: { all: FLOORS.all, core: FLOORS.core },
    preRegistration: { ...PRE_REGISTRATION },
    rule: 'two-pass-confirmed when both fresh two-pass draws clear both Martian floors (all-173 F1 >= 0.3858, Core-158 F1 >= 0.3735) and pass every acceptance check of §403; two-pass-refused otherwise. Any miss closes the device as a default candidate; no default, floor or target moves in this round.',
    price: { ...PRICE, merged: { ...PRICE.merged }, fiveDrawMean: { ...PRICE.fiveDrawMean } },
    draws,
    pair: pairOf(draws),
    decision,
    next:
      decision === VERDICTS.confirmed
        ? {
            verdict: 'the paid two-pass arm reproduces the $0 price on both fresh draws',
            change:
              'the two-pass device is the paid evidence for a shipped candidate; promoting passes: 2 (with fold and discovery settled in the same promotion) is the next $0 round',
          }
        : {
            verdict: 'the paid two-pass arm does not reproduce the $0 price on both fresh draws',
            change:
              'the device closes as a default candidate for this cap; no default, floor or target moves',
          },
  };
}

/** **Every arithmetic claim in the record re-derived from its own counts**, with the pins checked against the draws. */
export function assertTwoPassArm(record) {
  if (record?.version !== ARM_VERSION)
    throw new Error(`not a ${ARM_VERSION} record: ${String(record?.version)}`);
  if (record.budget !== BUDGET) throw new Error('the emission budget moved');
  if (record.floors?.all !== FLOORS.all || record.floors?.core !== FLOORS.core)
    throw new Error('the floors moved');
  if (record.preRegistration?.section !== PRE_REGISTRATION.section)
    throw new Error('the pre-registration section moved');
  if (record.preRegistration?.commit !== PRE_REGISTRATION.commit)
    throw new Error('the pre-registration commit moved');
  const seen = new Set();
  for (const draw of record.draws ?? []) {
    const entry = DRAWS.find((candidate) => candidate.key === draw.key);
    if (entry === undefined) throw new Error(`unknown draw ${String(draw.key)}`);
    if (seen.has(draw.key)) throw new Error(`duplicate draw ${String(draw.key)}`);
    seen.add(draw.key);
    if (
      draw.run !== entry.run ||
      draw.matrix !== entry.matrix ||
      draw.harness !== entry.harness ||
      draw.field !== entry.field
    )
      throw new Error(`${draw.key} pins moved`);
    const r = draw.reading;
    if (r.comments <= 0 || r.truePositives > r.comments)
      throw new Error(`${draw.key} counts are not a reading`);
    if (r.f1 !== rate((2 * r.truePositives) / (r.comments + r.goldens)))
      throw new Error(`${draw.key} f1 does not rebuild`);
    if (r.precision !== rate(r.truePositives / r.comments))
      throw new Error(`${draw.key} precision does not rebuild`);
    if (r.recall !== rate(r.truePositives / r.goldens))
      throw new Error(`${draw.key} recall does not rebuild`);
    if (r.coreF1 !== rate((2 * r.coreTruePositives) / (r.comments + r.coreGoldens)))
      throw new Error(`${draw.key} core f1 does not rebuild`);
    if (r.clearsFloors !== (r.f1 >= FLOORS.all && r.coreF1 >= FLOORS.core))
      throw new Error(`${draw.key} floor claim moved`);
    const checks = draw.acceptance?.checks;
    if (!Array.isArray(checks) || checks.length === 0)
      throw new Error(`${draw.key} holds no acceptance checks`);
    if (draw.acceptance.ok !== checks.every((entry) => entry.ok === true))
      throw new Error(`${draw.key} acceptance is not the conjunction of its checks`);
  }
  if (seen.size !== DRAWS.length) throw new Error(`expected ${String(DRAWS.length)} draws`);
  const pair = pairOf(record.draws);
  if (JSON.stringify(pair) !== JSON.stringify(record.pair))
    throw new Error('the pair block does not rebuild from the draws');
  if (record.decision !== decisionOf(record.draws))
    throw new Error('the decision does not follow the §403 rule');
  if (record.next?.verdict === undefined || record.next?.change === undefined)
    throw new Error('the record names no next step');
  const readings = record.draws
    .map(
      (draw) =>
        `${draw.key} ${String(draw.reading.f1.toFixed(4))} / ${String(draw.reading.coreF1.toFixed(4))}`,
    )
    .join(', ');
  return `two-pass arm green: ${readings} -> ${record.decision}`;
}

/** The committed inputs, read once. `paths` overrides a draw's paths for tests. */
export function readTwoPassArmInputs({ corpus = CORPUS_PATH, paths = null } = {}) {
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  const categories = goldenCategoriesOf(local(corpus));
  const inputs = {};
  for (const entry of DRAWS) {
    const pick = (name) => paths?.[entry.key]?.[name] ?? entry[name];
    inputs[entry.key] = {
      matrix: JSON.parse(readFileSync(local(pick('matrix')), 'utf8')),
      harness: JSON.parse(readFileSync(local(pick('harness')), 'utf8')),
      field: JSON.parse(readFileSync(local(pick('field')), 'utf8')),
    };
  }
  return { categories, inputs };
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
      'usage: node scripts/martian-two-pass-arm.mjs [--corpus <dir>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertTwoPassArm(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = twoPassArmRecord(readTwoPassArmInputs({ corpus: options.corpus }));
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-TWO-PASS-ARM ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed draws\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-TWO-PASS-ARM ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertTwoPassArm(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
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
