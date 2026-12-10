// @code-analyzer/code-analyzer — a figure whose configuration and policy disagree is refused before it is written
//
// **The failure this file exists to prevent, and it happened in this round.** Run `48540900587` was dispatched at
// `pull_request_budget: 20`. Its artifact recorded twenty twice — `configuration.pullRequestBudget` and
// `configuration.pullRequestArmBudget` — and its headline was **cut at twelve**, because the point every figure is
// published at is the policy table and the input only ever reached a different arm. **The numbers that "proved" the knob
// arrived were written from the same environment variable the knob came from**, which is a proof that the number reached
// the artifact and says nothing about the arm the figure is read from.
//
// **Why the test does not use a committed artifact.** The failing artifact is 2.5 MB of verdicts and the part that
// matters is four fields, so the fixture here is those four fields **with the numbers the run actually had** — 477 pool
// rows, 270 posted, a configuration at twenty and a policy at twelve. A reader can check each number against §254.5 and
// the run; a reader cannot check a 2.5 MB file by eye, which is the reason the small one is better evidence here.
//
// **The guard reads the policy, not a field beside it.** `policyBudgetOf` looks for the budget step in the steps
// themselves, so a future edit that renames or moves `configuration.pullRequestArmBudget` cannot make this pass.

import { describe, expect, it } from 'vitest';

import {
  assertEmissionOfRecord,
  policyBudgetOf,
} from '../../../scripts/lib/emission-of-record.mjs';

const shipped = (budget: number) =>
  [
    { kind: 'drop', categories: ['test'] },
    { kind: 'drop-path-class', classes: ['test'] },
    { kind: 'budget', k: budget },
  ] as const;

/** The four fields run `48540900587` disagreed about. */
const mismatched = {
  configuration: { pullRequestBudget: 20, pullRequestArmBudget: 20 },
  emissionRules: { shipped: { steps: shipped(12) } },
  truePositives: 152,
  falsePositives: 118,
};

describe('the budget an artifact records and the budget its policy cuts at', () => {
  it('refuses the run this round dispatched, naming both numbers', () => {
    expect(() => assertEmissionOfRecord(mismatched)).toThrow(/records pullRequestBudget 20/u);
    expect(() => assertEmissionOfRecord(mismatched)).toThrow(/cuts at 12/u);
    // **And says why it matters**, because the next reader is the one who has to decide whether to re-dispatch.
    expect(() => assertEmissionOfRecord(mismatched)).toThrow(/configuration nobody ran/u);
  });

  it('accepts a figure whose two halves are one number', () => {
    const consistent = {
      configuration: { pullRequestBudget: 12, pullRequestArmBudget: 12 },
      emissionRules: { shipped: { steps: shipped(12) } },
    };
    expect(assertEmissionOfRecord(consistent)).toEqual({
      recorded: 12,
      applied: 12,
      checked: true,
    });
    // The round's own committed artifact is of this shape and must keep passing.
    expect(
      assertEmissionOfRecord({
        configuration: { pullRequestBudget: 20 },
        emissionRules: { shipped: { steps: shipped(20) } },
      }),
    ).toEqual({
      recorded: 20,
      applied: 20,
      checked: true,
    });
  });

  it('does not refuse a skip marker or a figure old enough to have no budget field', () => {
    // **An absent value is not a disagreement**: a skip carries no policy, and an artifact older than the field carries
    // no configuration. Refusing either would be a gate that fails on age rather than on a defect.
    expect(assertEmissionOfRecord({ verdict: 'skipped' })).toEqual({
      recorded: null,
      applied: null,
      checked: false,
    });
    expect(
      assertEmissionOfRecord({
        configuration: {},
        emissionRules: { shipped: { steps: shipped(12) } },
      }),
    ).toEqual({
      recorded: null,
      applied: null,
      checked: false,
    });
  });

  it('reads the budget out of the steps, so a policy that posts everything is a real answer', () => {
    expect(policyBudgetOf(shipped(20))).toBe(20);
    expect(policyBudgetOf([{ kind: 'drop', categories: ['test'] }])).toBeNull();
  });
});
