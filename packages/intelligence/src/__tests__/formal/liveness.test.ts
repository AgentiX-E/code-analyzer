// @code-analyzer/intelligence — R-216: liveness over an extracted state machine. A safety verdict
// (`crossCheck`) asks "can a forbidden state be reached?"; liveness asks the complementary question
// "can every reachable state still reach a terminal?" A reachable trap with no path to any terminal
// is a deadlock/livelock — a real defect a safety-only verdict silently passes as `holds`.
//
// **RED first.** These cases are written before `liveness.ts` exists. The module must reuse the ONE
// R-200 replay oracle: a liveness finding is spoken only when the path into the trap still literally
// appears in the source bytes; an edited hop is a `model-false-positive`, never a finding.
//
// Promises tested:
//  1. `verifyLiveness` speaks a grounded deadlock when an initial-reachable state cannot reach a
//     declared terminal, and the counterexample path replays to real source lines.
//  2. A machine where every reachable state reaches a terminal holds.
//  3. A terminal declared but unreachable does not become a finding on its own.
//  4. Drift in the source bytes (an edited hop into the trap) downgrades to model-false-positive.
//  5. A state budget degrades to budget-exceeded, never a partial finding.
//  6. The caller declares terminals; they are never guessed from the machine.

import { describe, expect, it } from 'vitest';

import { type FsmInvariant, type FsmIr } from '../../formal/cross-check.js';
import { type ExtractedFsm, type SourceAnchor } from '../../formal/fsm-extract.js';
import { verifyLiveness } from '../../formal/liveness.js';

/** Build an ExtractedFsm whose anchors replay from a literal `case 'X': s = 'Y'` line per transition. */
function machineWithSource(
  ir: FsmIr,
  lineOf: (from: string, to: string) => number,
): { extracted: ExtractedFsm; source: string } {
  const maxLine = Math.max(...ir.transitions.map((t) => lineOf(t.from, t.to)));
  const lines: string[] = Array.from({ length: maxLine + 1 }, () => '');
  const anchors: SourceAnchor[] = ir.transitions.map((t) => {
    const line = lineOf(t.from, t.to);
    const text = `case '${t.from}': s = '${t.to}';`;
    lines[line - 1] = `      ${text}`;
    return { file: 'flow.ts', line, text, from: t.from, to: t.to };
  });
  return { extracted: { ir, anchors }, source: lines.join('\n') };
}

const NO_INVARIANTS: readonly FsmInvariant[] = [];

function ir(states: readonly string[], transitions: readonly (readonly [string, string])[]): FsmIr {
  return {
    name: 'LivenessProbe',
    initial: states[0]!,
    states: [...states],
    transitions: transitions.map(([from, to]) => ({ from, to, label: `${from}->${to}` })),
    invariants: [...NO_INVARIANTS],
  };
}

describe('verifyLiveness — grounded deadlock detection', () => {
  it('RED/GREEN: speaks a grounded deadlock for an initial-reachable trap with no path to a terminal', () => {
    // IDLE -> PAYING -> DONE is a clean chain, but STUCK is reachable and has no outgoing edge;
    // no path from STUCK reaches the declared terminal DONE => a liveness defect.
    const model = ir(
      ['IDLE', 'PAYING', 'DONE', 'STUCK'],
      [
        ['IDLE', 'PAYING'],
        ['IDLE', 'STUCK'],
        ['PAYING', 'DONE'],
      ],
    );
    const lineOf = (from: string, to: string): number =>
      (({ 'IDLE->PAYING': 2, 'IDLE->STUCK': 3, 'PAYING->DONE': 4 }) as Record<string, number>)[
        `${from}->${to}`
      ] ?? 0;
    const { extracted, source } = machineWithSource(model, lineOf);

    const verdict = verifyLiveness({ extracted, replaySource: source, terminals: ['DONE'] });

    expect(verdict.kind).toBe('confirmed-liveness-finding');
    if (verdict.kind === 'confirmed-liveness-finding') {
      expect(verdict.trap).toBe('STUCK');
      expect(verdict.counterexample).toEqual(['IDLE', 'STUCK']);
      expect(verdict.groundedHops).toHaveLength(1);
      expect(verdict.groundedHops[0]).toMatchObject({ from: 'IDLE', to: 'STUCK' });
      expect(verdict.groundedHops[0]!.anchor.text).toContain("case 'IDLE'");
    }
  });

  it('holds when every reachable state can reach a declared terminal', () => {
    const model = ir(
      ['IDLE', 'PAYING', 'DONE'],
      [
        ['IDLE', 'PAYING'],
        ['PAYING', 'DONE'],
      ],
    );
    const lineOf = (from: string, to: string): number =>
      (({ 'IDLE->PAYING': 2, 'PAYING->DONE': 3 }) as Record<string, number>)[`${from}->${to}`] ?? 0;
    const { extracted, source } = machineWithSource(model, lineOf);

    const verdict = verifyLiveness({ extracted, replaySource: source, terminals: ['DONE'] });
    expect(verdict.kind).toBe('holds');
  });

  it('does not turn an unreachable declared terminal into a finding', () => {
    // UNUSED is declared terminal but nothing reaches it; that is not a liveness defect.
    const model = ir(['IDLE', 'DONE', 'UNUSED'], [['IDLE', 'DONE']]);
    const { extracted, source } = machineWithSource(model, () => 2);

    const verdict = verifyLiveness({
      extracted,
      replaySource: source,
      terminals: ['DONE', 'UNUSED'],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('drift: an edited hop into the trap downgrades to model-false-positive', () => {
    const model = ir(
      ['IDLE', 'PAYING', 'DONE', 'STUCK'],
      [
        ['IDLE', 'PAYING'],
        ['IDLE', 'STUCK'],
        ['PAYING', 'DONE'],
      ],
    );
    const lineOf = (from: string, to: string): number =>
      (({ 'IDLE->PAYING': 2, 'IDLE->STUCK': 3, 'PAYING->DONE': 4 }) as Record<string, number>)[
        `${from}->${to}`
      ] ?? 0;
    const { extracted, source } = machineWithSource(model, lineOf);
    const drifted = source.replace("case 'IDLE': s = 'STUCK';", "case 'IDLE': s = 'PAYING';");

    const verdict = verifyLiveness({ extracted, replaySource: drifted, terminals: ['DONE'] });
    expect(verdict.kind).toBe('model-false-positive');
    if (verdict.kind === 'model-false-positive') {
      expect(verdict.brokenHop).toMatchObject({ from: 'IDLE', to: 'STUCK' });
    }
  });

  it('degrades to budget-exceeded rather than emitting a partial finding', () => {
    const model = ir(
      ['IDLE', 'PAYING', 'DONE', 'STUCK'],
      [
        ['IDLE', 'PAYING'],
        ['IDLE', 'STUCK'],
        ['PAYING', 'DONE'],
      ],
    );
    const { extracted, source } = machineWithSource(model, () => 2);

    const verdict = verifyLiveness({
      extracted,
      replaySource: source,
      terminals: ['DONE'],
      cap: 2,
    });
    expect(verdict.kind).toBe('budget-exceeded');
  });

  it('a machine with no reachable state outside terminals holds (single terminal, no transitions)', () => {
    const model = ir(['DONE'], []);
    const { extracted, source } = machineWithSource(model, () => 1);
    const verdict = verifyLiveness({ extracted, replaySource: source, terminals: ['DONE'] });
    expect(verdict.kind).toBe('holds');
  });

  it('a misspelled or unreachable terminal seeds nothing and is not a finding', () => {
    // 'GHOST' is not a declared state of the machine; it must not create a trap or a finding.
    const model = ir(['IDLE', 'DONE'], [['IDLE', 'DONE']]);
    const { extracted, source } = machineWithSource(model, () => 2);
    const verdict = verifyLiveness({
      extracted,
      replaySource: source,
      terminals: ['DONE', 'GHOST'],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('duplicate terminal declarations do not duplicate the co-reachable seed', () => {
    const model = ir(['IDLE', 'DONE'], [['IDLE', 'DONE']]);
    const { extracted, source } = machineWithSource(model, () => 2);
    const verdict = verifyLiveness({
      extracted,
      replaySource: source,
      terminals: ['DONE', 'DONE'],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('co-reachable states with two predecessors are visited once', () => {
    // DONE has two predecessors (LEFT, RIGHT); reverse BFS must skip the second visit.
    const model = ir(
      ['IDLE', 'LEFT', 'RIGHT', 'DONE'],
      [
        ['IDLE', 'LEFT'],
        ['IDLE', 'RIGHT'],
        ['LEFT', 'DONE'],
        ['RIGHT', 'DONE'],
      ],
    );
    const lineOf = (from: string, to: string): number =>
      (
        ({ 'IDLE->LEFT': 2, 'IDLE->RIGHT': 3, 'LEFT->DONE': 4, 'RIGHT->DONE': 5 }) as Record<
          string,
          number
        >
      )[`${from}->${to}`] ?? 0;
    const { extracted, source } = machineWithSource(model, lineOf);
    const verdict = verifyLiveness({ extracted, replaySource: source, terminals: ['DONE'] });
    expect(verdict.kind).toBe('holds');
  });

  it('cycles that never reach a terminal are a grounded liveness finding', () => {
    // IDLE -> LOOP -> LOOP : LOOP is a self-loop trap with no path to DONE.
    const model = ir(
      ['IDLE', 'LOOP', 'DONE'],
      [
        ['IDLE', 'LOOP'],
        ['LOOP', 'LOOP'],
      ],
    );
    const lineOf = (from: string, to: string): number =>
      (({ 'IDLE->LOOP': 2, 'LOOP->LOOP': 3 }) as Record<string, number>)[`${from}->${to}`] ?? 0;
    const { extracted, source } = machineWithSource(model, lineOf);
    const verdict = verifyLiveness({ extracted, replaySource: source, terminals: ['DONE'] });
    expect(verdict.kind).toBe('confirmed-liveness-finding');
    if (verdict.kind === 'confirmed-liveness-finding') {
      expect(verdict.trap).toBe('LOOP');
    }
  });
});
