// A rule chosen on three records, judged on a fourth that contains none of them:
//
// **§271 shipped the scoped step as `measured` with `confirmedOn: null`**, and that field is the whole of what was owed. A
// threshold chosen between two measured groups and confirmed on the same rows is a threshold fitted to them, so the
// confirmation had to be bought: fifty pull requests at the shipped budget, the same judge, the same corpus.
//
// **What this file is for.** The verdict itself is whatever the dispatch said - this file does not assert that the device
// works, because a test that did would be a test that fails when the corpus changes its mind. What it asserts is the **state
// machine** around the verdict: the four sentences are §271's own, `confirmedOn` is a run id exactly when they all held, and
// a reading that carries a run id without the conjunction is refused rather than published.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  HELD_OUT_PATH,
  HELD_OUT_PATHS,
  assertGroundedConfirm,
  groundedConfirm,
} from '../../../scripts/aacr-grounded-confirm.mjs';

import type { ConfirmReading } from '../../../scripts/aacr-grounded-confirm.d.mts';

const ARTIFACT = 'benchmarks/aacr-grounded-confirm.json';
const committed = (): ConfirmReading =>
  JSON.parse(readFileSync(ARTIFACT, 'utf8')) as ConfirmReading;

/** Every held-out dispatch, oldest first, read the way the script reads them. */
const dispatches = (): unknown[] =>
  HELD_OUT_PATHS.map((path) => JSON.parse(readFileSync(path, 'utf8')));

/** The reading rebuilt from the held-out artifacts, so "the artifact is the function" is a comparison and not a claim. */
function derived(): ConfirmReading {
  return groundedConfirm({ records: dispatches() });
}

describe('the held-out dispatch, judged by the sentences that were written before it ran', () => {
  it('states §271’s four conditions, in that order and under those names', () => {
    // **The rule is not re-written for the confirmation.** A second set of conditions written after the result was known
    // would be the same defect as a threshold fitted to its own discovery set, one round later.
    expect(committed().conditions.map((condition) => condition.name)).toEqual([
      'every record gains precision',
      'no record loses more F1 than the floor',
      'no removed comment is in an exempt lane',
      'the rows it moves are not the coin it is compared to',
    ]);
    // Retention is deliberately absent: it measures whether the scoped step *repaired* the unscoped one, which is §271's
    // question and not the shipping question.
    expect(committed().conditions.some((condition) => /retention|half/u.test(condition.name))).toBe(
      false,
    );
  });

  it('carries the run id exactly when every condition held', () => {
    // **The state machine, in one assertion.** A `confirmedOn` that is a run id beside a failing condition would let a
    // refused device be filed as a shipped one, and a `null` beside four passes would leave the field meaning nothing.
    const reading = committed();
    const held = reading.conditions.every((condition) => condition.passes);
    expect(reading.holds).toBe(held);
    expect(reading.confirmedOn).toBe(held ? reading.runId : null);
    // **The verdict is the newest dispatch's**, and the newest dispatch is the one the list ends with - not the one a
    // document remembers. A reading that named the older run would file §273's refusal against R-253's result.
    expect(reading.runId).toBe(
      String((JSON.parse(readFileSync(HELD_OUT_PATH, 'utf8')) as any).provenance.runId),
    );
    expect(reading.records.map((one) => one.runId).at(-1)).toBe(reading.runId);
    // **The verdict is reported, not asserted**: a corpus that changes its mind about the device is a finding, not a test.
    expect(typeof reading.holds).toBe('boolean');
    expect(reading.because).toEqual(
      reading.conditions
        .filter((condition) => !condition.passes)
        .map((condition) => condition.name),
    );
  });

  it('keeps the arms structurally honest, because a confirmation is also a number', () => {
    // The three identities every reading in this campaign shares: the scoped arm keeps at least what the unscoped one
    // keeps, the difference is the exemption, and every F1 is derived from the counts printed beside it.
    const record = committed().record;
    expect(record.scoped.point.emitted).toBeGreaterThanOrEqual(record.unscoped.point.emitted);
    expect(record.scoped.point.emitted - record.unscoped.point.emitted).toBe(
      record.exemptKept.comments,
    );
    for (const arm of [record.scoped, record.unscoped]) {
      const expected =
        (2 * arm.point.truePositives) / Math.max(arm.point.emitted + record.goldens, 1);
      expect(Math.abs(arm.point.f1 - expected)).toBeLessThan(0.000_05);
    }
    expect(record.perRow.better + record.perRow.worse + record.perRow.unchanged).toBe(record.rows);
  });

  it('is a function of the held-out artifact rather than a reading of its own output', () => {
    expect(derived()).toEqual(committed());
  });
});

describe('a confirmation that is not the conjunction is refused', () => {
  const tampered = (mutate: (reading: ConfirmReading) => void): ConfirmReading => {
    const copy = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as ConfirmReading;
    mutate(copy);
    return copy;
  };

  it('refuses a run id beside a verdict that did not hold', () => {
    const reading = tampered((copy) => {
      Object.assign(copy, { holds: !copy.holds });
    });
    expect(() => assertGroundedConfirm(reading)).toThrow(
      /not the conjunction of its own conditions/u,
    );
  });

  it('refuses a `confirmedOn` that is not the run that produced the reading', () => {
    const reading = tampered((copy) => {
      Object.assign(copy, { confirmedOn: '48980417270' });
    });
    expect(() => assertGroundedConfirm(reading)).toThrow(/filed as/u);
  });

  it('refuses a reading with fewer than four conditions, or one that states no run', () => {
    const short = tampered((copy) => {
      Object.assign(copy, { conditions: copy.conditions.slice(0, 3) });
    });
    expect(() => assertGroundedConfirm(short)).toThrow(/four conditions/u);
    const anonymous = tampered((copy) => {
      Object.assign(copy, { runId: '' });
    });
    expect(() => assertGroundedConfirm(anonymous)).toThrow(/without a run id/u);
  });

  it('refuses an arm whose counts deny its own figure, and a removal of an exempt category', () => {
    // **The newest dispatch is the one that is checked**, and `record` is its copy - so a doctored figure has to be
    // doctored in both places to survive the copy check and reach the identity below.
    const figure = tampered((copy) => {
      Object.assign(copy.record.scoped.point, { f1: 0.9 });
      Object.assign((copy.records as any).at(-1).scoped.point, { f1: 0.9 });
    });
    expect(() => assertGroundedConfirm(figure)).toThrow(/F1 its own counts deny/u);
    // **The rule's own premise, and the sentence it is refused by.** The exemption promises that no `architecture` comment is
    // removed; a record whose `removed.byCategory` names one contradicts the rule it was judged by, and the assertion says so
    // **before** it derives anything from the record - because that doctoring also denies the newest look's verdict, and a
    // reader sent to the conjunction would go looking for an arithmetic error instead of a broken promise.
    const exempt = tampered((copy) => {
      Object.assign(copy.record.removed, {
        byCategory: [{ name: 'architecture', count: 1 }],
      });
      Object.assign((copy.records as any).at(-1).removed, {
        byCategory: [{ name: 'architecture', count: 1 }],
      });
    });
    expect(() => assertGroundedConfirm(exempt)).toThrow(/comments it exempted/u);
  });
});

describe('the command line, which is how the workflow reads it', () => {
  const script = 'scripts/aacr-grounded-confirm.mjs';

  it('writes the committed bytes and reads them back', () => {
    const directory = mkdtempSync(join(tmpdir(), 'confirm-'));
    const out = join(directory, 'reading.json');
    execFileSync('node', [script, '--out', out]);
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(ARTIFACT, 'utf8'));
    expect(execFileSync('node', [script, '--check', out], { encoding: 'utf8' })).toMatch(
      /grounded confirm/u,
    );
  });

  it('refuses a tampered copy of its own artifact', () => {
    const directory = mkdtempSync(join(tmpdir(), 'confirm-'));
    const copy = join(directory, 'reading.json');
    const reading = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as ConfirmReading;
    writeFileSync(copy, `${JSON.stringify({ ...reading, holds: !reading.holds }, null, 2)}\n`);
    expect(() => execFileSync('node', [script, '--check', copy], { stdio: 'pipe' })).toThrow(
      /not this run's/u,
    );
    expect(() => execFileSync('node', [script, '--assert', copy], { stdio: 'pipe' })).toThrow();
  });
});
