// A researcher who wants to know what the third confirmation had to clear:
//
// **Two refusals make the third look a different test from the first.** §273 refused at `p 0.0703` and §274 at `p 0.1250`,
// both judged at `0.05`, and a third dispatch read at `0.05` would be the third draw from one urn - a device that does
// nothing clears one of three looks at `0.05` with probability `0.1426`. So the ceiling is a share of a budget now, and the
// share is the number of looks. **A reader who runs the command is owed that number without opening the source**, which is
// what this case drives:
//
// - `grounded-confirm` prints a verdict and the family it was paid from;
// - the printed ceiling is the budget divided by the looks, and the assertion recomputes it rather than trusting it;
// - the reading can never be extended after it answered, so the number a reader sees is the number it was judged at.
//
// The committed artifact is the subject, as in the sibling case: what is fixed here is what the command may say, not what
// the measurement may find.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  HELD_OUT_PATHS,
  assertGroundedConfirm,
  groundedConfirm,
} from '../../scripts/aacr-grounded-confirm.mjs';

import type { ConfirmReading } from '../../scripts/aacr-grounded-confirm.d.mts';

const confirm = (): ConfirmReading =>
  JSON.parse(readFileSync('benchmarks/aacr-grounded-confirm.json', 'utf8')) as ConfirmReading;

describe('a researcher asks what the third look had to clear, and the command answers', () => {
  it('prints the family the verdict was paid from, beside the verdict', () => {
    const printed = execFileSync('node', ['scripts/aacr-grounded-confirm.mjs'], {
      encoding: 'utf8',
    }).trim();
    const reading = confirm();
    // **The sentence is the assertion's own**, so a reader who runs the command sees exactly what the gate checks.
    expect(printed).toBe(assertGroundedConfirm(reading));
    // And the ceiling is in the sentence, because a verdict without the ceiling it cleared is a sentence a reader cannot
    // check: `family 3 looks at 0.01667`.
    expect(printed).toContain(
      `family ${String(reading.family.draws)} look${reading.family.draws === 1 ? '' : 's'} at ${reading.family.alpha.toFixed(5)}`,
    );
  });

  it('derives the ceiling from the artifact rather than from a round’s promise', () => {
    const reading = confirm();
    // **The arithmetic a reader can do on the file they are reading.** Three looks spend `0.05/3`; two spend `0.05/2`.
    expect(reading.family.familyWise).toBe(0.05);
    expect(reading.family.alpha).toBeCloseTo(0.05 / reading.records.length, 12);
    expect(reading.family.draws).toBe(HELD_OUT_PATHS.length);
    expect(reading.family.looks.map((look) => look.runId)).toEqual(
      reading.records.map((record) => record.runId),
    );
  });

  it('judges the verdict at the divided ceiling and not at the rule’s', () => {
    const reading = confirm();
    const sign = reading.conditions.find(
      (condition) => condition.name === 'the rows it moves are not the coin it is compared to',
    );
    // **The one comparison that decides `confirmedOn`**, recomputed here from the printed numbers.
    expect(sign?.passes).toBe(reading.record.perRow.p <= reading.family.alpha);
    expect(reading.holds).toBe(reading.conditions.every((condition) => condition.passes));
    expect(reading.confirmedOn).toBe(reading.holds ? reading.runId : null);
  });

  it('cannot be extended after it answered, so the ceiling a reader sees is the one it was judged at', () => {
    const reading = confirm();
    // **Closed on its last look or open on none of them.** There is no third state, and the construction refuses one: a
    // family that answered and then grew would publish a ceiling it was not judged by.
    if (reading.family.closedAt !== null)
      expect(reading.family.closedAt).toBe(reading.family.draws);
    else expect(reading.family.looks.every((look) => look.verdict === false)).toBe(true);
  });

  it('is a function of its artifacts, so `--check` on the committed bytes is a comparison', () => {
    // **The command a person can run to prove the file is not hand-written**, and the same command the CI gate runs.
    expect(() =>
      execFileSync(
        'node',
        ['scripts/aacr-grounded-confirm.mjs', '--check', 'benchmarks/aacr-grounded-confirm.json'],
        { encoding: 'utf8' },
      ),
    ).not.toThrow();
    // And re-deriving from the artifacts reproduces it entry for entry.
    const derived = groundedConfirm({
      records: HELD_OUT_PATHS.map((path) => JSON.parse(readFileSync(path, 'utf8'))),
    });
    expect(JSON.parse(readFileSync('benchmarks/aacr-grounded-confirm.json', 'utf8'))).toEqual(
      JSON.parse(JSON.stringify(derived)),
    );
  });
});
