// @code-analyzer/scripts — a fold that recorded itself and never folded is not a fold
//
// **R-67 is the case this file is a second copy of.** A dispatch asked for a budget of twenty, the artifact recorded
// twenty, and the arm ran with nothing cut at all - because the number reached the artifact and never reached the
// reader. `KNOB_EVIDENCE` exists for that: every knob names the field that proves the value *arrived* where it was
// read, not merely that it was written down.
//
// **`foldSameSite` was the one entry whose proof was the recording itself.** Its `applied` test was
// `typeof value === 'boolean'`, which accepts an artifact that says `foldSameSite: true` and folded nothing - and
// §255.3 names the exact shape that produces one: a fold over a cap of one, where every site keeps a single concern,
// `folded.sites` is zero, and the arm is the reviewer that ships under the fold's name. The harness now derives the cap
// from the mode so a dispatch cannot ask for it, but the promoter is the thing that decides a promotion, and a promoter
// that would promote that arm has a guard the harness has to keep standing in for.
//
// **The proof was in the artifact all along.** Every ranked finding carries `foldedConcerns`, the number of concerns the
// comment it survived names: one for a comment that names one thing, two or three for a comment that folded a site. The
// folded artifact of R-235 reads 131 / 89 / 260 over its 480 findings - **349 comments that name more than one concern**
// - and the shipped artifact reads `undefined` on all 504 of its own, which is what a reviewer with no fold looks like.
// A fold that claims to be on and has no comment naming two concerns is therefore visible, and this file refuses it.
//
// **What is deliberately not widened here.** `secondConcern` had the same weakness in the same form - a boolean that
// says the device was asked for and no field that says it merged anything - and it was left alone in this round rather
// than fixed by the same stroke: the field that would prove it (`foldedConcerns` is about comments, not about merges)
// does not exist yet, and inventing a proof for it in the round that needed one for the fold is how a guard becomes
// decoration. **R-239 built it** with two fields the merge already writes, and
// `a-merge-that-recorded-itself-and-never-merged-is-not-a-merge.test.ts` is where that is tested.

import { describe, expect, it } from 'vitest';

import {
  KNOB_EVIDENCE,
  knobsOf,
  promote,
  selfTest,
} from '../../../.github/scripts/aacr-promote.mjs';
import { readPromotionRule } from '../../../.github/scripts/lib/review-defaults.mjs';

/** A minimal artifact: one pull request, enough goldens to clear the sample floor, coverage to pair on. */
type Overrides = {
  foldedConcerns?: number[];
  foldSameSite?: boolean;
  [key: string]: unknown;
};

function artifact(overrides: Overrides = {}) {
  const { foldedConcerns = [], foldSameSite = false, ...rest } = overrides;
  return {
    configuration: {
      languageChecklist: false,
      codeContext: false,
      adjudicate: false,
      remarks: { enabled: false },
      secondConcern: false,
      sameSiteConcerns: foldSameSite ? 3 : 1,
      foldSameSite,
      pullRequestArmBudget: 12,
      ...rest,
    },
    pullRequestArm: {
      f1: 0.3,
      precision: 0.5,
      recall: 0.5,
      budgetPerPullRequest: 12,
      perPullRequest: [{ pr: 'p#1', goldens: 400, covered: 12, coveredGoldens: [0, 1, 2, 3] }],
    },
    rankedFindings: foldedConcerns.map((count: number) => ({ foldedConcerns: count })),
    corpusSlice: { skip: 0, requested: 50 },
    prsReviewed: 50,
    datasetRows: 400,
    spend: { totalCacheNeutralUsd: 1 },
  };
}

describe('the fold proves itself by folding, not by saying so', () => {
  it('accepts a folded artifact only when a comment names more than one concern', () => {
    const applied = KNOB_EVIDENCE['foldSameSite']!.applied;

    expect(applied(artifact({ foldSameSite: true, foldedConcerns: [3, 1, 2] }), true)).toBe(true);
    // **The shape §255.3 refuses at the harness**: on, and every comment names one thing.
    expect(applied(artifact({ foldSameSite: true, foldedConcerns: [1, 1, 1] }), true)).toBe(false);
    // And the shape that has no field at all, which is a run that emitted no ranked findings to inspect.
    expect(applied(artifact({ foldSameSite: true, foldedConcerns: [] }), true)).toBe(false);
  });

  it('does not ask a reviewer with the fold off to prove it folded', () => {
    const applied = KNOB_EVIDENCE['foldSameSite']!.applied;

    // **The shipped artifact of the pair**, whose 504 findings all carry `undefined`: a reviewer with no fold has
    // nothing to fold and must not be refused for it.
    expect(applied(artifact({ foldSameSite: false, foldedConcerns: [] }), false)).toBe(true);
    expect(applied(artifact({ foldSameSite: false }), false)).toBe(true);
  });

  it('refuses a fold arm the engine recorded and never folded', () => {
    const rule = readPromotionRule();
    const baseline = {
      label: 'shipped',
      artifact: artifact({ foldSameSite: false, foldedConcerns: [] }),
    };
    const hollow = {
      label: 'fold-recorded-not-applied',
      artifact: {
        ...artifact({ foldSameSite: true, foldedConcerns: [1, 1, 1] }),
        // A figure well clear of the bar, so the only thing that can refuse it is the evidence.
        pullRequestArm: {
          f1: 0.4,
          precision: 0.55,
          recall: 0.6,
          budgetPerPullRequest: 12,
          perPullRequest: [
            {
              pr: 'p#1',
              goldens: 400,
              covered: 40,
              coveredGoldens: Array.from({ length: 40 }, (_, i) => i),
            },
          ],
        },
      },
    };

    const decision = promote({
      arms: [baseline, hollow],
      defaults: { knobs: knobsOf(baseline.artifact).knobs },
      rule,
    });

    expect(decision.outcome).toBe('hold');
    // **The refusal names the knob and where its evidence lives**, because a promoter that only said no would leave
    // the next dispatch guessing which of the conditions it failed.
    const refusal = decision.rejections.find((r) => r.arm === 'fold-recorded-not-applied');
    expect(refusal?.reason).toBe('not-applied');
    expect(refusal?.detail).toContain('foldSameSite');
    expect(refusal?.detail).toContain('foldedConcerns');
  });

  it('still promotes a fold arm that visibly folded', () => {
    const rule = readPromotionRule();
    const baseline = {
      label: 'shipped',
      artifact: artifact({ foldSameSite: false, foldedConcerns: [] }),
    };
    const folded = {
      label: 'folded',
      artifact: {
        ...artifact({ foldSameSite: true, foldedConcerns: [3, 3, 2, 1] }),
        pullRequestArm: {
          f1: 0.4,
          precision: 0.55,
          recall: 0.6,
          budgetPerPullRequest: 12,
          perPullRequest: [
            {
              pr: 'p#1',
              goldens: 400,
              covered: 80,
              coveredGoldens: Array.from({ length: 80 }, (_, i) => i),
            },
          ],
        },
      },
    };

    const decision = promote({
      arms: [baseline, folded],
      defaults: { knobs: knobsOf(baseline.artifact).knobs },
      rule,
    });

    // **The two knobs move together and the rule allows it**: the fold is one device whose second half is the cap it
    // folds, and a promoter that refused a champion for differing in two keys would refuse every fold ever measured.
    expect(decision.outcome).toBe('promote');
    expect(decision.champion?.knobs['foldSameSite']).toBe(true);
    expect(decision.champion?.knobs['sameSiteConcerns']).toBe(3);
  });

  it('reads the two committed artifacts the way their own findings describe them', async () => {
    const { readFileSync } = await import('node:fs');
    type Artifact = { rankedFindings: { foldedConcerns?: number }[]; [key: string]: unknown };
    const load = (name: string): Artifact =>
      JSON.parse(
        readFileSync(new URL(`../../../benchmarks/${name}`, import.meta.url), 'utf8'),
      ) as Artifact;

    const folded = load('aacr-run-48485564269-fold.json');
    const shipped = load('aacr-run-47967866401-contract-shared.json');

    expect(knobsOf(folded).unproven).toEqual([]);
    expect(knobsOf(folded).knobs['foldSameSite']).toBe(true);
    // **349 of 480 comments name more than one concern**, which is the fold arriving in the artifact a reader sees.
    const multi = folded.rankedFindings.filter((f) => (f.foldedConcerns ?? 0) > 1).length;
    expect(multi).toBeGreaterThan(300);
    expect(multi).toBeLessThan(folded.rankedFindings.length);

    expect(knobsOf(shipped).unproven).toEqual([]);
    expect(knobsOf(shipped).knobs['foldSameSite']).toBe(false);
    expect(shipped.rankedFindings.every((f) => f.foldedConcerns === undefined)).toBe(true);
  });

  it('leaves the arithmetic self-test untouched', () => {
    expect(() => selfTest()).not.toThrow();
  });
});
