/**
 * **The wider reading budget is read against the incumbent three-draw mean, not only the floors.** (R-337, §389)
 *
 * The unit suite drives `martian-agent-recall.mjs` with synthetic folded matrices: the emitted-slice agreement, the
 * incumbent mean recomputed from three draws, and the three pre-registered verdicts — above-the-band, floor-clearing
 * inside the band, refused — from the same budget-7 reading.
 */
import { describe, expect, it } from 'vitest';

import {
  INCUMBENT_DRAWS,
  PROFILE_BUDGET,
  PROFILE_ROUNDS,
  agentRecallRecord,
  emittedAgreesWithSlice,
  incumbentOf,
} from '../../../scripts/martian-agent-recall.mjs';

describe('the reading-budget recall reading', () => {
  const URL = 'https://example.test/pull/1';
  // Two goldens: one Core (bug) and one style.
  const CATEGORIES: Record<string, string[]> = { [URL]: ['bug', 'style'] };

  function matrix(rows: Array<{ matches: number[]; emitted?: boolean }>) {
    return { prs: { [URL]: { goldens: 2, tools: { 'agentix-e': { ranked: false, rows } } } } };
  }

  it('accepts only an emitted set that is the arrival-ordered budget prefix', () => {
    const rows = [
      { matches: [0], emitted: true },
      { matches: [], emitted: true },
      { matches: [], emitted: false },
    ];
    expect(emittedAgreesWithSlice(matrix(rows), 2)).toBe(true);
    expect(emittedAgreesWithSlice(matrix(rows), 1)).toBe(false);
    expect(emittedAgreesWithSlice(matrix(rows), 7)).toBe(false);
  });

  it('recomputes the incumbent mean at budget 7 from the three committed shapes', () => {
    const clear = matrix([{ matches: [0], emitted: true }]);
    const miss = matrix([{ matches: [], emitted: true }]);
    const matrices = { 'R-328': clear, 'R-329': miss, 'R-336': clear };
    const incumbent = incumbentOf({ matrices, categories: CATEGORIES });
    expect(incumbent.draws.map((draw) => draw.draw)).toEqual(
      INCUMBENT_DRAWS.map((entry) => entry.draw),
    );
    expect(incumbent.draws.map((draw) => draw.f1)).toEqual([0.6667, 0, 0.6667]);
    expect(incumbent.mean).toEqual({ all: 0.4445, core: 0.6667 });
  });

  function build(fresh: ReturnType<typeof matrix>, incumbent: 'low' | 'high') {
    const matrices =
      incumbent === 'low'
        ? {
            'R-328': matrix([{ matches: [], emitted: true }]),
            'R-329': matrix([{ matches: [], emitted: true }]),
            'R-336': matrix([{ matches: [], emitted: true }]),
          }
        : {
            'R-328': matrix([{ matches: [0], emitted: true }]),
            'R-329': matrix([{ matches: [0], emitted: true }]),
            'R-336': matrix([{ matches: [0], emitted: true }]),
          };
    return agentRecallRecord({
      fresh,
      matrices,
      categories: CATEGORIES,
      meta: {
        run: '51589771126',
        matrix: 'fresh.json',
        harness: 'harness.json',
        field: 'field.json',
      },
      harness: null,
      field: null,
    });
  }

  it('records above-the-band when both denominators beat the incumbent mean', () => {
    const record = build(matrix([{ matches: [0], emitted: true }]), 'low');
    expect(record.budget).toBe(PROFILE_BUDGET);
    expect(record.rounds).toBe(PROFILE_ROUNDS);
    expect(record.reading.f1).toBe(0.6667);
    expect(record.reading.coreF1).toBe(1);
    expect(record.reading.emittedAgreesWithSlice).toBe(true);
    expect(record.incumbent.mean).toEqual({ all: 0, core: 0 });
    expect(record.verdict).toBe('above-the-band');
    expect(record.rule.name).toBe('above-the-band');
    expect(record.statement).toContain('above-the-band');
    expect(record.agent).toBeNull();
  });

  it('records floor-clearing when the floors clear inside the incumbent band', () => {
    const record = build(matrix([{ matches: [0], emitted: true }]), 'high');
    expect(record.incumbent.mean).toEqual({ all: 0.6667, core: 1 });
    expect(record.reading.clearsFloors).toBe(true);
    expect(record.verdict).toBe('floor-clearing');
  });

  it('refuses a fresh run that misses either floor', () => {
    const record = build(matrix([{ matches: [], emitted: true }]), 'high');
    expect(record.reading.clearsFloors).toBe(false);
    expect(record.verdict).toBe('refused');
  });

  it('refuses a fresh matrix whose emitted rows are not its budget-7 slice', () => {
    const rows = [
      { matches: [0], emitted: false },
      { matches: [0], emitted: true },
    ];
    expect(() => build(matrix(rows), 'low')).toThrow(/arrival-ordered budget-7 prefix/);
  });
});
