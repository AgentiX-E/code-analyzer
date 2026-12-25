/**
 * **The second reading pass is priced from two committed draws before it is built or bought.** (R-342, §401)
 *
 * The unit suite drives `martian-two-pass-price.mjs` with a synthetic two-pull-request corpus: the per-pull-request
 * budget slice, the file-merged union and its verdict partition, the pre-registered decision rule, the variance block,
 * the cost envelope, the record builder's input refusals and every tamper the committed record's assertion refuses.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BUDGET,
  DRAWS,
  PAIR,
  TWO_PASS_VERSION,
  VERDICTS,
  assertTwoPassPrice,
  costEnvelope,
  decisionOf,
  mergePair,
  readTwoPassInputs,
  selectedRows,
  singlePresenceRate,
  twoPassRecord,
  varianceOf,
} from '../../../scripts/martian-two-pass-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const RECORD_PATH = join(ROOT, 'benchmarks', 'martian-two-pass-price.json');

const A = 'https://example.test/org/repo/pull/1';
const B = 'https://example.test/org/repo/pull/2';

const CATEGORIES: Record<string, string[]> = {
  [A]: ['bug', 'style', 'bug'],
  [B]: ['bug'],
};

type Row = { path: string; matches: number[] };

function matrixOf(rowsByPr: Record<string, Row[]>): { prs: Record<string, unknown> } {
  const prs: Record<string, unknown> = {};
  for (const url of [A, B]) {
    prs[url] = {
      goldens: CATEGORIES[url]?.length ?? 0,
      tools: {
        'agentix-e': { ranked: false, rows: rowsByPr[url] ?? [] },
      },
    };
  }
  return { prs };
}

const A_ROWS: Row[] = [
  { path: 'src/shared.ts', matches: [0] },
  { path: 'src/a-only.ts', matches: [1] },
];
const B_ROWS: Row[] = [
  { path: 'src/shared.ts', matches: [2] },
  { path: 'src/b-only.ts', matches: [] },
];

const MATRIX_A = matrixOf({
  [A]: A_ROWS,
  [B]: [{ path: 'src/z.ts', matches: [] }],
});
const MATRIX_B = matrixOf({
  [A]: B_ROWS,
  [B]: [{ path: 'src/z.ts', matches: [0] }],
});

describe('the per-pull-request budget slice is the first rows in arrival order', () => {
  it('keeps seven rows and refuses a pull request the matrix does not hold', () => {
    const rows = Array.from({ length: 9 }, (_, at) => ({ path: `f${String(at)}.ts`, matches: [] }));
    const matrix = matrixOf({ [A]: rows, [B]: [] });
    expect(selectedRows(matrix, A)).toHaveLength(BUDGET);
    expect(selectedRows(matrix, A).map((row) => row.path)[0]).toBe('f0.ts');
    expect(() => selectedRows(matrix, 'https://example.test/missing')).toThrow(
      /holds no agentix-e rows/u,
    );
  });
});

describe('the file-merged union is one comment per file across the two passes', () => {
  const merged = mergePair({ a: MATRIX_A, b: MATRIX_B, categories: CATEGORIES });

  it('merges a file both passes named, keeps the union of its verdicts, and counts it once', () => {
    expect(merged.comments).toBe(4);
    expect(merged.truePositives).toBe(3);
    expect(merged.precision).toBe(0.75);
    expect(merged.recall).toBe(0.75);
    expect(merged.f1).toBe(0.75);
    expect(merged.coreTruePositives).toBe(2);
    expect(merged.coreF1).toBe(0.5714);
    expect(merged.clearsFloors).toBe(true);
  });

  it('attributes each credit to the files that earned it, and counts nothing twice', () => {
    expect(merged.partition.both).toMatchObject({ files: 2, credits: 2, coreCredits: 2 });
    expect(merged.partition.both.creditRate).toBe(1);
    expect(merged.partition.aOnly).toMatchObject({ files: 1, credits: 1, coreCredits: 0 });
    expect(merged.partition.bOnly).toMatchObject({ files: 1, credits: 0, coreCredits: 0 });
    expect(singlePresenceRate(merged.partition)).toBe(0.5);
    expect(decisionOf(merged)).toBe(VERDICTS.open);
  });

  it('closes when a floor is missed or shared files do not beat single files', () => {
    expect(decisionOf({ ...merged, clearsFloors: false })).toBe(VERDICTS.closed);
    const sharedWorse = {
      ...merged,
      partition: {
        ...merged.partition,
        both: { ...merged.partition.both, creditRate: 0.1 },
      },
    };
    expect(decisionOf(sharedWorse)).toBe(VERDICTS.closed);
    expect(decisionOf(undefined)).toBe(VERDICTS.closed);
    expect(
      singlePresenceRate({
        both: { files: 0, credits: 0, coreCredits: 0, creditRate: 0, coreCreditRate: 0 },
        aOnly: { files: 0, credits: 0, coreCredits: 0, creditRate: 0, coreCreditRate: 0 },
        bOnly: { files: 0, credits: 0, coreCredits: 0, creditRate: 0, coreCreditRate: 0 },
      }),
    ).toBe(0);
  });

  it('refuses two reads with different pull requests, an empty matrix and a missing golden', () => {
    expect(() => mergePair({ a: { prs: {} }, b: { prs: {} }, categories: {} })).toThrow(
      /holds no pull requests/u,
    );
    expect(() =>
      mergePair({ a: MATRIX_A, b: { prs: { [A]: {} } }, categories: CATEGORIES }),
    ).toThrow(/different pull requests/u);
    expect(() => mergePair({ a: MATRIX_A, b: MATRIX_B, categories: {} })).toThrow(
      /golden corpus does not hold/u,
    );
  });
});

describe('the variance block summarises the draws it is given', () => {
  it('computes mean, sample standard deviation, range and floor clears', () => {
    const stats = varianceOf([
      { f1: 0.4, coreF1: 0.38, clearsFloors: true },
      { f1: 0.6, coreF1: 0.42, clearsFloors: false },
    ]);
    expect(stats.draws).toBe(2);
    expect(stats.all).toEqual({
      mean: 0.5,
      sd: 0.1414,
      min: 0.4,
      max: 0.6,
      range: 0.2,
      clearing: 1,
    });
    expect(stats.core).toEqual({
      mean: 0.4,
      sd: 0.0283,
      min: 0.38,
      max: 0.42,
      range: 0.04,
      clearing: 1,
    });
  });

  it('refuses an empty list and reports a single draw with zero deviation', () => {
    expect(() => varianceOf([])).toThrow(/at least one reading/u);
    expect(varianceOf([{ f1: 0.4, coreF1: 0.4, clearsFloors: false }]).all.sd).toBe(0);
  });
});

describe('the record is built from five committed draws and refuses an incomplete input', () => {
  const matrices: Record<string, unknown> = {};
  for (const entry of DRAWS) matrices[entry.key] = MATRIX_A;
  matrices['R-340'] = MATRIX_A;
  matrices['R-341'] = MATRIX_B;

  it('pins the five draws, the variance, the pair and the open verdict', () => {
    const record = twoPassRecord({ matrices, categories: CATEGORIES });
    expect(record.version).toBe(TWO_PASS_VERSION);
    expect(record.budget).toBe(7);
    expect(record.draws.map((draw) => draw.key)).toEqual(DRAWS.map((entry) => entry.key));
    expect(record.draws.map((draw) => draw.run)).toEqual(DRAWS.map((entry) => entry.run));
    expect(record.variance.draws).toBe(5);
    expect(record.pair.keys).toEqual(PAIR);
    expect(record.pair.merged.f1).toBe(0.75);
    expect(record.decision).toBe(VERDICTS.open);
    expect(record.cost).toEqual(costEnvelope());
    expect(record.next.drawsRequired).toBe(2);
  });

  it('refuses an input that lacks a draw', () => {
    const missing = { ...matrices };
    delete missing['R-340'];
    expect(() => twoPassRecord({ matrices: missing, categories: CATEGORIES })).toThrow(
      /no matrix for R-340/u,
    );
  });

  it('states the cost envelope of two passes and their repeat', () => {
    const cost = costEnvelope();
    expect(cost.twoPass).toEqual({ low: 2.058, high: 4.037 });
    expect(cost.paid).toEqual({ low: 4.116, high: 8.0741, ceiling: 9 });
  });

  it('reads the committed inputs and names every draw file', () => {
    const inputs = readTwoPassInputs();
    expect(Object.keys(inputs.matrices).sort()).toEqual(DRAWS.map((entry) => entry.key).sort());
    expect(Object.keys(inputs.categories).length).toBeGreaterThan(0);
  });
});

describe('the committed record holds its own arithmetic', () => {
  const record = JSON.parse(readFileSync(RECORD_PATH, 'utf8'));

  it('recomputes cleanly from its counts', () => {
    expect(assertTwoPassPrice(record)).toMatch(/two-pass-open/u);
    expect(record.decision).toBe(VERDICTS.open);
    expect(record.draws).toHaveLength(5);
    expect(record.pair.merged.comments).toBe(234);
    expect(record.pair.merged.truePositives).toBe(84);
    expect(record.pair.merged.f1).toBe(0.4128);
    expect(record.pair.merged.coreF1).toBe(0.4082);
  });

  it('refuses every tampered field a reader could rely on', () => {
    const copy = () => JSON.parse(JSON.stringify(record));
    const tamper: Array<[string, (value: any) => void]> = [
      ['version', (value) => (value.version = 'other-v1')],
      ['budget', (value) => (value.budget = 8)],
      ['floors', (value) => (value.floors.all = 0.3)],
      ['duplicate draw', (value) => value.draws.push({ ...value.draws[0] })],
      ['unknown draw', (value) => (value.draws[0].key = 'R-999')],
      ['moved pin', (value) => (value.draws[0].run = '1')],
      ['draw f1', (value) => (value.draws[0].reading.f1 = 0.5)],
      ['draw precision', (value) => (value.draws[0].reading.precision = 0.5)],
      ['draw recall', (value) => (value.draws[0].reading.recall = 0.5)],
      ['draw core f1', (value) => (value.draws[0].reading.coreF1 = 0.5)],
      ['draw floor claim', (value) => (value.draws[0].reading.clearsFloors = false)],
      ['variance', (value) => (value.variance.all.mean = 0.9)],
      ['partition files', (value) => (value.pair.merged.partition.both.files += 1)],
      ['partition credits', (value) => (value.pair.merged.partition.both.credits += 1)],
      ['partition core credits', (value) => (value.pair.merged.partition.both.coreCredits += 1)],
      ['credit rate', (value) => (value.pair.merged.partition.both.creditRate = 0.4)],
      ['merged f1', (value) => (value.pair.merged.f1 = 0.5)],
      ['merged core f1', (value) => (value.pair.merged.coreF1 = 0.5)],
      ['merged floor claim', (value) => (value.pair.merged.clearsFloors = false)],
      ['single presence rate', (value) => (value.pair.singlePresenceCreditRate = 0.9)],
      ['decision', (value) => (value.decision = VERDICTS.closed)],
      ['pair decision', (value) => (value.pair.decision = VERDICTS.closed)],
      ['ceiling', (value) => (value.cost.paid.ceiling = 8)],
    ];
    for (const [name, change] of tamper) {
      const value = copy();
      change(value);
      expect(() => assertTwoPassPrice(value), name).toThrow();
    }
  });
});
