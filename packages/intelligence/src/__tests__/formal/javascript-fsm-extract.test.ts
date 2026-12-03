// @code-analyzer/intelligence — R-211: the SEVENTH extraction class. A state machine extracted from
// a real JavaScript `switch` reducer is spoken only when the language-neutral replay oracle (R-200,
// guarded in R-207) re-reads BOTH the string-literal `case` label line and the state assignment line
// in the bytes still on disk.
//
// **RED first.** These cases are written before `javascript-fsm-extract.ts` exists. JavaScript is the
// first reader whose two-line case uses a QUOTED string label (`case 'idle':`) AND whose assignment
// carries the language's terminating semicolon (`state = 'paying';`), with `break;` separating cases
// as Prettier/ESLint emit. That is a genuine third axis of language difference: the guard's quote
// style is neutral (single here, double in Groovy), the same `case 'idle':` spelling that TypeScript
// keeps on ONE line is here on TWO, and the terminating semicolon is a real JavaScript convention
// that keeps the other six readers' spellings out. Extraction may differ; trust never does.

import { describe, expect, it } from 'vitest';

import {
  type FsmInvariant,
  type SourceFsmVerdict,
  extractJavaScriptFsm,
  replayJavaScriptCounterexample,
  verifyJavaScriptSourceFsm,
} from '../../formal/javascript-fsm-extract.js';

/** A real Prettier-formatted JavaScript `switch` reducer with string cases that double-charges. */
const DOUBLE_CHARGE_JAVASCRIPT = [
  'function transition(event) {',
  '  switch (state) {',
  "    case 'idle':",
  "      state = 'paying';",
  '      break;',
  "    case 'paying':",
  "      state = 'done';",
  '      break;',
  "    case 'done':",
  "      state = 'paying';",
  '      break;',
  '  }',
  '}',
  '',
].join('\n');

/** The `this.state` receiver with DOUBLE-quoted cases — proving the guard's quote style is neutral. */
const DOUBLE_CHARGE_QUOTED_JAVASCRIPT = [
  'function transition(event) {',
  '  switch (this.state) {',
  '    case "idle":',
  '      this.state = "paying";',
  '      break;',
  '    case "paying":',
  '      this.state = "done";',
  '      break;',
  '    case "done":',
  '      this.state = "paying";',
  '      break;',
  '  }',
  '}',
  '',
].join('\n');

/** The single-line idiom `case 'idle': state = 'paying';` on one line, no separate guard. */
const DOUBLE_CHARGE_INLINE_JAVASCRIPT = [
  'function transition(event) {',
  '  switch (state) {',
  "    case 'idle': state = 'paying';",
  "    case 'paying': state = 'done';",
  "    case 'done': state = 'paying';",
  '  }',
  '}',
  '',
].join('\n');

/** A clean reducer: `done` is terminal, nothing leads into it twice. */
const CLEAN_JAVASCRIPT = [
  'function transition(event) {',
  '  switch (state) {',
  "    case 'idle':",
  "      state = 'paying';",
  '      break;',
  "    case 'paying':",
  "      state = 'done';",
  '      break;',
  "    case 'done':",
  "      state = 'done';",
  '      break;',
  '  }',
  '}',
  '',
].join('\n');

const noDoubleCharge: FsmInvariant[] = [{ id: 'NoDoubleCharge', forbidden: ['done'] }];

describe('extractJavaScriptFsm — a real JavaScript switch reducer becomes an FsmIr with guarded anchors', () => {
  it('extracts states, transitions and anchors from a two-line string-case reducer', () => {
    const extracted = extractJavaScriptFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_JAVASCRIPT,
      file: 'payment.js',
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
    const extracted = extractJavaScriptFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_JAVASCRIPT,
      file: 'payment.js',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.file).toBe('payment.js');
      expect(DOUBLE_CHARGE_JAVASCRIPT.split('\n')[anchor.line - 1]).toContain(anchor.text);
      expect(anchor.text).toMatch(new RegExp(`state\\s*=\\s*'${anchor.to}';`));
      expect(anchor.guard).toBeDefined();
      const guard = anchor.guard!;
      expect(DOUBLE_CHARGE_JAVASCRIPT.split('\n')[guard.line - 1]).toContain(guard.text);
      // The guard is a JavaScript `case 'from':` line: case keyword, quote, name, colon.
      expect(guard.text).toContain('case');
      expect(guard.text).toBe(`case '${anchor.from}':`);
      expect(guard.line).toBeLessThan(anchor.line);
    }
  });

  it('reads the this.state receiver with double-quoted cases (quote-style neutral)', () => {
    const extracted = extractJavaScriptFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_QUOTED_JAVASCRIPT,
      file: 'Flow.js',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(extracted.ir.transitions).toEqual([
      { from: 'idle', to: 'paying', label: 'idle->paying' },
      { from: 'paying', to: 'done', label: 'paying->done' },
      { from: 'done', to: 'paying', label: 'done->paying' },
    ]);
    expect(extracted.anchors[0]!.guard!.text).toBe('case "idle":');
    expect(extracted.anchors[0]!.text).toBe('this.state = "paying";');
  });

  it('reads the single-line idiom with no separate guard', () => {
    const extracted = extractJavaScriptFsm({
      name: 'flow',
      source: DOUBLE_CHARGE_INLINE_JAVASCRIPT,
      file: 'Flow.js',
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
      'function step(event) {',
      '  switch (state) {',
      "    case 'idle':",
      "      log('noop');",
      "    case 'done':",
      "      state = 'idle';",
      '  }',
      '}',
      '',
    ].join('\n');
    const extracted = extractJavaScriptFsm({
      name: 'guarded',
      source,
      file: 'guarded.js',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([{ from: 'done', to: 'idle', label: 'done->idle' }]);
    expect(extracted.anchors).toHaveLength(1);
  });

  it('does not read other languages case labels as JavaScript (honest boundary)', () => {
    const source = [
      "case 'IDLE': this.state = 'PAYING'", // TypeScript: single-line, no terminating semicolon
      'case IDLE: state = PAYING;', // Java: bare enum, no quotes
      'case PayState.IDLE:', // Python: enum, no quotes
      '    self.state = PayState.PAYING',
      'case "IDLE":', // Groovy: double-quoted label...
      '    state = "PAYING"', // ...but no terminating semicolon
      '            PayState.IDLE ->', // Kotlin: arrow clause
      '                state = PayState.PAYING',
      '        case .idle:', // Swift: dot-prefixed
      '            state = .paying',
    ].join('\n');
    const extracted = extractJavaScriptFsm({
      name: 'foreign',
      source,
      file: 'foreign.js',
      initial: 'idle',
      invariants: [],
    });
    // Only JavaScript two-line quoted cases WITH a terminating semicolon are read.
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
  });

  it('declares no invariants when the caller declares none', () => {
    const extracted = extractJavaScriptFsm({
      name: 'flow',
      source: CLEAN_JAVASCRIPT,
      file: 'Flow.js',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.invariants).toEqual([]);
  });

  it('is deterministic: the same source yields byte-identical output', () => {
    const options = {
      name: 'payment',
      source: DOUBLE_CHARGE_JAVASCRIPT,
      file: 'payment.js',
      initial: 'idle',
      invariants: noDoubleCharge,
    };
    expect(JSON.stringify(extractJavaScriptFsm(options))).toBe(
      JSON.stringify(extractJavaScriptFsm(options)),
    );
  });
});

describe('replayJavaScriptCounterexample — the shared oracle re-reads BOTH lines', () => {
  const extracted = extractJavaScriptFsm({
    name: 'payment',
    source: DOUBLE_CHARGE_JAVASCRIPT,
    file: 'payment.js',
    initial: 'idle',
    invariants: noDoubleCharge,
  });

  it('grounds a counterexample whose assignment AND case guard lines are still in the source', () => {
    const replay = replayJavaScriptCounterexample(
      ['idle', 'paying', 'done', 'paying'],
      extracted,
      DOUBLE_CHARGE_JAVASCRIPT,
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
    const edited = DOUBLE_CHARGE_JAVASCRIPT.replace(
      "      state = 'done';",
      "      state = 'paying';",
    );
    const replay = replayJavaScriptCounterexample(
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
    const edited = DOUBLE_CHARGE_JAVASCRIPT.replace("    case 'paying':", "    case 'other':");
    const replay = replayJavaScriptCounterexample(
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
    const replay = replayJavaScriptCounterexample(
      ['idle', 'done'],
      extracted,
      DOUBLE_CHARGE_JAVASCRIPT,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'idle', to: 'done' });
  });
});

describe('verifyJavaScriptSourceFsm — one public verdict over extract -> crossCheck -> replay', () => {
  it('reports a confirmed-finding with grounded hops for the JavaScript double-charge defect', () => {
    const verdict = verifyJavaScriptSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_JAVASCRIPT,
      file: 'payment.js',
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

  it('reports a confirmed-finding for the quoted/inline reducers too', () => {
    for (const source of [DOUBLE_CHARGE_QUOTED_JAVASCRIPT, DOUBLE_CHARGE_INLINE_JAVASCRIPT]) {
      const verdict = verifyJavaScriptSourceFsm({
        name: 'flow',
        source,
        file: 'Flow.js',
        initial: 'idle',
        invariants: noDoubleCharge,
      });
      expect(verdict.kind).toBe('confirmed-finding');
    }
  });

  it('reports holds when the JavaScript machine never reaches the forbidden state', () => {
    const verdict: SourceFsmVerdict = verifyJavaScriptSourceFsm({
      name: 'flow',
      source: CLEAN_JAVASCRIPT,
      file: 'Flow.js',
      initial: 'idle',
      invariants: [{ id: 'NoRefund', forbidden: ['refunded'] }],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses to speak when the JavaScript source drifted after the machine was signed', () => {
    const drifted = DOUBLE_CHARGE_JAVASCRIPT.replace(
      "      state = 'done';",
      "      state = 'paying';",
    );
    const verdict = verifyJavaScriptSourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_JAVASCRIPT,
      replaySource: drifted,
      file: 'payment.js',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded rather than exploring an unbounded machine', () => {
    expect(
      verifyJavaScriptSourceFsm(
        {
          name: 'payment',
          source: DOUBLE_CHARGE_JAVASCRIPT,
          file: 'payment.js',
          initial: 'idle',
          invariants: noDoubleCharge,
        },
        2,
      ).kind,
    ).toBe('budget-exceeded');
  });
});
