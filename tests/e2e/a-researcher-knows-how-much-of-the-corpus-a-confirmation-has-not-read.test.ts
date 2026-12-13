// A researcher who wants to know how much of the corpus a confirmation has left to read:
//
// **The story is two commands, and the second one is only meaningful because of the first.**
//
// §273 shipped a refusal - `p 0.0703` on eight movers in forty-six rows - and §273.6 answered it with a larger slice. A
// reader of both sections is entitled to ask the question that decides whether the answer can work: **how many rows of this
// corpus have never been read?** `scripts/aacr-corpus-exhaustion.mjs` answers it (196 of 196, none), and the answer changes
// what the confirmation is: an emission-level instrument whose strength is the emission's novelty, not a row-level one.
//
// **What this case drives is the two entry points a person runs**, end to end, on the artifacts this repository commits:
//
// - `corpus-exhaustion` prints the union sentence, and the sentence has to be the arithmetic's own;
// - `grounded-confirm` prints a verdict, and the verdict has to be the newest dispatch's - with the pooled figure printed
//   beside it and **unable** to change the field that decides whether the product ships.
//
// A test that asserted the device works would fail when the corpus changed its mind, which is the one thing a measurement
// is allowed to do. What is fixed here is what the two commands may say to a reader who runs them.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { HELD_OUT_PATHS, assertGroundedConfirm } from '../../scripts/aacr-grounded-confirm.mjs';
import { corpusExhaustion } from '../../scripts/aacr-corpus-exhaustion.mjs';

import type { ConfirmReading } from '../../scripts/aacr-grounded-confirm.d.mts';

/** The committed reading, which is the file the two commands assert. */
const confirm = (): ConfirmReading =>
  JSON.parse(readFileSync('benchmarks/aacr-grounded-confirm.json', 'utf8')) as ConfirmReading;

describe('a researcher asks how much of the corpus is left, and the answer is a number', () => {
  it('prints the union sentence from the corpus index rather than from a document', () => {
    const printed = execFileSync('node', ['scripts/aacr-corpus-exhaustion.mjs'], {
      encoding: 'utf8',
    });
    const reading = corpusExhaustion();
    expect(printed.trim()).toBe(
      `${String(reading.corpusIndex.rows)} corpus rows, ${String(reading.pool.rows)} in the pool, ${String(
        reading.union.unreadRows,
      )} unread`,
    );
    // **The finding that changes the instrument's name.** Zero unread rows is not a failure of the run; it is the reason
    // every confirmation on this corpus is an emission-level one.
    expect(reading.union.unreadRows).toBe(0);
    expect(reading.consequence.rowLevelHeldOutAvailable).toBe(false);
  });

  it('says how new a held-out emission is, because that is the strength it has', () => {
    const reading = corpusExhaustion();
    for (const dispatch of reading.dispatches) {
      // Every dispatch is inside the pool in rows and outside it in emission. Both halves are printed, so a reader can
      // see which of the two claims the confirmation is making.
      expect(dispatch.newToPool).toBe(0);
      expect(dispatch.emission.identicalPulls).toBe(0);
      expect(dispatch.emission.meanPositionJaccard as number).toBeLessThan(1);
    }
  });

  it('prints one verdict for the newest dispatch and one pooled figure beside it', () => {
    const printed = execFileSync('node', ['scripts/aacr-grounded-confirm.mjs'], {
      encoding: 'utf8',
    });
    const reading = confirm();
    expect(printed).toMatch(/^grounded confirm (holds|refused): run \d+.*; pooled \d+ rows,/u);
    expect(reading.records).toHaveLength(HELD_OUT_PATHS.length);
    expect(reading.runId).toBe(reading.records.at(-1)?.runId);
    // **The asymmetry, seen from the outside**: four conditions over one dispatch, four pooled conditions beside them.
    expect(reading.conditions).toHaveLength(4);
    expect(reading.pooled.conditions).toHaveLength(4);
    for (const condition of reading.conditions) expect(condition.value).toHaveLength(1);
    expect(() => assertGroundedConfirm(reading)).not.toThrow();
  });

  it('keeps §273’s refusal readable after a second dispatch is measured', () => {
    const first = confirm().records[0];
    expect(first?.runId).toBe('48980417269');
    expect(first?.rows).toBe(46);
    expect(first?.perRow.better).toBe(7);
    expect(first?.perRow.worse).toBe(1);
    expect(first?.perRow.p).toBe(0.0703);
  });

  it('refuses a reading in which the pooled figure decided the field', () => {
    // The one doctoring this case exists for: a dispatch that refused, filed as if the pool had confirmed the rule. §275
    // makes the pool a sensitivity, so the field must refuse a reading that fills it from a refusal - and **since §277 the
    // newest dispatch holds**, so the refusal has to be constructed by taking that verdict away rather than by trusting the
    // committed state. The pool is left passing, which is exactly the shape the case is about.
    const doctored = structuredClone(confirm()) as any;
    doctored.conditions[3].passes = false;
    doctored.conditions[3].value = [0.5];
    doctored.holds = false;
    doctored.family.looks[2].verdict = false;
    doctored.family.closedAt = null;
    doctored.confirmedOn = doctored.runId;
    expect(doctored.pooled.holds).toBe(true);
    expect(() => assertGroundedConfirm(doctored)).toThrow(/filed as/u);
    // **And the committed reading did not do that**: the field names the run whose own four sentences passed, so the pool's
    // disagreement could not have filled it either way.
    const reading = confirm();
    expect(reading.confirmedOn).toBe(reading.family.looks.find((look) => look.verdict)?.runId);
  });
});
