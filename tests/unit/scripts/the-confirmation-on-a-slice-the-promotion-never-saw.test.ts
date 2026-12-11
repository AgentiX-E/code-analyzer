// The confirmation landed on a slice the promotion had never seen, and it did not fall
//
// **A promotion is a claim about a reviewer, not about 100 pull requests.** R-241 promoted the fold on `skip: 50` — pull
// requests 51-150 — at 28.50 % governed, and §260.6 wrote down what would falsify it: *a shipped regression that does not
// reproduce ≥ 28.50 % at budget 12*, or *a fold arm that loses on a held-out half of the slice*. The confirmation is run
// `48708326353`: **the first hundred pull requests (`skip: 0`), the same configuration, one arm, no competitor** — and it
// read **32.19 %**, which is 3.69 points *above* the slice the promotion was decided on.
//
// **Three things this file is careful about, because each of them is a way the claim could be overstated:**
//
// - **32.19 is not "the fold gained 3.69 more".** The two slices are disjoint, so the difference between 28.50 and 32.19
//   is a slice effect of unknown sign and size, not a device. What the run establishes is that the promoted
//   configuration **reproduces its level on rows it was not tuned on**, which is what a promotion has to survive.
// - **It is not a paired comparison.** The promotion's rule needs both arms in one artifact set, and this run bought one.
//   A paired held-out confirmation is the next buy, not this one.
// - **The gap to the competitor is not 32.19 minus 37.02.** The competitor's 37.02 is over the 95 pull requests its
//   baseline covers; ours is over a hundred of the corpus. **Two row sets are two measurements**, so the only figure here
//   that subtracts is the shared-row one: 43.40 % against 21.25 % on the 47 pull requests and 436 goldens both artifacts
//   hold, each side cut the way it ships.
//
// The arithmetic is checked against the artifact's own counts rather than against a second copy of the numbers: precision
// × denominator has to return the true positives the artifact recorded, and the gap has to equal the difference of the two
// rates it was computed from.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { assertShippedConfiguration } from '../../../scripts/aacr-held-out-readback.mjs';
import { readReviewDefaults } from '../../../.github/scripts/lib/review-defaults.mjs';

const ROOT = process.cwd();
// **`any` on purpose**: these two records are read field by field in the assertions below, and a hand-written interface
// for them would be a third copy of the schema the artifact's own writer already states.
const read = (path: string): any => JSON.parse(readFileSync(join(ROOT, path), 'utf-8'));

const HELD_OUT = read('benchmarks/aacr-held-out-48708326353.json');
const PROMOTION = read('benchmarks/aacr-promotion-48661820314.json');

describe('the confirmation — on rows the promotion never saw', () => {
  it('is a record of the configuration the tree carries, not of a configuration it once carried', () => {
    const shipped = readReviewDefaults();
    expect(() => assertShippedConfiguration(HELD_OUT.arm, shipped)).not.toThrow();
  });

  it('refuses a readback whose knobs have moved, which is what a revert would look like', () => {
    const shipped = readReviewDefaults();
    const reverted = { ...HELD_OUT.arm, foldSameSite: false };
    expect(() => assertShippedConfiguration(reverted, shipped)).toThrow(
      /foldSameSite false against true/u,
    );
  });

  it('answered every call it was asked, so the level is a reading rather than an artefact of failures', () => {
    expect(HELD_OUT.integrity.sound).toBe(true);
    expect(HELD_OUT.integrity.failed).toBe(0);
    expect(HELD_OUT.integrity.succeeded).toBeGreaterThan(4_000);
  });

  it('ran on a slice disjoint from the one the promotion was decided on', () => {
    expect(HELD_OUT.slice).toEqual({ skip: 0, requested: 100 });
    // The promotion's own arms were dispatched at `skip: 50`; §257's rule is that `skip` is a marker and the pair of
    // numbers is what makes a confirmation a confirmation. The stored record does not carry the slice, so the claim is
    // checked where it can be: the confirmation's skip is 0 and the run it is compared against is named.
    expect(HELD_OUT.run).toContain('48708326353');
  });

  it('reproduces or beats the level the promotion was decided at, which is the falsifier §260.6 wrote down', () => {
    expect(HELD_OUT.governedRates.f1).toBeGreaterThanOrEqual(PROMOTION.champion.score);
  });

  it('has a governed reading whose arithmetic closes against the counts the artifact recorded', () => {
    const { truePositives, falsePositives, falseNegatives, precision, recall } =
      HELD_OUT.governedRates;
    expect(Math.round((truePositives / (truePositives + falsePositives)) * 10_000) / 10_000).toBe(
      precision,
    );
    expect(Math.round((truePositives / (truePositives + falseNegatives)) * 10_000) / 10_000).toBe(
      recall,
    );
  });

  it('keeps the two readings apart, because the cut and the emission are two denominators', () => {
    expect(HELD_OUT.emissionRates.f1).toBeGreaterThan(HELD_OUT.governedRates.f1);
    // And neither is the competitor's number: the emission is ours before the twelve-comment cut.
    expect(HELD_OUT.emissionRates.f1).not.toBe(0.3702);
  });
});

describe('the confirmation — the one comparison that subtracts', () => {
  it('scores both sides on the 47 pull requests and 436 goldens both artifacts hold', () => {
    expect(HELD_OUT.sharedRows.pullRequests).toBe(47);
    expect(HELD_OUT.sharedRows.goldens).toBe(436);
    expect(HELD_OUT.sharedRows.ours.emitted).toBeGreaterThan(0);
    expect(HELD_OUT.sharedRows.theirs.emitted).toBeGreaterThan(0);
  });

  it('computes the gap as the difference of the rates it prints, on both bases', () => {
    const { ours, theirs } = HELD_OUT.sharedRows;
    expect(HELD_OUT.gap.protocol).toBeCloseTo(ours.protocol.f1 - theirs.protocol.f1, 4);
    expect(HELD_OUT.gap.corpus).toBeCloseTo(ours.corpus.f1 - theirs.corpus.f1, 4);
  });

  it('closes each side’s own arithmetic: a side’s true positives are its matched goldens', () => {
    const { ours, theirs } = HELD_OUT.sharedRows;
    expect(ours.protocol.tp).toBe(153);
    expect(theirs.protocol.tp).toBe(58);
    // **Their recall is low on this row set and that is a fact about their emission on it**, not a scoring choice: the
    // golden count is the row set's, shared by both sides, which is the property `likeForLike` refuses to give up.
    expect(theirs.protocol.recall).toBeLessThan(ours.protocol.recall);
  });

  it('accounts for every pull request it excluded, on both sides', () => {
    expect(HELD_OUT.sharedRows.pullRequests + HELD_OUT.sharedRows.onlyTheCompetitor).toBe(95);
    expect(
      HELD_OUT.sharedRows.pullRequests + HELD_OUT.sharedRows.onlyThisRepository,
    ).toBeLessThanOrEqual(100);
  });
});
