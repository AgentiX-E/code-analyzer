/**
 * **The cheapest per-pass budget a two-pass arm can carry is priced from the committed draws at $0.** (R-344, §405)
 *
 * The unit suite drives `martian-two-pass-budget.mjs` with synthetic two-pull-request matrices: the merged curve over
 * per-pass budgets, the smallest clearing budget, the best clearing budget, the comment saving against budget 7, the
 * decision rule and every tamper the record's assertion refuses.
 */
import { describe, expect, it } from 'vitest';

import {
  BUDGETS,
  BUDGET_VERSION,
  FRESH_ARMS,
  FRESH_VERDICTS,
  REFERENCE_BUDGET,
  VERDICTS,
  assertTwoPassBudget,
  bestClearingOf,
  budgetCurve,
  clearingOfFresh,
  costOf,
  decisionOf,
  freshOf,
  minimumClearingOf,
  twoPassBudgetRecord,
} from '../../../scripts/martian-two-pass-budget.mjs';
import { readingAt } from '../../../scripts/martian-agent-floor.mjs';
import { mergePair } from '../../../scripts/martian-two-pass-price.mjs';

const A = 'https://example.test/org/repo/pull/1';
const B = 'https://example.test/org/repo/pull/2';

const CATEGORIES: Record<string, string[]> = {
  [A]: ['bug', 'bug'],
  [B]: ['bug', 'bug'],
};

type Row = { path: string; matches: number[] };

function matrixOf(rowsByPr: Record<string, Row[]>): { prs: Record<string, unknown> } {
  const prs: Record<string, unknown> = {};
  for (const url of [A, B]) {
    prs[url] = {
      goldens: CATEGORIES[url]?.length ?? 0,
      tools: { 'agentix-e': { ranked: false, rows: rowsByPr[url] ?? [] } },
    };
  }
  return { prs };
}

const FILLERS: Row[] = Array.from({ length: 5 }, (_, at) => ({
  path: `src/f${String(at + 3)}.ts`,
  matches: [],
}));

const MATRIX_A = matrixOf({
  [A]: [{ path: 'src/x.ts', matches: [0] }, { path: 'src/y.ts', matches: [1] }, ...FILLERS],
  [B]: [{ path: 'src/z.ts', matches: [] }],
});
const MATRIX_B = matrixOf({
  [A]: [{ path: 'src/x.ts', matches: [0] }, { path: 'src/w.ts', matches: [1] }, ...FILLERS],
  [B]: [
    { path: 'src/z.ts', matches: [3] },
    { path: 'src/v.ts', matches: [1] },
  ],
});
const EMPTY_MATRIX = matrixOf({ [A]: [], [B]: [] });
const FRESH_MATRIX = matrixOf({
  [A]: [
    { path: 'src/x.ts', matches: [0] },
    { path: 'src/y.ts', matches: [1] },
  ],
  [B]: [{ path: 'src/z.ts', matches: [0] }],
});

describe('the merged curve re-cuts both draws at each per-pass budget', () => {
  const curve = budgetCurve({ a: MATRIX_A, b: MATRIX_B, categories: CATEGORIES });

  it('names every budget from 1 to 7 in order', () => {
    expect(curve.map((point) => point.budget)).toEqual([...BUDGETS]);
  });

  it('slices each pass to the budget before merging per file', () => {
    const one = curve.find((point) => point.budget === 1);
    expect(one).toBeDefined();
    expect(one?.comments).toBe(2);
    expect(one?.truePositives).toBe(2);
    expect(one?.f1).toBe(0.6667);
    expect(one?.coreF1).toBe(0.3333);
    expect(one?.clearsFloors).toBe(false);

    const two = curve.find((point) => point.budget === 2);
    expect(two?.comments).toBe(5);
    expect(two?.truePositives).toBe(4);
    expect(two?.f1).toBe(0.8889);
    expect(two?.coreF1).toBe(0.6667);
    expect(two?.clearsFloors).toBe(true);

    const seven = curve.find((point) => point.budget === 7);
    expect(seven?.comments).toBe(10);
    expect(seven?.clearsFloors).toBe(true);
  });

  it('matches the merge the price used at the reference budget', () => {
    const paired = mergePair({ a: MATRIX_A, b: MATRIX_B, categories: CATEGORIES, budget: 7 });
    const seven = curve.find((point) => point.budget === REFERENCE_BUDGET);
    expect(seven?.comments).toBe(paired.comments);
    expect(seven?.truePositives).toBe(paired.truePositives);
    expect(seven?.f1).toBe(paired.f1);
    expect(seven?.coreF1).toBe(paired.coreF1);
  });
});

describe('the smallest and the best clearing budget come from the curve', () => {
  const curve = budgetCurve({ a: MATRIX_A, b: MATRIX_B, categories: CATEGORIES });

  it('names the smallest budget that clears both floors and the best one by F1', () => {
    expect(minimumClearingOf(curve)).toBe(2);
    expect(bestClearingOf(curve)).toEqual({ budget: 2, f1: 0.8889, coreF1: 0.6667 });
    expect(
      minimumClearingOf(budgetCurve({ a: EMPTY_MATRIX, b: EMPTY_MATRIX, categories: CATEGORIES })),
    ).toBeNull();
    expect(
      bestClearingOf(budgetCurve({ a: EMPTY_MATRIX, b: EMPTY_MATRIX, categories: CATEGORIES })),
    ).toBeNull();
  });

  it('counts the comments saved against the reference budget', () => {
    const cost = costOf(curve, 2, bestClearingOf(curve));
    expect(cost).toEqual({
      referenceBudget: 7,
      referenceComments: 10,
      minimumClearingBudget: 2,
      minimumClearingComments: 5,
      commentsSavedAtMinimum: 5,
      bestBudget: 2,
      bestComments: 5,
      commentsSavedAtBest: 5,
      savedShareAtBest: 0.5,
    });
  });

  it('opens when a budget below 7 clears and files fewer comments, and closes otherwise', () => {
    expect(decisionOf(curve)).toBe(VERDICTS.open);
    expect(
      decisionOf(budgetCurve({ a: EMPTY_MATRIX, b: EMPTY_MATRIX, categories: CATEGORIES })),
    ).toBe(VERDICTS.closed);
  });

  it('refuses a cost block without a reference budget', () => {
    expect(() =>
      costOf(
        curve.filter((point) => point.budget !== REFERENCE_BUDGET),
        2,
        null,
      ),
    ).toThrow(/does not hold the reference budget 7/u);
  });
});

describe('the fresh two-pass draws are re-cut at the budget the pair names', () => {
  const pair = budgetCurve({ a: MATRIX_A, b: MATRIX_B, categories: CATEGORIES });
  const arms = FRESH_ARMS.map((entry, at) => ({
    key: entry.key,
    run: entry.run,
    matrix: entry.matrix,
    curve: budgetCurve({
      a: at === 0 ? FRESH_MATRIX : EMPTY_MATRIX,
      b: EMPTY_MATRIX,
      categories: CATEGORIES,
    }),
  }));

  it('re-cuts a fresh two-pass matrix at every budget and lists the clearing budgets', () => {
    const arm = FRESH_MATRIX;
    const curve = BUDGETS.map((budget) => ({
      budget,
      ...readingAt({ matrix: arm, categories: CATEGORIES, budget }),
    }));
    expect(clearingOfFresh(curve)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(curve.find((point) => point.budget === 2)?.f1).toBe(0.8571);
  });

  it('applies the pair best budget to both arms and opens only when both clear', () => {
    const cleared = arms[0]?.curve ?? [];
    const both = freshOf({
      curve: pair,
      arms: arms.map((arm) => ({ ...arm, curve: cleared })),
    });
    expect(both.budget).toBe(2);
    expect(both.bothClear).toBe(true);
    expect(both.verdict).toBe(FRESH_VERDICTS.open);
    expect(both.readings.map((row) => row.clears)).toEqual([true, true]);
    expect(both.readings[0]?.reading?.f1).toBe(0.8571);

    const one = freshOf({ curve: pair, arms });
    expect(one.bothClear).toBe(false);
    expect(one.verdict).toBe(FRESH_VERDICTS.closed);
    expect(one.readings.map((row) => row.clears)).toEqual([true, false]);
  });

  it('closes when no budget clears on the pair', () => {
    const closed = freshOf({
      curve: budgetCurve({ a: EMPTY_MATRIX, b: EMPTY_MATRIX, categories: CATEGORIES }),
      arms,
    });
    expect(closed.budget).toBeNull();
    expect(closed.bothClear).toBe(false);
    expect(closed.verdict).toBe(FRESH_VERDICTS.closed);
    expect(closed.readings.map((row) => row.reading)).toEqual([null, null]);
  });
});

describe('the record asserts its own arithmetic, pins and decision', () => {
  const record = twoPassBudgetRecord({
    matrices: { 'R-340': MATRIX_A, 'R-341': MATRIX_B },
    categories: CATEGORIES,
    fresh: { D1: FRESH_MATRIX, D2: FRESH_MATRIX },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const clone = () => JSON.parse(JSON.stringify(record)) as any;

  it('names the pair, the minimum, the best and the decision', () => {
    expect(record.version).toBe(BUDGET_VERSION);
    expect(record.section).toBe(405);
    expect(record.pair.keys).toEqual(['R-340', 'R-341']);
    expect(record.minimumClearing).toBe(2);
    expect(record.best).toEqual({ budget: 2, f1: 0.8889, coreF1: 0.6667 });
    expect(record.decision).toBe(VERDICTS.open);
    expect(assertTwoPassBudget(record)).toBe(
      'two-pass budget green: minimum clearing 2 (0.8889 / 0.6667), best 2 (0.8889), saves 5 comments -> two-pass-budget-open · fresh two-pass-budget-fresh-open',
    );
  });

  it('refuses an input missing one of the two draws', () => {
    const fresh = { D1: FRESH_MATRIX, D2: FRESH_MATRIX };
    expect(() =>
      twoPassBudgetRecord({ matrices: { 'R-340': MATRIX_A }, categories: CATEGORIES, fresh }),
    ).toThrow(/holds no matrix for R-341/u);
    expect(() =>
      twoPassBudgetRecord({ matrices: { 'R-341': MATRIX_B }, categories: CATEGORIES, fresh }),
    ).toThrow(/holds no matrix for R-340/u);
    expect(() =>
      twoPassBudgetRecord({
        matrices: { 'R-340': MATRIX_A, 'R-341': MATRIX_B },
        categories: CATEGORIES,
        fresh: { D1: FRESH_MATRIX },
      }),
    ).toThrow(/holds no matrix for D2/u);
    expect(
      twoPassBudgetRecord({
        matrices: { 'R-340': MATRIX_A, 'R-341': MATRIX_B },
        categories: CATEGORIES,
      }).fresh,
    ).toBeNull();
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tamper: Array<[string, (copy: any) => void, RegExp]> = [
    ['version', (copy) => (copy.version = 'other'), /not a martian-two-pass-budget-v1 record/u],
    ['section', (copy) => (copy.section = 404), /section moved/u],
    ['floor', (copy) => (copy.floors.all = 0.4), /floors moved/u],
    ['reference', (copy) => (copy.referenceBudget = 6), /reference budget moved/u],
    ['pins', (copy) => (copy.pair.matrices[0] = 'x.json'), /pair pins moved/u],
    ['curve length', (copy) => copy.curve.pop(), /expected 7 budget points/u],
    ['budgets', (copy) => (copy.curve[0].budget = 9), /budgets moved/u],
    ['counts', (copy) => (copy.curve[0].truePositives = 99), /budget 1 counts are not a reading/u],
    ['f1', (copy) => (copy.curve[1].f1 = 0.5), /budget 2 f1 does not rebuild/u],
    [
      'precision',
      (copy) => (copy.curve[1].precision = 0.5),
      /budget 2 precision does not rebuild/u,
    ],
    ['recall', (copy) => (copy.curve[1].recall = 0.5), /budget 2 recall does not rebuild/u],
    ['core f1', (copy) => (copy.curve[1].coreF1 = 0.5), /budget 2 core f1 does not rebuild/u],
    ['clears', (copy) => (copy.curve[1].clearsFloors = false), /budget 2 floor claim moved/u],
    ['minimum', (copy) => (copy.minimumClearing = 3), /minimum clearing budget does not rebuild/u],
    ['best', (copy) => (copy.best.budget = 3), /best clearing budget does not rebuild/u],
    ['cost', (copy) => (copy.cost.commentsSavedAtBest = 1), /cost block does not rebuild/u],
    ['decision', (copy) => (copy.decision = VERDICTS.closed), /decision does not follow the rule/u],
    ['fresh missing', (copy) => (copy.fresh = null), /holds no fresh re-cut/u],
    ['fresh arm count', (copy) => copy.fresh.arms.pop(), /expected 2 fresh arms/u],
    ['fresh pin', (copy) => (copy.fresh.arms[0].run = '1'), /fresh arm pins moved/u],
    ['fresh curve', (copy) => copy.fresh.arms[0].curve.pop(), /D1 curve does not hold 7 budgets/u],
    ['fresh budgets', (copy) => (copy.fresh.arms[0].curve[0].budget = 9), /D1 budgets moved/u],
    [
      'fresh counts',
      (copy) => (copy.fresh.arms[0].curve[0].truePositives = 99),
      /D1 budget 1 counts are not a reading/u,
    ],
    [
      'fresh f1',
      (copy) => (copy.fresh.arms[0].curve[1].f1 = 0.5),
      /D1 budget 2 f1 does not rebuild/u,
    ],
    [
      'fresh core f1',
      (copy) => (copy.fresh.arms[0].curve[1].coreF1 = 0.5),
      /D1 budget 2 core f1 does not rebuild/u,
    ],
    [
      'fresh floor',
      (copy) => (copy.fresh.arms[0].curve[1].clearsFloors = false),
      /D1 budget 2 floor claim moved/u,
    ],
    [
      'fresh verdict',
      (copy) => (copy.fresh.verdict = FRESH_VERDICTS.closed),
      /fresh re-cut does not rebuild/u,
    ],
    ['next', (copy) => (copy.next.verdict = undefined), /names no next step/u],
  ];

  it.each(tamper)('refuses a tampered %s', (_name, mutate, pattern) => {
    const copy = clone();
    mutate(copy);
    expect(() => assertTwoPassBudget(copy)).toThrow(pattern);
  });
});
