// @code-analyzer/intelligence — R-210: the SIXTH extraction class. A state machine extracted from
// a real Swift `switch` reducer is spoken only when the language-neutral replay oracle (R-200,
// guarded in R-207) re-reads BOTH the dot-prefixed `case` label line and the state assignment line in
// the bytes still on disk.
//
// **RED first.** These cases are written before `swift-fsm-extract.ts` exists. Swift is the first
// reader whose state names are lowerCamelCase dot-prefixed enum cases (`case .idle:` / `state =
// .paying`) instead of UPPER_SNAKE_CASE. That is a genuine second axis of language difference: the
// guard is asserted against a `case .from:` line (with a `case` keyword AND a colon, unlike Kotlin's
// arrow clause), and the state identifiers are lowercase (unlike every prior reader), exercising the
// R-207 guard a FOURTH time while proving the R-200 oracle never assumed an uppercase state name.
// Extraction may differ; trust never does.

import { describe, expect, it } from 'vitest';

import {
  type FsmInvariant,
  type SourceFsmVerdict,
  extractSwiftFsm,
  replaySwiftCounterexample,
  verifySwiftSourceFsm,
} from '../../formal/swift-fsm-extract.js';

/** A real Swift `switch` reducer with dot-prefixed lowerCamelCase cases that double-charges. */
const DOUBLE_CHARGE_SWIFT = [
  'enum PayState {',
  '    case idle, paying, done',
  '}',
  '',
  'class Payment {',
  '    var state: PayState = .idle',
  '    func transition(_ event: String) {',
  '        switch state {',
  '        case .idle:',
  '            state = .paying',
  '        case .paying:',
  '            state = .done',
  '        case .done:',
  '            state = .paying',
  '        }',
  '    }',
  '}',
  '',
].join('\n');

/** Enum-qualified case labels (`case PayState.idle:`) + the `self.state` receiver form. */
const DOUBLE_CHARGE_QUALIFIED_SWIFT = [
  'class Flow {',
  '    func step(_ event: String) {',
  '        switch state {',
  '        case PayState.idle:',
  '            self.state = PayState.paying',
  '        case PayState.paying:',
  '            self.state = PayState.done',
  '        case PayState.done:',
  '            self.state = PayState.paying',
  '        }',
  '    }',
  '',
].join('\n');

/** The single-line idiom `case .idle: state = .paying` on one line, no separate guard. */
const DOUBLE_CHARGE_INLINE_SWIFT = [
  'class Flow {',
  '    func step(_ event: String) {',
  '        switch state {',
  '        case .idle: state = .paying',
  '        case .paying: state = .done',
  '        case .done: state = .paying',
  '        }',
  '    }',
  '',
].join('\n');

/** A clean reducer: `done` is terminal, nothing leads into it twice. */
const CLEAN_SWIFT = [
  'class Flow {',
  '    func step(_ event: String) {',
  '        switch state {',
  '        case .idle:',
  '            state = .paying',
  '        case .paying:',
  '            state = .done',
  '        case .done:',
  '            state = .done',
  '        }',
  '    }',
  '',
].join('\n');

const noDoubleCharge: FsmInvariant[] = [{ id: 'NoDoubleCharge', forbidden: ['done'] }];

describe('extractSwiftFsm — a real Swift switch reducer becomes an FsmIr with guarded anchors', () => {
  it('extracts states, transitions and anchors from a dot-prefixed lowerCamelCase reducer', () => {
    const extracted = extractSwiftFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_SWIFT,
      file: 'Payment.swift',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.name).toBe('payment');
    expect(extracted.ir.initial).toBe('idle');
    expect([...extracted.ir.states].sort()).toEqual(['done', 'idle', 'paying']);
    expect(extracted.ir.transitions).toEqual([
      { from: 'idle', to: 'paying', label: 'idle->paying' },
      { from: 'paying', to: 'done', label: 'paying->done' },
      { from: 'done', to: 'paying', label: 'done->paying' },
    ]);
    expect(extracted.ir.invariants).toEqual(noDoubleCharge);
  });

  it('anchors each transition to the assignment line AND guards it with the case label line', () => {
    const extracted = extractSwiftFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_SWIFT,
      file: 'Payment.swift',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.file).toBe('Payment.swift');
      expect(DOUBLE_CHARGE_SWIFT.split('\n')[anchor.line - 1]).toContain(anchor.text);
      expect(anchor.text).toMatch(new RegExp(`state\\s*=\\s*(?:PayState\\.)?\\.${anchor.to}`));
      expect(anchor.guard).toBeDefined();
      const guard = anchor.guard!;
      expect(DOUBLE_CHARGE_SWIFT.split('\n')[guard.line - 1]).toContain(guard.text);
      // The guard is a Swift `case .from:` line: case keyword, dot, lowercase name, colon.
      expect(guard.text).toContain('case');
      expect(guard.text).toContain(`.${anchor.from}:`);
      expect(guard.line).toBeLessThan(anchor.line);
    }
  });

  it('reads enum-qualified case labels with the self.state receiver', () => {
    const extracted = extractSwiftFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_QUALIFIED_SWIFT,
      file: 'Flow.swift',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.transitions).toEqual([
      { from: 'idle', to: 'paying', label: 'idle->paying' },
      { from: 'paying', to: 'done', label: 'paying->done' },
      { from: 'done', to: 'paying', label: 'done->paying' },
    ]);
    expect(extracted.anchors[0]!.guard!.text).toBe('case PayState.idle:');
  });

  it('reads the single-line idiom with no separate guard', () => {
    const extracted = extractSwiftFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_INLINE_SWIFT,
      file: 'Flow.swift',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.transitions).toEqual([
      { from: 'idle', to: 'paying', label: 'idle->paying' },
      { from: 'paying', to: 'done', label: 'paying->done' },
      { from: 'done', to: 'paying', label: 'done->paying' },
    ]);
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.guard).toBeUndefined();
    }
  });

  it('skips a case whose body has no state assignment', () => {
    const source = [
      'class F {',
      '    func step(_ event: String) {',
      '        switch state {',
      '        case .idle:',
      '            log("noop")',
      '        case .done:',
      '            state = .idle',
      '        }',
      '    }',
      '',
    ].join('\n');
    const extracted = extractSwiftFsm({
      name: 'guarded',
      source,
      file: 'guarded.swift',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([{ from: 'done', to: 'idle', label: 'done->idle' }]);
    expect(extracted.anchors).toHaveLength(1);
  });

  it('does not read other languages case labels as Swift (honest boundary)', () => {
    const source = [
      "case 'idle': this.state = 'paying'",
      'case IDLE: state = PayState.PAYING;',
      'case PayState.IDLE:',
      '    self.state = PayState.PAYING',
      'case "IDLE":',
      '    state = "PAYING"',
      '            PayState.IDLE ->',
      '                state = PayState.PAYING',
    ].join('\n');
    const extracted = extractSwiftFsm({
      name: 'foreign',
      source,
      file: 'foreign.swift',
      initial: 'idle',
      invariants: [],
    });
    // UPPER_SNAKE_CASE and quoted labels are not lowerCamelCase Swift cases.
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('declares no invariants when the caller declares none', () => {
    const extracted = extractSwiftFsm({
      name: 'flow',
      source: CLEAN_SWIFT,
      file: 'Flow.swift',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.invariants).toEqual([]);
  });

  it('is deterministic: the same source yields byte-identical output', () => {
    const options = {
      name: 'payment',
      source: DOUBLE_CHARGE_SWIFT,
      file: 'Payment.swift',
      initial: 'idle',
      invariants: noDoubleCharge,
    };
    expect(JSON.stringify(extractSwiftFsm(options))).toBe(JSON.stringify(extractSwiftFsm(options)));
  });
});

describe('replaySwiftCounterexample — the shared oracle re-reads BOTH lines', () => {
  const extracted = extractSwiftFsm({
    name: 'payment',
    source: DOUBLE_CHARGE_SWIFT,
    file: 'Payment.swift',
    initial: 'idle',
    invariants: noDoubleCharge,
  });

  it('grounds a counterexample whose assignment AND case guard lines are still in the source', () => {
    const replay = replaySwiftCounterexample(
      ['idle', 'paying', 'done', 'paying'],
      extracted,
      DOUBLE_CHARGE_SWIFT,
    );
    expect(replay.kind).toBe('grounded');
    if (replay.kind !== 'grounded') return;
    expect(replay.hops.map((hop) => `${hop.from}->${hop.to}`)).toEqual([
      'idle->paying',
      'paying->done',
      'done->paying',
    ]);
  });

  it('refuses a hop whose assignment line was edited after extraction', () => {
    const edited = DOUBLE_CHARGE_SWIFT.replace(
      '            state = .done',
      '            state = .paying',
    );
    const replay = replaySwiftCounterexample(
      ['idle', 'paying', 'done', 'paying'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'paying', to: 'done' });
    expect(replay.reason).toContain('no longer');
  });

  it('refuses a hop whose case guard line was edited after extraction', () => {
    const edited = DOUBLE_CHARGE_SWIFT.replace('        case .paying:', '        case .other:');
    const replay = replaySwiftCounterexample(
      ['idle', 'paying', 'done', 'paying'],
      extracted,
      edited,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'paying', to: 'done' });
    expect(replay.reason).toContain('guard');
  });

  it('refuses a hop that was never extracted', () => {
    const replay = replaySwiftCounterexample(['idle', 'done'], extracted, DOUBLE_CHARGE_SWIFT);
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'idle', to: 'done' });
  });
});

describe('verifySwiftSourceFsm — one public verdict over extract -> crossCheck -> replay', () => {
  it('reports a confirmed-finding with grounded hops for the Swift double-charge defect', () => {
    const verdict = verifySwiftSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_SWIFT,
      file: 'Payment.swift',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('confirmed-finding');
    if (verdict.kind !== 'confirmed-finding') return;
    expect(verdict.violations).toHaveLength(1);
    expect(verdict.violations[0]!.invariantId).toBe('NoDoubleCharge');
    expect(verdict.violations[0]!.counterexample).toEqual(['idle', 'paying', 'done']);
    expect(verdict.violations[0]!.groundedHops).toHaveLength(2);
  });

  it('reports a confirmed-finding for the qualified/inline reducers too', () => {
    for (const source of [DOUBLE_CHARGE_QUALIFIED_SWIFT, DOUBLE_CHARGE_INLINE_SWIFT]) {
      const verdict = verifySwiftSourceFsm({
        name: 'flow',
        source,
        file: 'Flow.swift',
        initial: 'idle',
        invariants: noDoubleCharge,
      });
      expect(verdict.kind).toBe('confirmed-finding');
    }
  });

  it('reports holds when the Swift machine never reaches the forbidden state', () => {
    const verdict: SourceFsmVerdict = verifySwiftSourceFsm({
      name: 'flow',
      source: CLEAN_SWIFT,
      file: 'Flow.swift',
      initial: 'idle',
      invariants: [{ id: 'NoRefund', forbidden: ['refunded'] }],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses to speak when the Swift source drifted after the machine was signed', () => {
    const drifted = DOUBLE_CHARGE_SWIFT.replace(
      '            state = .done',
      '            state = .paying',
    );
    const verdict = verifySwiftSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_SWIFT,
      replaySource: drifted,
      file: 'Payment.swift',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded rather than exploring an unbounded machine', () => {
    expect(
      verifySwiftSourceFsm(
        {
          name: 'payment',
          source: DOUBLE_CHARGE_SWIFT,
          file: 'Payment.swift',
          initial: 'idle',
          invariants: noDoubleCharge,
        },
        2,
      ).kind,
    ).toBe('budget-exceeded');
  });
});
