// @code-analyzer/intelligence — R-206: the SECOND extraction class. A state machine extracted from a
// real Java enum/switch reducer is spoken only when the language-neutral replay oracle grounds every
// hop of its counterexample in the bytes still on disk.
//
// **RED first.** These cases are written before `java-fsm-extract.ts` exists. The extraction core
// (`crossCheck`, `replayCounterexample`) is deliberately language-neutral: R-200 proved a replay that
// re-reads source bytes does not trust the IR it is checking. This file adds the Java reader only and
// asserts it is wired to that same oracle — a plausible-but-wrong invariant is still refused.
//
// Promises tested:
//  1. `extractJavaFsm` reads a real Java `switch(state)` over an enum into R-198's `FsmIr` plus one
//     source anchor per transition, with invariants declared by the caller (never guessed from code).
//  2. Both Java case spellings that occur in the wild are read: colon (`case IDLE: ...`) and arrow
//     (`case IDLE -> ...`), with a bare (`PAYING`) or class-qualified (`PayState.PAYING`) destination.
//  3. `verifyJavaSourceFsm` wires extract -> crossCheck -> replay: a double-charge is a grounded
//     finding, a terminal machine holds, a source edited after extraction is a model-false-positive,
//     and an unbounded machine degrades to budget-exceeded.

import { describe, expect, it } from 'vitest';

import {
  type FsmInvariant,
  type SourceFsmVerdict,
  extractJavaFsm,
  replayJavaCounterexample,
  verifyJavaSourceFsm,
} from '../../formal/java-fsm-extract.js';

/** A real Java enum payment reducer: 'DONE' can be charged twice. */
const DOUBLE_CHARGE_JAVA = [
  'public enum PayState { IDLE, PAYING, DONE }',
  'public class Payment {',
  '  private PayState state = PayState.IDLE;',
  '  public void transition(String event) {',
  '    switch (state) {',
  '      case IDLE: state = PayState.PAYING; break;',
  '      case PAYING: state = PayState.DONE; break;',
  '      case DONE: state = PayState.PAYING; break;',
  '    }',
  '  }',
  '}',
  '',
].join('\n');

/** Arrow-form Java 14+ switch with a bare destination: also double-charges. */
const DOUBLE_CHARGE_ARROW_JAVA = [
  'enum S { IDLE, PAYING, DONE }',
  'class Flow {',
  '  S state = S.IDLE;',
  '  void step(String e) {',
  '    switch (state) {',
  '      case IDLE -> state = PAYING;',
  '      case PAYING -> state = DONE;',
  '      case DONE -> state = PAYING;',
  '    }',
  '  }',
  '}',
].join('\n');

/** A clean reducer: 'DONE' is terminal and nothing leads back to it. */
const CLEAN_JAVA = [
  'enum S { IDLE, PAYING, DONE }',
  'class Flow {',
  '  S state = S.IDLE;',
  '  void step(String e) {',
  '    switch (state) {',
  '      case IDLE: state = S.PAYING; break;',
  '      case PAYING: state = S.DONE; break;',
  '      case DONE: state = S.DONE; break;',
  '    }',
  '  }',
  '}',
].join('\n');

const noDoubleCharge: FsmInvariant[] = [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }];

describe('extractJavaFsm — the case prefix is a slice, not a capture that competes with whitespace', () => {
  it('rejects a case line that never closes without going quadratic in the line length', () => {
    // **CodeQL alert 1725 is this line's prior art.** `JAVA_CASE_LINE` ended `\\s*(?::|->)\\s*(.*)$`: with a `case IDLE`
    // followed by fifty thousand spaces and no colon, both whitespace runs could give characters back to the other and
    // the work was quadratic. The prefix pattern ends at the colon and the body is a slice, so the only runs left are
    // separated by a required identifier.
    const pathological = `      case IDLE${' '.repeat(50_000)}`;
    const started = performance.now();
    const extracted = extractJavaFsm({
      name: 'truncated',
      source: pathological,
      file: 'Truncated.java',
      initial: 'IDLE',
      invariants: [],
    });
    const elapsed = performance.now() - started;
    expect(extracted.ir.transitions).toEqual([]);
    expect(elapsed).toBeLessThan(1_500);
  });
});

describe('extractJavaFsm — a real Java enum switch becomes an FsmIr with source anchors', () => {
  it('extracts states, transitions and anchors from a colon-form Java reducer', () => {
    const extracted = extractJavaFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_JAVA,
      file: 'Payment.java',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.name).toBe('payment');
    expect(extracted.ir.initial).toBe('IDLE');
    expect([...extracted.ir.states].sort()).toEqual(['DONE', 'IDLE', 'PAYING']);
    expect(extracted.ir.transitions).toEqual([
      { from: 'IDLE', to: 'PAYING', label: 'IDLE->PAYING' },
      { from: 'PAYING', to: 'DONE', label: 'PAYING->DONE' },
      { from: 'DONE', to: 'PAYING', label: 'DONE->PAYING' },
    ]);
    expect(extracted.ir.invariants).toEqual(noDoubleCharge);
  });

  it('anchors every transition to the exact source line and trimmed text', () => {
    const extracted = extractJavaFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_JAVA,
      file: 'Payment.java',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.file).toBe('Payment.java');
      expect(DOUBLE_CHARGE_JAVA.split('\n')[anchor.line - 1]).toContain(anchor.text);
      expect(anchor.text).toContain(`case ${anchor.from}`);
      // The destination may be enum-qualified (`PayState.PAYING`) or bare (`PAYING`).
      expect(anchor.text).toMatch(new RegExp(`=\\s*(?:[A-Za-z_$][\\w$]*\\.)?${anchor.to}\\s*;`));
    }
  });

  it('reads the arrow form with a bare destination (Java 14+)', () => {
    const extracted = extractJavaFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_ARROW_JAVA,
      file: 'Flow.java',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.transitions).toEqual([
      { from: 'IDLE', to: 'PAYING', label: 'IDLE->PAYING' },
      { from: 'PAYING', to: 'DONE', label: 'PAYING->DONE' },
      { from: 'DONE', to: 'PAYING', label: 'DONE->PAYING' },
    ]);
  });

  it('skips a case whose body has no state assignment (a guard-only case)', () => {
    const source = [
      'enum S { IDLE, DONE }',
      'class F {',
      '  S state = S.IDLE;',
      '  void step() { switch (state) {',
      '    case IDLE: log("noop"); break;',
      '    case DONE: state = S.IDLE; break;',
      '  } }',
      '}',
    ].join('\n');
    const extracted = extractJavaFsm({
      name: 'guarded',
      source,
      file: 'Guarded.java',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([{ from: 'DONE', to: 'IDLE', label: 'DONE->IDLE' }]);
    expect(extracted.anchors).toHaveLength(1);
  });

  it('does not read a TypeScript string case as a Java enum state (honest boundary)', () => {
    const source =
      "class T { step() { switch (s) { case 'idle': this.state = 'paying'; break; } } }";
    const extracted = extractJavaFsm({
      name: 'ts-in-java-reader',
      source,
      file: 'T.ts',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('declares no invariants when the caller declares none', () => {
    const extracted = extractJavaFsm({
      name: 'flow',
      source: CLEAN_JAVA,
      file: 'Flow.java',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.invariants).toEqual([]);
  });

  it('is deterministic: the same source yields byte-identical output', () => {
    const options = {
      name: 'payment',
      source: DOUBLE_CHARGE_JAVA,
      file: 'Payment.java',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    };
    expect(JSON.stringify(extractJavaFsm(options))).toBe(JSON.stringify(extractJavaFsm(options)));
  });
});

describe('replayJavaCounterexample — the shared oracle re-reads Java source bytes', () => {
  const extracted = extractJavaFsm({
    name: 'payment',
    source: DOUBLE_CHARGE_JAVA,
    file: 'Payment.java',
    initial: 'IDLE',
    invariants: noDoubleCharge,
  });

  it('grounds a counterexample whose every hop is still literally in the source', () => {
    const replay = replayJavaCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      DOUBLE_CHARGE_JAVA,
    );
    expect(replay.kind).toBe('grounded');
    if (replay.kind !== 'grounded') return;
    expect(replay.hops.map((hop) => `${hop.from}->${hop.to}`)).toEqual([
      'IDLE->PAYING',
      'PAYING->DONE',
      'DONE->PAYING',
    ]);
  });

  it('refuses a hop whose source line was edited after extraction', () => {
    const edited = DOUBLE_CHARGE_JAVA.replace(
      'case DONE: state = PayState.PAYING; break;',
      'case DONE: state = PayState.DONE; break;',
    );
    const replay = replayJavaCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'DONE', to: 'PAYING' });
    expect(replay.reason).toContain('no longer');
  });

  it('refuses a hop that was never extracted', () => {
    const replay = replayJavaCounterexample(['IDLE', 'DONE'], extracted, DOUBLE_CHARGE_JAVA);
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'DONE' });
  });
});

describe('verifyJavaSourceFsm — one public verdict over extract -> crossCheck -> replay', () => {
  it('reports a confirmed-finding with grounded hops for the Java double-charge defect', () => {
    const verdict = verifyJavaSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_JAVA,
      file: 'Payment.java',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('confirmed-finding');
    if (verdict.kind !== 'confirmed-finding') return;
    expect(verdict.violations).toHaveLength(1);
    expect(verdict.violations[0]!.invariantId).toBe('NoDoubleCharge');
    expect(verdict.violations[0]!.counterexample).toEqual(['IDLE', 'PAYING', 'DONE']);
    expect(verdict.violations[0]!.groundedHops).toHaveLength(2);
  });

  it('reports a confirmed-finding for the arrow-form reducer too', () => {
    const verdict = verifyJavaSourceFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_ARROW_JAVA,
      file: 'Flow.java',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('confirmed-finding');
  });

  it('reports holds when the Java machine never reaches the forbidden state', () => {
    const verdict: SourceFsmVerdict = verifyJavaSourceFsm({
      name: 'flow',
      source: CLEAN_JAVA,
      file: 'Flow.java',
      initial: 'IDLE',
      invariants: [{ id: 'NoRefund', forbidden: ['REFUNDED'] }],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses to speak when the Java source drifted after the machine was signed', () => {
    const drifted = DOUBLE_CHARGE_JAVA.replace(
      'case PAYING: state = PayState.DONE; break;',
      'case PAYING: state = PayState.PAYING; break;',
    );
    const verdict = verifyJavaSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_JAVA,
      replaySource: drifted,
      file: 'Payment.java',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded rather than exploring an unbounded machine', () => {
    expect(
      verifyJavaSourceFsm(
        {
          name: 'payment',
          source: DOUBLE_CHARGE_JAVA,
          file: 'Payment.java',
          initial: 'IDLE',
          invariants: noDoubleCharge,
        },
        2,
      ).kind,
    ).toBe('budget-exceeded');
  });
});
