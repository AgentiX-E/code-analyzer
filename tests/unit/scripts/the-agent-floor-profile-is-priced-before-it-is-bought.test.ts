/**
 * **The reading agent's folded arm at emission budget 7 is priced before it is bought.** (R-336, §386)
 *
 * The unit suite drives `martian-agent-floor.mjs` with synthetic matrices: the emitted filter, the raw-pool budget
 * slice, the both-denominator arithmetic, a sweep that singles out one budget, a sweep that clears nothing or clears
 * more than one, and the tamper refusals of the committed record's own arithmetic and discovery.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BUDGETS,
  FLOORS,
  PROFILE_BUDGET,
  READING_VERSION,
  assertAgentFloor,
  confirmationOf,
  curveOf,
  floorDiscovery,
  readingAt,
} from '../../../scripts/martian-agent-floor.mjs';

const URL = 'https://example.test/pull/1';
// Three goldens: two bug (Core) and one style (outside Core).
const CATEGORIES: Record<string, string[]> = { [URL]: ['bug', 'bug', 'style'] };

function matrix(rows: Array<{ matches: number[]; emitted?: boolean }>) {
  return { prs: { [URL]: { goldens: 3, tools: { 'agentix-e': { ranked: false, rows } } } } };
}

// Two crediting rows followed by ten rows that credit nothing.
const CROWDED = matrix([
  { matches: [0] },
  { matches: [1] },
  ...Array.from({ length: 10 }, () => ({ matches: [] })),
]);
const SMALL = matrix([{ matches: [0] }, { matches: [1] }]);

const RECORD = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '..', '..', '..', 'benchmarks', 'martian-agent-floor.json'),
    'utf8',
  ),
) as {
  version: string;
  floors: { all: number; core: number };
  budgets: number[];
  curves: Array<{
    key: string;
    fold: boolean;
    run: string;
    points: Array<Record<string, unknown>>;
  }>;
  discovery: {
    clearing: Record<string, number[]>;
    dualClearing: number[];
    profile: number | null;
    statement: string;
  };
  confirmation: {
    verdict: string;
    reading: {
      comments: number;
      truePositives: number;
      f1: number;
      coreTruePositives: number;
      coreF1: number;
      clearsFloors: boolean;
      budget: number;
    };
    curve: Array<{ budget: number; comments: number; truePositives: number }>;
  } | null;
};

describe('the budget reading and the sweep', () => {
  it('reads all-173 and Core-158 from the same verdicts', () => {
    expect(readingAt({ matrix: SMALL, categories: CATEGORIES, budget: null })).toEqual({
      comments: 2,
      truePositives: 2,
      goldens: 3,
      precision: 1,
      recall: 0.6667,
      f1: 0.8,
      coreComments: 2,
      coreTruePositives: 2,
      coreGoldens: 2,
      corePrecision: 1,
      coreRecall: 1,
      coreF1: 1,
      clearsFloors: true,
    });
  });

  it('drops rows the matrix marks as not emitted when it reads the emitted set', () => {
    const pool = matrix([{ matches: [], emitted: false }, { matches: [0] }]);
    expect(readingAt({ matrix: pool, categories: CATEGORIES, budget: null })).toMatchObject({
      comments: 1,
      truePositives: 1,
    });
  });

  it('slices the committed pool at the budget in arrival order, gate before budget', () => {
    const pool = matrix([{ matches: [], emitted: false }, { matches: [0] }]);
    // Budget 1 of the pool is the first row, which credits nothing; the emitted set is a different question.
    expect(readingAt({ matrix: pool, categories: CATEGORIES, budget: 1 })).toMatchObject({
      comments: 1,
      truePositives: 0,
      f1: 0,
      clearsFloors: false,
    });
    expect(readingAt({ matrix: CROWDED, categories: CATEGORIES, budget: 1 })).toMatchObject({
      comments: 1,
      truePositives: 1,
      f1: 0.5,
      coreF1: 0.6667,
      clearsFloors: true,
    });
  });

  it('records a floor verdict from the two counts it actually has', () => {
    expect(readingAt({ matrix: CROWDED, categories: CATEGORIES, budget: 12 })).toMatchObject({
      comments: 12,
      truePositives: 2,
      f1: 0.2667,
      coreF1: 0.2857,
      clearsFloors: false,
    });
  });

  it('returns one curve point per budget in the order it was asked', () => {
    const points = curveOf({ matrix: CROWDED, categories: CATEGORIES, budgets: [12, 1] });
    expect(points.map((point) => point.budget)).toEqual([12, 1]);
    expect(points.map((point) => point.clearsFloors)).toEqual([false, true]);
  });

  it('refuses a pull request the golden corpus does not hold and a matrix with no rows', () => {
    expect(() => readingAt({ matrix: SMALL, categories: {}, budget: null })).toThrow(
      /which the golden corpus does not hold/,
    );
    expect(() =>
      readingAt({
        matrix: { prs: { [URL]: { goldens: 3, tools: { 'agentix-e': { rows: null } } } } },
        categories: CATEGORIES,
        budget: null,
      }),
    ).toThrow(/no agentix-e rows/);
    expect(() => readingAt({ matrix: { prs: {} }, categories: CATEGORIES, budget: null })).toThrow(
      /no pull requests/,
    );
  });
});

describe('the discovery names one budget or none', () => {
  it('names the single budget that clears both floors on both folded pools', () => {
    const record = floorDiscovery({
      unfolded: SMALL,
      folded: CROWDED,
      foldedRepeat: CROWDED,
      categories: CATEGORIES,
      budgets: [1, 12],
    });
    expect(record.version).toBe(READING_VERSION);
    expect(record.discovery.clearing).toEqual({ 'R-320': [1, 12], 'R-328': [1], 'R-329': [1] });
    expect(record.discovery.dualClearing).toEqual([1]);
    expect(record.discovery.profile).toBe(1);
    expect(record.discovery.statement).toContain('budget 1 is the only budget of 2');
    expect(record.confirmation).toBeNull();
    expect(record.curves.map((curve) => curve.key)).toEqual(['R-320', 'R-328', 'R-329']);
    expect(record.curves.map((curve) => curve.fold)).toEqual([false, true, true]);
  });

  it('names no profile when more than one budget clears on both folded pools', () => {
    const record = floorDiscovery({
      unfolded: SMALL,
      folded: SMALL,
      foldedRepeat: SMALL,
      categories: CATEGORIES,
      budgets: [1, 12],
    });
    expect(record.discovery.dualClearing).toEqual([1, 12]);
    expect(record.discovery.profile).toBeNull();
    expect(record.discovery.statement).toContain('more than one budget');
  });

  it('names no profile when no budget clears on both folded pools', () => {
    const empty = matrix(Array.from({ length: 12 }, () => ({ matches: [] })));
    const record = floorDiscovery({
      unfolded: empty,
      folded: empty,
      foldedRepeat: empty,
      categories: CATEGORIES,
      budgets: [1, 12],
    });
    expect(record.discovery.dualClearing).toEqual([]);
    expect(record.discovery.profile).toBeNull();
    expect(record.discovery.statement).toBe(
      'no budget of the sweep (1–12) clears both floors on both folded pools',
    );
  });
});

describe('the committed record refuses tampering', () => {
  it('asserts the discovery and the pinned readings of the committed record', () => {
    expect(RECORD.version).toBe(READING_VERSION);
    expect(RECORD.floors).toEqual(FLOORS);
    expect(RECORD.budgets).toEqual([...BUDGETS]);
    expect(RECORD.discovery.profile).toBe(PROFILE_BUDGET);
    expect(RECORD.discovery.dualClearing).toEqual([PROFILE_BUDGET]);
    const summary = assertAgentFloor(RECORD);
    expect(summary).toContain('budget 7 is the only dual-clearing budget');
    expect(summary).toContain('R-328 0.4251 / 0.4326');
    expect(summary).toContain('R-329 0.3862 / 0.3795');
  });

  it('refuses a point whose F1 or floor verdict is not its own counts', () => {
    const record = structuredClone(RECORD) as typeof RECORD;
    (record.curves[1]!.points[3]! as { f1: number }).f1 = 0.9;
    expect(() => assertAgentFloor(record)).toThrow(/F1 is not its own two counts/);
    const flagged = structuredClone(RECORD) as typeof RECORD;
    (flagged.curves[2]!.points[3]! as { clearsFloors: boolean }).clearsFloors = false;
    expect(() => assertAgentFloor(flagged)).toThrow(/claims a verdict its own floors deny/);
  });

  it('refuses a discovery its own curves deny', () => {
    const clearing = structuredClone(RECORD) as typeof RECORD;
    clearing.discovery.clearing['R-329'] = [];
    expect(() => assertAgentFloor(clearing)).toThrow(/clearing budgets its own curves deny/);
    const profile = structuredClone(RECORD) as typeof RECORD;
    profile.discovery.profile = 8;
    expect(() => assertAgentFloor(profile)).toThrow(/does not single out/);
    const version = structuredClone(RECORD) as typeof RECORD;
    version.version = 'other';
    expect(() => assertAgentFloor(version)).toThrow(/unknown reading version/);
  });

  it('refuses a curve, a floors block or a budget sweep that lost its shape', () => {
    const short = structuredClone(RECORD) as typeof RECORD;
    short.curves.pop();
    expect(() => assertAgentFloor(short)).toThrow(/one curve per committed pool/);
    const floors = structuredClone(RECORD) as typeof RECORD;
    floors.floors = { all: 0.3, core: 0.3 };
    expect(() => assertAgentFloor(floors)).toThrow(/unchanged Martian floors/);
    const budgets = structuredClone(RECORD) as typeof RECORD;
    budgets.budgets = [4, 5];
    expect(() => assertAgentFloor(budgets)).toThrow(/whole budget sweep/);
  });

  it('records the refused fresh confirmation and its own arithmetic', () => {
    const record = structuredClone(RECORD) as typeof RECORD;
    expect(record.confirmation).not.toBeNull();
    const confirmation = record.confirmation!;
    expect(confirmation.verdict).toBe('refused');
    expect(confirmation.reading).toMatchObject({
      comments: 160,
      truePositives: 63,
      f1: 0.3784,
      coreTruePositives: 62,
      coreF1: 0.3899,
      clearsFloors: false,
      budget: 7,
    });
    expect(assertAgentFloor(record)).toContain('51567938800 refused');
  });

  it('refuses a tampered confirmation or a confirmation whose reading is not its own slice', () => {
    const record = structuredClone(RECORD) as typeof RECORD;
    type Mutable = {
      verdict: string;
      reading: { [key: string]: unknown };
      curve: readonly unknown[];
    };
    const verdict = structuredClone(record) as typeof RECORD;
    (verdict.confirmation as unknown as Mutable).verdict = 'clears-floors';
    expect(() => assertAgentFloor(verdict)).toThrow(/verdict is not the one its own reading gives/);
    const counts = structuredClone(record) as typeof RECORD;
    (counts.confirmation as unknown as Mutable).reading['f1'] = 0.9;
    expect(() => assertAgentFloor(counts)).toThrow(/F1 is not its own two counts/);
    const budget = structuredClone(record) as typeof RECORD;
    (budget.confirmation as unknown as Mutable).reading = {
      ...(record.confirmation!.reading as unknown as Record<string, unknown>),
      budget: 8,
    };
    expect(() => assertAgentFloor(budget)).toThrow(/named profile budget/);
    const curve = structuredClone(record) as typeof RECORD;
    (curve.confirmation as unknown as Mutable).curve = [];
    expect(() => assertAgentFloor(curve)).toThrow(/not its own curve at the profile budget/);
  });

  it('refuses a fresh matrix whose emitted rows are not its budget slice', () => {
    const discovery = floorDiscovery({
      unfolded: SMALL,
      folded: CROWDED,
      foldedRepeat: CROWDED,
      categories: CATEGORIES,
      budgets: [1, 12],
    });
    // The fresh pool's only row is not emitted, but it is the row a budget-1 slice would post.
    const mismatched = matrix([{ matches: [0], emitted: false }]);
    expect(() =>
      confirmationOf({
        record: discovery,
        fresh: mismatched,
        categories: CATEGORIES,
        meta: { run: '1', head: 'abc', preRegistration: 'abc' },
      }),
    ).toThrow(/do not equal its budget-1 slice/);
    const matched = matrix([{ matches: [0] }]);
    const confirmation = confirmationOf({
      record: discovery,
      fresh: matched,
      categories: CATEGORIES,
      meta: { run: '1', head: 'abc', preRegistration: 'abc' },
    });
    expect(confirmation.verdict).toBe('clears-floors');
    expect(confirmation.reading).toMatchObject({ comments: 1, truePositives: 1, budget: 1 });
    expect(() =>
      confirmationOf({ record: discovery, fresh: matched, categories: CATEGORIES, meta: null }),
    ).toThrow(/run metadata/);
  });
});
