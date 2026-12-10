// @code-analyzer/scripts — two arms in flight is twice the rate against a per-key ceiling
//
// **Run 48614372339 is the case.** The confirmation of the fold over AACR rows 50-100 dispatched two arms in one run, which
// is what makes the pair a pair: same corpus slice, same judge, same budget, one dispatch. Both arms then reviewed fifty
// pull requests *at the same time* against **one provider key**, and the run ended with
//
//     the model did not answer 2076 of 3260 lane calls (63.68 %), above the 2 % ceiling
//     (first error: Rate limit exceeded for provider "DeepSeek")
//
// after two hours and twenty-five minutes of retries and backoff. Nothing was published, nothing was promoted, and the
// spend was the same as a run that worked — **a rate-limited call is not billed**, which is exactly why the fix is not a
// budget question. The two arms were competing for the ceiling rather than sharing it.
//
// **So the matrix runs one arm at a time.** `max-parallel: 1` costs wall clock and nothing else: the spend is unchanged,
// the pairing is unchanged (both arms are still one dispatch over one slice), and a figure that takes twice as long is
// worth more than two figures that never arrive. **A single-arm dispatch has one matrix row and is unaffected**, which is
// why the setting is on the job rather than on the plan.
//
// **What this is not.** It is not a claim that parallel arms are wrong — every paired experiment in this repository before
// this one ran them in parallel and most of them arrived. It is a claim that the ceiling is a property of the key and the
// hour, and that a dispatch whose two halves each need 3 260 lane calls cannot ask for both in the same minute.

import { describe, expect, it } from 'vitest';

import { readFileSync } from 'node:fs';

const workflow = readFileSync(
  new URL('../../../.github/workflows/aacr-bench.yml', import.meta.url),
  'utf8',
);

describe('the two arms of a pair share a ceiling rather than racing for it', () => {
  it('runs the matrix one arm at a time', () => {
    // **Read as text rather than as YAML**, the way every other workflow guard in this suite reads it: the file is the
    // contract, and a guard that needed a parser would be a guard that skipped the file when the parser changed.
    const strategy = workflow.slice(workflow.indexOf('strategy:'));
    const setting = strategy.indexOf('max-parallel: 1');
    const matrix = strategy.indexOf('matrix:');

    expect(setting).toBeGreaterThan(-1);
    // **Inside the strategy block**, not in a parallel job's copy of it: the point is this job's two arms.
    expect(setting).toBeLessThan(matrix);
    // **And fail-fast stays off**, because a failing arm is information about the other one: a cancelled second arm is a
    // comparison with one side.
    expect(strategy.slice(0, setting)).toContain('fail-fast: false');
  });

  it('says what the ceiling cost, at the setting rather than in a document', () => {
    // **The comment is the argument**, and it is where the next person will look: a bare `max-parallel: 1` reads as a
    // preference, and preferences get reverted.
    const at = workflow.indexOf('max-parallel: 1');
    expect(at).toBeGreaterThan(-1);
    const above = workflow.slice(Math.max(0, at - 900), at);
    expect(above).toContain('per-key');
    expect(above).toContain('2 076');
    expect(above).toContain('rate-limited call is not billed');
  });
});
