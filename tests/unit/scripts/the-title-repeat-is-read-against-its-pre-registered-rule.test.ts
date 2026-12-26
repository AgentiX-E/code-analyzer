/**
 * **The independent repeat of the title draw is read against the rule §423 fixed before it ran.** (R-356, §423)
 *
 * §422 read the first fresh title draw at 0.4128 / 0.4073 -> `title-floor-cleared` and forbade a default move before an
 * independent repeat. §423 pre-registered the repeat (same inputs, fresh run) and wrote the exact default move down in
 * advance. This file pins the committed record to the repeat's own files and the first draw, checks the pre-registered
 * configuration and acceptance checks, exercises both directions of the rule (including the default move), and refuses
 * a record that drifts from its own arithmetic or is not an independent draw.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { FLOORS } from '../../../scripts/martian-agent-order.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';
import { EXPECTED_CONFIGURATION } from '../../../scripts/martian-agent-title-draw.mjs';
import {
  assertTitleRepeat,
  DEFAULT_MOVE,
  renderTitleRepeat,
  TITLE_REPEAT_DECISIONS,
  TITLE_REPEAT_PINS,
  TITLE_REPEAT_VERSION,
  titleRepeatOf,
} from '../../../scripts/martian-agent-title-repeat.mjs';
import type { TitleRepeatRecord } from '../../../scripts/martian-agent-title-repeat.d.mts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const RECORD_PATH = join(ROOT, 'benchmarks', 'martian-agent-title-repeat.json');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const clone = (value: unknown) => JSON.parse(JSON.stringify(value)) as TitleRepeatRecord;
const rate = (value: number) => Math.round(value * 10_000) / 10_000;

const inputs = () => ({
  matrix: read(TITLE_REPEAT_PINS.matrix),
  harness: read(TITLE_REPEAT_PINS.harness),
  field: read(TITLE_REPEAT_PINS.field),
  first: read(TITLE_REPEAT_PINS.firstDraw),
  categories: goldenCategoriesOf(join(ROOT, TITLE_REPEAT_PINS.corpus)),
});

/** A copy of the committed record whose reading has `tp` / `coreTp` positives, consistently re-derived. */
function withPositives(base: TitleRepeatRecord, tp: number, coreTp: number): TitleRepeatRecord {
  const record = clone(base);
  const reading = record.reading;
  reading.truePositives = tp;
  reading.coreTruePositives = coreTp;
  reading.precision = rate(tp / reading.comments);
  reading.recall = rate(tp / reading.goldens);
  reading.f1 = rate((2 * tp) / (reading.comments + reading.goldens));
  reading.corePrecision = rate(coreTp / reading.comments);
  reading.coreRecall = rate(coreTp / reading.coreGoldens);
  reading.coreF1 = rate((2 * coreTp) / (reading.comments + reading.coreGoldens));
  const all = reading.f1 >= FLOORS.all;
  const core = reading.coreF1 >= FLOORS.core;
  const both = all && core;
  record.clears = { all, core, both };
  record.fieldRow = {
    ...(record.fieldRow ?? {
      candidates: reading.comments,
      tp,
      fp: reading.comments - tp,
      fn: reading.goldens - tp,
      precision: reading.precision,
      recall: reading.recall,
      f1: reading.f1,
    }),
    candidates: reading.comments,
    tp,
  };
  record.verdict = both ? TITLE_REPEAT_DECISIONS.cleared : TITLE_REPEAT_DECISIONS.missed;
  record.defaultMove = {
    moved: both,
    changes: [...(both ? DEFAULT_MOVE.cleared : DEFAULT_MOVE.missed)],
  };
  record.next = `${record.verdict}: synthetic direction`;
  return record;
}

describe('the title repeat is read against its pre-registered rule', () => {
  it('rebuilds the committed record byte for byte from the repeat files, the first draw and the golden corpus', () => {
    const record = titleRepeatOf(inputs());
    expect(renderTitleRepeat(record)).toBe(readFileSync(RECORD_PATH, 'utf8'));
  });

  it('pins the fresh run, the first draw, the pre-registered configuration, every acceptance check and the two floors', () => {
    const record = titleRepeatOf(inputs());
    expect(record.version).toBe(TITLE_REPEAT_VERSION);
    expect(record.section).toBe(423);
    expect(record.key).toBe('R-356');
    expect(record.run).toEqual({
      id: TITLE_REPEAT_PINS.run,
      artifact: TITLE_REPEAT_PINS.artifact,
    });
    expect(record.run.id).not.toBe(TITLE_REPEAT_PINS.firstRun);
    expect(record.firstDraw).toEqual({
      run: { id: TITLE_REPEAT_PINS.firstRun, artifact: TITLE_REPEAT_PINS.firstArtifact },
      verdict: 'title-floor-cleared',
      f1: 0.4128,
      coreF1: 0.4073,
    });
    expect(record.budget).toBe(7);
    expect(record.floors).toEqual(FLOORS);
    expect(record.configuration).toEqual({ ...EXPECTED_CONFIGURATION });
    expect(record.checks.map((check) => check.name)).toEqual([
      ...Object.keys(EXPECTED_CONFIGURATION),
      'armOptions.title',
      'prsScored',
      'prsWithoutDiff',
      'totalFindings',
      'field.run',
      'field.agentTitle',
      'field.corpus',
      'field.candidates',
      'field.truePositives',
      'field.f1',
    ]);
    expect(record.checks.every((check) => check.ok)).toBe(true);
    expect(record.source.pullRequests).toBe(50);
    expect(record.source.goldens).toBe(173);
    expect(record.source.coreGoldens).toBe(158);
    expect(record.reading.goldens).toBe(173);
    expect(record.reading.coreGoldens).toBe(158);
    const expected = record.clears.both
      ? TITLE_REPEAT_DECISIONS.cleared
      : TITLE_REPEAT_DECISIONS.missed;
    expect(record.verdict).toBe(expected);
    expect(record.defaultMove.moved).toBe(record.clears.both);
    expect(record.next.startsWith(record.verdict)).toBe(true);
  });

  it('applies the rule in both directions: a clearing repeat moves the default, a short one does not', () => {
    const base = read('benchmarks/martian-agent-title-repeat.json') as TitleRepeatRecord;
    expect(assertTitleRepeat(clone(base))).toContain('title repeat green:');
    const comments = base.reading.comments;
    const clearedTp = Math.ceil((FLOORS.all * (comments + 173)) / 2);
    const clearedCore = Math.ceil((FLOORS.core * (comments + 158)) / 2);
    const cleared = withPositives(base, clearedTp, Math.min(clearedCore, clearedTp));
    expect(cleared.clears.both).toBe(true);
    expect(cleared.verdict).toBe(TITLE_REPEAT_DECISIONS.cleared);
    expect(cleared.defaultMove).toEqual({ moved: true, changes: [...DEFAULT_MOVE.cleared] });
    expect(assertTitleRepeat(cleared)).toContain(`-> ${TITLE_REPEAT_DECISIONS.cleared}`);

    const missed = withPositives(base, 1, 1);
    expect(missed.clears.both).toBe(false);
    expect(missed.verdict).toBe(TITLE_REPEAT_DECISIONS.missed);
    expect(missed.defaultMove).toEqual({ moved: false, changes: [...DEFAULT_MOVE.missed] });
    expect(assertTitleRepeat(missed)).toContain(`-> ${TITLE_REPEAT_DECISIONS.missed}`);
  });

  it('refuses a record whose verdict, clears, default move, reading or configuration drifted', () => {
    const base = read('benchmarks/martian-agent-title-repeat.json') as TitleRepeatRecord;
    const cases: Array<[string, (record: TitleRepeatRecord) => void, RegExp]> = [
      [
        'version',
        (r) => (r.version = 'martian-agent-title-repeat-v0'),
        /unknown title repeat version/u,
      ],
      ['section', (r) => (r.section = 421), /not the section 423 title repeat/u],
      ['key', (r) => (r.key = 'R-355'), /not the section 423 title repeat/u],
      ['run', (r) => (r.run.id = '1'), /not the pinned repeat/u],
      ['artifact', (r) => (r.run.artifact = '0'), /not the pinned repeat/u],
      [
        'first draw run',
        (r) => (r.firstDraw.run.id = '1'),
        /does not carry the pinned §421 first draw/u,
      ],
      [
        'first draw verdict',
        (r) => (r.firstDraw.verdict = 'title-floor-missed'),
        /does not carry the pinned §421 first draw/u,
      ],
      ['budget', (r) => (r.budget = 6), /pre-registered budget/u],
      ['floors', (r) => (r.floors.all = 0.5), /two Martian floors/u],
      [
        'configuration',
        (r) => (r.configuration['agentTitle'] = 'off'),
        /pre-registered configuration \(agentTitle\)/u,
      ],
      [
        'failed check',
        (r) => (r.checks[0] = { ...r.checks[0]!, ok: false }),
        /carries a failed acceptance check/u,
      ],
      ['f1', (r) => (r.reading.f1 = 0.9999), /F1 is not its own two counts/u],
      ['coreF1', (r) => (r.reading.coreF1 = 0.9999), /Core F1 is not its own two counts/u],
      ['clears', (r) => (r.clears.both = !r.clears.both), /clears claim is not its own reading/u],
      [
        'verdict',
        (r) =>
          (r.verdict =
            r.verdict === TITLE_REPEAT_DECISIONS.cleared
              ? TITLE_REPEAT_DECISIONS.missed
              : TITLE_REPEAT_DECISIONS.cleared),
        /verdict is not the pre-registered rule/u,
      ],
      ['next', (r) => (r.next = 'later'), /next step does not name its own verdict/u],
      [
        'field row',
        (r) => (r.fieldRow = { ...r.fieldRow!, tp: r.fieldRow!.tp + 1 }),
        /field row is not the reading/u,
      ],
      [
        'default moved',
        (r) => (r.defaultMove.moved = !r.defaultMove.moved),
        /default move is not the verdict/u,
      ],
      [
        'default changes',
        (r) => (r.defaultMove.changes = ['invented']),
        /default move is not the §423 pre-registered one/u,
      ],
    ];
    for (const [name, mutate, pattern] of cases) {
      const record = clone(base);
      mutate(record);
      expect(() => assertTitleRepeat(record), name).toThrow(pattern);
    }
  });

  it('refuses a repeat whose run is the first draw or whose harness, field or first draw is not the pinned one', () => {
    const base = inputs();
    expect(() =>
      titleRepeatOf({ ...base, pin: { ...TITLE_REPEAT_PINS, run: TITLE_REPEAT_PINS.firstRun } }),
    ).toThrow(/not an independent draw/u);

    const committed = read('benchmarks/martian-agent-title-repeat.json') as TitleRepeatRecord;
    const notIndependent = clone(committed);
    notIndependent.run = {
      id: TITLE_REPEAT_PINS.firstRun,
      artifact: TITLE_REPEAT_PINS.firstArtifact,
    };
    expect(() =>
      assertTitleRepeat(notIndependent, {
        ...TITLE_REPEAT_PINS,
        run: TITLE_REPEAT_PINS.firstRun,
        artifact: TITLE_REPEAT_PINS.firstArtifact,
      }),
    ).toThrow(/not an independent draw/u);

    const offTitle = clone(base.harness) as { configuration: Record<string, unknown> };
    offTitle.configuration['agentTitle'] = 'off';
    expect(() => titleRepeatOf({ ...base, harness: offTitle })).toThrow(
      /does not match the pre-registered run: agentTitle/u,
    );

    const wrongField = clone(base.field) as unknown as { rows: Array<{ tp: number }> };
    wrongField.rows[0]!.tp += 1;
    expect(() => titleRepeatOf({ ...base, field: wrongField })).toThrow(
      /does not match the pre-registered run: field\.truePositives/u,
    );

    const missedFirst = clone(base.first) as { verdict: string };
    missedFirst.verdict = 'title-floor-missed';
    expect(() => titleRepeatOf({ ...base, first: missedFirst })).toThrow(
      /did not clear both floors/u,
    );
  });
});
