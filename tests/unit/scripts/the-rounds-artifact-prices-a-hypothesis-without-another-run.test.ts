// @code-analyzer — this round's own artifact, re-cut without a run: the rule replay is exact, and a hypothesis is priced
//
// **What this file is for.** `benchmarks/aacr-run-47766601703.json` is the artifact of the 50-pull-request run this round
// bought for 1.06 USD. It is the first artifact in this repository with a **v2** emission record - one row per verdict,
// carrying path, category and the keep bitmap - and the first on which the re-cut can say more than "the whole emission"
// and "a cap".
//
// Three claims are pinned here, and the third is the reason the round was paid for:
//
//  1. **The replay is exact.** `chain` - the artifact's own recorded steps, through the product's `applyEmissionPolicy` -
//     reproduces `identity`, the bitmap the run wrote, on every count. That is the measurement §234 could not make: the
//     budget step orders by a score the record does not carry, and the recorded order turns out to be that order.
//  2. **The published figure is not comparable with the bitmap's, and the artifact says why.** The record carries the
//     goldens' count and not their paths, so the re-cut banks every cross-file verdict the corpus's protocol refuses: 153
//     covered goldens against 123 published, 37.09 % precision against 36.00 %. **This is what `emissionRecord` v3 adds**,
//     and the check refuses the comparison rather than reporting a 4.4-point gap as a drift in the artifact.
//  3. **A hypothesis is priced at ¥0.** Dropping the `architecture` category - 143 of 517 rows at a 19.6 % upper bound
//     against `bug`'s 48.8 % - moves F1 from 35.40 % to 37.24 % and precision from 37.09 % to 43.56 % while emitting 50
//     fewer comments. **On the re-cut's arithmetic**: the delta is the measurement, and a paired run on a disjoint slice
//     is what confirms it on the published one.
//
// **Cost: ¥0.** One file read and pure arithmetic.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  applyEmissionPolicy,
  reviewPathClass,
} from '../../../packages/intelligence/src/review/emission-policy';
import {
  RECUT_REFUSALS,
  recut,
  recordAgrees,
  recordAuditClean,
  retable,
  rowProfile,
} from '../../../.github/scripts/lib/recut.mjs';

const ARTIFACT = JSON.parse(
  readFileSync(resolve(__dirname, '../../../benchmarks/aacr-run-47766601703.json'), 'utf8'),
);

/** The steps the artifact says it ran, and the one hypothesis this round priced against them. */
const RECORDED = ARTIFACT.emissionRules.shipped.steps as readonly unknown[];
const DROP_ARCHITECTURE = [
  { kind: 'drop', categories: ['test', 'architecture'] },
  { kind: 'drop-path-class', classes: ['test'] },
  { kind: 'budget', k: 12 },
];

describe('the artifact of run 47766601703, re-cut without a run', () => {
  it('carries a v2 record with a labelled row for every verdict', () => {
    const table = retable(ARTIFACT);
    expect(table).toHaveLength(50);
    const rows = table.reduce((sum, pull) => sum + pull.findings.length, 0);
    expect(rows).toBe(517);
    expect(table.every((pull) => pull.labelled)).toBe(true);
    // **Every row carries the bitmap**, which is what makes `identity` a check rather than a rerun.
    expect(table.every((pull) => pull.findings.every((row) => typeof row.kept === 'boolean'))).toBe(
      true,
    );
    expect(table.every((pull) => pull.findings.every((row) => row.path !== ''))).toBe(true);
  });

  it('replays the recorded rule to the bitmap exactly, which is the measurement the record was kept for', () => {
    const bitmap = recut(ARTIFACT, { id: 'identity' }, { applyPolicy: applyEmissionPolicy });
    const replay = recut(ARTIFACT, { id: 'chain' }, { applyPolicy: applyEmissionPolicy });
    expect(bitmap.findings).toBe(275);
    expect(replay.findings).toBe(bitmap.findings);
    expect(replay.coveredGoldens).toBe(bitmap.coveredGoldens);
    expect(replay.hitNewGt).toBe(bitmap.hitNewGt);
    expect(replay.f1).toBeCloseTo(bitmap.f1, 12);
    expect(bitmap.f1).toBeCloseTo(0.354, 4);
    // **And the audit says so in one word**, rather than leaving a reader to compare two tables by eye.
    expect(recordAgrees(ARTIFACT, { applyPolicy: applyEmissionPolicy }).agreements).toContain(
      'bitmap-vs-replay',
    );
  });

  it('refuses to compare its own figure with the published one, because the goldens are unlocated', () => {
    const report = recordAgrees(ARTIFACT, { applyPolicy: applyEmissionPolicy });
    // The run published 123 covered goldens and 31.00 % F1 over **located** goldens; the record carries their count and
    // not their paths, so every cross-file verdict is banked and the same rows score 153 and 35.40 %.
    expect(report.published?.coveredGoldens).toBe(123);
    expect(report.published?.f1).toBeCloseTo(0.31, 4);
    expect(report.bitmap?.coveredGoldens).toBe(153);
    expect(report.agreements).not.toContain('bitmap-vs-published');
    const refusal = report.refused.find((row) => row.rule === 'bitmap-vs-published');
    expect(refusal?.code).toBe(RECUT_REFUSALS.NEEDS_FIELD);
    expect(refusal?.message).toContain('goldenPaths');
  });

  it('passes the audit gate only when the unlocated-published refusal is explicitly accepted', () => {
    // **R-296.** The record audit workflow replays every committed artifact. This legacy v2 record provably cannot
    // compare its bitmap with its published figure (no golden paths), while its bitmap-vs-replay does agree — so the
    // gate accepts exactly that one refusal when asked, and still refuses a drift, another refusal code, or any other
    // unlocated failure.
    const report = recordAgrees(ARTIFACT, { applyPolicy: applyEmissionPolicy });
    expect(recordAuditClean(report)).toBe(false);
    expect(recordAuditClean(report, { allowUnlocatedPublished: true })).toBe(true);
    expect(
      recordAuditClean(
        { ...report, drift: [{ against: 'bitmap-vs-replay', field: 'findings' }] },
        { allowUnlocatedPublished: true },
      ),
    ).toBe(false);
    expect(
      recordAuditClean(
        { ...report, refused: [{ rule: 'bitmap-vs-replay', code: RECUT_REFUSALS.NEEDS_POLICY }] },
        { allowUnlocatedPublished: true },
      ),
    ).toBe(false);
  });

  it('says which population the comments that reach anything are in', () => {
    const profile = rowProfile(ARTIFACT, { pathClass: pathClassOf });
    expect(profile.rows).toBe(517);
    expect(profile.reaching).toBe(178);
    const bug = profile.groups.category.find((group) => group.value === 'bug');
    expect(bug?.rows).toBe(215);
    expect(bug?.reaching).toBe(105);
    // **The category the hypothesis is about**: a quarter of the emission at less than half `bug`'s rate.
    const architecture = profile.groups.category.find((group) => group.value === 'architecture');
    expect(architecture?.rows).toBe(143);
    expect(architecture?.reaching).toBe(28);
    const test = profile.groups.pathClass.find((group) => group.value === 'test');
    expect(test?.rows).toBe(63);
    expect(test?.reaching).toBe(3);
  });

  it('prices the recorded rule and three alternatives from the one artifact', () => {
    const score = (steps: readonly unknown[]) =>
      recut(ARTIFACT, { id: 'chain', steps }, { applyPolicy: applyEmissionPolicy });

    const everything = recut(ARTIFACT, { id: 'all-emission' });
    const recorded = score(RECORDED);
    const hypothesis = score(DROP_ARCHITECTURE);
    const capped = recut(ARTIFACT, { id: 'cap', k: 12 });

    // **The rule is worth its price on this run**: 517 comments at F1 31.65 % become 275 at 35.40 %.
    expect(everything.f1).toBeCloseTo(0.3165, 4);
    expect(recorded.f1).toBeCloseTo(0.354, 4);
    // **A cap alone loses**, as it did in R-225: 319 comments at 33.87 %.
    expect(capped.findings).toBe(319);
    expect(capped.f1).toBeCloseTo(0.3387, 4);
    // **The hypothesis wins on the re-cut's arithmetic**: 225 comments, precision 43.56 %, F1 37.24 %.
    expect(hypothesis.findings).toBe(225);
    expect(hypothesis.precision).toBeCloseTo(0.4356, 4);
    expect(hypothesis.f1).toBeCloseTo(0.3724, 4);
    expect(hypothesis.f1).toBeGreaterThan(recorded.f1);
  });
});

/** The product's classifier, through the module that owns it rather than a second copy. */
function pathClassOf(path: string): string {
  return reviewPathClass(path);
}
