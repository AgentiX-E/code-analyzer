/**
 * **How many fresh runs a floor confirmation needs is read from the three committed draws before another is bought.**
 * (R-337, §388)
 *
 * The unit suite drives `martian-floor-power.mjs` with synthetic matrices: exact binomial rule tables, the pool-prefix
 * cell reading, deterministic PR bootstrap, draw-level summary, the lift arithmetic and the tamper refusals of the
 * committed record's own arithmetic and pins.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { FloorPowerRecord } from '../../../scripts/martian-floor-power.mjs';
import {
  BOOTSTRAP_RESAMPLES,
  BOOTSTRAP_SEED,
  READING_VERSION,
  assertFloorPower,
  atLeastKOfN,
  bootstrapOf,
  cellsOf,
  liftOf,
  powerProfile,
  rulesOf,
} from '../../../scripts/martian-floor-power.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const RECORD_PATH = join(ROOT, 'benchmarks', 'martian-floor-power.json');
const URL = 'https://example.test/pull/1';
// Two goldens: one bug (Core) and one style (outside Core).
const CATEGORIES: Record<string, string[]> = { [URL]: ['bug', 'style'] };

function matrix(rows: Array<{ matches: number[]; emitted?: boolean }>) {
  return { prs: { [URL]: { goldens: 2, tools: { 'agentix-e': { ranked: false, rows } } } } };
}

// One comment matching one of two goldens: F1 0.6667 on both denominators — clears both floors.
const CLEAR = matrix([{ matches: [0] }]);
// One comment matching nothing: F1 0 — clears nothing.
const MISS = matrix([{ matches: [] }]);

function committed(): FloorPowerRecord {
  return JSON.parse(readFileSync(RECORD_PATH, 'utf8')) as FloorPowerRecord;
}

type Loose = {
  version: string;
  floors: { all: number; core: number };
  sweep: Array<{ clears: number; readings: Array<{ f1: number }> }>;
  profiles: Record<
    string,
    {
      clears: number;
      probability: number;
      mean: { all: number; core: number };
      sd: { all: number; core: number };
      rules: { majority: { needed: { '0.80': number | null; '0.90': number | null } } };
      lift: { uniformToClearAll: number };
      draws: Array<{ f1: number; bootstrap?: unknown }>;
    }
  >;
};

describe('the confirmation power of the folded reading agent', () => {
  it('computes exact binomial probabilities, including the edges', () => {
    expect(atLeastKOfN(3, 2, 2 / 3)).toBeCloseTo(0.7407, 4);
    expect(atLeastKOfN(2, 1, 0.5)).toBeCloseTo(0.75, 6);
    expect(atLeastKOfN(1, 1, 0.5)).toBe(0.5);
    expect(atLeastKOfN(2, 3, 0.5)).toBe(0);
    expect(atLeastKOfN(3, 0, 0.5)).toBe(1);
  });

  it('names the draws a majority and a single-clearing rule need at the observed fraction', () => {
    const rules = rulesOf(2, 3);
    expect(rules.majority.needed).toEqual({ '0.80': 7, '0.90': 15 });
    expect(rules.any.needed).toEqual({ '0.80': 2, '0.90': 3 });
    expect(rules.majority.table).toHaveLength(6);
    const three = rules.majority.table[2]!;
    expect(three.n).toBe(3);
    expect(three.majority).toEqual({ k: 2, probability: 0.7407 });
    expect(three.any.probability).toBe(0.963);
  });

  it('reports no rule when no draw cleared, and the first draw when all did', () => {
    const none = rulesOf(0, 3);
    expect(none.majority.needed).toEqual({ '0.80': null, '0.90': null });
    expect(none.any.needed).toEqual({ '0.80': null, '0.90': null });
    expect(none.majority.table).toEqual([]);
    const all = rulesOf(3, 3);
    expect(all.majority.needed).toEqual({ '0.80': 1, '0.90': 1 });
    expect(all.any.needed).toEqual({ '0.80': 1, '0.90': 1 });
  });

  it('refuses a clearing fraction that cannot exist', () => {
    expect(() => rulesOf(4, 3)).toThrow(/cannot build a rule table/);
    expect(() => rulesOf(-1, 3)).toThrow(/cannot build a rule table/);
  });

  it('reads a numbered budget as a slice of the arrival pool and a null budget as the emitted rows', () => {
    const pool = matrix([{ matches: [0], emitted: false }, { matches: [] }, { matches: [1] }]);
    const emitted = cellsOf(pool, CATEGORIES, null);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ comments: 2, truePositives: 1 });
    const first = cellsOf(pool, CATEGORIES, 1);
    expect(first[0]).toMatchObject({ comments: 1, truePositives: 1 });
    const two = cellsOf(pool, CATEGORIES, 2);
    expect(two[0]).toMatchObject({ comments: 2, truePositives: 1 });
  });

  it('bootstraps pull requests deterministically with a finite interval', () => {
    const cells = [
      { comments: 1, truePositives: 1, goldens: 2, coreTruePositives: 1, coreGoldens: 1 },
      { comments: 2, truePositives: 0, goldens: 2, coreTruePositives: 0, coreGoldens: 1 },
    ];
    const first = bootstrapOf(cells, { resamples: 200, seed: 7 });
    const second = bootstrapOf(cells, { resamples: 200, seed: 7 });
    expect(first).toEqual(second);
    expect(first.resamples).toBe(200);
    expect(first.seed).toBe(7);
    expect(first.all.low).toBeLessThanOrEqual(first.all.high);
    expect(first.all.sd).toBeGreaterThanOrEqual(0);
    expect(first.core.low).toBeLessThanOrEqual(first.core.high);
    expect(() => bootstrapOf([], { resamples: 10 })).toThrow(/no cells/);
  });

  it('computes the uniform lift and the 95% single-run lift from the draws', () => {
    const clearAll = liftOf({
      draws: [
        { f1: 0.4, coreF1: 0.4 },
        { f1: 0.4, coreF1: 0.4 },
      ],
      mean: { all: 0.4, core: 0.4 },
      sd: { all: 0, core: 0 },
    });
    expect(clearAll.uniformToClearAll).toBe(0);
    expect(clearAll.forNinetyFivePercent.all).toBe(0);
    const short = liftOf({
      draws: [
        { f1: 0.38, coreF1: 0.4 },
        { f1: 0.38, coreF1: 0.4 },
      ],
      mean: { all: 0.38, core: 0.4 },
      sd: { all: 0.01, core: 0 },
    });
    expect(short.uniformToClearAll).toBe(0.0058);
    expect(short.forNinetyFivePercent.all).toBe(0.0222);
    expect(short.forNinetyFivePercent.core).toBe(0);
  });

  it('reads a profile from synthetic draws and separates two-of-three from none', () => {
    const two = powerProfile({
      matrices: { 'R-328': CLEAR, 'R-329': CLEAR, 'R-336': MISS },
      categories: CATEGORIES,
      budget: 1,
      seed: BOOTSTRAP_SEED,
    });
    expect(two.budget).toBe(1);
    expect(two.clears).toBe(2);
    expect(two.probability).toBe(0.6667);
    expect(two.mean.all).toBe(0.4445);
    expect(two.sd.all).toBe(0.3849);
    expect(two.range.all).toBe(0.6667);
    expect(two.rules.majority.needed).toEqual({ '0.80': 7, '0.90': 15 });
    expect(two.lift.uniformToClearAll).toBe(0.3858);
    const none = powerProfile({
      matrices: { 'R-328': MISS, 'R-329': MISS, 'R-336': MISS },
      categories: CATEGORIES,
      budget: 1,
      seed: BOOTSTRAP_SEED,
    });
    expect(none.clears).toBe(0);
    expect(none.probability).toBe(0);
    expect(none.rules.majority.needed).toEqual({ '0.80': null, '0.90': null });
    expect(none.lift.forNinetyFivePercent.all).toBe(0.3858);
  });

  it('refuses a profile missing a draw and cells that do not sum to the reading', () => {
    expect(() =>
      powerProfile({
        matrices: { 'R-328': CLEAR, 'R-329': CLEAR },
        categories: CATEGORIES,
        budget: 1,
      }),
    ).toThrow(/no matrix was supplied for R-336/);
  });

  it('holds the committed record green with its pinned readings', () => {
    const record = committed();
    const line = assertFloorPower(record);
    expect(record.version).toBe(READING_VERSION);
    expect(line).toContain('floor-power green');
    expect(line).toContain('clears 2/3');
    expect(line).toContain('0.3966 / 0.4007');
    expect(line).toContain('+0.0304');
    expect(BOOTSTRAP_RESAMPLES).toBe(1000);
    expect(BOOTSTRAP_SEED).toBe(386);
  });

  it('refuses tampered pins, probabilities, rule tables and lifts', () => {
    const cases: Array<[string, (record: Loose) => void, RegExp]> = [
      ['version', (r) => (r.version = 'other'), /version is/],
      ['draw f1', (r) => (r.profiles['budget-7']!.draws[0]!.f1 = 0.5), /f1 is/],
      ['clears', (r) => (r.profiles['budget-7']!.clears = 3), /clears count differs/],
      [
        'probability',
        (r) => (r.profiles['budget-7']!.probability = 1),
        /probability does not recompute/,
      ],
      [
        'rules',
        (r) => (r.profiles['budget-7']!.rules.majority.needed['0.80'] = 3),
        /rule tables do not recompute/,
      ],
      ['mean', (r) => (r.profiles['budget-7']!.mean.all = 0.5), /mean all does not recompute/],
      ['sd', (r) => (r.profiles['budget-7']!.sd.all = 0.5), /sd all does not recompute/],
      [
        'uniform lift',
        (r) => (r.profiles['budget-7']!.lift.uniformToClearAll = 0.1),
        /uniform lift is/,
      ],
      ['sweep clears', (r) => (r.sweep[3]!.clears = 3), /clears 3, pinned 2/],
      ['sweep reading', (r) => (r.sweep[0]!.readings[0]!.f1 = 0.9), /f1 does not recompute/],
      [
        'bootstrap',
        (r) => delete r.profiles['budget-7']!.draws[0]!.bootstrap,
        /has no bootstrap interval/,
      ],
      ['floors', (r) => (r.floors.all = 0.5), /floors differ/],
    ];
    for (const [name, mutate, expected] of cases) {
      const record = structuredClone(committed()) as unknown as Loose;
      mutate(record);
      expect(() => assertFloorPower(record as unknown as FloorPowerRecord), name).toThrow(expected);
    }
  });
});
