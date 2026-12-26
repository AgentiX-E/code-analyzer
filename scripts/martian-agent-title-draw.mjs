#!/usr/bin/env node
// @code-analyzer — The §421 paid title draw read against the rule fixed before it ran, without a model call
//
// **The question §420 opened at $0.** Title-only missed goldens covered both floors' credits on all three committed
// budget-7 folded draws (`title-open`), so §421 built the knob (`ReviewAgent` option `title`, CLI `--agent-title`,
// harness `agent_title`) behind an off default and pre-registered one fresh paid single-pass folded budget-7 draw
// with the title shown in the reading prompt. The rule was fixed before the run: all-173 F1 >= 0.3858 and Core-158
// F1 >= 0.3735 -> `title-floor-cleared`; either floor missed -> `title-floor-missed`. Neither outcome moves a
// default, floor or target on its own.
//
// **What this file reads.** The draw's three committed files - the harness artifact (which configuration ran),
// the judged pool matrix (what reached the judge) and the field record (the judge's row) - and recomputes the two
// readings and the verdict from them, refusing a record whose configuration is not the pre-registered one or whose
// arithmetic disagrees with its own counts.
//
//     node scripts/martian-agent-title-draw.mjs --out benchmarks/martian-agent-title-draw.json
//     node scripts/martian-agent-title-draw.mjs --check benchmarks/martian-agent-title-draw.json
//     node scripts/martian-agent-title-draw.mjs --assert benchmarks/martian-agent-title-draw.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS } from './martian-agent-order.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';
import { readingAt } from './martian-agent-floor.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const TITLE_DRAW_VERSION = 'martian-agent-title-draw-v1';

/** The draw §421 pre-registered, pinned so a record cannot describe another run. */
export const TITLE_DRAW_PINS = Object.freeze({
  section: 421,
  key: 'R-355',
  run: '51927222391',
  artifact: '17905344568',
  corpus: 'benchmarks/martian/golden_comments',
  matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-title.json',
  harness: 'benchmarks/martian-harness-agent-fold-b7-title.json',
  field: 'benchmarks/martian-field-agent-fold-b7-title.json',
  budget: 7,
  pullRequests: 50,
  goldens: 173,
  coreGoldens: 158,
});

/** The two decisions the pre-registered rule can publish. */
export const TITLE_DRAW_DECISIONS = Object.freeze({
  cleared: 'title-floor-cleared',
  missed: 'title-floor-missed',
});

/** The inputs §421 pre-registered: R-336's arm unchanged except `agent_title: on`. */
export const EXPECTED_CONFIGURATION = Object.freeze({
  remarks: 'off',
  breadth: 'shared',
  laneSet: 'shipped',
  defectShapes: 'on',
  contextProjection: 'off',
  cachePrefix: 'off',
  emission: 'shipped',
  emissionBudget: 7,
  preCapJudged: 'on',
  scope: 'pull-request',
  agent: 'on',
  agentFold: 'file',
  agentRounds: 4,
  agentDiscovery: 0,
  agentPasses: 1,
  agentCorroboratedFirst: 'off',
  agentTitle: 'on',
});

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The acceptance checks a draw has to pass before its readings are read, in a fixed order. */
function checksOf({
  configuration,
  armOptions,
  prsScored,
  prsWithoutDiff,
  totalFindings,
  reading,
}) {
  const checks = [];
  for (const [name, expected] of Object.entries(EXPECTED_CONFIGURATION)) {
    const actual = configuration?.[name];
    checks.push({ name, ok: actual === expected, expected, actual: actual ?? null });
  }
  checks.push({
    name: 'armOptions.title',
    ok: armOptions?.title === true,
    expected: true,
    actual: armOptions?.title ?? null,
  });
  checks.push({
    name: 'prsScored',
    ok: prsScored === TITLE_DRAW_PINS.pullRequests,
    expected: TITLE_DRAW_PINS.pullRequests,
    actual: prsScored ?? null,
  });
  checks.push({
    name: 'prsWithoutDiff',
    ok: prsWithoutDiff === 0,
    expected: 0,
    actual: prsWithoutDiff ?? null,
  });
  checks.push({
    name: 'totalFindings',
    ok: totalFindings === reading.comments,
    expected: reading.comments,
    actual: totalFindings ?? null,
  });
  return checks;
}

/** The field record's own row for our arm, checked against the matrix reading rather than copied. */
function fieldChecksOf({ field, reading, pin }) {
  const row = (field?.rows ?? []).find((entry) => entry?.tool === 'agentix-e');
  const checks = [
    {
      name: 'field.run',
      ok: field?.run?.id === pin.run && field?.run?.artifact === pin.artifact,
      expected: `${pin.run}/${pin.artifact}`,
      actual: `${String(field?.run?.id ?? '')}/${String(field?.run?.artifact ?? '')}`,
    },
    {
      name: 'field.agentTitle',
      ok: field?.configuration?.agentTitle === 'on',
      expected: 'on',
      actual: field?.configuration?.agentTitle ?? null,
    },
    {
      name: 'field.corpus',
      ok:
        field?.corpus?.pullRequests === pin.pullRequests && field?.corpus?.goldens === pin.goldens,
      expected: `${String(pin.pullRequests)}/${String(pin.goldens)}`,
      actual: `${String(field?.corpus?.pullRequests ?? '')}/${String(field?.corpus?.goldens ?? '')}`,
    },
    {
      name: 'field.candidates',
      ok: row?.candidates === reading.comments,
      expected: reading.comments,
      actual: row?.candidates ?? null,
    },
    {
      name: 'field.truePositives',
      ok: row?.tp === reading.truePositives,
      expected: reading.truePositives,
      actual: row?.tp ?? null,
    },
    {
      name: 'field.f1',
      ok: row?.f1 === reading.f1,
      expected: reading.f1,
      actual: row?.f1 ?? null,
    },
  ];
  return {
    row:
      row === undefined
        ? null
        : {
            candidates: row.candidates,
            tp: row.tp,
            fp: row.fp,
            fn: row.fn,
            precision: row.precision,
            recall: row.recall,
            f1: row.f1,
          },
    checks,
  };
}

/** **The shared reading of one title run**: checks, matrix reading, clears, field row and counters. */
export function readTitleRun({ matrix, harness, field, categories, pin = TITLE_DRAW_PINS }) {
  const reading = readingAt({ matrix, categories, budget: pin.budget });
  const armOptions = harness?.agentArm?.options ?? null;
  const checks = checksOf({
    configuration: harness?.configuration,
    armOptions,
    prsScored: harness?.prsScored,
    prsWithoutDiff: harness?.prsWithoutDiff,
    totalFindings: harness?.totalFindings,
    reading,
  });
  const fieldPart = fieldChecksOf({ field, reading, pin });
  const allChecks = [...checks, ...fieldPart.checks];
  const failed = allChecks.filter((check) => !check.ok);
  if (failed.length > 0)
    throw new Error(
      `the draw does not match the pre-registered run: ${failed
        .map(
          (check) =>
            `${check.name} (expected ${JSON.stringify(check.expected)}, got ${JSON.stringify(check.actual)})`,
        )
        .join(', ')}`,
    );
  const clearedAll = reading.f1 >= FLOORS.all;
  const clearedCore = reading.coreF1 >= FLOORS.core;
  const counters = harness?.agentArm?.counters ?? {};
  return {
    reading,
    checks: allChecks,
    clears: { all: clearedAll, core: clearedCore, both: clearedAll && clearedCore },
    fieldRow: fieldPart.row,
    counters: {
      modelCalls: counters.modelCalls ?? null,
      toolCalls: counters.toolCalls ?? null,
      draftsFiled: counters.draftsFiled ?? null,
      foldedSites: counters.foldedSites ?? null,
      checkouts: counters.checkouts ?? null,
    },
  };
}

/**
 * **The draw read against §421's pre-registered rule.** The reading is the committed matrix at budget 7 over the
 * golden corpus; the verdict is the one rule, applied to those two numbers and nothing else.
 */
export function titleDrawOf({ matrix, harness, field, categories, pin = TITLE_DRAW_PINS }) {
  const { reading, checks, clears, fieldRow, counters } = readTitleRun({
    matrix,
    harness,
    field,
    categories,
    pin,
  });
  return {
    version: TITLE_DRAW_VERSION,
    section: pin.section,
    key: pin.key,
    run: { id: pin.run, artifact: pin.artifact },
    budget: pin.budget,
    floors: { ...FLOORS },
    rule:
      'The draw is read at budget 7 over the Martian 50-PR / 173-golden corpus (core 158) with the §421 ' +
      'pre-registered inputs (R-336 unchanged except agent_title: on). Both floors cleared (all-173 F1 >= 0.3858 and ' +
      'Core-158 F1 >= 0.3735) -> title-floor-cleared; either floor missed -> title-floor-missed. Neither outcome ' +
      'moves a default, floor or target on its own.',
    source: {
      corpus: pin.corpus,
      matrix: pin.matrix,
      harness: pin.harness,
      field: pin.field,
      pullRequests: pin.pullRequests,
      goldens: pin.goldens,
      coreGoldens: pin.coreGoldens,
    },
    configuration: { ...EXPECTED_CONFIGURATION },
    checks,
    reading: {
      comments: reading.comments,
      truePositives: reading.truePositives,
      goldens: reading.goldens,
      precision: reading.precision,
      recall: reading.recall,
      f1: reading.f1,
      coreTruePositives: reading.coreTruePositives,
      coreGoldens: reading.coreGoldens,
      corePrecision: reading.corePrecision,
      coreRecall: reading.coreRecall,
      coreF1: reading.coreF1,
    },
    clears,
    fieldRow,
    counters,
    verdict: clears.both ? TITLE_DRAW_DECISIONS.cleared : TITLE_DRAW_DECISIONS.missed,
    next: clears.both
      ? 'title-floor-cleared: the title prompt cleared both floors on its pre-registered fresh draw; it is a ' +
        'default-move candidate, but no default, floor or target moves before an independent repeat'
      : 'title-floor-missed: the title prompt missed at least one floor on its pre-registered fresh draw; the arm ' +
        'stays opt-in and no default, floor or target moves',
  };
}

const badCount = (value) => !Number.isInteger(value) || value < 0;

/** **The record's own arithmetic, checked.** A record that disagrees with itself is refused rather than printed. */
export function assertTitleDraw(record, pin = TITLE_DRAW_PINS) {
  if (record?.version !== TITLE_DRAW_VERSION)
    throw new Error(`unknown title draw version ${JSON.stringify(record?.version)}`);
  if (record.section !== pin.section || record.key !== pin.key)
    throw new Error('the record is not the section 421 title draw');
  if (record.run?.id !== pin.run || record.run?.artifact !== pin.artifact)
    throw new Error(`the record is not the pinned run ${pin.run}/${pin.artifact}`);
  if (record.budget !== pin.budget)
    throw new Error('the record is not read at the pre-registered budget');
  if (record.floors?.all !== FLOORS.all || record.floors?.core !== FLOORS.core)
    throw new Error('the record does not name the two Martian floors');
  for (const [name, expected] of Object.entries(EXPECTED_CONFIGURATION))
    if (record.configuration?.[name] !== expected)
      throw new Error(`the record does not carry the pre-registered configuration (${name})`);
  if (!Array.isArray(record.checks) || record.checks.length === 0)
    throw new Error('the record carries no acceptance checks');
  const failed = record.checks.filter((check) => check?.ok !== true);
  if (failed.length > 0)
    throw new Error(`the record carries a failed acceptance check (${String(failed[0]?.name)})`);

  const reading = record.reading ?? {};
  for (const field of ['comments', 'truePositives', 'goldens', 'coreTruePositives', 'coreGoldens'])
    if (badCount(reading[field])) throw new Error(`the reading has a non-integer ${field}`);
  if (reading.goldens !== pin.goldens || reading.coreGoldens !== pin.coreGoldens)
    throw new Error('the reading is not on the 173 / 158 golden denominators');
  if (reading.truePositives > reading.comments)
    throw new Error('the reading credits more positives than comments emitted');
  if (reading.coreTruePositives > reading.truePositives)
    throw new Error('the reading credits more Core positives than all positives');
  if (reading.precision !== rate(reading.truePositives / Math.max(reading.comments, 1)))
    throw new Error('the reading precision is not its own two counts');
  if (reading.recall !== rate(reading.truePositives / reading.goldens))
    throw new Error('the reading recall is not its own two counts');
  if (reading.f1 !== rate((2 * reading.truePositives) / (reading.comments + reading.goldens)))
    throw new Error('the reading F1 is not its own two counts');
  if (reading.corePrecision !== rate(reading.coreTruePositives / Math.max(reading.comments, 1)))
    throw new Error('the reading Core precision is not its own two counts');
  if (reading.coreRecall !== rate(reading.coreTruePositives / reading.coreGoldens))
    throw new Error('the reading Core recall is not its own two counts');
  if (
    reading.coreF1 !==
    rate((2 * reading.coreTruePositives) / (reading.comments + reading.coreGoldens))
  )
    throw new Error('the reading Core F1 is not its own two counts');
  const clearedAll = reading.f1 >= FLOORS.all;
  const clearedCore = reading.coreF1 >= FLOORS.core;
  if (
    record.clears?.all !== clearedAll ||
    record.clears?.core !== clearedCore ||
    record.clears?.both !== (clearedAll && clearedCore)
  )
    throw new Error('the record clears claim is not its own reading against the floors');
  const expectedVerdict =
    clearedAll && clearedCore ? TITLE_DRAW_DECISIONS.cleared : TITLE_DRAW_DECISIONS.missed;
  if (record.verdict !== expectedVerdict)
    throw new Error('the verdict is not the pre-registered rule applied to its own reading');
  if (typeof record.next !== 'string' || !record.next.startsWith(record.verdict))
    throw new Error('the next step does not name its own verdict');
  if (
    record.fieldRow?.candidates !== reading.comments ||
    record.fieldRow?.tp !== reading.truePositives
  )
    throw new Error('the field row is not the reading’s own counts');
  return (
    `title draw green: ${String(record.reading.comments)} comments / ${String(record.reading.truePositives)} TP, ` +
    `all-173 ${record.reading.f1.toFixed(4)} / Core-158 ${record.reading.coreF1.toFixed(4)} against floors ` +
    `${FLOORS.all.toFixed(4)} / ${FLOORS.core.toFixed(4)} -> ${record.verdict}`
  );
}

/** The record's canonical bytes: the JSON the CLI writes is already the repository's style. */
export function renderTitleDraw(record) {
  return `${JSON.stringify(record, null, 2)}\n`;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

const ROOTED = (path) => (path.startsWith('/') ? path : join(ROOT, path));

function argumentsOf(argv) {
  const options = {
    corpus: TITLE_DRAW_PINS.corpus,
    matrix: TITLE_DRAW_PINS.matrix,
    harness: TITLE_DRAW_PINS.harness,
    field: TITLE_DRAW_PINS.field,
    out: '',
    check: '',
    assert: '',
  };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--corpus') options.corpus = value;
    else if (flag === '--matrix') options.matrix = value;
    else if (flag === '--harness') options.harness = value;
    else if (flag === '--field') options.field = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    at += 1;
  }
  return options;
}

function readInputs(options) {
  return {
    matrix: JSON.parse(readFileSync(ROOTED(options.matrix), 'utf8')),
    harness: JSON.parse(readFileSync(ROOTED(options.harness), 'utf8')),
    field: JSON.parse(readFileSync(ROOTED(options.field), 'utf8')),
    categories: goldenCategoriesOf(ROOTED(options.corpus)),
  };
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-agent-title-draw.mjs [--corpus <dir>] [--matrix <file.json>] ' +
        '[--harness <file.json>] [--field <file.json>] [--out <file.json>] [--check <file.json>] ' +
        '[--assert <file.json>]\n',
    );
    process.exit(2);
  }
  let record;
  try {
    record = titleDrawOf(readInputs(options));
  } catch (error) {
    process.stderr.write(`MARTIAN-AGENT-TITLE-DRAW refused: ${String(error?.message ?? error)}\n`);
    process.exit(1);
  }
  const rendered = renderTitleDraw(record);
  if (options.out !== '') {
    writeFileSync(ROOTED(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-TITLE-DRAW ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(ROOTED(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed matrix, harness artifact, field record and ` +
          'golden corpus of this title draw differ\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertTitleDraw(JSON.parse(readFileSync(ROOTED(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-TITLE-DRAW ${record.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
