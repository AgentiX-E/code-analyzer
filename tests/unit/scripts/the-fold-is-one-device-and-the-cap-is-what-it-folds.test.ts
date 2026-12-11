// @code-analyzer/scripts — the fold is one device, and the cap of three is what it means rather than a second switch
//
// **The question R-237 has to answer is not "what is the fold worth" but "does the folded reviewer beat the reviewer that
// ships", and the two are different experiments.** R-236 priced the halves in two dispatches: the cap alone loses 3.96
// points of pull-request F1 on both boards, and the fold gains 7.84 on AACR and 9.84 on Martian *against its own cap
// control*. A package assembled from two runs is a number `promotion-rule.json` cannot read - its baseline arm has to be
// in the same artifact set, and `pairedComparison` needs both arms' per-golden coverage - so the fold has to be bought
// **beside the shipped arm** before a promoter can act on it.
//
// **Why the cap is not a second dispatch input.** The fold reports the concerns a cap kept. At a cap of one every site
// keeps exactly one concern, `folded.sites` is zero, and the "fold" arm is the shipped arm in a different costume - so a
// fold switch that could be turned without a cap is a switch that can be set to do nothing and still be recorded as set.
// The cap of three therefore travels inside the fold: the planner writes one matrix key, the harness derives the cap from
// the mode and refuses a dispatch that asks for another, and `ENTAILED_BY` states the three keys to the comparison so the
// pair is read as one device rather than refused as two.
//
// **What this does not claim**: that the fold wins. That is the run's number, read from its artifact - and §255's
// registration is the sentence it will be read against.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  REGISTRATIONS,
  confoundsBetween,
  variedField,
} from '../../../.github/scripts/aacr-ablation-compare.mjs';
import { ALL_DISPATCHES, BASE, planMatrix } from '../../../.github/scripts/aacr-plan-matrix.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'aacr-bench.yml'), 'utf8');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'aacr-bench.mjs'), 'utf8');
// **The cap and its refusal live beside the mode that reads them** (§261), because the harness's copy of this arithmetic
// and the mode's copy could only disagree silently.
const RESOLVER = readFileSync(
  join(ROOT, '.github', 'scripts', 'lib', 'second-concern.mjs'),
  'utf8',
);
const RULE = JSON.parse(
  readFileSync(join(ROOT, 'packages', 'intelligence', 'config', 'promotion-rule.json'), 'utf8'),
) as { minimumDelta: number; metric: string };

/**
 * **Two artifacts of one experiment, as the comparison sees them.**
 *
 * The fields beside `configuration` are the ones `confoundsBetween` compares, and they are equal here because the point
 * of the pair is that they are: one corpus slice, one judge, one set of rows. A fixture that left them out would pass
 * this file and fail the job.
 */
function arm(configuration: Record<string, unknown>) {
  return {
    corpus: 'aacr',
    corpusSlice: { skip: 0, requested: 50 },
    prsReviewed: 50,
    prsInDataset: 50,
    datasetRows: 196,
    configuration: { judgeModel: 'deepseek-chat', budget: 12, ...configuration },
  };
}

/** The shipped reviewer, as every published figure was measured: one concern per site, no fold. */
const SHIPPED_ARM = { secondConcern: false, sameSiteConcerns: 1, foldSameSite: false };

/** The challenger: the same reviewer folding the cap of three into one comment per site. */
const FOLDED_ARM = { secondConcern: true, sameSiteConcerns: 3, foldSameSite: true };

describe('the fold and the shipped reviewer are one experiment', () => {
  it('is bought as two rows that differ in the matrix key the fold rides on', () => {
    const rows = planMatrix({ second_concern: 'pair-fold' });
    expect(rows).toHaveLength(2);
    const differing = Object.keys(BASE).filter((key) => rows[0]![key] !== rows[1]![key]);
    expect(differing).toEqual(['second_concern']);
    // **The first row is the reviewer that ships**, not a control built for the occasion: a pair whose baseline is
    // itself a device measures the difference between two devices and calls it the second one.
    expect(rows[0]).toEqual({ ...BASE });
    expect(rows[1]!['second_concern']).toBe('fold');
    // **And the single arm is still single.** `pair-fold` adds a pair; it does not turn the dispatch that has been
    // pricing the fold against a banked baseline into one that buys twice.
    expect(planMatrix({ second_concern: 'fold' })).toHaveLength(1);
  });

  it('is a declared choice of the input, and the planner is what lists it', () => {
    const block = WORKFLOW.slice(WORKFLOW.indexOf('second_concern:'));
    // **`shipped` joined the list in §261**, and the assertion is the whole list rather than a prefix: the input's order
    // is the order a reader sees in the dispatch form.
    expect(block).toMatch(/options: \['off', 'on', 'pair', 'fold', 'pair-fold', 'shipped'\]/u);
    expect(ALL_DISPATCHES).toContainEqual({ second_concern: 'pair-fold' });
  });

  it('downloads the folded arm by the name the matrix uploads for it', () => {
    // **The name is the single fold arm's name**, because it is the same configuration: `pair-fold` buys it beside its
    // baseline and `fold` buys it alone. Two names for one arm would be two artifacts a reader reconciles by hand.
    const step = WORKFLOW.slice(WORKFLOW.indexOf('- name: Download the run with the fold'));
    expect(step.slice(0, 600)).toContain(
      'name: aacr-bench-advisory-off-off-off-off-off-off-fold-off-off-shipped-off-off',
    );
    expect(step.slice(0, 600)).toContain("if: (inputs.second_concern || 'off') == 'pair-fold'");
  });

  it('does not fire the one-key download step, which would fetch a name this dispatch never uploads', () => {
    // **The claim check's step fires on every pair unless it is told not to**, and its list is where R-35 lost a
    // comparison: it downloaded an arm the matrix never produced, after both arms had been paid for.
    const step = WORKFLOW.slice(WORKFLOW.indexOf('- name: Download the run with the claim check'));
    const condition = step.slice(0, step.indexOf('uses:'));
    expect(condition).toContain("(inputs.second_concern || 'off') != 'pair-fold'");
    // And the comparison job itself fires for this dispatch, or the pair is bought and never read.
    expect(WORKFLOW).toContain("(inputs.second_concern || 'off') == 'pair-fold'");
  });
});

describe('the cap is what the fold means', () => {
  it('is derived from the mode rather than read from a second input', () => {
    expect(RESOLVER).toMatch(/export const FOLDED_SITE_CAP = 3;/u);
    expect(RESOLVER).toMatch(/sameSiteConcerns: FOLDED_SITE_CAP,/u);
    // And the harness takes the cap from the resolution rather than computing a second one.
    expect(HARNESS).toMatch(
      /const SAME_SITE_CONCERNS = SECOND_CONCERN_RESOLVED\.sameSiteConcerns;/u,
    );
    // The value the engine receives and the value the artifact records are the same constant, or the run and its
    // artifact would describe two reviewers - §128's defect with a cap instead of a budget.
    expect(HARNESS.match(/sameSiteConcerns: SAME_SITE_CONCERNS/gu) ?? []).toHaveLength(2);
  });

  it('refuses a dispatch that asks the fold for a different cap', () => {
    // **A run asked for four and run at three is a figure whose dispatch and artifact disagree**, which this campaign
    // has paid for twice. The refusal names both numbers rather than silently preferring one.
    expect(RESOLVER).toMatch(
      /AACR_SECOND_CONCERN=fold folds a cap of \$\{String\(FOLDED_SITE_CAP\)\}/u,
    );
    expect(RESOLVER).toMatch(/asks for a different cap/u);
    // **`1` is read as "not set"**, because it is the input's default and a fold dispatch has no reason to name it.
    expect(RESOLVER).toMatch(/named !== MINIMUM_CAP && named !== FOLDED_SITE_CAP/u);
    // And the range check that was there before the fold still runs first, so a typo is still a typo.
    expect(RESOLVER).toMatch(/must be an integer in 1\.\.8/u);
  });
});

describe('the comparison reads the pair as one device', () => {
  it('resolves the field to the fold and names the two keys it entails', () => {
    const varied = variedField(arm(FOLDED_ARM), arm(SHIPPED_ARM));
    expect(varied.field).toBe('foldSameSite');
    expect([...varied.differ].sort()).toEqual([
      'foldSameSite',
      'sameSiteConcerns',
      'secondConcern',
    ]);
    expect([...(varied.entailed ?? [])].sort()).toEqual(['sameSiteConcerns', 'secondConcern']);
    expect(varied.withValue).toBe(true);
    expect(varied.withoutValue).toBe(false);
  });

  it('leaves no confound between the arms, which is the only reason the pair is publishable', () => {
    expect(confoundsBetween(arm(FOLDED_ARM), arm(SHIPPED_ARM))).toEqual([]);
  });

  it('refuses a fold over a cap nobody registered, rather than pricing it as this one', () => {
    // **The entailment is an equality on both sides**, so a fold at a cap of four is not "the fold" with a different
    // number: it is a different device, and a pair that carries it is refused for the reason the guard exists.
    const confounds = confoundsBetween(
      arm({ ...FOLDED_ARM, sameSiteConcerns: 4 }),
      arm(SHIPPED_ARM),
    );
    expect(confounds.map((c) => c.field)).toContain('configuration');
  });

  it('is registered on the pull-request arm at the rule\u2019s own resolution', () => {
    // **The bar is the promoter's resolution and not a number chosen here**: a registration below it asks for a
    // confirmation the promotion rule would then refuse to act on, which is how a device gets measured twice and
    // promoted never.
    const registration = REGISTRATIONS['foldSameSite'];
    expect(registration, '§255 registers the fold against the reviewer that ships').toBeDefined();
    expect(registration!.arm).toBe('pullRequest');
    expect(registration!.section).toContain('R-237');
    expect(registration!.registeredGain).toBe(RULE.minimumDelta);
    // And the metric the promoter reads is the arm the claim is about.
    expect(RULE.metric).toBe('pullRequestArm.f1');
  });
});

/**
 * **The discovery read, over two artifacts this repository already paid for.**
 *
 * A registration whose number was never checked against an artifact is a sentence about a run nobody has. These two are
 * the same slice, the same judge, the same budget and the same lane contract, so the pair is one experiment - and the
 * assertion that it is *publishable* is `confoundsBetween` returning empty, which is the condition the comparison job
 * refuses on.
 */
describe('the pair this repository has already paid for', () => {
  const load = (name: string) =>
    JSON.parse(readFileSync(join(ROOT, 'benchmarks', name), 'utf8')) as {
      pullRequestArm: {
        f1: number;
        precision: number;
        recall: number;
        perPullRequest: Array<{ pr: number; goldens?: number; coveredGoldens?: number[] }>;
      };
      configuration: Record<string, unknown>;
    };

  it('is read as one device with no confound, and clears the bar it registered', async () => {
    const { pairedComparison } = await import('../../../.github/scripts/lib/paired-test.mjs');
    const shipped = load('aacr-run-47967866401-contract-shared.json');
    const folded = load('aacr-run-48485564269-fold.json');

    const varied = variedField(folded as never, shipped as never);
    expect(varied.field).toBe('foldSameSite');
    expect(confoundsBetween(folded as never, shipped as never)).toEqual([]);

    const delta = folded.pullRequestArm.f1 - shipped.pullRequestArm.f1;
    expect(delta).toBeGreaterThan(RULE.minimumDelta);
    expect(delta).toBeCloseTo(0.0614, 4);

    const coverage = (artifact: typeof shipped) => {
      const set = new Set<string>();
      for (const row of artifact.pullRequestArm.perPullRequest)
        for (const index of row.coveredGoldens ?? []) set.add(`${String(row.pr)}#${String(index)}`);
      return set;
    };
    const paired = pairedComparison(coverage(folded), coverage(shipped));
    expect(paired.theirsOnly).toBe(16);
    expect(paired.oursOnly).toBe(35);
    expect(paired.pValue).toBeLessThan(0.05);
    // And the folded arm is the one that rises: a sign error here would publish the device backwards.
    expect(folded.pullRequestArm.precision).toBeGreaterThan(shipped.pullRequestArm.precision);
    expect(folded.pullRequestArm.recall).toBeGreaterThan(shipped.pullRequestArm.recall);
  });

  it('refuses the near-identical arm that carries a different lane contract', () => {
    // **The artifact that looks like the baseline and is not.** `47941764064`'s shipped arm scores within 0.0017 of the
    // one above and was measured before `laneContract` was recorded, so against the folded artifact it differs in that
    // key too - and a comparison that read it anyway would be reporting a fold and a contract at once.
    const shipped = load('aacr-run-47941764064-agent-off.json');
    const folded = load('aacr-run-48485564269-fold.json');
    const varied = variedField(folded as never, shipped as never);
    expect(varied.field).toBeNull();
    expect(confoundsBetween(folded as never, shipped as never).map((c) => c.field)).toContain(
      'configuration',
    );
  });
});
