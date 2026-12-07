// @code-analyzer/intelligence — R-200: a state machine extracted from real source is only spoken
// when a replay oracle grounds every hop of its counterexample.
//
// **RED first.** These cases are written before `fsm-extract.ts` exists. Two promises are tested:
//  1. `extractFsm` reads a real TypeScript switch-on-state reducer into R-198's `FsmIr` plus a
//     per-transition source anchor, with invariants declared by the caller (never guessed).
//  2. `replayCounterexample` re-reads source bytes and refuses a hop that is no longer literally
//     present — it does NOT trust the IR it is checking. That is the false-positive oracle §204
//     said must exist before any extraction is safe to ship.
//  3. `verifySourceFsm` wires extract → crossCheck → replay into one public verdict.

import { describe, expect, it } from 'vitest';

import {
  type FsmInvariant,
  type SourceFsmVerdict,
  extractFsm,
  replayCounterexample,
  verifySourceFsm,
} from '../../formal/fsm-extract.js';

/** A real, hand-enumerable switch-on-state payment reducer: 'done' can be charged twice. */
const DOUBLE_CHARGE_TS = `export type PayState = 'idle' | 'paying' | 'done';
export class Payment {
  state: PayState = 'idle';
  transition(event: 'pay' | 'ok' | 'callbackAgain'): void {
    switch (this.state) {
      case 'idle': this.state = 'paying'; break;
      case 'paying': this.state = 'done'; break;
      case 'done': this.state = 'paying'; break;
    }
  }
}`;

/** A clean reducer: 'done' is terminal; nothing leads back to a forbidden state. */
const CLEAN_TS = `export type S = 'idle' | 'paying' | 'done';
export class Flow {
  state: S = 'idle';
  step(e: string): void {
    switch (this.state) {
      case 'idle': this.state = 'paying'; break;
      case 'paying': this.state = 'done'; break;
      case 'done': this.state = 'done'; break;
    }
  }
}`;

const noDoubleCharge: FsmInvariant[] = [{ id: 'NoDoubleCharge', forbidden: ['done'] }];

describe('extractFsm — the case prefix is a slice, not a capture that competes with whitespace', () => {
  it('rejects a case line that never closes without going quadratic in the line length', () => {
    // **The defect this case pins, and it was reported rather than imagined**: `CASE_LINE` ended `\\s*:\\s*(.*)$`, whose
    // trailing whitespace run and body capture consumed the same characters, so a half-written `case 'a'` followed by
    // fifty thousand spaces made the engine try every split - CodeQL alert 1724, `js/polynomial-redos`, on a line the
    // source controls. **A slice cannot backtrack**, and the bound is 1 500 ms against an instantaneous parse: a
    // reintroduced trailing capture takes seconds and fails here instead of timing out a CI job ten minutes later.
    const pathological = `  case 'a'${' '.repeat(50_000)}`;
    const started = performance.now();
    const extracted = extractFsm({
      name: 'truncated',
      source: pathological,
      file: 'Truncated.ts',
      initial: 'a',
      invariants: [],
    });
    const elapsed = performance.now() - started;
    // Nothing was extracted, because the line has no colon: the honest answer, not a guess.
    expect(extracted.ir.transitions).toEqual([]);
    expect(extracted.anchors).toEqual([]);
    expect(elapsed).toBeLessThan(1_500);
  });

  it('keeps the body readable after the slice, so the pattern change is not a behaviour change', () => {
    // The body used to be group 2 of the line pattern and is now what follows the matched prefix. **The assignment is
    // still found at the start of the body and after a `break;`**, which is the shape the extraction has always read.
    const extracted = extractFsm({
      name: 'spaced',
      source: ["      case 'a':    this.state = 'b'; break;", "      case 'b': state = 'c';"].join(
        '\n',
      ),
      file: 'Spaced.ts',
      initial: 'a',
      invariants: [],
    });
    expect(extracted.ir.transitions.map((hop) => `${hop.from}->${hop.to}`)).toEqual([
      'a->b',
      'b->c',
    ]);
  });
});

describe('extractFsm — a real switch reducer becomes an FsmIr with source anchors', () => {
  it('extracts states and transitions from a real TypeScript reducer', () => {
    const extracted = extractFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_TS,
      file: 'Payment.ts',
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

  it('anchors every transition to the exact source line and text', () => {
    const extracted = extractFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_TS,
      file: 'Payment.ts',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(extracted.anchors).toHaveLength(3);
    for (const anchor of extracted.anchors) {
      expect(anchor.file).toBe('Payment.ts');
      expect(DOUBLE_CHARGE_TS.split('\n')[anchor.line - 1]).toContain(anchor.text);
      expect(anchor.text).toContain(`case '${anchor.from}'`);
      expect(anchor.text).toContain(`= '${anchor.to}'`);
    }
  });

  it('declares no invariants when the caller declares none', () => {
    const extracted = extractFsm({
      name: 'flow',
      source: CLEAN_TS,
      file: 'Flow.ts',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.invariants).toEqual([]);
  });

  it('is deterministic: the same source yields byte-identical output', () => {
    const options = {
      name: 'payment',
      source: DOUBLE_CHARGE_TS,
      file: 'Payment.ts',
      initial: 'idle',
      invariants: noDoubleCharge,
    };
    expect(JSON.stringify(extractFsm(options))).toBe(JSON.stringify(extractFsm(options)));
  });

  it('skips a case whose body has no state assignment (a guard-only case)', () => {
    // 'case idle' only logs; it must not invent a transition. Only paying->done remains.
    const source = `type S = 'idle' | 'done';
class F { state: S = 'idle'; step(): void { switch (this.state) {
  case 'idle': console.log('noop'); break;
  case 'done': this.state = 'idle'; break;
} } }`;
    const extracted = extractFsm({
      name: 'guarded',
      source,
      file: 'Guarded.ts',
      initial: 'idle',
      invariants: [],
    });
    expect(extracted.ir.transitions).toEqual([{ from: 'done', to: 'idle', label: 'done->idle' }]);
    expect(extracted.anchors).toHaveLength(1);
  });
});

describe('replayCounterexample — the false-positive oracle re-reads source bytes', () => {
  const extracted = extractFsm({
    name: 'payment',
    source: DOUBLE_CHARGE_TS,
    file: 'Payment.ts',
    initial: 'idle',
    invariants: noDoubleCharge,
  });

  it('grounds a counterexample whose every hop is still literally in the source', () => {
    const replay = replayCounterexample(
      ['idle', 'paying', 'done', 'paying'],
      extracted,
      DOUBLE_CHARGE_TS,
    );
    expect(replay.kind).toBe('grounded');
    if (replay.kind !== 'grounded') return;
    expect(replay.hops).toHaveLength(3);
    expect(replay.hops.map((hop) => `${hop.from}->${hop.to}`)).toEqual([
      'idle->paying',
      'paying->done',
      'done->paying',
    ]);
  });

  it('refuses a hop whose source line was edited after extraction', () => {
    // The IR still says done->paying, but the source no longer contains that assignment.
    const editedSource = DOUBLE_CHARGE_TS.replace(
      "case 'done': this.state = 'paying'; break;",
      "case 'done': this.state = 'done'; break;",
    );
    const replay = replayCounterexample(
      ['idle', 'paying', 'done', 'paying'],
      extracted,
      editedSource,
    );
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'done', to: 'paying' });
    expect(replay.reason).toContain('no longer');
  });

  it('refuses a hop that was never in the extracted machine', () => {
    const replay = replayCounterexample(['idle', 'done'], extracted, DOUBLE_CHARGE_TS);
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.brokenHop).toEqual({ from: 'idle', to: 'done' });
  });

  it('refuses a hop whose anchor line no longer exists (source truncated)', () => {
    // The source shrank below the anchor's line number — a real time-of-use failure.
    const truncated = "case 'idle': this.state = 'paying'; break;";
    const replay = replayCounterexample(['idle', 'paying'], extracted, truncated);
    expect(replay.kind).toBe('model-false-positive');
    if (replay.kind !== 'model-false-positive') return;
    expect(replay.reason).toContain('no longer');
  });

  it('grounds an empty path vacuously (no hazard to replay)', () => {
    expect(replayCounterexample(['idle'], extracted, DOUBLE_CHARGE_TS).kind).toBe('grounded');
  });
});

describe('verifySourceFsm — one public verdict over extract → crossCheck → replay', () => {
  it('reports a confirmed-finding with grounded hops for the double-charge defect', () => {
    const verdict = verifySourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_TS,
      file: 'Payment.ts',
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

  it('reports holds when the machine never reaches the forbidden state', () => {
    const verdict: SourceFsmVerdict = verifySourceFsm({
      name: 'flow',
      source: CLEAN_TS,
      file: 'Flow.ts',
      initial: 'idle',
      invariants: [{ id: 'NoRefund', forbidden: ['refunded'] }],
    });
    expect(verdict.kind).toBe('holds');
  });

  it('refuses to speak when the source drifted after the machine was signed', () => {
    // The signed counterexample is idle->paying->done. At verification time the paying->done hop
    // on THAT path is edited away, so replay must downgrade rather than post a stale finding.
    const driftedSource = DOUBLE_CHARGE_TS.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'paying'; break;",
    );
    const verdict = verifySourceFsm({
      name: 'payment',
      source: DOUBLE_CHARGE_TS,
      replaySource: driftedSource,
      file: 'Payment.ts',
      initial: 'idle',
      invariants: noDoubleCharge,
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded rather than exploring an unbounded machine', () => {
    expect(
      verifySourceFsm(
        {
          name: 'payment',
          source: DOUBLE_CHARGE_TS,
          file: 'Payment.ts',
          initial: 'idle',
          invariants: noDoubleCharge,
        },
        2,
      ).kind,
    ).toBe('budget-exceeded');
  });
});
