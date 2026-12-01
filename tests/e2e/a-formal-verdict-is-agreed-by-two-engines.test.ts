// @code-analyzer/intelligence — R-198 user story: a reviewer trusts a state-machine defect
// only when two independent engines name the same shortest counterexample.
//
// **The story.** A maintainer reports "this payment flow can charge twice and get stuck". The
// product turns that claim into a finite-state machine, asks two independent reachability
// engines for the violated invariants and each one's shortest counterexample, and emits a
// verdict only if the two agree rule by rule. If they disagree — or the machine grows past its
// state budget — the product refuses to name a defect, because a false positive in a PR comment
// costs more than a missed finding (formal-probe/README.md, "What this probe does not establish").
//
// **Why this is an end-to-end case.** It drives the exported public entry with a real machine,
// reads back the exact counterexample, and proves the refusal paths. A unit test of each engine
// alone could not prove that the product joins them before speaking.

import { describe, expect, it } from 'vitest';

import { crossCheck, reconcile, reachableByBfs, type FsmIr } from '@code-analyzer/intelligence';

/** A payment flow that can charge twice and end stuck — the model from `formal-probe/probe-bounded.mjs`. */
const paymentFlow: FsmIr = {
  name: 'payment-flow',
  initial: 'New',
  states: ['New', 'Charging', 'Charged', 'Stuck', 'Done'],
  transitions: [
    { from: 'New', to: 'Charging', label: 'pay' },
    { from: 'Charging', to: 'Charged', label: 'ok' },
    { from: 'Charged', to: 'Charging', label: 'callbackAgain' },
    { from: 'Charging', to: 'Stuck', label: 'timeout' },
    { from: 'Charged', to: 'Done', label: 'ack' },
  ],
  invariants: [
    { id: 'NoDoubleCharge', forbidden: ['Charged'] },
    { id: 'NoStuck', forbidden: ['Stuck'] },
  ],
};

describe('a formal verdict is agreed by two engines before it is trusted', () => {
  it('names both violated invariants with their shortest counterexamples', () => {
    const verdict = crossCheck(paymentFlow);
    expect(verdict.kind).toBe('agree');
    if (verdict.kind !== 'agree') return;

    const byRule = Object.fromEntries(
      verdict.violations.map((v) => [v.invariantId, v.counterexample]),
    );
    expect(byRule['NoDoubleCharge']).toEqual(['New', 'Charging', 'Charged']);
    expect(byRule['NoStuck']).toEqual(['New', 'Charging', 'Stuck']);
  });

  it('keeps a clean invariant out of the verdict', () => {
    const verdict = crossCheck({
      ...paymentFlow,
      invariants: [...paymentFlow.invariants, { id: 'NoRefund', forbidden: ['Refunded'] }],
    });
    expect(verdict.kind).toBe('agree');
    if (verdict.kind !== 'agree') return;
    expect(verdict.violations.map((v) => v.invariantId)).not.toContain('NoRefund');
  });

  it('refuses a verdict when an engine is mutated to miss a state', () => {
    // The mutation is the injection: a wrong engine must be rejected, not averaged away.
    const correct = reachableByBfs(paymentFlow);
    const mutated = { engine: 'fixpoint' as const, reachable: ['New', 'Charging'], violations: [] };
    const verdict = reconcile(correct, mutated);
    expect(verdict.kind).toBe('disagree');
  });

  it('degrades to budget-exceeded rather than exploring without a bound', () => {
    expect(crossCheck(paymentFlow, 3).kind).toBe('budget-exceeded');
  });
});
