#!/usr/bin/env node
// @code-analyzer — The §423 independent repeat of the title draw read against the rule fixed before it ran, without a
// model call
//
// **The question §422 left open.** The §421 fresh paid single-pass folded budget-7 draw with `agent_title: on` cleared
// both Martian floors (all-173 0.4128 / Core-158 0.4073 -> `title-floor-cleared`), and the pre-registered rule forbids
// moving a default before an independent repeat. §423 pre-registered that repeat before dispatch: the §421 inputs
// unchanged, a fresh run id, a $4 ceiling, and the exact default move written down in advance: clear both floors
// again -> `title-repeat-cleared` (execute the default move: `SHIPPED_AGENT_OPTIONS.title = true`, CLI reads the title
// by default with `--no-agent-title` to turn it off, `MARTIAN_AGENT_TITLE` and the workflow `agent_title` default
// `on`); miss either floor -> `title-repeat-missed` (the title stays opt-in). Neither outcome moves a floor or target.
//
// **What this file reads.** The repeat's four committed files - the harness artifact (which configuration ran), the
// judged pool matrix, the field record and the first draw record (`benchmarks/martian-agent-title-draw.json`) - and
// recomputes the two readings and the verdict from them, refusing a repeat whose configuration is not the
// pre-registered one, whose run is the first draw rather than a fresh one, or whose arithmetic disagrees with its own
// counts.
//
//     node scripts/martian-agent-title-repeat.mjs --out benchmarks/martian-agent-title-repeat.json
//     node scripts/martian-agent-title-repeat.mjs --check benchmarks/martian-agent-title-repeat.json
//     node scripts/martian-agent-title-repeat.mjs --assert benchmarks/martian-agent-title-repeat.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS } from './martian-agent-order.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';
import {
  EXPECTED_CONFIGURATION,
  readTitleRun,
  TITLE_DRAW_PINS,
} from './martian-agent-title-draw.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const TITLE_REPEAT_VERSION = 'martian-agent-title-repeat-v1';

/** The repeat §423 pre-registered, pinned so a record cannot describe another run. */
export const TITLE_REPEAT_PINS = Object.freeze({
  section: 423,
  key: 'R-356',
  run: '51937229397',
  artifact: '17910077297',
  firstRun: '51927222391',
  firstArtifact: '17905344568',
  corpus: 'benchmarks/martian/golden_comments',
  firstDraw: 'benchmarks/martian-agent-title-draw.json',
  matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-title-repeat.json',
  harness: 'benchmarks/martian-harness-agent-fold-b7-title-repeat.json',
  field: 'benchmarks/martian-field-agent-fold-b7-title-repeat.json',
  budget: 7,
  pullRequests: 50,
  goldens: 173,
  coreGoldens: 158,
});

/** The two decisions the pre-registered repeat can publish. */
export const TITLE_REPEAT_DECISIONS = Object.freeze({
  cleared: 'title-repeat-cleared',
  missed: 'title-repeat-missed',
});

/** **The default move, written in §423.2 before the result.** Exact on `title-repeat-cleared`. */
export const DEFAULT_MOVE = Object.freeze({
  cleared: Object.freeze([
    'SHIPPED_AGENT_OPTIONS.title = true; BASELINE_AGENT_OPTIONS.title stays false; AGENT_ARM_DIVERGENCE becomes [' +
      "'allowOffDiff', 'title']",
    'CLI review pr --agent reads the pull request title by default (agentTitle absent = the shipped default true); ' +
      '--no-agent-title turns it off',
    'MARTIAN_AGENT_TITLE default on and the martian-harness.yml input agent_title default on; an explicit off still ' +
      'reproduces the pre-title prompt byte for byte',
    'the knob cases assert the shipped default true, the baseline false, the divergence list and the --no-agent-title ' +
      'path; every earlier measurement record stands unchanged',
    'no floor or target moves',
  ]),
  missed: Object.freeze([
    'SHIPPED_AGENT_OPTIONS.title stays false and BASELINE_AGENT_OPTIONS.title stays false',
    'MARTIAN_AGENT_TITLE default stays off and the martian-harness.yml input agent_title default stays off',
    'the CLI keeps the title behind the explicit --agent-title flag',
    'the title stays an opt-in device and no further title draw is bought on this hypothesis (Rule B, as §378)',
    'no floor or target moves',
  ]),
});

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The first draw record's pin: §421's cleared verdict and its two readings. */
function firstDrawOf({ first, pin }) {
  if (first?.version !== 'martian-agent-title-draw-v1')
    throw new Error(
      `the first draw is not the §421 title draw (${JSON.stringify(first?.version)})`,
    );
  if (first?.section !== 421 || first?.key !== 'R-355')
    throw new Error('the first draw is not the §421 title draw');
  if (first?.run?.id !== pin.firstRun || first?.run?.artifact !== pin.firstArtifact)
    throw new Error(
      `the first draw is not the pinned §421 run ${pin.firstRun}/${pin.firstArtifact}`,
    );
  if (first?.verdict !== 'title-floor-cleared')
    throw new Error(
      `the first draw did not clear both floors (verdict ${JSON.stringify(first?.verdict)}); the repeat is not bought`,
    );
  return {
    run: { id: pin.firstRun, artifact: pin.firstArtifact },
    verdict: first.verdict,
    f1: first.reading.f1,
    coreF1: first.reading.coreF1,
  };
}

/**
 * **The repeat read against §423's pre-registered rule.** The reading is the committed matrix at budget 7 over the
 * golden corpus; the verdict is the one rule, applied to those two numbers and nothing else.
 */
export function titleRepeatOf({
  matrix,
  harness,
  field,
  categories,
  first,
  pin = TITLE_REPEAT_PINS,
}) {
  if (pin.run === pin.firstRun)
    throw new Error(`the repeat is not an independent draw: run ${pin.run} is the §421 first draw`);
  const firstDraw = firstDrawOf({ first, pin });
  const { reading, checks, clears, fieldRow, counters } = readTitleRun({
    matrix,
    harness,
    field,
    categories,
    pin,
  });
  const decision = clears.both ? TITLE_REPEAT_DECISIONS.cleared : TITLE_REPEAT_DECISIONS.missed;
  return {
    version: TITLE_REPEAT_VERSION,
    section: pin.section,
    key: pin.key,
    run: { id: pin.run, artifact: pin.artifact },
    firstDraw,
    budget: pin.budget,
    floors: { ...FLOORS },
    rule:
      'The independent repeat is read at budget 7 over the Martian 50-PR / 173-golden corpus (core 158) with the §421 ' +
      'inputs unchanged (agent_title: on) on a fresh run id. Both floors cleared again (all-173 F1 >= 0.3858 and ' +
      'Core-158 F1 >= 0.3735) -> title-repeat-cleared: the §423 default move is executed exactly as pre-registered; ' +
      'either floor missed -> title-repeat-missed: the default does not move and the title stays opt-in. No floor or ' +
      'target moves either way.',
    defaultMove: {
      moved: clears.both,
      changes: [...(clears.both ? DEFAULT_MOVE.cleared : DEFAULT_MOVE.missed)],
    },
    source: {
      corpus: pin.corpus,
      matrix: pin.matrix,
      harness: pin.harness,
      field: pin.field,
      firstDraw: pin.firstDraw,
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
    verdict: decision,
    next: clears.both
      ? 'title-repeat-cleared: the title prompt cleared both floors again on its pre-registered independent repeat; ' +
        'the §423 default move is executed (SHIPPED_AGENT_OPTIONS.title = true, CLI reads the title by default with ' +
        '--no-agent-title to turn it off, MARTIAN_AGENT_TITLE and agent_title default on); no floor or target moves'
      : 'title-repeat-missed: the title prompt missed at least one floor on its pre-registered independent repeat; ' +
        'the default move is not executed, the title stays opt-in, and no further title draw is bought on this ' +
        'hypothesis; no floor or target moves',
  };
}

const badCount = (value) => !Number.isInteger(value) || value < 0;

/** **The repeat record's own arithmetic, checked.** A record that disagrees with itself is refused. */
export function assertTitleRepeat(record, pin = TITLE_REPEAT_PINS) {
  if (record?.version !== TITLE_REPEAT_VERSION)
    throw new Error(`unknown title repeat version ${JSON.stringify(record?.version)}`);
  if (record.section !== pin.section || record.key !== pin.key)
    throw new Error('the record is not the section 423 title repeat');
  if (record.run?.id !== pin.run || record.run?.artifact !== pin.artifact)
    throw new Error(`the record is not the pinned repeat ${pin.run}/${pin.artifact}`);
  if (record.run?.id === pin.firstRun)
    throw new Error('the record is not an independent draw: it is the §421 run');
  if (
    record.firstDraw?.run?.id !== pin.firstRun ||
    record.firstDraw?.run?.artifact !== pin.firstArtifact ||
    record.firstDraw?.verdict !== 'title-floor-cleared'
  )
    throw new Error('the record does not carry the pinned §421 first draw');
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
    clearedAll && clearedCore ? TITLE_REPEAT_DECISIONS.cleared : TITLE_REPEAT_DECISIONS.missed;
  if (record.verdict !== expectedVerdict)
    throw new Error('the verdict is not the pre-registered rule applied to its own reading');
  if (typeof record.next !== 'string' || !record.next.startsWith(record.verdict))
    throw new Error('the next step does not name its own verdict');
  if (
    record.fieldRow?.candidates !== reading.comments ||
    record.fieldRow?.tp !== reading.truePositives
  )
    throw new Error('the field row is not the reading’s own counts');
  const both = clearedAll && clearedCore;
  if (record.defaultMove?.moved !== both)
    throw new Error('the default move is not the verdict’s own decision');
  const expectedChanges = both ? DEFAULT_MOVE.cleared : DEFAULT_MOVE.missed;
  if (
    !Array.isArray(record.defaultMove?.changes) ||
    record.defaultMove.changes.length !== expectedChanges.length ||
    record.defaultMove.changes.some((line, at) => line !== expectedChanges[at])
  )
    throw new Error('the default move is not the §423 pre-registered one');
  return (
    `title repeat green: ${String(record.reading.comments)} comments / ${String(record.reading.truePositives)} TP, ` +
    `all-173 ${record.reading.f1.toFixed(4)} / Core-158 ${record.reading.coreF1.toFixed(4)} against floors ` +
    `${FLOORS.all.toFixed(4)} / ${FLOORS.core.toFixed(4)} -> ${record.verdict}`
  );
}

/** The record's canonical bytes: the JSON the CLI writes is already the repository's style. */
export function renderTitleRepeat(record) {
  return `${JSON.stringify(record, null, 2)}\n`;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

const ROOTED = (path) => (path.startsWith('/') ? path : join(ROOT, path));

function argumentsOf(argv) {
  const options = {
    corpus: TITLE_REPEAT_PINS.corpus,
    matrix: TITLE_REPEAT_PINS.matrix,
    harness: TITLE_REPEAT_PINS.harness,
    field: TITLE_REPEAT_PINS.field,
    firstDraw: TITLE_REPEAT_PINS.firstDraw,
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
    else if (flag === '--first-draw') options.firstDraw = value;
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
    first: JSON.parse(readFileSync(ROOTED(options.firstDraw), 'utf8')),
    categories: goldenCategoriesOf(ROOTED(options.corpus)),
  };
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-agent-title-repeat.mjs [--corpus <dir>] [--matrix <file.json>] ' +
        '[--harness <file.json>] [--field <file.json>] [--first-draw <file.json>] [--out <file.json>] ' +
        '[--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }
  let record;
  try {
    record = titleRepeatOf(readInputs(options));
  } catch (error) {
    process.stderr.write(
      `MARTIAN-AGENT-TITLE-REPEAT refused: ${String(error?.message ?? error)}\n`,
    );
    process.exit(1);
  }
  const rendered = renderTitleRepeat(record);
  if (options.out !== '') {
    writeFileSync(ROOTED(options.out), rendered);
    process.stdout.write(`MARTIAN-AGENT-TITLE-REPEAT ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(ROOTED(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed matrix, harness artifact, field record, first ` +
          'draw and golden corpus of this title repeat differ\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertTitleRepeat(JSON.parse(readFileSync(ROOTED(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
  process.stdout.write(`MARTIAN-AGENT-TITLE-REPEAT ${record.verdict}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
