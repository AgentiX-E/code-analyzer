// @code-analyzer/intelligence — R-208: the FOURTH extraction class. A state machine extracted from
// a real Groovy switch reducer is spoken only when the language-neutral replay oracle (R-200,
// guarded in R-207) re-reads BOTH the double-quoted case label and the state assignment in the
// bytes still on disk.
//
// **RED first.** These cases are written before `groovy-fsm-extract.ts` exists. Groovy is the first
// reader whose case labels are DOUBLE-quoted strings (`case "IDLE":`) on a separate line from the
// assignment (`state = "PAYING"`). That is a genuine language difference from TypeScript (single
// quotes, same line) and Java (bare enum, same line), and it exercises the R-207 multi-line guard a
// SECOND time — proving the guard is language-neutral, not a Python-only accommodation. Extraction
// may differ across languages; trust never does.

import { describe, expect, it } from 'vitest';

import {
  type FsmInvariant,
  type SourceFsmVerdict,
  extractGroovyFsm,
  replayGroovyCounterexample,
  verifyGroovySourceFsm,
} from '../../formal/groovy-fsm-extract.js';

/** A real Groovy enum-free payment reducer: `"DONE"` can be charged twice. */
const DOUBLE_CHARGE_GROOVY = [
  'class Payment {',
  '    String state = "IDLE"',
  '',
  '    void transition(String event) {',
  '        switch (state) {',
  '            case "IDLE":',
  '                state = "PAYING"',
  '                break',
  '            case "PAYING":',
  '                state = "DONE"',
  '                break',
  '            case "DONE":',
  '                state = "PAYING"',
  '                break',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

/** The `this.state` receiver form: also double-charges. */
const DOUBLE_CHARGE_THIS_GROOVY = [
  'class Flow {',
  '    void step(event) {',
  '        switch (state) {',
  '            case "IDLE":',
  '                this.state = "PAYING"',
  '            case "PAYING":',
  '                this.state = "DONE"',
  '            case "DONE":',
  '                this.state = "PAYING"',
  '        }',
  '    }',
  '',
].join('\n');

/** A clean reducer: `"DONE"` is terminal, nothing leads into it twice. */
const CLEAN_GROOVY = [
  'class Flow {',
  '    void step(event) {',
  '        switch (state) {',
  '            case "IDLE":',
  '                state = "PAYING"',
  '            case "PAYING":',
  '                state = "DONE"',
  '            case "DONE":',
  '                state = "DONE"',
  '        }',
  '    }',
  '',
].join('\n');

const noDoubleCharge: FsmInvariant[] = [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }];

describe('extractGroovyFsm — a real Groovy switch becomes an FsmIr with guarded anchors', () => {
  it('extracts states, transitions and anchors from a double-quoted-string Groovy reducer', () => {
    const extracted = extractGroovyFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_GROOVY,
      file: 'Payment.groovy',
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

  it('anchors each transition to the assignment line AND guards it with the double-quoted case line', () => {
    const extracted = extractGroovyFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_GROOVY,
      file: 'Payment.groovy',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.file).toBe('Payment.groovy');
      // primary line carries the destination with a double-quoted string.
      expect(DOUBLE_CHARGE_GROOVY.split('\n')[anchor.line - 1]).toContain(anchor.text);
      expect(anchor.text).toMatch(new RegExp(`state\\s*=\\s*"${anchor.to}"`));
      expect(anchor.guard).toBeDefined();
      const guard = anchor.guard!;
      expect(DOUBLE_CHARGE_GROOVY.split('\n')[guard.line - 1]).toContain(guard.text);
      expect(guard.text).toContain('case "');
      expect(guard.text).toContain(`"${anchor.from}"`);
      expect(guard.line).toBeLessThan(anchor.line);
    }
  });

  it('reads the `this.state` receiver form', () => {
    const extracted = extractGroovyFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_THIS_GROOVY,
      file: 'Flow.groovy',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.transitions).toEqual([
      { from: 'IDLE', to: 'PAYING', label: 'IDLE->PAYING' },
      { from: 'PAYING', to: 'DONE', label: 'PAYING->DONE' },
      { from: 'DONE', to: 'PAYING', label: 'DONE->PAYING' },
    ]);
  });

  it('skips a guard-only case whose body has no state assignment', () => {
    const source = [
      'class F {',
      '    void step(event) {',
      '        switch (state) {',
      '            case "IDLE":',
      '                log("noop")',
      '            case "DONE":',
      '                state = "IDLE"',
      '        }',
      '    }',
      '',
    ].join('\n');
    const extracted = extractGroovyFsm({
      name: 'guarded',
      source,
      file: 'guarded.groovy',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([{ from: 'DONE', to: 'IDLE', label: 'DONE->IDLE' }]);
    expect(extracted.anchors).toHaveLength(1);
  });

  it('does not read a TypeScript, Java or Python case as Groovy (honest boundary)', () => {
    const source = [
      "case 'idle': this.state = 'paying'",
      'case IDLE: state = PayState.PAYING;',
      'case PayState.IDLE:',
      '    self.state = PayState.PAYING',
    ].join('\n');
    const extracted = extractGroovyFsm({
      name: 'foreign',
      source,
      file: 'foreign.groovy',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('declares no invariants when the caller declares none', () => {
    const extracted = extractGroovyFsm({
      name: 'flow',
      source: CLEAN_GROOVY,
      file: 'Flow.groovy',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.invariants).toEqual([]);
  });

  it('is deterministic: the same source yields byte-identical output', () => {
    const options = {
      name: 'payment',
      source: DOUBLE_CHARGE_GROOVY,
      file: 'Payment.groovy',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    };
    expect(JSON.stringify(extractGroovyFsm(options))).toBe(
      JSON.stringify(extractGroovyFsm(options)),
    );
  });
});

describe('replayGroovyCounterexample — the shared oracle re-reads BOTH lines', () => {
  const extracted = extractGroovyFsm({
    name: 'payment',
    source: DOUBLE_CHARGE_GROOVY,
    file: 'Payment.groovy',
    initial: 'IDLE',
    invariants: noDoubleCharge,
  });

  it('grounds a counterexample whose assignment AND case guard lines are still in the source', () => {
    const replay = replayGroovyCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      DOUBLE_CHARGE_GROOVY,
    );
    expect(replay.kind).toBe('grounded');
    if (replay.kind !== 'grounded') return;
    expect(replay.hops.map((hop) => `${hop.from}->${hop.to}`)).toEqual([
      'IDLE->PAYING',
      'PAYING->DONE',
      'DONE->PAYING',
    ]);
  });

  it('refuses a hop whose assignment line was edited after extraction', () => {
    const edited = DOUBLE_CHARGE_GROOVY.replace(
      '                state = "PAYING"',
      '                state = "DONE"',
    );
    const replay = replayGroovyCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'PAYING' });
    expect(replay.reason).toContain('no longer');
  });

  it('refuses a hop whose double-quoted case guard line was edited after extraction', () => {
    const edited = DOUBLE_CHARGE_GROOVY.replace(
      '            case "IDLE":',
      '            case "OTHER":',
    );
    const replay = replayGroovyCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'PAYING' });
    expect(replay.reason).toContain('guard');
  });

  it('refuses a hop that was never extracted', () => {
    const replay = replayGroovyCounterexample(['IDLE', 'DONE'], extracted, DOUBLE_CHARGE_GROOVY);
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'DONE' });
  });
});

describe('verifyGroovySourceFsm — one public verdict over extract -> crossCheck -> replay', () => {
  it('reports a confirmed-finding with grounded hops for the Groovy double-charge defect', () => {
    const verdict = verifyGroovySourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_GROOVY,
      file: 'Payment.groovy',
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

  it('reports a confirmed-finding for the this.state reducer too', () => {
    const verdict = verifyGroovySourceFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_THIS_GROOVY,
      file: 'Flow.groovy',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('confirmed-finding');
  });

  it('reports holds when the Groovy machine never reaches the forbidden state', () => {
    const verdict: SourceFsmVerdict = verifyGroovySourceFsm({
      name: 'flow',
      source: CLEAN_GROOVY,
      file: 'Flow.groovy',
      initial: 'IDLE',
      invariants: [{ id: 'NoRefund', forbidden: ['REFUNDED'] }],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses to speak when the Groovy source drifted after the machine was signed', () => {
    const drifted = DOUBLE_CHARGE_GROOVY.replace(
      '                state = "DONE"',
      '                state = "PAYING"',
    );
    const verdict = verifyGroovySourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_GROOVY,
      replaySource: drifted,
      file: 'Payment.groovy',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded rather than exploring an unbounded machine', () => {
    expect(
      verifyGroovySourceFsm(
        {
          name: 'payment',
          source: DOUBLE_CHARGE_GROOVY,
          file: 'Payment.groovy',
          initial: 'IDLE',
          invariants: noDoubleCharge,
        },
        2,
      ).kind,
    ).toBe('budget-exceeded');
  });
});
