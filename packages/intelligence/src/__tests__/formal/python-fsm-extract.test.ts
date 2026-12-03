// @code-analyzer/intelligence — R-207: the THIRD extraction class. A state machine extracted from a
// real Python 3.10+ `match`/`case` reducer is spoken only when the language-neutral replay oracle
// re-reads BOTH the case guard line and the assignment line in the bytes still on disk.
//
// **RED first.** These cases are written before `python-fsm-extract.ts` exists. Python is the first
// extraction class whose `case X:` label and `self.state = Y` assignment live on DIFFERENT lines,
// so its anchors carry an optional `guard` (the case line) beside the primary assignment line. The
// shared oracle verifies both — extraction may differ across languages, trust never does.

import { describe, expect, it } from 'vitest';

import {
  type FsmInvariant,
  type SourceFsmVerdict,
  extractPythonFsm,
  replayPythonCounterexample,
  verifyPythonSourceFsm,
} from '../../formal/python-fsm-extract.js';

/** A real Python enum payment reducer: 'DONE' can be charged twice. */
const DOUBLE_CHARGE_PY = [
  'from enum import Enum',
  '',
  'class PayState(Enum):',
  '    IDLE = 0',
  '    PAYING = 1',
  '    DONE = 2',
  '',
  'class Payment:',
  '    def __init__(self):',
  '        self.state = PayState.IDLE',
  '',
  '    def transition(self, event):',
  '        match self.state:',
  '            case PayState.IDLE:',
  '                self.state = PayState.PAYING',
  '            case PayState.PAYING:',
  '                self.state = PayState.DONE',
  '            case PayState.DONE:',
  '                self.state = PayState.PAYING',
  '',
].join('\n');

/** Bare labels/assignments (no `self.`, no enum qualifier): also double-charges. */
const DOUBLE_CHARGE_BARE_PY = [
  'class Flow:',
  '    def step(self, event):',
  '        match state:',
  '            case IDLE:',
  '                state = PAYING',
  '            case PAYING:',
  '                state = DONE',
  '            case DONE:',
  '                state = PAYING',
  '',
].join('\n');

/** A clean reducer: 'DONE' is terminal and nothing leads back to it. */
const CLEAN_PY = [
  'class Flow:',
  '    def step(self, event):',
  '        match self.state:',
  '            case IDLE:',
  '                self.state = PAYING',
  '            case PAYING:',
  '                self.state = DONE',
  '            case DONE:',
  '                self.state = DONE',
  '',
].join('\n');

const noDoubleCharge: FsmInvariant[] = [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }];

describe('extractPythonFsm — a real Python match/case becomes an FsmIr with guarded anchors', () => {
  it('extracts states, transitions and anchors from a qualified-enum Python reducer', () => {
    const extracted = extractPythonFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_PY,
      file: 'payment.py',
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

  it('anchors each transition to the assignment line AND guards it with the case line', () => {
    const extracted = extractPythonFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_PY,
      file: 'payment.py',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.file).toBe('payment.py');
      // primary line carries the destination; guard line carries the source label.
      expect(DOUBLE_CHARGE_PY.split('\n')[anchor.line - 1]).toContain(anchor.text);
      expect(anchor.text).toMatch(new RegExp(`state\\s*=\\s*(?:[A-Za-z_]\\w*\\.)?${anchor.to}\\b`));
      expect(anchor.guard).toBeDefined();
      const guard = anchor.guard!;
      expect(DOUBLE_CHARGE_PY.split('\n')[guard.line - 1]).toContain(guard.text);
      expect(guard.text).toContain(`case `);
      expect(guard.text).toContain(anchor.from);
      expect(guard.line).toBeLessThan(anchor.line);
    }
  });

  it('reads bare labels and bare `state =` assignments (no self, no qualifier)', () => {
    const extracted = extractPythonFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_BARE_PY,
      file: 'flow.py',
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
      'class F:',
      '    def step(self):',
      '        match self.state:',
      '            case IDLE:',
      '                log("noop")',
      '            case DONE:',
      '                self.state = IDLE',
      '',
    ].join('\n');
    const extracted = extractPythonFsm({
      name: 'guarded',
      source,
      file: 'guarded.py',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([{ from: 'DONE', to: 'IDLE', label: 'DONE->IDLE' }]);
    expect(extracted.anchors).toHaveLength(1);
  });

  it('does not read a TypeScript string case or a Java same-line case as Python (honest boundary)', () => {
    const source = [
      "case 'idle': this.state = 'paying'",
      'case IDLE: state = PayState.PAYING;',
    ].join('\n');
    const extracted = extractPythonFsm({
      name: 'foreign',
      source,
      file: 'foreign.py',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('declares no invariants when the caller declares none', () => {
    const extracted = extractPythonFsm({
      name: 'flow',
      source: CLEAN_PY,
      file: 'flow.py',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.invariants).toEqual([]);
  });

  it('is deterministic: the same source yields byte-identical output', () => {
    const options = {
      name: 'payment',
      source: DOUBLE_CHARGE_PY,
      file: 'payment.py',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    };
    expect(JSON.stringify(extractPythonFsm(options))).toBe(
      JSON.stringify(extractPythonFsm(options)),
    );
  });
});

describe('replayPythonCounterexample — the shared oracle re-reads BOTH lines', () => {
  const extracted = extractPythonFsm({
    name: 'payment',
    source: DOUBLE_CHARGE_PY,
    file: 'payment.py',
    initial: 'IDLE',
    invariants: noDoubleCharge,
  });

  it('grounds a counterexample whose assignment AND case guard lines are still in the source', () => {
    const replay = replayPythonCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      DOUBLE_CHARGE_PY,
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
    const edited = DOUBLE_CHARGE_PY.replace(
      '                self.state = PayState.PAYING',
      '                self.state = PayState.DONE',
    );
    const replay = replayPythonCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'PAYING' });
    expect(replay.reason).toContain('no longer');
  });

  it('refuses a hop whose case guard line was edited after extraction', () => {
    const edited = DOUBLE_CHARGE_PY.replace(
      '            case PayState.IDLE:',
      '            case PayState.OTHER:',
    );
    const replay = replayPythonCounterexample(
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
    const replay = replayPythonCounterexample(['IDLE', 'DONE'], extracted, DOUBLE_CHARGE_PY);
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'DONE' });
  });
});

describe('verifyPythonSourceFsm — one public verdict over extract -> crossCheck -> replay', () => {
  it('reports a confirmed-finding with grounded hops for the Python double-charge defect', () => {
    const verdict = verifyPythonSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_PY,
      file: 'payment.py',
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

  it('reports a confirmed-finding for the bare-label reducer too', () => {
    const verdict = verifyPythonSourceFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_BARE_PY,
      file: 'flow.py',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('confirmed-finding');
  });

  it('reports holds when the Python machine never reaches the forbidden state', () => {
    const verdict: SourceFsmVerdict = verifyPythonSourceFsm({
      name: 'flow',
      source: CLEAN_PY,
      file: 'flow.py',
      initial: 'IDLE',
      invariants: [{ id: 'NoRefund', forbidden: ['REFUNDED'] }],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses to speak when the Python source drifted after the machine was signed', () => {
    const drifted = DOUBLE_CHARGE_PY.replace(
      '                self.state = PayState.DONE',
      '                self.state = PayState.PAYING',
    );
    const verdict = verifyPythonSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_PY,
      replaySource: drifted,
      file: 'payment.py',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded rather than exploring an unbounded machine', () => {
    expect(
      verifyPythonSourceFsm(
        {
          name: 'payment',
          source: DOUBLE_CHARGE_PY,
          file: 'payment.py',
          initial: 'IDLE',
          invariants: noDoubleCharge,
        },
        2,
      ).kind,
    ).toBe('budget-exceeded');
  });
});
