// @code-analyzer/intelligence — R-212: the EIGHTH extraction class. These cases are written before
// `arkts-fsm-extract.ts` exists (RED first). ArkTS (HarmonyOS ArkUI) is the first reader whose state
// variable is NOT the literal `state`: an `@State`-decorated field of an arbitrary name
// (`@State currentState: PayState = ...`) is the machine variable, and the reader must infer it from
// the decorator. The field name never enters the FSM state set — only the enum constants do. This is
// a genuine second axis of difference: the R-207 guard keys off a `case PayState.IDLE:` line (dot
// AFTER the qualifier, the opposite of Swift's `case .idle:`), and the R-200 oracle is proven
// independent of what the machine variable is CALLED. Extraction may differ; trust never does.

import { describe, expect, it } from 'vitest';

import {
  type FsmInvariant,
  type SourceFsmVerdict,
  extractArktsFsm,
  replayArktsCounterexample,
  verifyArktsSourceFsm,
} from '../../formal/arkts-fsm-extract.js';

/** A real ArkUI reducer: an `@State` field driven by enum-qualified UPPER_SNAKE_CASE cases. */
const DOUBLE_CHARGE_ARKTS = [
  'enum PayState {',
  '    IDLE,',
  '    PAYING,',
  '    DONE',
  '}',
  '',
  '@Component',
  'struct PaymentView {',
  '    @State currentState: PayState = PayState.IDLE;',
  '',
  '    transition(event: string): void {',
  '        switch (this.currentState) {',
  '            case PayState.IDLE:',
  '                this.currentState = PayState.PAYING;',
  '                break;',
  '            case PayState.PAYING:',
  '                this.currentState = PayState.DONE;',
  '                break;',
  '            case PayState.DONE:',
  '                this.currentState = PayState.PAYING;',
  '                break;',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

/** A differently-named `@State` field and bare enum constants prove the field name is arbitrary. */
const DOUBLE_CHARGE_BARE_ARKTS = [
  '@Entry',
  '@Component',
  structLine(),
  '    @State machinePhase: PayState = PayState.IDLE;',
  '    step(): void {',
  '        switch (this.machinePhase) {',
  '            case IDLE:',
  '                this.machinePhase = PAYING;',
  '                break;',
  '            case PAYING:',
  '                this.machinePhase = DONE;',
  '                break;',
  '            case DONE:',
  '                this.machinePhase = PAYING;',
  '                break;',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

/** The single-line idiom `case PayState.IDLE: this.currentState = PayState.PAYING;` on one line. */
const DOUBLE_CHARGE_INLINE_ARKTS = [
  'struct Flow {',
  '    @State currentState: PayState = PayState.IDLE;',
  '    step(): void {',
  '        switch (this.currentState) {',
  '            case PayState.IDLE: this.currentState = PayState.PAYING;',
  '            case PayState.PAYING: this.currentState = PayState.DONE;',
  '            case PayState.DONE: this.currentState = PayState.PAYING;',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

/** A clean reducer: DONE is terminal, nothing leads into it twice. */
const CLEAN_ARKTS = [
  'struct Flow {',
  '    @State currentState: PayState = PayState.IDLE;',
  '    step(): void {',
  '        switch (this.currentState) {',
  '            case PayState.IDLE:',
  '                this.currentState = PayState.PAYING;',
  '                break;',
  '            case PayState.PAYING:',
  '                this.currentState = PayState.DONE;',
  '                break;',
  '            case PayState.DONE:',
  '                this.currentState = PayState.DONE;',
  '                break;',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

function structLine(): string {
  return 'struct PhaseView {';
}

const noDoubleCharge: FsmInvariant[] = [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }];

describe('extractArktsFsm — a real ArkUI @State reducer becomes an FsmIr with guarded anchors', () => {
  it('infers the @State field and extracts enum-qualified cases into transitions', () => {
    const extracted = extractArktsFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_ARKTS,
      file: 'PaymentView.ets',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.name).toBe('payment');
    expect(extracted.ir.initial).toBe('IDLE');
    // The field name `currentState` is NOT a state; only enum constants are.
    expect([...extracted.ir.states].sort()).toEqual(['DONE', 'IDLE', 'PAYING']);
    expect(extracted.ir.transitions).toEqual([
      { from: 'IDLE', to: 'PAYING', label: 'IDLE->PAYING' },
      { from: 'PAYING', to: 'DONE', label: 'PAYING->DONE' },
      { from: 'DONE', to: 'PAYING', label: 'DONE->PAYING' },
    ]);
    expect(extracted.ir.invariants).toEqual(noDoubleCharge);
  });

  it('anchors each transition to the assignment line AND guards it with the case label line', () => {
    const extracted = extractArktsFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_ARKTS,
      file: 'PaymentView.ets',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.file).toBe('PaymentView.ets');
      expect(DOUBLE_CHARGE_ARKTS.split('\n')[anchor.line - 1]).toContain(anchor.text);
      expect(anchor.text).toMatch(new RegExp(`currentState\\s*=\\s*(?:PayState\\.)?${anchor.to};`));
      expect(anchor.guard).toBeDefined();
      const guard = anchor.guard!;
      expect(DOUBLE_CHARGE_ARKTS.split('\n')[guard.line - 1]).toContain(guard.text);
      // The guard is a `case PayState.FROM:` line: case keyword, qualifier, dot, UPPER name, colon.
      expect(guard.text).toContain('case PayState.');
      expect(guard.text).toContain(`.${anchor.from}:`);
      expect(guard.line).toBeLessThan(anchor.line);
    }
  });

  it('reads a differently-named @State field with bare enum constants', () => {
    const extracted = extractArktsFsm({
      name: 'phase',
      source: DOUBLE_CHARGE_BARE_ARKTS,
      file: 'PhaseView.ets',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect([...extracted.ir.states].sort()).toEqual(['DONE', 'IDLE', 'PAYING']);
    expect(extracted.ir.transitions).toEqual([
      { from: 'IDLE', to: 'PAYING', label: 'IDLE->PAYING' },
      { from: 'PAYING', to: 'DONE', label: 'PAYING->DONE' },
      { from: 'DONE', to: 'PAYING', label: 'DONE->PAYING' },
    ]);
    expect(extracted.anchors[0]!.guard!.text).toBe('case IDLE:');
  });

  it('reads the single-line idiom with no separate guard', () => {
    const extracted = extractArktsFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_INLINE_ARKTS,
      file: 'Flow.ets',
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

  it('skips an assignment to a field that is not @State-decorated', () => {
    const source = [
      'struct F {',
      '    @State currentState: PayState = PayState.IDLE;',
      '    step(): void {',
      '        switch (this.currentState) {',
      '            case PayState.IDLE:',
      '                this.otherField = PayState.PAYING;',
      '        }',
      '    }',
      '}',
      '',
    ].join('\n');
    const extracted = extractArktsFsm({
      name: 'guarded',
      source,
      file: 'guarded.ets',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('skips a single-line assignment to a field that is not @State-decorated', () => {
    const source = [
      'struct F {',
      '    @State currentState: PayState = PayState.IDLE;',
      '    step(): void {',
      '        case PayState.IDLE: this.otherField = PayState.PAYING;',
      '    }',
      '}',
      '',
    ].join('\n');
    const extracted = extractArktsFsm({
      name: 'guarded',
      source,
      file: 'guarded.ets',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('skips a case whose body has no state assignment (non-assignment line after a guard)', () => {
    const source = [
      'struct F {',
      '    @State currentState: PayState = PayState.IDLE;',
      '    step(): void {',
      '        switch (this.currentState) {',
      '            case PayState.IDLE:',
      '                console.log("noop")',
      '            case PayState.DONE:',
      '                this.currentState = PayState.IDLE;',
      '        }',
      '    }',
      '}',
      '',
    ].join('\n');
    const extracted = extractArktsFsm({
      name: 'guarded',
      source,
      file: 'guarded.ets',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([{ from: 'DONE', to: 'IDLE', label: 'DONE->IDLE' }]);
    expect(extracted.anchors).toHaveLength(1);
  });

  it('does not read other languages case labels as ArkTS (honest boundary)', () => {
    const source = [
      "case 'idle': this.state = 'paying'",
      'case IDLE: state = PayState.PAYING;',
      'case .idle:',
      '    state = .paying',
      '            PayState.IDLE ->',
      '                state = PayState.PAYING',
    ].join('\n');
    // No @State field is declared, so nothing is a machine variable here.
    const extracted = extractArktsFsm({
      name: 'foreign',
      source,
      file: 'foreign.ets',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('does not read a semicolon-less assignment (ArkTS requires the terminator)', () => {
    const source = [
      'struct F {',
      '    @State currentState: PayState = PayState.IDLE;',
      '    step(): void {',
      '        switch (this.currentState) {',
      '            case PayState.IDLE:',
      '                this.currentState = PayState.PAYING',
      '        }',
      '    }',
      '}',
      '',
    ].join('\n');
    const extracted = extractArktsFsm({
      name: 'guarded',
      source,
      file: 'guarded.ets',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('declares no invariants when the caller declares none', () => {
    const extracted = extractArktsFsm({
      name: 'flow',
      source: CLEAN_ARKTS,
      file: 'Flow.ets',
      initial: 'IDLE',
      invariants: [],
    });
    expect(extracted.ir.invariants).toEqual([]);
  });

  it('is deterministic: the same source yields byte-identical output', () => {
    const options = {
      name: 'payment',
      source: DOUBLE_CHARGE_ARKTS,
      file: 'PaymentView.ets',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    };
    expect(JSON.stringify(extractArktsFsm(options))).toBe(JSON.stringify(extractArktsFsm(options)));
  });
});

describe('replayArktsCounterexample — the shared oracle re-reads BOTH lines', () => {
  const extracted = extractArktsFsm({
    name: 'payment',
    source: DOUBLE_CHARGE_ARKTS,
    file: 'PaymentView.ets',
    initial: 'IDLE',
    invariants: noDoubleCharge,
  });

  it('grounds a counterexample whose assignment AND case guard lines are still in the source', () => {
    const replay = replayArktsCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      DOUBLE_CHARGE_ARKTS,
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
    const edited = DOUBLE_CHARGE_ARKTS.replace(
      '                this.currentState = PayState.DONE;',
      '                this.currentState = PayState.PAYING;',
    );
    const replay = replayArktsCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'PAYING', to: 'DONE' });
    expect(replay.reason).toContain('no longer');
  });

  it('refuses a hop whose case guard line was edited after extraction', () => {
    const edited = DOUBLE_CHARGE_ARKTS.replace(
      '            case PayState.PAYING:',
      '            case PayState.OTHER:',
    );
    const replay = replayArktsCounterexample(
      ['IDLE', 'PAYING', 'DONE', 'PAYING'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'PAYING', to: 'DONE' });
    expect(replay.reason).toContain('guard');
  });

  it('refuses a hop that was never extracted', () => {
    const replay = replayArktsCounterexample(['IDLE', 'DONE'], extracted, DOUBLE_CHARGE_ARKTS);
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'IDLE', to: 'DONE' });
  });
});

describe('verifyArktsSourceFsm — one public verdict over extract -> crossCheck -> replay', () => {
  it('reports a confirmed-finding with grounded hops for the ArkTS double-charge defect', () => {
    const verdict = verifyArktsSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_ARKTS,
      file: 'PaymentView.ets',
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
    for (const source of [DOUBLE_CHARGE_BARE_ARKTS, DOUBLE_CHARGE_INLINE_ARKTS]) {
      const verdict = verifyArktsSourceFsm({
        name: 'flow',
        source,
        file: 'Flow.ets',
        initial: 'IDLE',
        invariants: noDoubleCharge,
      });
      expect(verdict.kind).toBe('confirmed-finding');
    }
  });

  it('reports holds when the ArkTS machine never reaches the forbidden state', () => {
    const verdict: SourceFsmVerdict = verifyArktsSourceFsm({
      name: 'flow',
      source: CLEAN_ARKTS,
      file: 'Flow.ets',
      initial: 'IDLE',
      invariants: [{ id: 'NoRefund', forbidden: ['REFUNDED'] }],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses to speak when the ArkTS source drifted after the machine was signed', () => {
    const drifted = DOUBLE_CHARGE_ARKTS.replace(
      '                this.currentState = PayState.DONE;',
      '                this.currentState = PayState.PAYING;',
    );
    const verdict = verifyArktsSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_ARKTS,
      replaySource: drifted,
      file: 'PaymentView.ets',
      initial: 'IDLE',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded rather than exploring an unbounded machine', () => {
    expect(
      verifyArktsSourceFsm(
        {
          name: 'payment',
          source: DOUBLE_CHARGE_ARKTS,
          file: 'PaymentView.ets',
          initial: 'IDLE',
          invariants: noDoubleCharge,
        },
        2,
      ).kind,
    ).toBe('budget-exceeded');
  });
});
