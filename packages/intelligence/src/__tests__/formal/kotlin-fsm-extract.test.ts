// @code-analyzer/intelligence — R-209: the FIFTH extraction class. A state machine extracted from
// a real Kotlin `when` reducer is spoken only when the language-neutral replay oracle (R-200,
// guarded in R-207) re-reads BOTH the arrow-clause label and the state assignment in the bytes
// still on disk.
//
// **RED first.** These cases are written before `kotlin-fsm-extract.ts` exists. Kotlin is the first
// reader whose label is a `when` ARROW clause (`PayState.IDLE ->`) with NO `case` keyword and NO
// colon, on a separate line from the assignment (`state = PayState.PAYING`). That is a genuine
// language difference from TypeScript (single quotes, `case`, colon, same line), Java (bare enum,
// `case`, same line), Python (`case …:`, enum, two lines) and Groovy (`case "…":`, two lines), and it
// exercises the R-207 multi-line guard a THIRD time — proving the guard is a language-neutral
// "separate label line" primitive, not a `case …:` spelling. Extraction may differ; trust never does.

import { describe, expect, it } from 'vitest';

import {
  type FsmInvariant,
  type SourceFsmVerdict,
  extractKotlinFsm,
  replayKotlinCounterexample,
  verifyKotlinSourceFsm,
} from '../../formal/kotlin-fsm-extract.js';

/** A real Kotlin `when` reducer: `DONE` can be charged twice through the arrow clause. */
const DOUBLE_CHARGE_KOTLIN = [
  'enum class PayState { IDLE, PAYING, DONE }',
  '',
  'class Payment(var state: PayState = PayState.IDLE) {',
  '    fun transition(event: String) {',
  '        when (state) {',
  '            PayState.IDLE ->',
  '                state = PayState.PAYING',
  '            PayState.PAYING ->',
  '                state = PayState.DONE',
  '            PayState.DONE ->',
  '                state = PayState.PAYING',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

/** Bare (unqualified) arrow labels + the `this.state` receiver form: also double-charges. */
const DOUBLE_CHARGE_BARE_KOTLIN = [
  'class Flow {',
  '    fun step(event: String) {',
  '        when (state) {',
  '            IDLE ->',
  '                this.state = PAYING',
  '            PAYING ->',
  '                this.state = DONE',
  '            DONE ->',
  '                this.state = PAYING',
  '        }',
  '    }',
  '',
].join('\n');

/** The single-line arrow idiom: `PayState.IDLE -> state = PayState.PAYING` on one line. */
const DOUBLE_CHARGE_INLINE_KOTLIN = [
  'class Flow {',
  '    fun step(event: String) {',
  '        when (state) {',
  '            PayState.IDLE -> state = PayState.PAYING',
  '            PayState.PAYING -> state = PayState.DONE',
  '            PayState.DONE -> state = PayState.PAYING',
  '        }',
  '    }',
  '',
].join('\n');

/** A clean reducer: `DONE` is terminal, nothing leads into it twice. */
const CLEAN_KOTLIN = [
  'class Flow {',
  '    fun step(event: String) {',
  '        when (state) {',
  '            PayState.IDLE ->',
  '                state = PayState.PAYING',
  '            PayState.PAYING ->',
  '                state = PayState.DONE',
  '            PayState.DONE ->',
  '                state = PayState.DONE',
  '        }',
  '    }',
  '',
].join('\n');

const noDoubleCharge: FsmInvariant[] = [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }];

describe('extractKotlinFsm — a real Kotlin when reducer becomes an FsmIr with guarded anchors', () => {
  it('extracts states, transitions and anchors from an enum-qualified two-line arrow reducer', () => {
    const extracted = extractKotlinFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_KOTLIN,
      file: 'Payment.kt',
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

  it('anchors each transition to the assignment line AND guards it with the arrow clause line', () => {
    const extracted = extractKotlinFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_KOTLIN,
      file: 'Payment.kt',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.file).toBe('Payment.kt');
      // primary line carries the destination with an enum-qualified name.
      expect(DOUBLE_CHARGE_KOTLIN.split('\n')[anchor.line - 1]).toContain(anchor.text);
      expect(anchor.text).toMatch(new RegExp(`state\\s*=\\s*(?:PayState\\.)?${anchor.to}`));
      expect(anchor.guard).toBeDefined();
      const guard = anchor.guard!;
      expect(DOUBLE_CHARGE_KOTLIN.split('\n')[guard.line - 1]).toContain(guard.text);
      // The guard is an arrow clause: NO `case` keyword, NO colon, ends with `->`.
      expect(guard.text).not.toContain('case');
      expect(guard.text).toContain('->');
      expect(guard.text).toContain(`PayState.${anchor.from}`);
      expect(guard.line).toBeLessThan(anchor.line);
    }
  });

  it('reads bare (unqualified) arrow labels with the `this.state` receiver', () => {
    const extracted = extractKotlinFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_BARE_KOTLIN,
      file: 'Flow.kt',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.transitions).toEqual([
      { from: 'IDLE', to: 'PAYING', label: 'IDLE->PAYING' },
      { from: 'PAYING', to: 'DONE', label: 'PAYING->DONE' },
      { from: 'DONE', to: 'PAYING', label: 'DONE->PAYING' },
    ]);
    expect(extracted.anchors[0]!.guard!.text).toBe('IDLE ->');
  });

  it('reads the single-line arrow idiom with no separate guard', () => {
    const extracted = extractKotlinFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_INLINE_KOTLIN,
      file: 'Flow.kt',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.transitions).toEqual([
      { from: 'IDLE', to: 'PAYING', label: 'IDLE->PAYING' },
      { from: 'PAYING', to: 'DONE', label: 'PAYING->DONE' },
      { from: 'DONE', to: 'PAYING', label: 'DONE->PAYING' },
    ]);
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.guard).toBeUndefined();
    }
  });

  it('skips an arrow clause whose body has no state assignment', () => {
    const source = [
      'class F {',
      '    fun step(event: String) {',
      '        when (state) {',
      '            PayState.IDLE ->',
      '                log("noop")',
      '            PayState.DONE ->',
      '                state = PayState.IDLE',
      '        }',
      '    }',
      '',
    ].join('\n');
    const extracted = extractKotlinFsm({
      name: 'guarded',
      source,
      file: 'guarded.kt',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([{ from: 'DONE', to: 'IDLE', label: 'DONE->IDLE' }]);
    expect(extracted.anchors).toHaveLength(1);
  });

  it('does not read a TypeScript, Java, Python or Groovy case as Kotlin (honest boundary)', () => {
    const source = [
      "case 'idle': this.state = 'paying'",
      'case IDLE: state = PayState.PAYING;',
      'case PayState.IDLE:',
      '    self.state = PayState.PAYING',
      'case "IDLE":',
      '    state = "PAYING"',
    ].join('\n');
    const extracted = extractKotlinFsm({
      name: 'foreign',
      source,
      file: 'foreign.kt',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('declares no invariants when the caller declares none', () => {
    const extracted = extractKotlinFsm({
      name: 'flow',
      source: CLEAN_KOTLIN,
      file: 'Flow.kt',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.invariants).toEqual([]);
  });

  it('is deterministic: the same source yields byte-identical output', () => {
    const options = {
      name: 'payment',
      source: DOUBLE_CHARGE_KOTLIN,
      file: 'Payment.kt',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    };
    expect(JSON.stringify(extractKotlinFsm(options))).toBe(
      JSON.stringify(extractKotlinFsm(options)),
    );
  });
});

describe('replayKotlinCounterexample — the shared oracle re-reads BOTH lines', () => {
  const extracted = extractKotlinFsm({
    name: 'payment',
    source: DOUBLE_CHARGE_KOTLIN,
    file: 'Payment.kt',
    initial: 'IDLE',
    invariants: noDoubleCharge,
  });

  it('grounds a counterexample whose assignment AND arrow guard lines are still in the source', () => {
    const replay = replayKotlinCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      DOUBLE_CHARGE_KOTLIN,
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
    const edited = DOUBLE_CHARGE_KOTLIN.replace(
      '                state = PayState.PAYING',
      '                state = PayState.DONE',
    );
    const replay = replayKotlinCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'PAYING' });
    expect(replay.reason).toContain('no longer');
  });

  it('refuses a hop whose arrow clause guard line was edited after extraction', () => {
    const edited = DOUBLE_CHARGE_KOTLIN.replace(
      '            PayState.IDLE ->',
      '            PayState.OTHER ->',
    );
    const replay = replayKotlinCounterexample(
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
    const replay = replayKotlinCounterexample(['IDLE', 'DONE'], extracted, DOUBLE_CHARGE_KOTLIN);
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'DONE' });
  });
});

describe('verifyKotlinSourceFsm — one public verdict over extract -> crossCheck -> replay', () => {
  it('reports a confirmed-finding with grounded hops for the Kotlin double-charge defect', () => {
    const verdict = verifyKotlinSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_KOTLIN,
      file: 'Payment.kt',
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

  it('reports a confirmed-finding for the bare/inline reducers too', () => {
    for (const source of [DOUBLE_CHARGE_BARE_KOTLIN, DOUBLE_CHARGE_INLINE_KOTLIN]) {
      const verdict = verifyKotlinSourceFsm({
        name: 'flow',
        source,
        file: 'Flow.kt',
        initial: 'IDLE',
        invariants: noDoubleCharge,
      });
      expect(verdict.kind).toBe('confirmed-finding');
    }
  });

  it('reports holds when the Kotlin machine never reaches the forbidden state', () => {
    const verdict: SourceFsmVerdict = verifyKotlinSourceFsm({
      name: 'flow',
      source: CLEAN_KOTLIN,
      file: 'Flow.kt',
      initial: 'IDLE',
      invariants: [{ id: 'NoRefund', forbidden: ['REFUNDED'] }],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses to speak when the Kotlin source drifted after the machine was signed', () => {
    const drifted = DOUBLE_CHARGE_KOTLIN.replace(
      '                state = PayState.DONE',
      '                state = PayState.PAYING',
    );
    const verdict = verifyKotlinSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_KOTLIN,
      replaySource: drifted,
      file: 'Payment.kt',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded rather than exploring an unbounded machine', () => {
    expect(
      verifyKotlinSourceFsm(
        {
          name: 'payment',
          source: DOUBLE_CHARGE_KOTLIN,
          file: 'Payment.kt',
          initial: 'IDLE',
          invariants: noDoubleCharge,
        },
        2,
      ).kind,
    ).toBe('budget-exceeded');
  });
});
