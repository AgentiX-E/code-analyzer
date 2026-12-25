/**
 * **As a researcher, the gap between the paid two-pass arm and its $0 price is a post-merge cap tax, and the
 * corroboration-first re-cut is priced at the same comments** (R-345, §406).
 *
 * The unit suite drives `martian-two-pass-gap.mjs` with synthetic matrices: the pre-cap and capped readings, the cap
 * tax, the agreement distribution, the corroborated-first re-cut, the price union recapped by the committed keys, the
 * challenger gate and every tamper the record assertion refuses.
 */
import { describe, expect, it } from 'vitest';

import {
  BUDGET,
  CHALLENGER,
  GAP_VERSION,
  PRICE,
  VERDICTS,
  agreementOf,
  assertTwoPassGap,
  capTaxOf,
  challengerOf,
  corroboratedRecutOf,
  gradeRows,
  preCapOf,
  priceRecapOf,
  twoPassGapRecord,
} from '../../../scripts/martian-two-pass-gap.mjs';

const A = 'https://example.test/org/repo/pull/1';
const B = 'https://example.test/org/repo/pull/2';

const CATEGORIES: Record<string, string[]> = {
  [A]: ['bug', 'bug', 'bug'],
  [B]: ['bug'],
};

interface RowInput {
  readonly path: string;
  readonly matches: readonly number[];
  readonly agreement?: number;
  readonly severityRank?: number;
  readonly score?: number;
  readonly arrival?: number;
}

function rowOf(input: RowInput): Record<string, unknown> {
  return {
    path: input.path,
    matches: [...input.matches],
    severityRank: input.severityRank ?? 3,
    score: input.score ?? 0.5,
    arrival: input.arrival ?? 0,
    pathCrowding: null,
    evidence: { agreement: input.agreement ?? 1 },
  };
}

function matrixOf(rowsByPr: Record<string, RowInput[]>): { prs: Record<string, unknown> } {
  const prs: Record<string, unknown> = {};
  for (const url of [A, B]) {
    prs[url] = {
      goldens: CATEGORIES[url]?.length ?? 0,
      tools: { 'agentix-e': { ranked: false, rows: (rowsByPr[url] ?? []).map(rowOf) } },
    };
  }
  return { prs };
}

const EMPTY = (path: string): RowInput => ({ path, matches: [] });

/** A pull request with nine rows: row 0 credits golden 0, rows 7 and 8 credit goldens 1 and 2. */
const TAX = matrixOf({
  [A]: [
    { path: 'a0.ts', matches: [0], agreement: 2 },
    EMPTY('a1.ts'),
    EMPTY('a2.ts'),
    EMPTY('a3.ts'),
    EMPTY('a4.ts'),
    EMPTY('a5.ts'),
    EMPTY('a6.ts'),
    { path: 'a7.ts', matches: [1], agreement: 2 },
    { path: 'a8.ts', matches: [2] },
  ],
  [B]: [{ path: 'b0.ts', matches: [0] }],
});

describe('the gap between the paid two-pass arm and its price is a post-merge cap tax', () => {
  it('grades a row set on both profiles from the committed matches', () => {
    const reading = gradeRows({
      rowsByUrl: new Map([
        [A, [{ matches: [0] }, { matches: [] }, { matches: [] }]],
        [B, [{ matches: [0] }]],
      ]),
      categories: CATEGORIES,
    });
    expect(reading.comments).toBe(4);
    expect(reading.truePositives).toBe(2);
    expect(reading.goldens).toBe(4);
    expect(reading.f1).toBe(0.5);
    expect(reading.coreF1).toBe(0.5);
    expect(reading.precision).toBe(0.5);
    expect(reading.recall).toBe(0.5);
    expect(reading.clearsFloors).toBe(true);
  });

  it('reads a pre-cap pool and the ceiling tax of one draw', () => {
    const preCap = preCapOf({ matrix: TAX, categories: CATEGORIES });
    expect(preCap.comments).toBe(10);
    expect(preCap.truePositives).toBe(4);
    expect(preCap.f1).toBe(0.5714);
    const tax = capTaxOf({ matrix: TAX, categories: CATEGORIES, budget: BUDGET });
    expect(tax.capped.comments).toBe(8);
    expect(tax.capped.truePositives).toBe(2);
    expect(tax.capped.f1).toBe(0.3333);
    expect(tax.capped.clearsFloors).toBe(false);
    expect(tax.droppedComments).toBe(2);
    expect(tax.droppedCredits).toBe(2);
    expect(tax.prsOverBudget).toBe(1);
    expect(tax.extraRows).toBe(2);
    expect(tax.f1Delta).toBe(-0.2381);
    expect(tax.coreF1Delta).toBe(-0.2381);
  });

  it('counts the recorded agreement across the pre-cap rows, absent as one', () => {
    const agreement = agreementOf({ matrix: TAX });
    expect(agreement).toEqual({ counts: { '1': 8, '2': 2 }, total: 10, atLeastTwo: 2 });
  });

  it('re-cuts corroborated comments first at the same budget and comment count', () => {
    const recut = corroboratedRecutOf({ matrix: TAX, categories: CATEGORIES, budget: BUDGET });
    expect(recut.reading.comments).toBe(8);
    expect(recut.reading.truePositives).toBe(3);
    expect(recut.reading.f1).toBe(0.5);
    expect(recut.reading.coreF1).toBe(0.5);
    expect(recut.reading.clearsFloors).toBe(true);
    expect(recut.sameComments).toBe(true);
    expect(recut.deltaTruePositives).toBe(1);
    expect(recut.deltaF1).toBe(0.1667);
    expect(recut.reorderedPrs).toBe(1);
  });

  it('re-caps the $402 price union with the product’s single post-merge ceiling', () => {
    const p1 = matrixOf({
      [A]: [
        { path: 'p0.ts', matches: [0], score: 0.7, arrival: 0 },
        { path: 'p1.ts', matches: [], score: 0.6, arrival: 1 },
        { path: 'p2.ts', matches: [], score: 0.5, arrival: 2 },
        { path: 'p3.ts', matches: [], score: 0.4, arrival: 3 },
        { path: 'p4.ts', matches: [], score: 0.3, arrival: 4 },
        { path: 'p5.ts', matches: [], score: 0.2, arrival: 5 },
        { path: 'p6.ts', matches: [1], score: 0.1, arrival: 6 },
      ],
      [B]: [{ path: 'q0.ts', matches: [0], score: 0.5, arrival: 0 }],
    });
    const p2 = matrixOf({
      [A]: [
        { path: 'p0.ts', matches: [2], score: 0.8, arrival: 0 },
        { path: 'z1.ts', matches: [], score: 0.65, arrival: 1 },
      ],
      [B]: [{ path: 'q1.ts', matches: [], score: 0.5, arrival: 0 }],
    });
    const recap = priceRecapOf({ a: p1, b: p2, categories: CATEGORIES, budget: BUDGET });
    expect(recap.uncapped.comments).toBe(10);
    expect(recap.uncapped.truePositives).toBe(3);
    expect(recap.uncapped.f1).toBe(0.4286);
    // **The union is capped to seven per pull request**: A's eight paths lose `p6.ts` and its credit, B keeps both.
    expect(recap.recap.comments).toBe(9);
    expect(recap.recap.truePositives).toBe(2);
    expect(recap.recap.f1).toBe(0.3077);
    expect(recap.droppedComments).toBe(1);
    expect(recap.droppedCredits).toBe(1);
    expect(recap.prsOverBudget).toBe(1);
    expect(recap.extraRows).toBe(1);
  });

  it('opens the challenger only when both draws clear, keep comments, stay not-below and beat the spread', () => {
    const reading = (f1: number, coreF1: number, tp = 60) => ({
      comments: 100,
      truePositives: tp,
      goldens: 173,
      precision: 0.6,
      recall: 0.35,
      f1,
      coreComments: 100,
      coreTruePositives: 50,
      coreGoldens: 158,
      corePrecision: 0.5,
      coreRecall: 0.32,
      coreF1,
      clearsFloors: f1 >= 0.3858 && coreF1 >= 0.3735,
    });
    const draw = (key: string, base: [number, number], recut: [number, number]) => ({
      key,
      capped: reading(base[0], base[1]),
      corroborated: {
        reading: reading(recut[0], recut[1]),
        sameComments: true,
        deltaTruePositives: 4,
        deltaF1: 0.02,
        deltaCoreF1: 0.02,
        reorderedPrs: 1,
      },
    });
    const ok = challengerOf({
      draws: [
        draw('D1', [0.3747, 0.3626], [0.3958, 0.3846]),
        draw('D2', [0.375, 0.374], [0.3906, 0.3902]),
      ],
    });
    expect(ok.name).toBe(CHALLENGER);
    expect(ok.mean).toEqual({ f1: 0.3932, coreF1: 0.3874 });
    expect(ok.spread).toEqual({ all: 0.0052, core: 0.0056 });
    expect(ok.asRunSpread).toEqual({ all: 0.0003, core: 0.0114 });
    expect(ok.gate).toEqual({
      bothClear: true,
      sameComments: true,
      notBelowAsRun: true,
      marginOverSpreadAll: true,
      marginOverSpreadCore: true,
    });
    expect(ok.verdict).toBe(VERDICTS.open);

    const misses = challengerOf({
      draws: [
        draw('D1', [0.3747, 0.3626], [0.3958, 0.3846]),
        draw('D2', [0.375, 0.374], [0.38, 0.39]),
      ],
    });
    expect(misses.gate.bothClear).toBe(false);
    expect(misses.verdict).toBe(VERDICTS.closed);

    const movedComments = challengerOf({
      draws: [
        {
          ...draw('D1', [0.3747, 0.3626], [0.3958, 0.3846]),
          corroborated: {
            ...draw('D1', [0.3747, 0.3626], [0.3958, 0.3846]).corroborated,
            sameComments: false,
          },
        },
        draw('D2', [0.375, 0.374], [0.3906, 0.3902]),
      ],
    });
    expect(movedComments.gate.sameComments).toBe(false);
    expect(movedComments.verdict).toBe(VERDICTS.closed);

    const below = challengerOf({
      draws: [
        draw('D1', [0.3747, 0.3626], [0.36, 0.3846]),
        draw('D2', [0.375, 0.374], [0.3906, 0.3902]),
      ],
    });
    expect(below.gate.notBelowAsRun).toBe(false);
    expect(below.verdict).toBe(VERDICTS.closed);
  });

  it('derives the whole record and passes every arithmetic check', () => {
    const record = twoPassGapRecord({
      matrices: {
        'R-340': matrixOf({
          [A]: [{ path: 'a.ts', matches: [0] }],
          [B]: [{ path: 'b.ts', matches: [0] }],
        }),
        'R-341': matrixOf({
          [A]: [{ path: 'a.ts', matches: [1] }],
          [B]: [{ path: 'b2.ts', matches: [] }],
        }),
        D1: matrixOf({
          [A]: [
            { path: 'a.ts', matches: [0] },
            { path: 'a2.ts', matches: [1], agreement: 2 },
            { path: 'a3.ts', matches: [2], agreement: 2 },
          ],
          [B]: [{ path: 'b.ts', matches: [0] }],
        }),
        D2: matrixOf({
          [A]: [
            { path: 'a2.ts', matches: [1], agreement: 2 },
            { path: 'a.ts', matches: [0], agreement: 2 },
            { path: 'a3.ts', matches: [2] },
          ],
          [B]: [{ path: 'b.ts', matches: [0] }],
        }),
      },
      categories: CATEGORIES,
    });
    expect(record.version).toBe(GAP_VERSION);
    expect(record.price.keys).toEqual(PRICE.draws.map((draw) => draw.key));
    expect(record.draws.map((draw) => draw.key)).toEqual(['D1', 'D2']);
    expect(record.draws[0]?.corroborated.reorderedPrs).toBe(1);
    expect(assertTwoPassGap(record)).toContain('two-pass gap green');
    expect(assertTwoPassGap(record)).toContain(VERDICTS.open);
  });

  it('refuses every tampered block in the record', () => {
    const base = twoPassGapRecord({
      matrices: {
        'R-340': matrixOf({
          [A]: [{ path: 'a.ts', matches: [0] }],
          [B]: [{ path: 'b.ts', matches: [0] }],
        }),
        'R-341': matrixOf({
          [A]: [{ path: 'a.ts', matches: [1] }],
          [B]: [{ path: 'b2.ts', matches: [] }],
        }),
        D1: TAX,
        D2: TAX,
      },
      categories: CATEGORIES,
    });
    const clone = (): Record<string, any> => JSON.parse(JSON.stringify(base));
    const tamper = (mutate: (record: any) => void, pattern: RegExp): void => {
      const copy = clone();
      mutate(copy);
      expect(() => assertTwoPassGap(copy as never)).toThrow(pattern);
    };
    tamper((r) => (r.version = 'other'), /not a martian-two-pass-gap-v1 record/u);
    tamper((r) => (r.section = 999), /the section moved/u);
    tamper((r) => (r.budget = 8), /the emission budget moved/u);
    tamper((r) => (r.floors.all = 0.4), /the floors moved/u);
    tamper((r) => (r.price.matrices[0] = 'other.json'), /the price pins moved/u);
    tamper((r) => (r.incumbent.all = 0.4), /the incumbent mean moved/u);
    tamper((r) => (r.price.uncapped.comments = 0), /price uncapped counts are not a reading/u);
    tamper((r) => (r.price.uncapped.f1 = 0.9), /price uncapped f1 does not rebuild/u);
    tamper((r) => (r.price.recap.coreF1 = 0.9), /price recap core f1 does not rebuild/u);
    tamper((r) => (r.price.droppedComments = 99), /price re-cap differences do not rebuild/u);
    tamper((r) => r.draws.pop(), /expected 2 draws/u);
    tamper((r) => (r.draws[0].run = '1'), /D1 pins moved/u);
    tamper((r) => (r.draws[0].preCap.f1 = 0.9), /D1 pre-cap f1 does not rebuild/u);
    tamper((r) => (r.draws[0].capped.precision = 0.9), /D1 capped precision does not rebuild/u);
    tamper((r) => (r.draws[0].capTax.droppedComments = 99), /D1 cap tax does not rebuild/u);
    tamper((r) => (r.draws[0].agreement.total = 99), /D1 agreement counts do not rebuild/u);
    tamper((r) => (r.draws[0].agreement.atLeastTwo = 99), /D1 agreement counts do not rebuild/u);
    tamper(
      (r) => (r.draws[0].corroborated.comments = 99),
      /D1 corroborated re-cut does not rebuild/u,
    );
    tamper(
      (r) => (r.draws[0].corroborated.deltaF1 = 0.5),
      /D1 corroborated re-cut does not rebuild/u,
    );
    tamper((r) => (r.draws[0].corroborated.goldens = 99), /D1 corroborated f1 does not rebuild/u);
    tamper(
      (r) => (r.draws[0].corroborated.clearsFloors = false),
      /D1 corroborated floor claim moved/u,
    );
    tamper((r) => (r.challenger.name = 'other'), /the challenger name moved/u);
    tamper((r) => r.challenger.recuts.pop(), /the wrong draw count/u);
    tamper((r) => (r.challenger.mean.f1 = 0.9), /the challenger mean does not rebuild/u);
    tamper((r) => (r.challenger.spread.all = 0.9), /the challenger spread does not rebuild/u);
    tamper((r) => (r.challenger.asRunSpread.core = 0.9), /the as-run spread does not rebuild/u);
    tamper((r) => (r.challenger.margins.all = 0.9), /the challenger margins do not rebuild/u);
    tamper(
      (r) => (r.challenger.gate.sameComments = false),
      /the challenger gate does not rebuild/u,
    );
    tamper(
      (r) => (r.challenger.verdict = VERDICTS.closed),
      /the challenger verdict does not follow the gate/u,
    );
    tamper((r) => delete r.next.verdict, /names no next step/u);
  });
});
