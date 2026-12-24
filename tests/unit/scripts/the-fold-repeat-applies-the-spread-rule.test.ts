/**
 * **The repeat of the folded arm is judged by the rule §376 pre-registered.** (R-329, §378)
 *
 * The unit suite drives `martian-fold-repeat.mjs` with synthetic runs: identical runs fire Rule A, ten extra
 * unmatched comments fire Rule C, fifty fire Rule B, and the record refuses a tampered spread or overlap. The
 * committed R2/R3 record is checked by the E2E suite once the repeat lands.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  READING_VERSION,
  assertRepeat,
  repeatReading,
  runReading,
} from '../../../scripts/martian-fold-repeat.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const URL = 'https://example.test/pull/1';
const categories: Record<string, string[]> = {
  [URL]: [...Array<string>(20).fill('bug'), ...Array<string>(20).fill('style')],
};

function run(extra: number) {
  const rows = [
    { path: 'a.ts', line: 1, emitted: true, matches: [0] },
    { path: 'b.ts', line: 2, emitted: true, matches: [20] },
  ];
  for (let at = 0; at < extra; at += 1)
    rows.push({ path: `x${String(at)}.ts`, line: at + 1, emitted: true, matches: [] });
  const matrix = { prs: { [URL]: { tools: { 'agentix-e': { rows } } } } };
  const flags = {
    version: 'martian-fold-flags-v1',
    run: 'r',
    totals: {},
    prs: { [URL]: rows.map(() => 1) },
  };
  return { matrix, flags };
}

function repeat(extra: number) {
  return repeatReading({ first: run(0), second: run(extra), categories });
}

describe('the repeat rule from the pre-registration', () => {
  it('fires Rule A when the repeat agrees with the first reading', () => {
    const record = repeat(0);
    expect(record.version).toBe(READING_VERSION);
    expect(record.first).toMatchObject({
      comments: 2,
      truePositives: 2,
      f1: 0.0952,
      coreF1: 0.0909,
    });
    expect(record.second).toMatchObject({ comments: 2, truePositives: 2, f1: 0.0952 });
    expect(record.spread).toEqual({
      f1: 0,
      coreF1: 0,
      comments: 0,
      truePositives: 0,
      coreTruePositives: 0,
    });
    expect(record.agreement).toMatchObject({
      sameCount: 1,
      differentCount: 0,
      pathJaccard: 1,
      matchedShared: 2,
      matchedUnion: 2,
      matchedJaccard: 1,
      shareOfFirstMatched: 1,
    });
    expect(record.rule.name).toBe('A');
    expect(assertRepeat(record)).toContain('rule A');
  });

  it('fires Rule C when the repeat drifts between the miss and the resolution', () => {
    const record = repeat(10);
    expect(record.second).toMatchObject({
      comments: 12,
      truePositives: 2,
      f1: 0.0769,
      coreF1: 0.0625,
    });
    expect(record.spread).toMatchObject({ f1: -0.0183, coreF1: -0.0284, comments: 10 });
    expect(record.agreement).toMatchObject({ sameCount: 0, differentCount: 1, matchedShared: 2 });
    expect(record.rule.name).toBe('C');
    expect(assertRepeat(record)).toContain('rule C');
  });

  it('fires Rule B above the board resolution and records the clearance as one-run evidence', () => {
    const record = repeat(50);
    expect(record.second).toMatchObject({ comments: 52, truePositives: 2, f1: 0.0435 });
    expect(record.spread.f1).toBe(-0.0517);
    expect(record.rule.name).toBe('B');
    expect(record.bothClearFloors).toBe(false);
    expect(assertRepeat(record)).toContain('rule B');
  });
});

describe('the repeat reading refuses a record and inputs that disagree', () => {
  it('refuses a spread that is not the second minus the first and a rule the spread does not fire', () => {
    const record = structuredClone(repeat(10)) as unknown as {
      spread: { f1: number };
      rule: { name: string };
    };
    record.spread.f1 += 0.01;
    expect(() => assertRepeat(record)).toThrow('F1 spread is not second minus first');
    const wrongRule = structuredClone(repeat(10)) as unknown as { rule: { name: string } };
    wrongRule.rule.name = 'A';
    expect(() => assertRepeat(wrongRule)).toThrow(
      'the rule named is not the rule the spread fires',
    );
  });

  it('refuses an overlap larger than the smaller run or a floor verdict the F1 denies', () => {
    const overlap = structuredClone(repeat(0)) as unknown as {
      agreement: { matchedShared: number; matchedUnion: number };
    };
    overlap.agreement.matchedShared = 99;
    overlap.agreement.matchedUnion = 99;
    expect(() => assertRepeat(overlap)).toThrow('matched overlap exceeds the smaller run');
    const floors = structuredClone(repeat(0)) as unknown as {
      floors: { all: number };
      first: { clearsBothFloors: boolean };
    };
    floors.floors.all = 0.5;
    floors.first.clearsBothFloors = true;
    expect(() => assertRepeat(floors)).toThrow('claims a floor verdict');
  });

  it('refuses inputs whose flags, corpus or pull requests do not match the matrix', () => {
    expect(() =>
      runReading({
        matrix: run(0).matrix,
        flags: { ...run(0).flags, prs: { [URL]: [1] } },
        categories,
      }),
    ).toThrow('fold flags do not describe the emitted comments');
    expect(() =>
      runReading({ matrix: run(0).matrix, flags: run(0).flags, categories: {} }),
    ).toThrow('golden corpus does not hold');
    expect(() => runReading({ matrix: { prs: {} }, flags: { prs: {} }, categories })).toThrow(
      'holds no pull requests',
    );
  });
});

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, 'benchmarks', path), 'utf8'));

describe('the committed repeat run (51460296319)', () => {
  const RECORD = read('martian-fold-repeat.json');
  const HARNESS = read('martian-harness-agent-fold-r3.json');
  const FIELD = read('martian-field-agent-fold-r3.json');

  it('accepts the repeat on the same conditions as the confirmation', () => {
    expect(HARNESS.prsScored).toBe(50);
    expect(HARNESS.prsWithoutDiff).toBe(0);
    expect(HARNESS.configuration.agent).toBe('on');
    expect(HARNESS.configuration.agentFold).toBe('file');
    expect(HARNESS.configuration.preCap).toEqual({ candidates: 191, emitted: 190 });
    expect(HARNESS.agentArm.counters).toMatchObject({
      checkoutFailures: 0,
      noRepository: 0,
      foldedSites: 51,
      foldedConcerns: 118,
      foldedRemoved: 67,
    });
    expect(HARNESS.generationSpend.costUsd).toBeCloseTo(1.003042, 6);
    expect(FIELD.run.id).toBe('51460296319');
    expect(FIELD.judge.unanswered).toBe(0);
    expect(FIELD.rows[0]).toMatchObject({ candidates: 190, tp: 68, fp: 122, f1: 0.3747 });
  });

  it('reads the two runs, the spread and the agreement, and the pre-registered Rule B fires', () => {
    expect(RECORD.version).toBe(READING_VERSION);
    expect(RECORD.first).toMatchObject({
      comments: 175,
      truePositives: 72,
      f1: 0.4138,
      coreTruePositives: 70,
      coreF1: 0.4204,
      clearsBothFloors: true,
    });
    expect(RECORD.second).toMatchObject({
      comments: 190,
      truePositives: 68,
      f1: 0.3747,
      coreTruePositives: 64,
      coreF1: 0.3678,
      clearsBothFloors: false,
    });
    expect(RECORD.spread).toEqual({
      f1: -0.0391,
      coreF1: -0.0526,
      comments: 15,
      truePositives: -4,
      coreTruePositives: -6,
    });
    expect(RECORD.agreement).toMatchObject({
      sameCount: 23,
      differentCount: 27,
      meanAbsDelta: 0.86,
      maxAbsDelta: 3,
      sharedPaths: 144,
      unionPaths: 221,
      pathJaccard: 0.6516,
      matchedShared: 54,
      matchedUnion: 86,
      matchedJaccard: 0.6279,
      shareOfFirstMatched: 0.75,
    });
    expect(RECORD.rule.name).toBe('B');
    expect(RECORD.bothClearFloors).toBe(false);
    expect(assertRepeat(RECORD)).toContain('rule B');
  });

  it('recomputes the committed record from the two committed runs and the golden corpus', () => {
    const reading = repeatReading({
      first: {
        matrix: read('martian-pool-matrix-agent-fold.json'),
        flags: read('martian-fold-flags-agent-fold.json'),
      },
      second: {
        matrix: read('martian-pool-matrix-agent-fold-r3.json'),
        flags: read('martian-fold-flags-agent-fold-r3.json'),
      },
      categories: goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments')),
    });
    expect(reading).toEqual(RECORD);
  });
});
