// @code-analyzer/intelligence — R-198: a state-machine verdict is emitted only when two
// independent reachability engines agree on it, rule by rule.
//
// **Why this exists.** Register row 39 was the only `NONE`: a formal cross-check was probed
// (PLAN-2026-11-24.md §4.2, `formal-probe/`) but never built. The probe established two facts
// that shape this module. First, two independent engines on the same model report the same
// state count (pnueli `2/4` and tla-checker `states_explored 2/4`); that agreement is the
// assertion. Second, a single engine can stop at the first violation or die of an unbounded
// search, so the cross-check must reconcile rule by rule and degrade on a state budget instead
// of trusting one engine's answer.
//
// **What this module decides.** Given a finite-state IR, reachability is computed twice by two
// genuinely different algorithms — a forward BFS with parent pointers, and an iterative
// fixpoint with distance relaxation. Every invariant's shortest counterexample is derived by
// each engine independently. `reconcile` refuses to emit a verdict unless the two engines agree
// on the reachable set and on every rule's violation and shortest trace. `crossCheck` wires the
// two together. All of it is pure: no model, no WASM, no diff, no benchmark number.
//
// **RED first.** These cases are written before the module exists. A mutation to one engine's
// result must be reported as `disagree`, never silently averaged with the other engine.

import { describe, expect, it } from 'vitest';

import {
  type CrossCheckOutcome,
  type EngineResult,
  type FsmIr,
  type Violation,
  reachableByBfs,
  reachableByFixpoint,
  reconcile,
  crossCheck,
} from '../../formal/cross-check.js';

function ir(overrides: Partial<FsmIr> = {}): FsmIr {
  return {
    name: 'linear',
    initial: 'A',
    states: ['A', 'B', 'C'],
    transitions: [
      { from: 'A', to: 'B', label: 'step' },
      { from: 'B', to: 'C', label: 'step' },
    ],
    invariants: [{ id: 'neverC', forbidden: ['C'] }],
    ...overrides,
  };
}

/** Narrow a completed (non-budget) engine result; every case here uses a small machine. */
function completed(result: EngineResult): {
  readonly engine: 'bfs' | 'fixpoint';
  readonly reachable: readonly string[];
  readonly violations: readonly Violation[];
} {
  if ('budgetExceeded' in result) throw new Error('expected a completed engine result');
  return result;
}

function violationsOf(result: EngineResult): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of completed(result).violations) out[v.invariantId] = v.counterexample.join('>');
  return out;
}

describe('reachableByBfs — forward exploration with parent pointers', () => {
  it('reaches every state of a linear chain once, in deterministic order', () => {
    const result = reachableByBfs(ir());
    expect(result.engine).toBe('bfs');
    expect([...completed(result).reachable].sort()).toEqual(['A', 'B', 'C']);
    expect(completed(result).reachable.length).toBe(3);
  });

  it('does not reach a state with no incoming transition', () => {
    const result = reachableByBfs(
      ir({ states: ['A', 'B', 'C', 'D'], invariants: [{ id: 'neverD', forbidden: ['D'] }] }),
    );
    expect(completed(result).reachable).toEqual(['A', 'B', 'C']);
    expect(completed(result).violations).toEqual([]);
  });

  it('emits the shortest counterexample from initial to a forbidden state', () => {
    const result = reachableByBfs(ir());
    expect(completed(result).violations).toEqual([
      { invariantId: 'neverC', counterexample: ['A', 'B', 'C'] },
    ]);
  });

  it('breaks an equal-length tie by the lexicographically smallest state id', () => {
    const diamond = ir({
      name: 'diamond',
      states: ['A', 'B', 'C', 'D'],
      transitions: [
        { from: 'A', to: 'C', label: 'x' },
        { from: 'A', to: 'B', label: 'y' },
        { from: 'B', to: 'D', label: 'z' },
        { from: 'C', to: 'D', label: 'z' },
      ],
      invariants: [{ id: 'neverD', forbidden: ['D'] }],
    });
    expect(violationsOf(reachableByBfs(diamond))).toEqual({ neverD: 'A>B>D' });
  });

  it('degrades to budget-exceeded when the reachable set passes the cap', () => {
    const result = reachableByBfs(ir(), 2);
    expect(result).toEqual({ engine: 'bfs', budgetExceeded: true, cap: 2 });
  });

  it('picks the nearest forbidden state when an invariant names several', () => {
    const machine = ir({
      states: ['A', 'B', 'C', 'D'],
      transitions: [
        { from: 'A', to: 'B', label: 'x' },
        { from: 'B', to: 'C', label: 'x' },
        { from: 'A', to: 'D', label: 'y' },
      ],
      invariants: [{ id: 'bad', forbidden: ['C', 'D'] }],
    });
    // C is two steps away, D is one; the nearest forbidden state must win.
    expect(violationsOf(reachableByBfs(machine))).toEqual({ bad: 'A>D' });
  });

  it('keeps the nearest forbidden state under the fixpoint engine too', () => {
    const machine = ir({
      states: ['A', 'B', 'C', 'D'],
      transitions: [
        { from: 'A', to: 'B', label: 'x' },
        { from: 'B', to: 'C', label: 'x' },
        { from: 'A', to: 'D', label: 'y' },
      ],
      invariants: [{ id: 'bad', forbidden: ['D', 'C'] }],
    });
    // Reverse order here: D is one step, C is two; both engines must still agree on D.
    expect(violationsOf(reachableByFixpoint(machine))).toEqual({ bad: 'A>D' });
    expect(crossCheck(machine).kind).toBe('agree');
  });

  it('tolerates transitions naming states outside the declared set', () => {
    const machine = ir({
      states: ['A', 'B'],
      transitions: [
        { from: 'A', to: 'B', label: 'go' },
        { from: 'Z', to: 'A', label: 'ghost-from' },
        { from: 'B', to: 'Y', label: 'ghost-to' },
      ],
      invariants: [],
    });
    // Z is not a declared state so its edge is not filed; Y is reached from B but has no
    // outgoing edge. Both engines must treat the malformed IR identically and stay consistent.
    expect([...completed(reachableByBfs(machine)).reachable].sort()).toEqual(['A', 'B', 'Y']);
    expect([...completed(reachableByFixpoint(machine)).reachable].sort()).toEqual(['A', 'B', 'Y']);
    expect(crossCheck(machine).kind).toBe('agree');
  });
});

describe('reachableByFixpoint — iterative relaxation, a genuinely different algorithm', () => {
  it('reaches the same set as BFS on a branching machine', () => {
    const branching = ir({
      name: 'branching',
      states: ['A', 'B', 'C', 'D', 'E'],
      transitions: [
        { from: 'A', to: 'B', label: 'l' },
        { from: 'A', to: 'C', label: 'r' },
        { from: 'B', to: 'D', label: 'l' },
        { from: 'C', to: 'E', label: 'r' },
      ],
      invariants: [],
    });
    const fix = reachableByFixpoint(branching);
    expect([...completed(fix).reachable].sort()).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('computes the same shortest trace as BFS under the same tie-break', () => {
    const diamond = ir({
      states: ['A', 'B', 'C', 'D'],
      transitions: [
        { from: 'A', to: 'C', label: 'x' },
        { from: 'A', to: 'B', label: 'y' },
        { from: 'B', to: 'D', label: 'z' },
        { from: 'C', to: 'D', label: 'z' },
      ],
      invariants: [{ id: 'neverD', forbidden: ['D'] }],
    });
    expect(violationsOf(reachableByFixpoint(diamond))).toEqual(
      violationsOf(reachableByBfs(diamond)),
    );
  });

  it('degrades to budget-exceeded independently of BFS', () => {
    expect(reachableByFixpoint(ir(), 2)).toEqual({
      engine: 'fixpoint',
      budgetExceeded: true,
      cap: 2,
    });
  });

  it('terminates on a cyclic machine with a finite reachable set', () => {
    const cyclic = ir({
      name: 'cycle',
      states: ['A', 'B'],
      transitions: [
        { from: 'A', to: 'B', label: 'tick' },
        { from: 'B', to: 'A', label: 'tick' },
      ],
      invariants: [],
    });
    expect([...completed(reachableByFixpoint(cyclic)).reachable].sort()).toEqual(['A', 'B']);
  });
});

describe('reconcile — refuse to emit a verdict on any disagreement', () => {
  it('accepts two engines that agree, rule by rule', () => {
    const a = reachableByBfs(ir());
    const verdict = reconcile(a, reachableByFixpoint(ir()));
    expect(verdict.kind).toBe('agree');
    if (verdict.kind === 'agree') {
      expect(verdict.reachableCount).toBe(3);
      expect(verdict.violations).toEqual([
        { invariantId: 'neverC', counterexample: ['A', 'B', 'C'] },
      ]);
    }
  });

  it('reports a disagreement when the reachable sets differ', () => {
    const a = reachableByBfs(ir());
    const mutated: EngineResult = { engine: 'fixpoint', reachable: ['A', 'B'], violations: [] };
    const verdict = reconcile(a, mutated);
    expect(verdict.kind).toBe('disagree');
    if (verdict.kind === 'disagree') {
      expect(verdict.reasons.some((r) => r.field === 'reachable')).toBe(true);
    }
  });

  it('reports a disagreement when one engine finds a violation the other does not', () => {
    const a = reachableByBfs(ir());
    const mutated: EngineResult = {
      engine: 'fixpoint',
      reachable: ['A', 'B', 'C'],
      violations: [],
    };
    const verdict = reconcile(a, mutated);
    expect(verdict.kind).toBe('disagree');
    if (verdict.kind === 'disagree') {
      expect(verdict.reasons.some((r) => r.field === 'violations')).toBe(true);
    }
  });

  it('reports a disagreement when the shortest trace differs', () => {
    const a = reachableByBfs(ir());
    const mutated: EngineResult = {
      engine: 'fixpoint',
      reachable: ['A', 'B', 'C'],
      violations: [{ invariantId: 'neverC', counterexample: ['A', 'B', 'A', 'B', 'C'] }],
    };
    const verdict = reconcile(a, mutated);
    expect(verdict.kind).toBe('disagree');
    if (verdict.kind === 'disagree') {
      expect(verdict.reasons.some((r) => r.field === 'violations')).toBe(true);
    }
  });

  it('reports a disagreement when the invariant ids differ', () => {
    const a = reachableByBfs(ir());
    const mutated: EngineResult = {
      engine: 'fixpoint',
      reachable: ['A', 'B', 'C'],
      violations: [{ invariantId: 'otherRule', counterexample: ['A', 'B', 'C'] }],
    };
    expect(reconcile(a, mutated).kind).toBe('disagree');
  });

  it('accepts a clean negative: no invariant is violated by either engine', () => {
    const clean = ir({ invariants: [{ id: 'neverZ', forbidden: ['Z'] }] });
    const verdict = reconcile(reachableByBfs(clean), reachableByFixpoint(clean));
    expect(verdict.kind).toBe('agree');
    if (verdict.kind === 'agree') expect(verdict.violations).toEqual([]);
  });

  it('propagates a budget-exceeded outcome from the first engine', () => {
    const verdict = reconcile(
      { engine: 'bfs', budgetExceeded: true, cap: 2 },
      reachableByFixpoint(ir()),
    );
    expect(verdict).toEqual({ kind: 'budget-exceeded', cap: 2 });
  });

  it('propagates a budget-exceeded outcome from the second engine', () => {
    const verdict = reconcile(reachableByBfs(ir()), {
      engine: 'fixpoint',
      budgetExceeded: true,
      cap: 3,
    });
    expect(verdict).toEqual({ kind: 'budget-exceeded', cap: 3 });
  });

  it('reconciles multiple violations sorted stably by invariant id', () => {
    const machine = ir({
      states: ['A', 'B', 'C', 'D'],
      transitions: [
        { from: 'A', to: 'B', label: 'x' },
        { from: 'B', to: 'D', label: 'x' },
        { from: 'A', to: 'C', label: 'y' },
        { from: 'C', to: 'D', label: 'y' },
      ],
      invariants: [
        { id: 'zeta', forbidden: ['D'] },
        { id: 'alpha', forbidden: ['B'] },
      ],
    });
    const verdict = reconcile(reachableByBfs(machine), reachableByFixpoint(machine));
    expect(verdict.kind).toBe('agree');
    if (verdict.kind === 'agree') {
      expect(verdict.violations.map((v) => v.invariantId)).toEqual(['alpha', 'zeta']);
    }
  });
});

describe('crossCheck — the public decision entry', () => {
  it('agrees on a machine with one violated and one clean invariant', () => {
    const machine = ir({
      invariants: [
        { id: 'neverC', forbidden: ['C'] },
        { id: 'neverZ', forbidden: ['Z'] },
      ],
    });
    const verdict = crossCheck(machine);
    expect(verdict.kind).toBe('agree');
    if (verdict.kind === 'agree') {
      expect(verdict.violations.map((v) => v.invariantId)).toEqual(['neverC']);
    }
  });

  it('degrades rather than crashing when the machine exceeds the budget', () => {
    const verdict: CrossCheckOutcome = crossCheck(ir(), 2);
    expect(verdict.kind).toBe('budget-exceeded');
  });

  it('is deterministic across repeated calls', () => {
    expect(crossCheck(ir())).toEqual(crossCheck(ir()));
  });
});
