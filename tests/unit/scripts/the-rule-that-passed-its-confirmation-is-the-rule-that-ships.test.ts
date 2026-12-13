/**
 * **The rule that passed its confirmation is the rule that ships, and the two cannot drift apart.**
 *
 * §277 buys the third look that §275 priced a ceiling for, and it holds: `confirmedOn 49040378628`, 196 rows, 14 better
 * against 2 worse at `0.01667`. That verdict is worth nothing to a user unless the *product* applies it - and the failure
 * this file exists to prevent is the one an artifact cannot catch: **a benchmark that confirms a rule the shipped constant
 * never received**, which is a document claiming a product improvement that no user can obtain.
 *
 * **The pairing is checked in both directions.** A confirmation with no step in the shipped policy fails, and so does a
 * step in the shipped policy with no confirmation behind it - because the second direction is the one a reviewer adds after
 * reading only the first, and it is how a preset becomes a default without a price.
 *
 * **What is compared is the exemption, not the sentence.** §271's rule is `except: ['architecture']` and the artifact
 * publishes that list under `rule.except`; a shipped step with a different list, a lane list instead of a category list, or
 * the step after the budget is a different rule under the same name.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { SHIPPED_EMISSION_STEPS } from '../../../packages/intelligence/src/review/emission-policy.js';

import type { EmissionStep } from '../../../packages/intelligence/src/review/emission-policy.js';

interface ConfirmReading {
  readonly rule: { readonly name: string; readonly except: readonly string[] };
  readonly holds: boolean;
  readonly confirmedOn: string | null;
  readonly runId: string;
  readonly family: {
    readonly draws: number;
    readonly alpha: number;
    readonly closedAt: number | null;
    readonly looks: readonly {
      readonly runId: string;
      readonly rows: number;
      readonly better: number;
      readonly worse: number;
      readonly p: number;
      readonly clears: boolean;
      readonly verdict: boolean;
    }[];
  };
}

const ARTIFACT = 'benchmarks/aacr-grounded-confirm.json';

const reading = (): ConfirmReading => JSON.parse(readFileSync(ARTIFACT, 'utf8')) as ConfirmReading;

const groundedSteps = (steps: readonly EmissionStep[]) =>
  steps.filter((step) => step.kind === 'require-grounded');

describe('the shipped policy and the confirmation behind it', () => {
  it('carries the step when, and only when, an artifact fills `confirmedOn`', () => {
    for (const one of [reading()]) {
      const steps = groundedSteps(SHIPPED_EMISSION_STEPS);
      if (one.confirmedOn === null) expect(steps).toHaveLength(0);
      else expect(steps).toHaveLength(1);
    }
  });

  it('ships the exemption the dispatch measured, name for name', () => {
    const [step] = groundedSteps(SHIPPED_EMISSION_STEPS);
    if (step === undefined || step.kind !== 'require-grounded')
      throw new Error('the shipped policy has no grounding requirement to compare');
    // **The category list is the artifact's list.** A shipped step that exempted a lane, or one category more, would be a
    // rule three dispatches did not price, wearing the name of the one they did.
    expect(step.except ?? []).toEqual(reading().rule.except);
    expect(step.exceptLanes ?? []).toEqual([]);
  });

  it('names the third look as the run that filled it, and that look is the one it closed on', () => {
    const one = reading();
    expect(one.confirmedOn).toBe('49040378628');
    expect(one.runId).toBe(one.confirmedOn);
    expect(one.family.draws).toBe(3);
    expect(one.family.closedAt).toBe(3);
    const last = one.family.looks.at(-1);
    expect(last?.runId).toBe(one.confirmedOn);
    expect(last?.verdict).toBe(true);
    // **The ceiling is the divided one**, so the run named here cleared `0.05/3` and not `0.05`: the number a first look
    // may use would have passed this dispatch on a rule that had already been read twice.
    expect(last?.p).toBeLessThanOrEqual(one.family.alpha);
    expect(one.family.alpha).toBeCloseTo(0.05 / one.family.draws, 12);
  });

  it('puts the step before the budget, because the price was measured in that order', () => {
    const kinds = SHIPPED_EMISSION_STEPS.map((step) => step.kind);
    const grounded = kinds.indexOf('require-grounded');
    expect(grounded).toBeGreaterThan(-1);
    expect(grounded).toBeLessThan(kinds.indexOf('budget'));
  });
});
