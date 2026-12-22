// @code-analyzer/intelligence — the corroborated-only profile, as a policy a caller can ask for by name
//
// **The measurement behind this profile.** The engine's same-site merge folds findings from different lanes that
// describe the same defect into one survivor and records how many findings it absorbed as `agreement` (written only
// when absorbed > 1). Re-cutting the R-312 paid Martian matrix with a maximum bipartite matching (`docs/EVAL-CONTRACT.md`
// §336) reads `agreement >= 2` at F1 0.4145 on all 173 goldens (242 emitted, 86 TP) and 0.4150 on the Core 158 (83 TP)
// against the shipped point's 0.2991 / 0.2844 (489 emitted). **A comment two or more lanes reached is a different
// population from a single lane's reading**, and the policy language had no step that could select for it.
//
// **What this file pins.** The step's semantics (absent agreement is one, not zero; a report with no numeric agreement
// anywhere is inapplicable and keeps everything), the accounting (removed findings are `droppedUncorroborated`, and the
// identity `kept + droppedUngrounded + droppedUncorroborated + droppedByCategory + droppedByPathClass + outsideProfile
// + truncated = items.length` holds), the named profile, its printed rule, budget override and the untouched default.

import { describe, expect, it } from 'vitest';

import {
  CORROBORATED_EMISSION_STEPS,
  EMISSION_BUDGET_MAX,
  EMISSION_BUDGET_MIN,
  EMISSION_PROFILES,
  EMISSION_PROFILE_NAMES,
  SHIPPED_EMISSION_STEPS,
  applyEmissionPolicy,
  describeEmissionSteps,
  emissionProfileOf,
  emissionStepsWithBudget,
} from '../../review/emission-policy.js';

import type { EmissionStep } from '../../review/emission-policy.js';

/** A finding on a source path with an actionability score and, when given, a recorded agreement. */
function findingAt(agreement: number | undefined, score = 0.5) {
  return {
    category: 'bug',
    score,
    pr: 'p1',
    path: 'src/a.ts',
    grounded: true,
    ...(agreement === undefined ? {} : { agreement }),
  };
}

describe('the corroborated-only profile', () => {
  it('is require agreement 2 followed by the shipped twelve-comment budget', () => {
    expect(describeEmissionSteps(CORROBORATED_EMISSION_STEPS)).toBe(
      'require agreement 2, budget 12',
    );
    // **A literal comparison rather than only the printed rule**, so a step inserted in the wrong position - the budget
    // before the requirement, which would let single-lane comments spend slots the gate then refuses - fails here.
    expect(CORROBORATED_EMISSION_STEPS).toEqual([
      { kind: 'require-agreement', min: 2 },
      { kind: 'budget', k: 12 },
    ]);
    expect(Object.isFrozen(CORROBORATED_EMISSION_STEPS)).toBe(true);
  });

  it('is a named profile a caller can ask for, beside the four that existed', () => {
    expect([...EMISSION_PROFILE_NAMES]).toEqual([
      'shipped',
      'defects',
      'focused',
      'local',
      'corroborated',
    ]);
    expect(emissionProfileOf('corroborated')).toBe(CORROBORATED_EMISSION_STEPS);
    expect(Object.keys(EMISSION_PROFILES)).toEqual([...EMISSION_PROFILE_NAMES]);
    expect(emissionProfileOf('corroborate')).toBeNull();
  });

  it('leaves the shipped policy byte-identical', () => {
    // **The profile is opt-in and AACR measured it as a loss there** (§56.1: 0.2045 against 0.2121), so a test that let
    // the default move would ship a gate the remark-shaped corpus refused.
    expect(describeEmissionSteps(SHIPPED_EMISSION_STEPS)).toBe(
      'drop test, drop path test, require grounded except architecture, budget 12',
    );
  });

  it('keeps only findings that at least two reviewers reached, and counts the rest apart', () => {
    const outcome = applyEmissionPolicy(
      [findingAt(undefined), findingAt(2), findingAt(1), findingAt(3)],
      CORROBORATED_EMISSION_STEPS,
    );
    expect(outcome.kept).toHaveLength(2);
    expect(outcome.droppedUncorroborated).toBe(2);
    expect(outcome.droppedUngrounded).toBe(0);
    expect(outcome.droppedByCategory).toEqual([]);
    expect(outcome.truncated).toBe(0);
    expect(outcome.inapplicable).toEqual([]);
  });

  it('reads an absent agreement as one reviewer, not as silence and not as zero', () => {
    // **The report that carries agreement for one finding carries the field for the corpus**, so the findings that stay
    // silent are single-producer findings - reading them as a denial would be the same answer here, and reading them as
    // zero would be indistinguishable from an unset number. The test pins the value they are actually given.
    const outcome = applyEmissionPolicy(
      [findingAt(undefined), findingAt(2)],
      CORROBORATED_EMISSION_STEPS,
    );
    expect(outcome.kept.map((entry) => entry.agreement)).toEqual([2]);
    expect(outcome.droppedUncorroborated).toBe(1);
  });

  it('treats a non-numeric agreement as a single reviewer rather than letting it pass the gate', () => {
    const outcome = applyEmissionPolicy(
      [
        { category: 'bug', score: 0.5, path: 'src/a.ts', agreement: null },
        { category: 'bug', score: 0.5, path: 'src/b.ts', agreement: Number.NaN },
        { category: 'bug', score: 0.5, path: 'src/c.ts', agreement: 2 },
      ],
      CORROBORATED_EMISSION_STEPS,
    );
    expect(outcome.kept).toHaveLength(1);
    expect(outcome.droppedUncorroborated).toBe(2);
  });

  it('is inapplicable on a report that records no agreement at all, and says so', () => {
    // **The same rule `require-grounded` follows** (§277.7): a corpus that cannot answer *did another lane reach this*
    // keeps its report whole and names the step, because treating silence as a denial would empty every report whose
    // findings were produced by one producer.
    const outcome = applyEmissionPolicy(
      [findingAt(undefined), findingAt(undefined)],
      [{ kind: 'require-agreement', min: 2 }],
    );
    expect(outcome.kept).toHaveLength(2);
    expect(outcome.droppedUncorroborated).toBe(0);
    expect(outcome.inapplicable).toEqual([
      {
        step: 'require-agreement',
        reason: 'no finding in this report records how many reviewers concurred',
      },
    ]);
  });

  it('honours a stricter minimum and refuses a minimum below two or a non-integer', () => {
    const outcome = applyEmissionPolicy(
      [findingAt(2), findingAt(3), findingAt(4)],
      [{ kind: 'require-agreement', min: 3 }],
    );
    expect(outcome.kept).toHaveLength(2);
    expect(outcome.droppedUncorroborated).toBe(1);
    for (const bad of [1, 0, -2, 2.5, Number.NaN]) {
      expect(() =>
        applyEmissionPolicy([findingAt(2)], [{ kind: 'require-agreement', min: bad }]),
      ).toThrow(RangeError);
    }
  });

  it('spends the budget after the gate, so single-lane comments cannot use the slots', () => {
    const corroborated = Array.from({ length: 14 }, (_, at) => findingAt(2, 1 - at / 100));
    const single = Array.from({ length: 10 }, (_, at) => findingAt(undefined, 2 + at));
    const outcome = applyEmissionPolicy([...single, ...corroborated], CORROBORATED_EMISSION_STEPS);
    expect(outcome.kept).toHaveLength(12);
    expect(outcome.droppedUncorroborated).toBe(10);
    expect(outcome.truncated).toBe(2);
  });

  it('keeps the accounting identity on every cut', () => {
    const items = [
      { ...findingAt(undefined), category: 'test' },
      findingAt(2),
      findingAt(1),
      findingAt(3),
      findingAt(undefined),
    ];
    const outcome = applyEmissionPolicy(items, [
      { kind: 'drop', categories: ['test'] },
      { kind: 'require-agreement', min: 2 },
      { kind: 'budget', k: 1 },
    ]);
    const droppedByCategory = outcome.droppedByCategory.reduce(
      (sum, entry) => sum + entry.count,
      0,
    );
    const droppedByPathClass = outcome.droppedByPathClass.reduce(
      (sum, entry) => sum + entry.count,
      0,
    );
    expect(
      outcome.kept.length +
        outcome.droppedUngrounded +
        outcome.droppedUncorroborated +
        droppedByCategory +
        droppedByPathClass +
        outcome.outsideProfile +
        outcome.truncated,
    ).toBe(items.length);
  });

  it('moves only the budget step when a budget override is asked for', () => {
    const four = emissionStepsWithBudget(4, CORROBORATED_EMISSION_STEPS);
    expect(describeEmissionSteps(four)).toBe('require agreement 2, budget 4');
    expect(four[0]).toEqual({ kind: 'require-agreement', min: 2 });
    expect(() =>
      emissionStepsWithBudget(EMISSION_BUDGET_MAX + 1, CORROBORATED_EMISSION_STEPS),
    ).toThrow(RangeError);
    expect(emissionStepsWithBudget(EMISSION_BUDGET_MIN, CORROBORATED_EMISSION_STEPS)).toHaveLength(
      2,
    );
  });

  it('keeps the step union free of an unknown-step fallthrough for the new kind', () => {
    const steps: readonly EmissionStep[] = [{ kind: 'require-agreement', min: 2 }];
    expect(describeEmissionSteps(steps)).toBe('require agreement 2');
  });
});
