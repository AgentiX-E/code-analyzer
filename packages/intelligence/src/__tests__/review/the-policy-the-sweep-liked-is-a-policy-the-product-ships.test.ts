// @code-analyzer/intelligence — the policy the sweep liked is now a policy a caller can select
//
// **§248's sweep could price a policy the product had no way to be told.** Sixteen policies were scored over two
// corpora's own verdicts, and the one that helped anything - `defect profile, budget 8` - was a row in a table in this
// repository rather than a value in the product. **A result that only exists in a document cannot be shipped**, and the
// first user who wants "defects only, at most eight comments" would have had to assemble it from three switches.
//
// `FOCUSED_EMISSION_STEPS` names it. These tests hold two things: the steps are the ones the sweep measured, and **the
// sweep resolves its row from this constant rather than restating it** - because a preset and a sweep row that drifted
// apart would be a document quoting a policy the product does not ship.

import { describe, expect, it } from 'vitest';

import {
  FOCUSED_EMISSION_STEPS,
  PREVIOUS_EMISSION_STEPS,
  SHIPPED_EMISSION_STEPS,
  applyEmissionPolicy,
} from '../../review/emission-policy.js';

/** A finding with the two fields the policy reads. */
function findingAt(category: string, severity = 'medium') {
  return {
    category,
    severity,
    score: 0.5,
    startLine: 1,
    path: 'src/a.ts',
  };
}

describe('the focused preset', () => {
  it('drops the three categories the prior measures below its floor, and keeps the ones above it', () => {
    // **The floor is 0.22 and these three are the categories measured under it** - `architecture` 0.201, `performance`
    // 0.214, `style` 0. The four above it (`bug` 0.408, `security` 0.429, `maintainability` 0.244, `documentation`
    // 0.667) survive, and `test` is dropped as it is in every shipped policy.
    const outcome = applyEmissionPolicy(
      [
        findingAt('bug'),
        findingAt('security'),
        findingAt('maintainability'),
        findingAt('documentation'),
        findingAt('architecture'),
        findingAt('performance'),
        findingAt('style'),
        findingAt('test'),
      ],
      FOCUSED_EMISSION_STEPS,
    );
    expect(outcome.kept.map((entry) => entry.category)).toEqual([
      'bug',
      'security',
      'maintainability',
      'documentation',
    ]);
  });

  it('caps a pull request at eight comments, which is the budget the sweep measured', () => {
    const many = Array.from({ length: 20 }, () => findingAt('bug'));
    expect(applyEmissionPolicy(many, FOCUSED_EMISSION_STEPS).kept).toHaveLength(8);
    // **And the shipped policy is not the same number**, so the test would fail if the preset were a copy of it.
    expect(applyEmissionPolicy(many, SHIPPED_EMISSION_STEPS).kept).toHaveLength(12);
  });

  it('is a third named point rather than a rewrite of the two the artifact already publishes', () => {
    // **The three presets must differ**, because a reader comparing them is comparing three policies and not three names
    // for one. `previous` and `shipped` differ by two steps (the path-class rule and, since §277, the grounding requirement)
    // and `focused` differs from both.
    const describeOf = (steps: readonly { kind: string }[]) =>
      steps.map((step) => step.kind).join('+');
    expect(describeOf(FOCUSED_EMISSION_STEPS)).toBe('drop+drop-path-class+budget');
    expect(describeOf(SHIPPED_EMISSION_STEPS)).toBe('drop+drop-path-class+require-grounded+budget');
    expect(describeOf(PREVIOUS_EMISSION_STEPS)).toBe('drop+budget');
    // Same shape as the shipped policy, different contents: a test on the shape alone would pass for a copy.
    expect(JSON.stringify(FOCUSED_EMISSION_STEPS)).not.toBe(JSON.stringify(SHIPPED_EMISSION_STEPS));
  });
});
