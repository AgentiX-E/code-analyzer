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
  EMISSION_PROFILES,
  EMISSION_PROFILE_NAMES,
  FOCUSED_EMISSION_STEPS,
  LOCAL_EMISSION_STEPS,
  SHIPPED_EMISSION_STEPS,
  applyEmissionPolicy,
  describeEmissionSteps,
  emissionProfileOf,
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

  it('is a named profile a caller can ask for, beside the three presets that already had names', () => {
    expect([...EMISSION_PROFILE_NAMES]).toEqual(['shipped', 'defects', 'focused', 'local']);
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
