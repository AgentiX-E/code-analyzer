// @code-analyzer/intelligence — the defect-only profile, as a policy a caller can ask for by name
//
// **The measurement behind this profile.** `scripts/martian-decomposition.mjs` decomposed the Martian board's 27.57 F1
// into pool, ordering, budget, gate and join, and the category gate was the largest single term: on the committed
// artifact, dropping everything outside `bug + security + performance` after the shipped twelve-comment cut reads
// **27.57 → 33.63** (273 comments, 75 credited goldens) - above the board's target line of 33.0. On AACR the same gate
// loses (the key there is made of reviewer remarks, and the remark categories carry goldens nothing else covers), which
// is why it is a profile a caller selects and not the default.
//
// **What was missing.** §248's sweep could price a policy on the artifact, and `applyEmissionPolicy` could apply the
// steps, but no caller could ask for that point as one thing: the `keep-category` step existed in the union and had
// never been a named policy. This file pins the constant, the name and the accounting; the harness switch and the
// command flag are pinned by their own suites.

import { describe, expect, it } from 'vitest';

import {
  DEFECT_CATEGORIES,
  DEFECT_EMISSION_STEPS,
  EMISSION_BUDGET_MAX,
  EMISSION_BUDGET_MIN,
  EMISSION_PROFILES,
  EMISSION_PROFILE_NAMES,
  FOCUSED_EMISSION_STEPS,
  LOCAL_EMISSION_STEPS,
  SHIPPED_EMISSION_STEPS,
  applyEmissionPolicy,
  describeEmissionSteps,
  emissionProfileOf,
  emissionStepsWithBudget,
} from '../../review/emission-policy.js';

/** A grounded finding in one category, with a descending score by position. */
function findingAt(category: string, score = 0.5) {
  return { category, score, pr: 'p1', path: 'src/a.ts', grounded: true };
}

describe('the defect-only profile', () => {
  it('keeps bug, security and performance and drops the other five categories', () => {
    const categories = [
      'bug',
      'security',
      'performance',
      'maintainability',
      'architecture',
      'documentation',
      'style',
      'test',
    ];
    const outcome = applyEmissionPolicy(
      categories.map((category) => findingAt(category)),
      DEFECT_EMISSION_STEPS,
    );
    expect(outcome.kept.map((entry) => entry.category)).toEqual(['bug', 'security', 'performance']);
    expect(outcome.outsideProfile).toBe(5);
    expect(outcome.truncated).toBe(0);
  });

  it('names the same three categories the decomposition script measured its gate on', () => {
    // **Two copies of one list would drift**, and the artifact reading above is a reading about this exact list.
    expect([...DEFECT_CATEGORIES]).toEqual(['bug', 'security', 'performance']);
    expect(Object.isFrozen(DEFECT_CATEGORIES)).toBe(true);
  });

  it('caps a pull request at twelve, the same budget the shipped policy spends', () => {
    const many = Array.from({ length: 20 }, () => findingAt('bug'));
    const outcome = applyEmissionPolicy(many, DEFECT_EMISSION_STEPS);
    expect(outcome.kept).toHaveLength(12);
    expect(outcome.truncated).toBe(8);
  });

  it('counts a finding the profile did not ask for as outside the profile rather than beyond the budget', () => {
    // **The report sentence depends on the bucket**, because "beyond the per-pull-request budget" sends a reader to the
    // budget - and the budget did not remove an architecture finding from a defects-only review; the profile never
    // asked for it.
    const outcome = applyEmissionPolicy(
      [findingAt('bug', 0.9), findingAt('architecture', 0.8)],
      DEFECT_EMISSION_STEPS,
    );
    expect(outcome.outsideProfile).toBe(1);
    expect(outcome.droppedByCategory).toEqual([]);
    expect(outcome.truncated).toBe(0);
  });

  it('is a named profile a caller can ask for, beside the presets that already had names', () => {
    expect([...EMISSION_PROFILE_NAMES]).toEqual([
      'shipped',
      'defects',
      'focused',
      'local',
      'corroborated',
    ]);
    expect(emissionProfileOf('shipped')).toBe(SHIPPED_EMISSION_STEPS);
    expect(emissionProfileOf('defects')).toBe(DEFECT_EMISSION_STEPS);
    expect(emissionProfileOf('focused')).toBe(FOCUSED_EMISSION_STEPS);
    expect(emissionProfileOf('local')).toBe(LOCAL_EMISSION_STEPS);
    expect(Object.keys(EMISSION_PROFILES)).toEqual([...EMISSION_PROFILE_NAMES]);
  });

  it('returns null for a name that is not a profile, rather than a default that hides a typo', () => {
    expect(emissionProfileOf('defect')).toBeNull();
    expect(emissionProfileOf('')).toBeNull();
    expect(emissionProfileOf('SHIPPED')).toBeNull();
  });

  it('says what it does in the words the report prints', () => {
    expect(describeEmissionSteps(DEFECT_EMISSION_STEPS)).toBe(
      'keep bug+security+performance, budget 12',
    );
    expect(DEFECT_EMISSION_STEPS).toEqual([
      { kind: 'keep-category', categories: ['bug', 'security', 'performance'] },
      { kind: 'budget', k: 12 },
    ]);
  });

  it('is frozen, because a policy that can be edited at runtime is a figure that moves without a run', () => {
    expect(Object.isFrozen(DEFECT_EMISSION_STEPS)).toBe(true);
    expect(Object.isFrozen(EMISSION_PROFILES)).toBe(true);
    for (const step of DEFECT_EMISSION_STEPS) expect(Object.isFrozen(step)).toBe(true);
    for (const name of EMISSION_PROFILE_NAMES)
      expect(Object.isFrozen(EMISSION_PROFILES[name])).toBe(true);
  });
});

describe('a named profile at a caller-chosen budget', () => {
  it('moves only the budget step of the defects profile and leaves the named constant at twelve', () => {
    const atFour = emissionStepsWithBudget(4, DEFECT_EMISSION_STEPS);
    expect(atFour).toEqual([
      { kind: 'keep-category', categories: ['bug', 'security', 'performance'] },
      { kind: 'budget', k: 4 },
    ]);
    // **The steps before the budget are the same objects**, so a run at four cannot differ from the profile in a way
    // nobody asked for, and the profile itself still spends twelve.
    expect(atFour.slice(0, -1)).toEqual(DEFECT_EMISSION_STEPS.slice(0, -1));
    expect(DEFECT_EMISSION_STEPS.at(-1)).toEqual({ kind: 'budget', k: 12 });
    expect(Object.isFrozen(atFour)).toBe(true);
    expect(Object.isFrozen(atFour[0])).toBe(true);
    expect(Object.isFrozen(atFour[1])).toBe(true);
    expect(describeEmissionSteps(atFour)).toBe('keep bug+security+performance, budget 4');
  });

  it('keeps four of the admitted defects and counts the rest as the budget cut', () => {
    const pool = [
      ...Array.from({ length: 6 }, () => findingAt('bug', 0.5)),
      ...Array.from({ length: 2 }, () => findingAt('architecture', 0.5)),
    ];
    const outcome = applyEmissionPolicy(pool, emissionStepsWithBudget(4, DEFECT_EMISSION_STEPS));
    expect(outcome.kept).toHaveLength(4);
    expect(outcome.kept.every((entry) => entry.category === 'bug')).toBe(true);
    // **Two different reasons for an absent comment**: the profile never asked for the architecture findings, and the
    // budget refused two of the six defects it did ask for.
    expect(outcome.outsideProfile).toBe(2);
    expect(outcome.truncated).toBe(2);
    expect(
      outcome.kept.length +
        outcome.droppedUngrounded +
        outcome.outsideProfile +
        outcome.truncated +
        outcome.droppedByCategory.reduce((total, entry) => total + entry.count, 0) +
        outcome.droppedByPathClass.reduce((total, entry) => total + entry.count, 0),
    ).toBe(pool.length);
  });

  it('publishes the budget bounds that the command and the harness both validate against', () => {
    expect([EMISSION_BUDGET_MIN, EMISSION_BUDGET_MAX]).toEqual([1, 64]);
  });

  it('still refuses a budget outside the range on any profile', () => {
    for (const value of [0, 65, 2.5, Number.NaN]) {
      expect(() => emissionStepsWithBudget(value, DEFECT_EMISSION_STEPS)).toThrow(
        /integer in 1\.\.64/u,
      );
    }
  });
});
