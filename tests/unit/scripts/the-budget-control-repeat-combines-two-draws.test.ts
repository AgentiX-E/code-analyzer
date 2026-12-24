/**
 * **The matched-volume repeat combines two pre-registered control draws by their unweighted mean.** (R-337, §387)
 *
 * The unit suite drives `martian-budget-control-repeat.mjs` with synthetic matrices that reproduce the §385 control-1
 * pin: control 1 is 243 comments / 74 true positives / 0.3558 all-173 / 0.3491 Core, a single pull request holding the
 * corpus's 173 goldens (158 Core, 15 style). The four rule outcomes, the two-control mean, the spread, the pooled
 * secondary reading, the control-1 pin refusal and the tamper refusals are exercised.
 */
import { describe, expect, it } from 'vitest';

import type { RepeatRecord } from '../../../scripts/martian-budget-control-repeat.mjs';
import {
  CONTROL1_PIN,
  READING_VERSION,
  assertRepeat,
  repeatReading,
} from '../../../scripts/martian-budget-control-repeat.mjs';

const URL = 'https://example.test/pull/1';
// 173 goldens: 158 Core (bug) then 15 style.
const CATEGORIES: Record<string, string[]> = {
  [URL]: [
    ...Array.from({ length: 158 }, () => 'bug'),
    ...Array.from({ length: 15 }, () => 'style'),
  ],
};

/** One pull request, `goldens` 173, `comments` rows, `tpAll` distinct matches of which `tpCore` are Core goldens. */
function synthetic(comments: number, tpAll: number, tpCore: number) {
  const rows = Array.from({ length: comments }, (_, at) => {
    if (at < tpCore) return { matches: [at], emitted: true };
    if (at < tpAll) return { matches: [158 + (at - tpCore)], emitted: true };
    return { matches: [], emitted: true };
  });
  return { prs: { [URL]: { goldens: 173, tools: { 'agentix-e': { ranked: false, rows } } } } };
}

// The §385 control-1 reading: 243 comments / 74 TP / 70 Core TP.
const CONTROL1 = synthetic(243, 74, 70);
const CONTROL2_SAME = synthetic(243, 74, 70);

function read(gate = synthetic(245, 74, 70), control2 = CONTROL2_SAME) {
  return repeatReading({
    gate,
    control1: CONTROL1,
    control2,
    categories: CATEGORIES,
    source: { control1Run: '51558075566', control2Run: '51588128433' },
  });
}

describe('the budget-control repeat', () => {
  it('pins control 1 to its §385 reading and recomputes the two-control mean', () => {
    const record = read();
    expect(record.version).toBe(READING_VERSION);
    expect(record.controls[0]).toMatchObject(CONTROL1_PIN);
    expect(record.controls[0]?.coreF1).toBe(0.3491);
    expect(record.controls[0]?.run).toBe('51558075566');
    expect(record.controls[1]?.run).toBe('51588128433');
    expect(record.mean).toEqual({ all: 0.3558, core: 0.3491 });
    expect(record.spread).toEqual({ all: 0, core: 0 });
  });

  it('refuses a control 1 that does not reproduce the §385 pin', () => {
    expect(() =>
      repeatReading({
        gate: synthetic(245, 74, 70),
        control1: synthetic(242, 74, 70),
        control2: CONTROL2_SAME,
        categories: CATEGORIES,
      }),
    ).toThrow(/does not reproduce its §385 pin/);
  });

  it('maps the four pre-registered outcomes at the 0.0281 resolution', () => {
    expect(read(synthetic(245, 74, 70)).rule.name).toBe('volume');
    const selection = read(synthetic(245, 81, 77));
    expect(selection.rule.name).toBe('selection');
    expect(selection.delta.all).toBeGreaterThanOrEqual(0.0281);
    expect(selection.delta.core).toBeGreaterThanOrEqual(0.0281);
    const harms = read(synthetic(245, 68, 64));
    expect(harms.rule.name).toBe('gate-harms');
    expect(harms.delta.all).toBeLessThanOrEqual(-0.0281);
    const one = read(synthetic(245, 81, 70));
    expect(one.rule.name).toBe('inconclusive');
    expect(Math.abs(one.delta.core)).toBeLessThan(0.0281);
  });

  it('records the draw-to-draw spread and the pooled-count secondary reading', () => {
    const record = read(synthetic(245, 74, 70), synthetic(251, 80, 74));
    // control 2: 251 comments / 80 TP → F1 2*80/(251+173) = 0.3774; Core 2*74/(251+158) = 0.3619.
    expect(record.controls[1]?.f1).toBe(0.3774);
    expect(record.controls[1]?.coreF1).toBe(0.3619);
    expect(record.mean).toEqual({
      all: rate((0.3558 + 0.3774) / 2),
      core: rate((0.3491 + 0.3619) / 2),
    });
    expect(record.spread).toEqual({
      all: rate(0.3774 - 0.3558),
      core: rate(0.3619 - 0.3491),
    });
    // Pooled: comments 494, TP 154, goldens 346 → F1 308/840 = 0.3667; Core 144/(494+316) = 0.1778? no:
    // 2*144/(494+316) = 288/810 = 0.3556.
    expect(record.secondary.pooled.f1).toBe(0.3667);
    expect(record.secondary.pooled.coreF1).toBe(0.3556);
    expect(record.secondary.delta.all).toBe(rate(record.gate.f1 - 0.3667));
  });

  it('holds its own record to its arithmetic and refuses tampered fields', () => {
    const record = read(synthetic(245, 81, 77));
    expect(assertRepeat(record)).toContain('budget-control-repeat green');
    const cases: Array<[string, (copy: RepeatRecord) => void, RegExp]> = [
      ['version', (copy) => ((copy as { version: string }).version = 'other'), /version is/],
      [
        'mean',
        (copy) => ((copy as { mean: { all: number } }).mean.all = 0.5),
        /mean all does not recompute/,
      ],
      [
        'delta',
        (copy) => ((copy as { delta: { all: number } }).delta.all = 0.5),
        /delta all does not recompute/,
      ],
      [
        'verdict',
        (copy) => ((copy as { rule: { name: string } }).rule.name = 'volume'),
        /its own deltas give/,
      ],
      [
        'spread',
        (copy) => ((copy as { spread: { all: number } }).spread.all = 0.5),
        /spread all does not recompute/,
      ],
      [
        'pooled',
        (copy) =>
          ((copy as unknown as { secondary: { pooled: { f1: number } } }).secondary.pooled.f1 =
            0.9),
        /pooled all does not recompute/,
      ],
      [
        'control1',
        (copy) => {
          (copy.controls as unknown as Array<Record<string, number>>)[0]!['truePositives'] = 1;
        },
        /does not recompute|pin/,
      ],
      [
        'resolution',
        (copy) => ((copy as { resolution: number }).resolution = 0.01),
        /resolution differs/,
      ],
    ];
    for (const [name, mutate, pattern] of cases) {
      const copy = structuredClone(record) as RepeatRecord;
      mutate(copy);
      expect(() => assertRepeat(copy), name).toThrow(pattern);
    }
  });
});

function rate(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
