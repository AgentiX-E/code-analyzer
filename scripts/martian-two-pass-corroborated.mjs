#!/usr/bin/env node
// @code-analyzer — The pre-registered corroboration-first pair read against the rule fixed before it ran
//
// **The question §407 pre-registered.** §406 decomposed the gap between the paid two-pass arm and its $0 price as the
// post-merge cap tax, and priced one challenger from the committed rows: a claim both passes reached (`agreement` two
// or more) is stronger evidence than a claim one pass reached, so ordering corroborated comments first, at the same
// budget and comment count, reads D1 206 / 75 -> 0.3958 / 0.3846 and D2 211 / 75 -> 0.3906 / 0.3902. Both clear both
// floors and the mean margin exceeds the as-run spread. **That re-cut was made on rows whose runs were not asked for
// the order**, so §407 dispatched a fresh pair with the order asked for (`agent_corroborated_first: on`) and wrote its
// decision rule before the runs: both draws clear both floors and pass every acceptance check -> confirmed; either
// draw misses either floor -> refused.
//
// **This file applies that rule.** It reads the two judged matrices of the corroborated-first arm (D1 and D2, runs
// `51820149148` and `51820177390`, re-dispatched after the §408 balance interruption as §409) beside their harness
// artifacts and field records, re-derives each draw's budget-7 reading on all-173 and Core-158 goldens, runs the
// acceptance checks §407 fixed (including the two fields that say the order was asked for), and names
// `two-pass-corroborated-first-confirmed` only when both draws clear both floors and both pass acceptance. It calls
// no model. Secondary, recorded without changing the rule: each draw's agreement distribution, cap tax, arrival-order
// re-cut beside its corroborated-first reading, counters and spend.
//
//     node scripts/martian-two-pass-corroborated.mjs --out benchmarks/martian-two-pass-corroborated.json
//     node scripts/martian-two-pass-corroborated.mjs --check benchmarks/martian-two-pass-corroborated.json
//     node scripts/martian-two-pass-corroborated.mjs --assert benchmarks/martian-two-pass-corroborated.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import { agreementOf, capTaxOf, gradeRows } from './martian-two-pass-gap.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const CORROBORATED_VERSION = 'martian-two-pass-corroborated-v1';

/** The emission budget the pair ran at, the same budget every folded reading draw was taken at. */
export const BUDGET = 7;

/**
 * **The rule's section and the commit the re-dispatched pair ran on.** §407 fixed the rule; §409 re-dispatched the
 * identical pair on master once the account was funded, and that master commit is this one.
 */
export const PRE_REGISTRATION = Object.freeze({
  section: 407,
  reDispatch: 409,
  commit: 'd4c4f529c50d88243e1913ba10b35469b9c17d7a',
});

export const VERDICTS = Object.freeze({
  confirmed: 'two-pass-corroborated-first-confirmed',
  refused: 'two-pass-corroborated-first-refused',
});

/** The two fresh draws of the same arm, identical in inputs and one concurrency queue apart. */
export const DRAWS = Object.freeze([
  {
    key: 'D1',
    run: '51820149148',
    matrix: 'benchmarks/martian-pool-matrix-agent-two-pass-corroborated.json',
    harness: 'benchmarks/martian-harness-agent-two-pass-corroborated.json',
    field: 'benchmarks/martian-field-agent-two-pass-corroborated.json',
  },
  {
    key: 'D2',
    run: '51820177390',
    matrix: 'benchmarks/martian-pool-matrix-agent-two-pass-corroborated-repeat.json',
    harness: 'benchmarks/martian-harness-agent-two-pass-corroborated-repeat.json',
    field: 'benchmarks/martian-field-agent-two-pass-corroborated-repeat.json',
  },
]);

/** The $0 re-cut §406 priced, kept beside the paid pair so the record says what was asked for. */
export const PRICE = Object.freeze({
  section: 406,
  verdict: 'two-pass-corroborated-first-open',
  recuts: Object.freeze({
    D1: Object.freeze({ all: 0.3958, core: 0.3846 }),
    D2: Object.freeze({ all: 0.3906, core: 0.3902 }),
  }),
  meanMargin: Object.freeze({ all: 0.0074, core: 0.0139 }),
  asRunSpread: Object.freeze({ all: 0.0003, core: 0.0114 }),
});

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The counters a corroborated-first draw reports, copied in this order so two draws compare line by line. */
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

function rowsOf(matrix, url) {
  const rows = matrix?.prs?.[url]?.tools?.['agentix-e']?.rows;
  if (!Array.isArray(rows))
    throw new Error(`the matrix holds no agentix-e rows for ${String(url)}`);
  return rows;
}

function readCounters(harness, key) {
  const counters = harness?.agentArm?.counters;
  if (counters === undefined || counters === null)
    throw new Error(
      `${key} holds no agent counters: a corroborated-first draw is a reading-agent arm`,
    );
  const out = {};
  for (const name of COUNTER_KEYS) {
    if (counters[name] === undefined) continue;
    out[name] = counters[name];
  }
  return out;
}

/**
 * **The acceptance checks §407 fixed before the dispatches, plus the two fields the re-dispatch added.** Every check
 * is a name, what was required and what the artifact held; `ok` is the conjunction, so a record can be read without
 * trusting a single boolean. The order was asked for in two places — the harness configuration and the field record —
 * and both are checked, because a run whose configuration says `on` and whose field record cannot would be a run a
 * reader could not attribute.
 */
export function acceptanceOf({ harness, field, key = 'draw' }) {
  const configuration = harness?.configuration;
  const options = harness?.agentArm?.options;
  const counters = harness?.agentArm?.counters;
  const fieldConfiguration = field?.configuration;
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
      'agentCorroboratedFirst',
      configuration.agentCorroboratedFirst === 'on',
      'on',
      configuration.agentCorroboratedFirst ?? null,
    ),
    check(
      'fieldCorroboratedFirst',
      fieldConfiguration?.agentCorroboratedFirst === 'on',
      'on',
      fieldConfiguration?.agentCorroboratedFirst ?? null,
    ),
    check(
      'emissionBudget',
      configuration.emissionBudget === BUDGET,
      String(BUDGET),
      configuration.emissionBudget ?? null,
    ),
    check('optionsPasses', options.passes === 2, '2', options.passes ?? null),
    check(
      'optionsCorroboratedFirst',
      options.corroboratedFirst === true,
      'true',
      options.corroboratedFirst ?? null,
    ),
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

/**
 * **The arrival-order re-cut of one draw**, where the matrix still carries a pre-order arrival sequence: the same
 * pre-cap rows, the same budget, sorted stably by `arrival` ascending before the ceiling is applied.
 *
 * **On a corroborated-first arm there is no such sequence to re-cut.** The harness numbers `arrival` in the emitted
 * order, and the arm has already sorted the comments by agreement before it numbers them — so re-sorting by `arrival`
 * recovers the emitted order itself: `reorderedPrs` is 0 and the reading is the as-run one. The block says so rather
 * than presenting a no-op as a counterfactual (`counterfactual: false` beside the note); the §406 re-cut on the
 * arrival-order draws stays the arrival-order counterfactual. Recorded beside the as-run reading, never used by the
 * decision rule.
 */
export function arrivalRecutOf({ matrix, categories, budget = BUDGET }) {
  const rowsByUrl = new Map();
  let reorderedPrs = 0;
  for (const url of Object.keys(matrix?.prs ?? {})) {
    const rows = rowsOf(matrix, url);
    const ordered = [...rows].sort(
      (left, right) => Number(left?.arrival ?? 0) - Number(right?.arrival ?? 0),
    );
    if (ordered.some((row, at) => row !== rows[at])) reorderedPrs += 1;
    rowsByUrl.set(url, ordered.slice(0, budget));
  }
  if (rowsByUrl.size === 0) throw new Error('the matrix holds no pull requests');
  const reading = gradeRows({ rowsByUrl, categories });
  const capped = readingAt({ matrix, categories, budget });
  return {
    reading,
    sameComments: reading.comments === capped.comments,
    deltaTruePositives: reading.truePositives - capped.truePositives,
    deltaF1: rate(reading.f1 - capped.f1),
    deltaCoreF1: rate(reading.coreF1 - capped.coreF1),
    reorderedPrs,
    counterfactual: reorderedPrs > 0,
    note:
      reorderedPrs > 0
        ? null
        : 'arrival is numbered in the emitted order on a corroborated-first arm, so no pre-order arrival sequence survives to re-cut; the §406 re-cut is the arrival-order counterfactual',
  };
}

/** One draw read: the budget-7 reading on both profiles, acceptance, counters and the two secondary blocks. */
export function drawOf({ entry, matrix, harness, field, categories }) {
  if (matrix === undefined) throw new Error(`the input holds no matrix for ${entry.key}`);
  if (harness === undefined)
    throw new Error(`the input holds no harness artifact for ${entry.key}`);
  if (field === undefined) throw new Error(`the input holds no field record for ${entry.key}`);
  const reading = readingAt({ matrix, categories, budget: BUDGET });
  const row = ourFieldRow(field);
  const tax = capTaxOf({ matrix, categories, budget: BUDGET });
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
    agreement: agreementOf({ matrix }),
    capTax: {
      preCap: {
        comments: tax.preCap.comments,
        truePositives: tax.preCap.truePositives,
        f1: tax.preCap.f1,
        coreF1: tax.preCap.coreF1,
      },
      droppedComments: tax.droppedComments,
      droppedCredits: tax.droppedCredits,
      prsOverBudget: tax.prsOverBudget,
      extraRows: tax.extraRows,
      f1Delta: tax.f1Delta,
      coreF1Delta: tax.coreF1Delta,
    },
    arrivalRecut: arrivalRecutOf({ matrix, categories, budget: BUDGET }),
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

/** **The §407 rule**: confirmed only when both fresh draws clear both floors and both pass acceptance. */
export function decisionOf(draws) {
  if (draws.length !== DRAWS.length)
    throw new Error(
      ` the rule needs ${String(DRAWS.length)} fresh draws, received ${String(draws.length)}`.trim(),
    );
  const pair = pairOf(draws);
  return pair.allClear && pair.allAccepted ? VERDICTS.confirmed : VERDICTS.refused;
}

/** The whole record, derived from the matrices, harness artifacts, field records and the corpus. */
export function twoPassCorroboratedRecord({ inputs, categories }) {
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
    version: CORROBORATED_VERSION,
    measuredAt: '2026-12-25',
    section: 407,
    reDispatch: 409,
    budget: BUDGET,
    floors: { all: FLOORS.all, core: FLOORS.core },
    preRegistration: { ...PRE_REGISTRATION },
    rule: 'two-pass-corroborated-first-confirmed when both fresh corroboration-first draws clear both Martian floors (all-173 F1 >= 0.3858, Core-158 F1 >= 0.3735) and pass every acceptance check of §407; two-pass-corroborated-first-refused otherwise. No default, floor or target moves in this round.',
    price: {
      ...PRICE,
      recuts: { D1: { ...PRICE.recuts.D1 }, D2: { ...PRICE.recuts.D2 } },
      meanMargin: { ...PRICE.meanMargin },
      asRunSpread: { ...PRICE.asRunSpread },
    },
    draws,
    pair: pairOf(draws),
    decision,
    next:
      decision === VERDICTS.confirmed
        ? {
            verdict: 'a fresh pair asked for the order reproduces the §406 price',
            change:
              'the device is recorded as the corroborated-first order’s paid evidence; still opt-in, and the next round may name it as the shipped candidate',
          }
        : {
            verdict: 'the re-cut price does not reproduce when the arm is asked for it',
            change: 'the device closes as a default candidate; no default, floor or target moves',
          },
  };
}

/** **Every arithmetic claim in the record re-derived from its own counts**, with the pins checked against the draws. */
export function assertTwoPassCorroborated(record) {
  if (record?.version !== CORROBORATED_VERSION)
    throw new Error(`not a ${CORROBORATED_VERSION} record: ${String(record?.version)}`);
  if (record.budget !== BUDGET) throw new Error('the emission budget moved');
  if (record.floors?.all !== FLOORS.all || record.floors?.core !== FLOORS.core)
    throw new Error('the floors moved');
  if (record.preRegistration?.section !== PRE_REGISTRATION.section)
    throw new Error('the pre-registration section moved');
  if (record.preRegistration?.reDispatch !== PRE_REGISTRATION.reDispatch)
    throw new Error('the re-dispatch section moved');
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
    if (draw.acceptance.ok !== checks.every((check) => check.ok === true))
      throw new Error(`${draw.key} acceptance is not the conjunction of its checks`);
    for (const name of [
      'agentCorroboratedFirst',
      'fieldCorroboratedFirst',
      'optionsCorroboratedFirst',
    ]) {
      if (!checks.some((check) => check.name === name))
        throw new Error(`${draw.key} acceptance does not check ${name}`);
    }
    if (draw.arrivalRecut?.reading === undefined)
      throw new Error(`${draw.key} holds no arrival-order re-cut`);
    if (typeof draw.arrivalRecut.counterfactual !== 'boolean')
      throw new Error(`${draw.key} arrival re-cut does not say whether it is a counterfactual`);
    if (draw.arrivalRecut.counterfactual !== draw.arrivalRecut.reorderedPrs > 0)
      throw new Error(`${draw.key} arrival re-cut counterfactual flag disagrees with reorderedPrs`);
    if (draw.arrivalRecut.counterfactual === false && typeof draw.arrivalRecut.note !== 'string')
      throw new Error(
        `${draw.key} arrival re-cut says there is no counterfactual and names no reason`,
      );
    if (draw.agreement?.total === undefined || draw.capTax?.droppedComments === undefined)
      throw new Error(`${draw.key} holds no agreement or cap-tax block`);
  }
  if (seen.size !== DRAWS.length) throw new Error(`expected ${String(DRAWS.length)} draws`);
  const pair = pairOf(record.draws);
  if (JSON.stringify(pair) !== JSON.stringify(record.pair))
    throw new Error('the pair block does not rebuild from the draws');
  if (record.decision !== decisionOf(record.draws))
    throw new Error('the decision does not follow the §407 rule');
  if (record.next?.verdict === undefined || record.next?.change === undefined)
    throw new Error('the record names no next step');
  const readings = record.draws
    .map(
      (draw) =>
        `${draw.key} ${String(draw.reading.f1.toFixed(4))} / ${String(draw.reading.coreF1.toFixed(4))}`,
    )
    .join(', ');
  return `corroborated-first pair green: ${readings} -> ${record.decision}`;
}

/** The committed inputs, read once. `paths` overrides a draw's paths for tests. */
export function readTwoPassCorroboratedInputs({ corpus = CORPUS_PATH, paths = null } = {}) {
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
      'usage: node scripts/martian-two-pass-corroborated.mjs [--corpus <dir>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertTwoPassCorroborated(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = twoPassCorroboratedRecord(
    readTwoPassCorroboratedInputs({ corpus: options.corpus }),
  );
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-TWO-PASS-CORROBORATED ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed draws\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-TWO-PASS-CORROBORATED ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertTwoPassCorroborated(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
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
