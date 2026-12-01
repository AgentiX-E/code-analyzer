// @code-analyzer/intelligence — R-198: a state-machine verdict is emitted only when two
// independent reachability engines agree on it, rule by rule.
//
// **Why this exists.** Register row 39 was the only `NONE`: a formal cross-check was probed
// (PLAN-2026-11-24.md §4.2, `formal-probe/`) but never built. The probe established three facts
// that shape this module:
//   1. two independent engines on the same model report the same state count (pnueli `2/4`,
//      tla-checker `states_explored 2/4`) — that agreement is the assertion;
//   2. `checkExhaustive` stops at the first violation, so reconciliation must be rule by rule;
//   3. an unbounded counter kills V8 with a process-level OOM, so search must degrade on a state
//      budget instead of trusting an engine that never returns.
//
// **The two engines are genuinely different.** `reachableByBfs` is a forward breadth-first walk
// carrying parent pointers and BFS distances. `reachableByFixpoint` is an iterative relaxation:
// it repeatedly unions successors into the reachable set and relaxes a distance map until no
// value changes — a worklist-free fixpoint, not a queue walk. Both derive each invariant's
// shortest counterexample from their own distance map, with one shared, explicit tie-break
// (lexicographically smallest state id) so a disagreement means a real divergence, not a
// different but equally valid path.
//
// **What this module decides, and what it does not.** It is a pure decision layer over a finite
// state IR: no model, no WASM, no source extraction, no benchmark number. Extraction (F2) and
// engine wiring remain deliberately open — the probe showed extraction quality is where the
// false-positive risk lives, so this layer is built and fully tested before anything feeds it.
// That is the same discipline as `IncrementalIndexCoordinator` and `CrossTurnStateTracker`.

/** A transition between two states of the machine, labelled for the counterexample trace. */
export interface FsmTransition {
  readonly from: string;
  readonly to: string;
  readonly label: string;
}

/** A safety invariant: none of `forbidden` states may be reachable from the initial state. */
export interface FsmInvariant {
  readonly id: string;
  readonly forbidden: readonly string[];
}

/** A finite-state machine IR, small enough to enumerate but general enough for the probe's flows. */
export interface FsmIr {
  readonly name: string;
  readonly initial: string;
  readonly states: readonly string[];
  readonly transitions: readonly FsmTransition[];
  readonly invariants: readonly FsmInvariant[];
}

/** One invariant's shortest counterexample: the state-id path from initial to a forbidden state. */
export interface Violation {
  readonly invariantId: string;
  readonly counterexample: readonly string[];
}

/** The full result of one engine. `budgetExceeded` is a terminal, degraded outcome. */
export type EngineResult =
  | {
      readonly engine: 'bfs' | 'fixpoint';
      readonly reachable: readonly string[];
      readonly violations: readonly Violation[];
      readonly budgetExceeded?: false;
    }
  | {
      readonly engine: 'bfs' | 'fixpoint';
      readonly budgetExceeded: true;
      readonly cap: number;
    };

/** One reason two engines disagreed; `field` lets a caller name what cannot be trusted. */
export interface Disagreement {
  readonly field: 'reachable' | 'violations';
  readonly detail: string;
}

/** The outcome a caller may act on — or refuse to act on. */
export type CrossCheckOutcome =
  | {
      readonly kind: 'agree';
      readonly reachableCount: number;
      readonly violations: readonly Violation[];
    }
  | { readonly kind: 'disagree'; readonly reasons: readonly Disagreement[] }
  | { readonly kind: 'budget-exceeded'; readonly cap: number };

/** Default state budget: enough for real probe-scale flows, small enough that a runaway cannot OOM. */
export const DEFAULT_STATE_BUDGET = 10000;

/** Sorted copy, so two engines' sets compare byte-for-byte regardless of discovery order. */
function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

/** Adjacency by state id, with neighbours sorted — the shared, explicit tie-break substrate. */
function adjacencyOf(ir: FsmIr): Map<string, string[]> {
  const adjacency = new Map<string, string[]>();
  for (const s of ir.states) adjacency.set(s, []);
  for (const t of ir.transitions) {
    const neighbours = adjacency.get(t.from);
    if (neighbours !== undefined) neighbours.push(t.to);
  }
  for (const neighbours of adjacency.values()) neighbours.sort();
  return adjacency;
}

/**
 * Derive, from a distance map and a parent map, the shortest path to `target`.
 *
 * `parent` is total over the distance map: the initial state is its own parent (a sentinel that
 * ends the walk), and every other state is inserted with the predecessor that discovered it.
 * That invariant is what lets this walk terminate without a defensive undefined branch — a
 * branch the code itself makes unreachable, and which de-gamification removes rather than tests.
 * Ties are broken by both engines inserting parents in sorted-neighbour order, so a differing
 * trace is a real divergence. Returns `null` when `target` has no finite distance.
 */
function shortestTraceOf(
  target: string,
  initial: string,
  distance: ReadonlyMap<string, number>,
  parent: ReadonlyMap<string, string>,
): readonly string[] | null {
  if (!distance.has(target)) return null;
  const path: string[] = [target];
  let current = target;
  while (current !== initial) {
    // Total by construction: the loop stops at `initial` before its self-parent sentinel is
    // read, and every other state in `distance` was inserted with a predecessor. The assertion
    // encodes that invariant instead of a guard the code itself makes unreachable.
    const step = parent.get(current)!;
    path.push(step);
    current = step;
  }
  return path.reverse();
}

/** Shortest counterexample per invariant, derived from one engine's distance/parent maps. */
function violationsOf(
  ir: FsmIr,
  distance: ReadonlyMap<string, number>,
  parent: ReadonlyMap<string, string>,
): Violation[] {
  const violations: Violation[] = [];
  for (const invariant of [...ir.invariants].sort((a, b) => a.id.localeCompare(b.id))) {
    let best: { state: string; trace: readonly string[] } | undefined;
    for (const state of invariant.forbidden) {
      const trace = shortestTraceOf(state, ir.initial, distance, parent);
      if (trace === null) continue;
      if (best === undefined || trace.length < best.trace.length) best = { state, trace };
    }
    if (best !== undefined) {
      violations.push({ invariantId: invariant.id, counterexample: best.trace });
    }
  }
  return violations;
}

/** Engine A: a forward BFS with parent pointers and BFS-layer distances. */
export function reachableByBfs(ir: FsmIr, cap: number = DEFAULT_STATE_BUDGET): EngineResult {
  const adjacency = adjacencyOf(ir);
  const distance = new Map<string, number>([[ir.initial, 0]]);
  const parent = new Map<string, string>([[ir.initial, ir.initial]]);
  const queue: string[] = [ir.initial];

  while (queue.length > 0) {
    const current = queue.shift() as string;
    const nextDistance = (distance.get(current) as number) + 1;
    for (const neighbour of adjacency.get(current) ?? []) {
      if (distance.has(neighbour)) continue;
      if (distance.size + 1 > cap) {
        return { engine: 'bfs', budgetExceeded: true, cap };
      }
      distance.set(neighbour, nextDistance);
      parent.set(neighbour, current);
      queue.push(neighbour);
    }
  }

  const reachable = sorted(distance.keys());
  return {
    engine: 'bfs',
    reachable,
    violations: violationsOf(ir, distance, parent),
  };
}

/** Engine B: an iterative fixpoint — union successors and relax distances until stable. */
export function reachableByFixpoint(ir: FsmIr, cap: number = DEFAULT_STATE_BUDGET): EngineResult {
  const adjacency = adjacencyOf(ir);
  const reachable = new Set<string>([ir.initial]);
  const distance = new Map<string, number>([[ir.initial, 0]]);
  const parent = new Map<string, string>([[ir.initial, ir.initial]]);

  // The reachable set and the distances are two independent fixpoints. Both are bounded by the
  // number of states in the IR, so relaxation always terminates on a finite machine.
  let changed = true;
  while (changed) {
    changed = false;
    for (const current of [...reachable].sort()) {
      const currentDistance = distance.get(current) as number;
      for (const neighbour of adjacency.get(current) ?? []) {
        if (!reachable.has(neighbour)) {
          if (reachable.size + 1 > cap) {
            return { engine: 'fixpoint', budgetExceeded: true, cap };
          }
          reachable.add(neighbour);
          changed = true;
        }
        const relaxed = currentDistance + 1;
        const known = distance.get(neighbour);
        if (known === undefined || relaxed < known) {
          distance.set(neighbour, relaxed);
          parent.set(neighbour, current);
          changed = true;
        }
      }
    }
  }

  return {
    engine: 'fixpoint',
    reachable: sorted(reachable),
    violations: violationsOf(ir, distance, parent),
  };
}

/** Compare two engine results rule by rule; emit a reason for every field that diverges. */
export function reconcile(a: EngineResult, b: EngineResult): CrossCheckOutcome {
  if ('budgetExceeded' in a && a.budgetExceeded) {
    return { kind: 'budget-exceeded', cap: a.cap };
  }
  if ('budgetExceeded' in b && b.budgetExceeded) {
    return { kind: 'budget-exceeded', cap: b.cap };
  }

  const reasons: Disagreement[] = [];
  const reachableA = sorted(a.reachable);
  const reachableB = sorted(b.reachable);
  if (reachableA.join(',') !== reachableB.join(',')) {
    const setB = new Set(reachableB);
    const setA = new Set(reachableA);
    const onlyInA = reachableA.filter((s) => !setB.has(s));
    const onlyInB = reachableB.filter((s) => !setA.has(s));
    reasons.push({
      field: 'reachable',
      detail: `only in ${a.engine}: [${onlyInA.join(',')}]; only in ${b.engine}: [${onlyInB.join(',')}]`,
    });
  }

  const violationsA = [...a.violations].sort((x, y) => x.invariantId.localeCompare(y.invariantId));
  const violationsB = [...b.violations].sort((x, y) => x.invariantId.localeCompare(y.invariantId));
  const byIdA = new Map(violationsA.map((v) => [v.invariantId, v]));
  const byIdB = new Map(violationsB.map((v) => [v.invariantId, v]));
  const ids = sorted([...byIdA.keys(), ...byIdB.keys()]);
  for (const id of ids) {
    const left = byIdA.get(id);
    const right = byIdB.get(id);
    if (left === undefined || right === undefined) {
      reasons.push({
        field: 'violations',
        detail: `${id}: ${a.engine}=${left ? 'violated' : 'clean'}, ${b.engine}=${right ? 'violated' : 'clean'}`,
      });
      continue;
    }
    const leftTrace = left.counterexample.join('>');
    const rightTrace = right.counterexample.join('>');
    if (leftTrace !== rightTrace) {
      reasons.push({
        field: 'violations',
        detail: `${id}: shortest counterexample ${a.engine}=${leftTrace}, ${b.engine}=${rightTrace}`,
      });
    }
  }

  if (reasons.length > 0) return { kind: 'disagree', reasons };
  return { kind: 'agree', reachableCount: reachableA.length, violations: violationsA };
}

/** The public entry: run both engines and refuse to speak unless they agree. */
export function crossCheck(ir: FsmIr, cap: number = DEFAULT_STATE_BUDGET): CrossCheckOutcome {
  return reconcile(reachableByBfs(ir, cap), reachableByFixpoint(ir, cap));
}
