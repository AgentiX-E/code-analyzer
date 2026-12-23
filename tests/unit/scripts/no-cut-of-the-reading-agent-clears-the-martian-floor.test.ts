/**
 * **No cut of the reading agent's own verdicts clears the Martian floor.** (R-328, §374)
 *
 * The R-320 agent arm is 0.48 points short of the all-173 floor. The cheapest device would be a re-cut of its rows;
 * this file pins the refusal table - the named cuts, the score sweep and the arrival-order budget sweep - so that the
 * assertion "a cut does not clear it" is recomputed from the committed matrix instead of remembered, and so that the
 * best cut's distance from the floor is a number a next round can quote.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertCuts,
  BUDGETS,
  CUTS,
  cutsReading,
  hedges,
  isDocsOrConfigPath,
  isTestPath,
  READING_VERSION,
  SCORE_THRESHOLDS,
} from '../../../scripts/martian-agent-cuts.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const RUN = () =>
  cutsReading({
    matrix: read('benchmarks/martian-pool-matrix-agent.json'),
    categories: goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments')),
  });

describe('the refusal table recomputes from the committed matrix and verdicts', () => {
  it('anchors on the bought arm and finds no cut that clears both floors', () => {
    const record = RUN();
    expect(record.version).toBe(READING_VERSION);
    expect(record.cuts).toHaveLength(CUTS.length + BUDGETS.length);
    expect(record.floors).toEqual({ all: 0.3858, core: 0.3735 });
    expect(record.pool).toEqual({ candidates: 258, reachableTruePositives: 82 });
    const baseline = record.cuts.find((row) => row.key === 'baseline')!;
    expect(baseline).toMatchObject({ comments: 247, truePositives: 80, f1: 0.381, coreF1: 0.3852 });
    expect(record.clears).toEqual([]);
    expect(record.cuts.every((row) => !row.clearsFloors)).toBe(true);
    expect(record.verdict).toContain('none of 26 cuts');
    expect(record.verdict).toContain('budget:15');
  });

  it('quotes the cuts the pre-registration names, to the fourth decimal', () => {
    const record = RUN();
    const byKey = new Map(record.cuts.map((row) => [row.key, row.f1]));
    expect(byKey.get('drop-low-severity')).toBe(0.3791);
    expect(byKey.get('drop-hedged')).toBe(0.3816);
    expect(byKey.get('drop-hedged-words')).toBe(0.3828);
    expect(byKey.get('drop-test-paths')).toBe(0.3636);
    expect(byKey.get('drop-docs-config')).toBe(0.3837);
    expect(byKey.get('drop-ungrounded')).toBe(0.3623);
    expect(byKey.get('score>=0.20')).toBe(0.3741);
    expect(byKey.get('score>=0.50')).toBe(0.3641);
    expect(record.cuts.filter((row) => row.key.startsWith('score>=')).length).toBe(
      SCORE_THRESHOLDS.length,
    );
  });

  it('sweeps the arrival-order budget and finds its peak still short of the floor', () => {
    const record = RUN();
    const budgets = record.cuts.filter((row) => row.key.startsWith('budget:'));
    expect(budgets.map((row) => row.budget)).toEqual([...BUDGETS]);
    // **Budget 12 is the bought arm**: the sweep is anchored there, and raising the budget buys true positives
    // (80 → 82) more slowly than it buys comments (247 → 258).
    expect(budgets.find((row) => row.budget === 12)).toMatchObject({
      comments: 247,
      truePositives: 80,
      f1: 0.381,
    });
    const peak = budgets.reduce((top, row) => (row.f1 > top!.f1 ? row : top), budgets[0])!;
    expect(peak.key).toBe('budget:15');
    expect(peak).toMatchObject({ comments: 253, truePositives: 82, f1: 0.385, coreF1: 0.3893 });
    expect(peak.f1).toBeLessThan(0.3858);
    expect(record.best).toEqual({
      key: 'budget:15',
      f1: 0.385,
      coreF1: 0.3893,
      clearsFloors: false,
    });
  });

  it('is deterministic and the committed table rebuilds byte for byte', () => {
    const text = JSON.stringify(RUN(), null, 2);
    expect(JSON.stringify(RUN(), null, 2)).toBe(text);
    expect(readFileSync(join(ROOT, 'benchmarks', 'martian-agent-cuts.json'), 'utf8')).toBe(
      `${text}\n`,
    );
  });
});

describe('the cut predicates are the rules the table names', () => {
  it('classifies test and documentation paths by the names the agent’s corpus uses', () => {
    expect(isTestPath('tests/test_app.py')).toBe(true);
    expect(isTestPath('apps/web/playwright/login.e2e.ts')).toBe(true);
    expect(isTestPath('spec/models/user_spec.rb')).toBe(true);
    expect(isTestPath('packages/core/calendar.ts')).toBe(false);
    expect(isDocsOrConfigPath('packages/prisma/schema.prisma')).toBe(false);
    expect(isDocsOrConfigPath('.env.example')).toBe(true);
    expect(isDocsOrConfigPath('docs/README.md')).toBe(true);
    expect(isDocsOrConfigPath('apps/web/package.json')).toBe(true);
  });

  it('flags hedging in words without flagging a plain claim', () => {
    expect(hedges('This might break callers.')).toBe(true);
    expect(hedges('Consider extracting this helper.')).toBe(true);
    expect(hedges('The loop reads past the array end.')).toBe(false);
  });
});

describe('assertCuts refuses a record that does not rebuild from its own arithmetic', () => {
  const record = () => JSON.parse(JSON.stringify(RUN()));

  it('accepts the committed table and reports its count and best', () => {
    const line = assertCuts(record());
    expect(line).toContain('cuts green');
    expect(line).toContain('none clears');
    expect(line).toContain('best budget:15 0.3850 / 0.3893');
  });

  it('refuses a version, a missing row, a tampered F1, a denied verdict and a wrong best', () => {
    expect(() => assertCuts({ ...record(), version: 'martian-agent-cuts-v0' })).toThrow(
      /unknown reading version/u,
    );
    const short = record();
    short.cuts = short.cuts.slice(0, 5);
    expect(() => assertCuts(short)).toThrow(/one row per named cut and budget/u);
    const tampered = record();
    tampered.cuts[0].f1 = 0.9;
    expect(() => assertCuts(tampered)).toThrow(/F1 is not its own two counts/u);
    const claimed = record();
    claimed.cuts[0].clearsFloors = true;
    expect(() => assertCuts(claimed)).toThrow(/verdict its own floors deny/u);
    const listed = record();
    listed.clears = ['baseline'];
    expect(() => assertCuts(listed)).toThrow(/lists a set of clearing cuts/u);
    const best = record();
    best.best = { ...best.best, key: 'baseline', f1: 0.381 };
    expect(() => assertCuts(best)).toThrow(/best cut that is not/u);
  });
});
