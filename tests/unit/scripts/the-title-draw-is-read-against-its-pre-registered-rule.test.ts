/**
 * **The paid title draw is read against the rule §421 fixed before it ran.** (R-355, §421)
 *
 * §420 priced the title at $0 (`title-open`), §421 made it a recorded knob and pre-registered one fresh paid
 * single-pass folded budget-7 draw with it on. This file pins the committed record to the draw's own files (matrix,
 * harness artifact, field record and golden corpus), checks the pre-registered configuration and acceptance checks,
 * exercises both directions of the rule, and refuses a record that drifts from its own arithmetic.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { FLOORS } from '../../../scripts/martian-agent-order.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';
import {
  assertTitleDraw,
  EXPECTED_CONFIGURATION,
  renderTitleDraw,
  TITLE_DRAW_DECISIONS,
  TITLE_DRAW_PINS,
  TITLE_DRAW_VERSION,
  titleDrawOf,
} from '../../../scripts/martian-agent-title-draw.mjs';

import type { TitleDrawRecord } from '../../../scripts/martian-agent-title-draw.d.mts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const RECORD_PATH = join(ROOT, 'benchmarks', 'martian-agent-title-draw.json');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const clone = (value: unknown) => JSON.parse(JSON.stringify(value)) as TitleDrawRecord;
const rate = (value: number) => Math.round(value * 10_000) / 10_000;

const inputs = () => ({
  matrix: read(TITLE_DRAW_PINS.matrix),
  harness: read(TITLE_DRAW_PINS.harness),
  field: read(TITLE_DRAW_PINS.field),
  categories: goldenCategoriesOf(join(ROOT, TITLE_DRAW_PINS.corpus)),
});

/** A copy of the committed record whose reading has `tp` / `coreTp` positives, consistently re-derived. */
function withPositives(base: TitleDrawRecord, tp: number, coreTp: number): TitleDrawRecord {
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
  record.verdict = both ? TITLE_DRAW_DECISIONS.cleared : TITLE_DRAW_DECISIONS.missed;
  record.next = `${record.verdict}: synthetic direction`;
  return record;
}

describe('the title draw is read against its pre-registered rule', () => {
  it('rebuilds the committed record byte for byte from the draw files and the golden corpus', () => {
    const record = titleDrawOf(inputs());
    expect(renderTitleDraw(record)).toBe(readFileSync(RECORD_PATH, 'utf8'));
  });

  it('pins the run, the pre-registered configuration, every acceptance check and the two floors', () => {
    const record = titleDrawOf(inputs());
    expect(record.version).toBe(TITLE_DRAW_VERSION);
    expect(record.section).toBe(421);
    expect(record.key).toBe('R-355');
    expect(record.run).toEqual({
      id: TITLE_DRAW_PINS.run,
      artifact: TITLE_DRAW_PINS.artifact,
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
      ? TITLE_DRAW_DECISIONS.cleared
      : TITLE_DRAW_DECISIONS.missed;
    expect(record.verdict).toBe(expected);
    expect(record.next.startsWith(record.verdict)).toBe(true);
  });

  it('applies the rule in both directions: a clearing reading clears and a short reading misses', () => {
    const base = read('benchmarks/martian-agent-title-draw.json') as TitleDrawRecord;
    expect(assertTitleDraw(clone(base))).toContain('title draw green:');
    const comments = base.reading.comments;
    const clearedTp = Math.ceil((FLOORS.all * (comments + 173)) / 2);
    const clearedCore = Math.ceil((FLOORS.core * (comments + 158)) / 2);
    const cleared = withPositives(base, clearedTp, Math.min(clearedCore, clearedTp));
    expect(cleared.clears.both).toBe(true);
    expect(cleared.verdict).toBe(TITLE_DRAW_DECISIONS.cleared);
    expect(assertTitleDraw(cleared)).toContain(`-> ${TITLE_DRAW_DECISIONS.cleared}`);

    const missed = withPositives(base, 1, 1);
    expect(missed.clears.both).toBe(false);
    expect(missed.verdict).toBe(TITLE_DRAW_DECISIONS.missed);
    expect(assertTitleDraw(missed)).toContain(`-> ${TITLE_DRAW_DECISIONS.missed}`);
  });

  it('refuses a record whose verdict, clears, reading or configuration drifted', () => {
    const base = read('benchmarks/martian-agent-title-draw.json') as TitleDrawRecord;
    const cases: Array<[string, (record: TitleDrawRecord) => void, RegExp]> = [
      [
        'version',
        (r) => (r.version = 'martian-agent-title-draw-v0'),
        /unknown title draw version/u,
      ],
      ['section', (r) => (r.section = 420), /not the section 421 title draw/u],
      ['run', (r) => (r.run.id = '1'), /not the pinned run/u],
      ['artifact', (r) => (r.run.artifact = '0'), /not the pinned run/u],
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
            r.verdict === TITLE_DRAW_DECISIONS.cleared
              ? TITLE_DRAW_DECISIONS.missed
              : TITLE_DRAW_DECISIONS.cleared),
        /verdict is not the pre-registered rule/u,
      ],
      ['next', (r) => (r.next = 'later'), /next step does not name its own verdict/u],
      [
        'field row',
        (r) => (r.fieldRow = { ...r.fieldRow!, tp: r.fieldRow!.tp + 1 }),
        /field row is not the reading/u,
      ],
    ];
    for (const [name, mutate, pattern] of cases) {
      const record = clone(base);
      mutate(record);
      expect(() => assertTitleDraw(record), name).toThrow(pattern);
    }
  });

  it('refuses a draw whose harness or field record is not the pre-registered run', () => {
    const base = inputs();
    const offTitle = clone(base.harness) as {
      configuration: Record<string, unknown>;
    };
    offTitle.configuration['agentTitle'] = 'off';
    expect(() => titleDrawOf({ ...base, harness: offTitle })).toThrow(
      /does not match the pre-registered run: agentTitle/u,
    );

    const wrongField = clone(base.field) as unknown as { rows: Array<{ tp: number }> };
    wrongField.rows[0]!.tp += 1;
    expect(() => titleDrawOf({ ...base, field: wrongField })).toThrow(
      /does not match the pre-registered run: field\.truePositives/u,
    );
  });
});
