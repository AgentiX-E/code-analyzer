// @code-analyzer/code-analyzer — the budget is a board parameter, and the shipped twelve is optimal on neither board
//
// **The failure this file exists to prevent.** `budget: 12` was fitted on one artifact of this corpus in §158.3, and that
// section said exactly what would happen next: "a cut chosen against the emission of a run that is about to change is a
// fitted parameter for a run that no longer exists". **The emission then changed twice** — the improvement contract, then
// the cap, then the fold — and nobody re-derived the constant. On the artifacts this round already paid for, the folded
// AACR pool wants twenty and the folded Martian pool wants eight, and twelve is the value that is best on neither.
//
// **Why a test and not a paragraph.** A table in a document is a number somebody can quote beside a run that disagrees
// with it; an assertion over the committed artifacts is re-derived by `cut-curve.mjs` on every build, with the same two
// guards it was measured under (the curve reproduces the point the artifact published, and the budget is chosen on one
// half of the pull requests and reported on the other). **A reader can check this file with `npm test`, and cannot check
// a paragraph.**
//
// **What it does not assert.** It does not assert that twelve should move. The two boards disagree in opposite
// directions — `+2.17` held out on AACR at twenty, `-2.34` on Martian — so a single number cannot be right on both, and
// the finding is that the budget belongs to the board rather than to the product. The promotion that would move the
// shipped default is refused by `promotion-rule.json` on its own terms (`minimumDelta: 0.0281`, and AACR's gain at
// twenty is `0.0249`), which is the second reason this round records the re-derivation instead of shipping a trade.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const AACR = 'benchmarks/aacr-run-48485564269-fold.json';
const MARTIAN = 'benchmarks/martian-run-48472484712-fold.json';
// **The run the repair produced**, cut at twenty by its own policy rather than re-cut from a twelve-run's pool.
const CONFIRMATION = 'benchmarks/aacr-run-48566655545-fold-b20.json';
const BUDGETS = '4,8,12,16,20,24,32';

const scratch = mkdtempSync(join(tmpdir(), 'budget-curve-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Point = {
  budget: number;
  emitted: number;
  truePositives: number;
  precision: number;
  f1: number;
};
type Record_ = {
  artifact: string;
  goldens: number;
  shipped: Point | null;
  curve: Point[];
  splitHalf?: {
    budget: number;
    chosenF1: number;
    heldOut: { f1: number };
    heldOutAtShipped: { f1: number } | null;
    gain: number | null;
  };
};

/** **A curve read the way the benchmark reads it**, so this file cannot disagree with the job that produced the number. */
function curveOf(artifact: string): Record_ {
  const out = join(scratch, `${artifact.replaceAll('/', '_')}.json`);
  const run = spawnSync(
    process.execPath,
    ['scripts/cut-curve.mjs', artifact, '--split-half', '--budgets', BUDGETS, '--json', out],
    { cwd: ROOT, encoding: 'utf8' },
  );
  // **A curve that could not be drawn is a red test, not a skipped one**: the two guards inside the instrument are the
  // only reason the numbers below mean anything, and they report by exit code.
  expect(run.status, run.stderr).toBe(0);
  const parsed = JSON.parse(readFileSync(out, 'utf8')) as { results: Record_[] };
  return parsed.results[0] as Record_;
}

const at = (record: Record_, budget: number): Point => {
  const point = record.curve.find((row) => row.budget === budget);
  if (point === undefined) throw new Error(`the curve has no point at ${String(budget)}`);
  return point;
};

const AACR_CURVE = curveOf(AACR);
const MARTIAN_CURVE = curveOf(MARTIAN);
const CONFIRMATION_CURVE = curveOf(CONFIRMATION);

describe('the emission budget, re-derived from the pools it now cuts', () => {
  it('rebuilds both the points the two runs published, before anything is read off a curve', () => {
    // **The instrument's own first guard, asserted here because a curve over a different emission is a curve about a
    // different run.** These are the figures `docs/EVAL-CONTRACT.md` §253.4 and §254 quote.
    expect(AACR_CURVE.shipped).toMatchObject({ emitted: 271, truePositives: 146 });
    expect(MARTIAN_CURVE.shipped).toMatchObject({ emitted: 389, truePositives: 94 });
    expect(AACR_CURVE.goldens).toBe(452);
    expect(MARTIAN_CURVE.goldens).toBe(173);
  });

  it('chooses a budget above the shipped twelve on the half of AACR it never fitted', () => {
    const half = AACR_CURVE.splitHalf;
    expect(half).toBeDefined();
    // **Chosen on the even-numbered pull requests, reported on the odd ones** — the guard that makes this a prediction
    // rather than a maximum read off the curve that contains it.
    expect(half?.budget ?? 0).toBeGreaterThanOrEqual(20);
    expect(half?.gain ?? 0).toBeGreaterThan(0.02);
    // The shipped constant is below the curve's own maximum by more than a point and a half, on the board the constant
    // was fitted to.
    expect(at(AACR_CURVE, 20).f1 - at(AACR_CURVE, 12).f1).toBeGreaterThan(0.02);
  });

  it('chooses eight on Martian, and twenty loses there by more than a point', () => {
    const half = MARTIAN_CURVE.splitHalf;
    expect(half?.budget ?? 0).toBeLessThanOrEqual(8);
    // **The opposite sign, on the same instrument, over the same shape of pool.** This is why the number is not a
    // constant the product can hold: the fold compressed both pools and the two compressed pools want different cuts.
    expect(at(MARTIAN_CURVE, 20).f1 - at(MARTIAN_CURVE, 12).f1).toBeLessThan(-0.015);
  });

  it('replicates the direction on a third pool and shows the size does not hold still', () => {
    // **The point the repair published**, rebuilt by the instrument's own guard: 325 comments and 160 goldens, cut at
    // twenty by the policy rather than re-cut from a twelve-run's pool.
    expect(CONFIRMATION_CURVE.shipped).toMatchObject({ emitted: 325, truePositives: 160 });
    const here = at(CONFIRMATION_CURVE, 20).f1 - at(CONFIRMATION_CURVE, 12).f1;
    const first = at(AACR_CURVE, 20).f1 - at(AACR_CURVE, 12).f1;
    // **The direction is the same on both pools** — the twenty-cut is the better one — and **the size is not**: on the
    // confirmation pool the gain is under the promotion rule's own resolution, and on the first pool it is over it.
    expect(here).toBeGreaterThan(0);
    expect(here).toBeLessThan(0.0281);
    expect(first).toBeGreaterThan(0.02);
    // **Which is the finding, stated as an assertion**: the effect that would move a default is under the bar the rule
    // was written with, on two of the three pools this configuration has produced.
    expect(Math.abs(first - here)).toBeGreaterThan(0.01);
  });

  it('leaves the shipped value between two optima, which is a board parameter and not a defect', () => {
    const aacr = at(AACR_CURVE, 20).f1 - at(AACR_CURVE, 12).f1;
    const martian = at(MARTIAN_CURVE, 20).f1 - at(MARTIAN_CURVE, 12).f1;
    expect(Math.sign(aacr)).toBe(1);
    expect(Math.sign(martian)).toBe(-1);
    // **And the trade is a wash**, so a promotion of the default would have to be justified on a board's own terms
    // rather than on the sum: 40.39 + 33.45 at twelve against 42.88 + 31.11 at twenty.
    const twelve = at(AACR_CURVE, 12).f1 + at(MARTIAN_CURVE, 12).f1;
    const twenty = at(AACR_CURVE, 20).f1 + at(MARTIAN_CURVE, 20).f1;
    expect(Math.abs(twenty - twelve)).toBeLessThan(0.02);
  });
});
