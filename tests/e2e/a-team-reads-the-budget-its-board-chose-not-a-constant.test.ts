/**
 * **As a team, the review budget I am given is derived from the pool it cuts, not inherited from a pool that no
 * longer exists.** (capability #105)
 *
 * `scripts/cut-curve.mjs --split-half` chooses a budget on one half of a board's pull requests and reports it on the
 * other. Run over the two folded run pools this repository committed, the two boards disagree in opposite directions:
 * AACR wants at least 20, Martian wants at most 8, and the shipped constant of 12 is best on neither.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'cut-curve.mjs');
const BUDGETS = '4,8,12,16,20,24,32';

interface Point {
  budget: number;
  emitted: number;
  truePositives: number;
  f1: number;
}

interface Result {
  shipped: Point | null;
  goldens: number;
  curve: Point[];
  splitHalf: {
    budget: number;
    chosenF1: number;
    heldOut: { f1: number };
    heldOutAtShipped: { f1: number } | null;
    gain: number | null;
  };
}

interface Curve {
  version: string;
  results: Result[];
}

function curveOf(artifact: string): { record: Result; stdout: string } {
  const dir = mkdtempSync(join(tmpdir(), 'budget-parameter-e2e-'));
  const out = join(dir, 'curve.json');
  const stdout = execFileSync(
    process.execPath,
    [CLI, artifact, '--split-half', '--budgets', BUDGETS, '--json', out],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const parsed = JSON.parse(readFileSync(out, 'utf8')) as Curve;
  expect(parsed.version).toBe('cut-curve-v1');
  return { record: parsed.results[0]!, stdout };
}

const at = (result: Result, budget: number): Point =>
  result.curve.find((row) => row.budget === budget)!;

describe('a team reads the budget its board chose, not a constant', () => {
  const aacr = curveOf('benchmarks/aacr-run-48485564269-fold.json');
  const martian = curveOf('benchmarks/martian-run-48472484712-fold.json');

  it('rebuilds both published points before reading a budget off either curve', () => {
    expect(aacr.record.shipped).toMatchObject({ emitted: 271, truePositives: 146 });
    expect(martian.record.shipped).toMatchObject({ emitted: 389, truePositives: 94 });
    expect(aacr.record.goldens).toBe(452);
    expect(martian.record.goldens).toBe(173);
  });

  it('chooses a budget above the shipped twelve on AACR and reports the gain on the held-out half', () => {
    const half = aacr.record.splitHalf;
    expect(half.budget).toBeGreaterThanOrEqual(20);
    expect(half.gain).toBeGreaterThan(0.02);
    expect(at(aacr.record, 20).f1 - at(aacr.record, 12).f1).toBeGreaterThan(0.02);
    expect(aacr.stdout).toContain(`split-half  chosen k=${String(half.budget)} on chosen`);
    expect(aacr.stdout).toContain('held out F1');
  });

  it('chooses eight on Martian, the opposite direction on the same instrument', () => {
    const half = martian.record.splitHalf;
    expect(half.budget).toBeLessThanOrEqual(8);
    expect(at(martian.record, 20).f1 - at(martian.record, 12).f1).toBeLessThan(-0.015);
    // **The two boards do not agree**, which is why the number is a parameter of the board rather than the product.
    expect(aacr.record.splitHalf.budget).toBeGreaterThan(martian.record.splitHalf.budget);
  });
});
