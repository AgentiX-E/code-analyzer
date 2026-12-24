/**
 * **The volume-matched shipped control arm is read by the rule §385 pre-registered.** (R-335, §385)
 *
 * The unit suite drives `martian-budget-control.mjs` with synthetic matrices: identical arms fire the volume rule,
 * an arm whose gate selects more goldens fires the selection rule, one that selects fewer fires gate-harms, and a
 * delta that clears only one denominator is inconclusive. Every count, rate and floor verdict is recomputed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FLOORS,
  READING_VERSION,
  RESOLUTION,
  assertBudgetControl,
  budgetControlReading,
  readingOf,
} from '../../../scripts/martian-budget-control.mjs';

const URL = 'https://example.test/pull/1';
// Five bug goldens (indices 0..4, Core) and five style goldens (5..9, outside Core).
const CATEGORIES: Record<string, string[]> = {
  [URL]: [...Array<string>(5).fill('bug'), ...Array<string>(5).fill('style')],
};

function matrix(rows: Array<{ matches: number[]; emitted?: boolean }>) {
  return { prs: { [URL]: { goldens: 10, tools: { 'agentix-e': { ranked: true, rows } } } } };
}

const BOTH = matrix([{ matches: [0] }, { matches: [5] }]);
const CORE_ONLY = matrix([{ matches: [0] }, { matches: [] }]);
const STYLE_ONLY = matrix([{ matches: [] }, { matches: [5] }]);
const EMPTY = matrix([{ matches: [] }, { matches: [] }]);

function read(gate: unknown, control: unknown, shipped: unknown = BOTH) {
  return budgetControlReading({ gate, control, shipped, categories: CATEGORIES });
}

describe('the control reading and its rule', () => {
  it('takes its resolution from the promotion rule instead of a literal', () => {
    const rule = JSON.parse(
      readFileSync(
        join(
          import.meta.dirname,
          '..',
          '..',
          '..',
          'packages',
          'intelligence',
          'config',
          'promotion-rule.json',
        ),
        'utf8',
      ),
    ) as { minimumDelta: number };
    expect(RESOLUTION).toBe(rule.minimumDelta);
  });

  it('reads all-173 and Core-158 from the same verdicts', () => {
    expect(readingOf(BOTH, CATEGORIES)).toEqual({
      comments: 2,
      truePositives: 2,
      goldens: 10,
      precision: 1,
      recall: 0.2,
      f1: 0.3333,
      coreComments: 2,
      coreTruePositives: 1,
      coreGoldens: 5,
      corePrecision: 0.5,
      coreRecall: 0.2,
      coreF1: 0.2857,
    });
  });

  it('drops rows the matrix marks as not emitted and slices ranked rows by budget', () => {
    const pool = matrix([{ matches: [0], emitted: false }, { matches: [1] }, { matches: [2] }]);
    expect(readingOf(pool, CATEGORIES)).toMatchObject({ comments: 2, truePositives: 2 });
    expect(readingOf(pool, CATEGORIES, { budget: 1 })).toMatchObject({
      comments: 1,
      truePositives: 1,
    });
  });

  it('fires the volume rule when the gate and the matched-volume control agree', () => {
    const record = read(BOTH, BOTH);
    expect(record.version).toBe(READING_VERSION);
    expect(record.delta).toEqual({ all: 0, core: 0 });
    expect(record.rule.name).toBe('volume');
    expect(record.rule.text).toContain('volume alone');
    expect(assertBudgetControl(record)).toContain('rule volume');
  });

  it('fires the selection rule when the gate selects more goldens at the same volume', () => {
    const record = read(BOTH, EMPTY);
    expect(record.delta).toEqual({ all: 0.3333, core: 0.2857 });
    expect(record.delta.all).toBeGreaterThanOrEqual(RESOLUTION);
    expect(record.rule.name).toBe('selection');
  });

  it('fires gate-harms when the control selects more goldens than the gate', () => {
    const record = read(EMPTY, BOTH);
    expect(record.delta).toEqual({ all: -0.3333, core: -0.2857 });
    expect(record.rule.name).toBe('gate-harms');
  });

  it('fires inconclusive when exactly one denominator clears the resolution', () => {
    // Gate keeps a Core golden (index 0), control keeps a style golden (index 5): all-173 ties, Core leads.
    const record = read(CORE_ONLY, STYLE_ONLY);
    expect(record.delta).toEqual({ all: 0, core: 0.2857 });
    expect(record.rule.name).toBe('inconclusive');
  });

  it('reports the floor verdicts from each arm and the budget re-cut forecast', () => {
    const shipped = matrix([
      { matches: [0] },
      { matches: [5] },
      { matches: [1] },
      { matches: [2] },
      { matches: [3] },
      { matches: [4] },
    ]);
    const record = read(BOTH, BOTH, shipped);
    expect(record.gate.clearsBothFloors).toBe(false);
    expect(record.forecast.shippedAtTwelve).toMatchObject({ comments: 6, truePositives: 6 });
    expect(record.forecast.budget4).toMatchObject({ comments: 4 });
    expect(record.forecast.budget5).toMatchObject({ comments: 5 });
    expect(record.floors).toEqual(FLOORS);
    expect(record.source.pullRequests).toBe(1);
  });
});

describe('the record refuses tampering', () => {
  it('refuses a delta or rule that its own arms do not produce', () => {
    const record = read(BOTH, EMPTY);
    expect(() =>
      assertBudgetControl({
        ...record,
        delta: { all: 0.1, core: 0.1 },
        rule: { name: 'volume', text: '' },
      }),
    ).toThrow(/delta is not gate minus control/);
    expect(() =>
      assertBudgetControl({ ...record, rule: { name: 'volume', text: 'tampered' } }),
    ).toThrow(/rule named is not the rule/);
  });

  it('refuses a row whose F1 is not its own counts or whose floor verdict is wrong', () => {
    const record = read(BOTH, BOTH);
    expect(() => assertBudgetControl({ ...record, gate: { ...record.gate, f1: 0.9 } })).toThrow(
      /all F1 is not its own two counts/,
    );
    expect(() =>
      assertBudgetControl({
        ...record,
        control: { ...record.control, clearsBothFloors: true },
      }),
    ).toThrow(/floor verdict/);
    expect(() => assertBudgetControl({ ...record, version: 'other' })).toThrow(
      /unknown reading version/,
    );
  });

  it('refuses a forecast that claims more budget-4 comments than the matrix holds', () => {
    const record = read(BOTH, BOTH);
    expect(() =>
      assertBudgetControl({
        ...record,
        forecast: { ...record.forecast, budget4: { ...record.forecast.budget4, comments: 99 } },
      }),
    ).toThrow(/budget-4 forecast emits more/);
  });
});
