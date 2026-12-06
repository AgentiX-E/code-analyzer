// @code-analyzer/intelligence — R-216: liveness over a verified extracted state machine.
//
// **The gap this closes.** `crossCheck` (R-198) decides a SAFETY property: is any forbidden state
// reachable from `initial`? A reducer that deadlocks — a reachable state with no path to any
// terminal — violates LIVENESS, and a safety-only verdict silently returns `holds` on it. Note 11
// has recorded "no liveness" as a deliberate omission from R-200 onward; this is the smallest
// honest slice of it.
//
// **The one oracle, reused unchanged.** Liveness does not invent a second trust path. It takes the
// same `ExtractedFsm` the safety pipeline extracts, asks the SAME two reachability engines to sign
// the reachable set, and grounds the counterexample path into the trap with the SAME
// `replayCounterexample` that re-reads source bytes. A drifted hop is a `model-false-positive`,
// never a finding — exactly as in the safety case. `terminals` are DECLARED by the caller, never
// guessed from the machine, for the same reason invariants are: a rule is a caller's statement.
//
// **The decision, made constructive.** Let `R` be the initial-reachable states (signed by both
// engines). Let `C` be the states from which some declared terminal can be reached — the reverse
// BFS seeded by `terminals`. A state in `R \ C` (`bad`) is reachable and can never reach a terminal.
// The reported trap is the SINK SCC of `bad` — the region a run can enter but never leave
// (`IDLE -> LOOP -> LOOP` reports `LOOP`, not the entry `IDLE`). The counterexample is the shortest
// signed path from `initial` to that sink, replayed to source. If `R \ C` is empty, liveness holds.
// An unreachable or misspelled declared terminal is simply not in `R` and seeds nothing.
//
// **Honest boundary.** This is one liveness property (reach-a-terminal / no deadlock trap), not a
// full temporal-model checker (no fairness, no Büchi acceptance, no scheduler). It adds no model,
// no provider, no network, no benchmark figure and no new extraction class. It reads the eight
// extraction classes' shared IR unchanged.

import {
  DEFAULT_STATE_BUDGET,
  reachableByBfs,
  reachableByFixpoint,
  reconcile,
  type EngineResult,
  type FsmIr,
} from './cross-check.js';
import { replayCounterexample, type ExtractedFsm, type GroundedHop } from './fsm-extract.js';

/** Caller-declared inputs. `terminals` name the states a correct run may legitimately end in. */
export interface LivenessInput {
  readonly extracted: ExtractedFsm;
  readonly replaySource: string;
  readonly terminals: readonly string[];
  readonly cap?: number;
}

/** The single liveness verdict. A finding is spoken only when its path replays to real source. */
export type LivenessVerdict =
  | { readonly kind: 'holds'; readonly reachableCount: number }
  | {
      readonly kind: 'confirmed-liveness-finding';
      readonly reachableCount: number;
      readonly trap: string;
      readonly counterexample: readonly string[];
      readonly groundedHops: readonly GroundedHop[];
    }
  | {
      readonly kind: 'model-false-positive';
      readonly brokenHop: { readonly from: string; readonly to: string };
      readonly reason: string;
    }
  | { readonly kind: 'disagree'; readonly reasons: readonly unknown[] }
  | { readonly kind: 'budget-exceeded'; readonly cap: number };

/** Sorted adjacency by state id; `reverse` walks predecessors instead of successors. */
function adjacencyOf(ir: FsmIr, reverse: boolean): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const state of ir.states) adj.set(state, []);
  for (const transition of ir.transitions) {
    // Well-formed IR: every endpoint is a declared state (the safety oracle assumes this too).
    adj
      .get(reverse ? transition.to : transition.from)!
      .push(reverse ? transition.from : transition.to);
  }
  for (const list of adj.values()) list.sort();
  return adj;
}

/**
 * States reachable from `start` by walking `succ`. The caller starts inside `bad`, which is closed
 * (a bad state's successor cannot reach a terminal or the state itself would be in `co`), so the walk
 * cannot leave it — no universe restriction is needed.
 */
function reachableWithin(start: string, succ: Map<string, string[]>): Set<string> {
  const seen = new Set<string>([start]);
  const queue: string[] = [start];
  for (let head = 0; head < queue.length; head += 1) {
    for (const next of succ.get(queue[head]!)!) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/** Co-reachable set: states that can reach a declared terminal, via reverse BFS. */
function coReachableOf(ir: FsmIr, terminals: readonly string[]): Set<string> {
  const pred = adjacencyOf(ir, true);
  const co = new Set<string>();
  const queue: string[] = [];
  for (const terminal of terminals) {
    if (pred.has(terminal) && !co.has(terminal)) {
      co.add(terminal);
      queue.push(terminal);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    for (const p of pred.get(queue[head]!)!) {
      if (!co.has(p)) {
        co.add(p);
        queue.push(p);
      }
    }
  }
  return co;
}

/**
 * The deadlock core: sink SCCs of the bad subgraph. `s` is in a sink SCC iff every bad state
 * reachable from `s` can reach `s` back — an entry state like `IDLE` that leads into `LOOP` is
 * excluded, so the finding names the region the machine is actually stuck in.
 */
function sinkTraps(bad: Set<string>, succ: Map<string, string[]>): readonly string[] {
  const forward = new Map<string, Set<string>>();
  for (const state of bad) forward.set(state, reachableWithin(state, succ));
  return [...bad]
    .filter((state) => {
      for (const other of forward.get(state)!) {
        if (!forward.get(other)!.has(state)) return false;
      }
      return true;
    })
    .sort();
}

/** Shortest path from `initial` to `trap` over signed-reachable states, sorted-neighbour tie-break. */
function pathTo(
  initial: string,
  trap: string,
  succ: Map<string, string[]>,
  reachable: Set<string>,
): readonly string[] {
  const parent = new Map<string, string>([[initial, initial]]);
  const queue: string[] = [initial];
  // Walk the whole signed-reachable set: the shortest parent tree is fully determined before the
  // trap is popped, and dropping an early `break` here removes a branch no assertion could reach.
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    for (const next of succ.get(current)!) {
      if (reachable.has(next) && !parent.has(next)) {
        parent.set(next, current);
        queue.push(next);
      }
    }
  }
  const path: string[] = [trap];
  let current = trap;
  while (current !== initial) {
    const step = parent.get(current)!;
    path.push(step);
    current = step;
  }
  return path.reverse();
}

/**
 * Verify liveness over an extracted machine at the bytes read for verification. Both engines sign
 * reachability; the sink trap is found constructively; the path into it is replayed against source.
 */
export function verifyLiveness(input: LivenessInput): LivenessVerdict {
  const cap = input.cap ?? DEFAULT_STATE_BUDGET;
  const bfs = reachableByBfs(input.extracted.ir, cap);
  const signed = reconcile(bfs, reachableByFixpoint(input.extracted.ir, cap));
  if (signed.kind !== 'agree') return signed; // agrees with the safety pipeline's single degrade branch

  // `reconcile` certified this engine result, so it is the completed variant — a type assertion,
  // not a second walk that could disagree with the sign.
  const reachable = new Set<string>(
    (bfs as Extract<EngineResult, { budgetExceeded?: false }>).reachable,
  );
  const co = coReachableOf(input.extracted.ir, input.terminals);
  const bad = new Set<string>([...reachable].filter((state) => !co.has(state)));
  if (bad.size === 0) return { kind: 'holds', reachableCount: reachable.size };

  const succ = adjacencyOf(input.extracted.ir, false);
  const trap = sinkTraps(bad, succ)[0]!;
  const path = pathTo(input.extracted.ir.initial, trap, succ, reachable);
  const replay = replayCounterexample(path, input.extracted, input.replaySource);
  if (replay.kind !== 'grounded') {
    return { kind: 'model-false-positive', brokenHop: replay.brokenHop, reason: replay.reason };
  }
  return {
    kind: 'confirmed-liveness-finding',
    reachableCount: reachable.size,
    trap,
    counterexample: path,
    groundedHops: replay.hops,
  };
}
