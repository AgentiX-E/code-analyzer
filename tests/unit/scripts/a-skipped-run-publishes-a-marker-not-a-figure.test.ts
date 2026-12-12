// @code-analyzer — a run with nothing to measure must leave the published figure alone
//
// **The incident, and it is not hypothetical: it happened while this round was being written.** A harness invocation on
// a checkout with no judge credential wrote a 1.4 KB `skipped` marker over `benchmarks/aacr-bench.json` - a 950 KB
// figure produced by a real run - and the only way back was `git checkout --`. Nothing was wrong with either behaviour
// on its own: a skipped run *should* leave a marker (that is what the always-on upload was for, §58.1), and a figure
// *should* be cleared before a run that might die mid-flight overwrites it with a stale one. **Both rules are correct
// and they were implemented at one path**, which is why honouring one destroyed the other.
//
// **The repair is a name, not a condition.** A marker and a figure are two different claims, so they are two different
// files: `benchmarks/aacr-bench.skipped.json` says *this run measured nothing*, and `benchmarks/aacr-bench.json` says
// *this is the measurement*. A reader that wants the figure cannot pick up the marker by accident, and a checkout that
// holds a figure cannot lose it to a credential that was not there.
//
// **Why these cases read the source.** The harness needs a corpus, a checkout and an LLM, so a behavioural test of it
// is a paid test. What can be checked for free is the structure that decides where the bytes go: one pure function for
// the name, one call site, and the deletion placed after the two guards that decide whether there is anything to
// delete for.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  FIGURE_FILE,
  SKIP_MARKER_FILE,
  figureFileFor,
} from '../../../.github/scripts/lib/figure-target.mjs';

const BENCH = readFileSync(resolve(__dirname, '../../../.github/scripts/aacr-bench.mjs'), 'utf8');
const WORKFLOW = readFileSync(
  resolve(__dirname, '../../../.github/workflows/aacr-bench.yml'),
  'utf8',
);

interface Payload {
  skipped?: { reason: string } | null;
}

describe('the file a run writes', () => {
  it('is the figure when the run measured something', () => {
    expect(figureFileFor({ skipped: null })).toBe(FIGURE_FILE);
    // **Absent is not the same sentence as null, and both mean "a result".** The harness's own result payload carries
    // `skipped: null`; a payload built by a caller that has never heard of the field must not be read as a skip.
    expect(figureFileFor({})).toBe(FIGURE_FILE);
  });

  it('is the marker when the run measured nothing, under a name a figure reader cannot mistake', () => {
    expect(figureFileFor({ skipped: { reason: 'no judge credential configured' } })).toBe(
      SKIP_MARKER_FILE,
    );
    expect(figureFileFor({ skipped: { reason: 'positive_samples.json was not found' } })).toBe(
      SKIP_MARKER_FILE,
    );
    // **The two names are different files, asserted rather than assumed**, because the whole repair is that one path
    // cannot carry two claims.
    expect(SKIP_MARKER_FILE).not.toBe(FIGURE_FILE);
  });

  it('is the same answer every time, because a name that varied would put one run in two files', () => {
    const payload: Payload = { skipped: { reason: 'no judge credential configured' } };
    expect(figureFileFor(payload)).toBe(figureFileFor(payload));
    // **A null payload is a result, not a skip.** The guard exists so a caller that has no payload yet is read the same
    // way as one that has measured nothing rather than crashing a harness at the last step of a paid run.
    expect(figureFileFor(null)).toBe(FIGURE_FILE);
    expect(figureFileFor(undefined)).toBe(FIGURE_FILE);
  });

  it('is written by one call site that asks the function rather than choosing a name', () => {
    // **One decision, in one place.** A second `'aacr-bench.json'` literal inside `write()` would be a second answer to
    // the question this function exists to answer once.
    const body = BENCH.slice(BENCH.indexOf('function write(payload)'));
    const end = body.indexOf('\n}\n');
    expect(end).toBeGreaterThan(0);
    const write = body.slice(0, end);
    expect(write).toContain('figureFileFor(payload)');
    expect(write).not.toContain("'aacr-bench.json'");
  });

  it('is deleted only for a run that is going to measure, and after both guards that make that true', () => {
    /**
     * **The position is the repair.** `rmSync` used to sit before the corpus and credential guards, so a skipped run
     * deleted the figure and then wrote a marker where it had been. Moving it after both guards means the deletion only
     * happens on the path that will write a figure - and still before the first network request, which is the property
     * the original position was chosen for.
     */
    const dryRunReturn = BENCH.indexOf('await dryRun();');
    // **The corpus guard is a resolver call inside a `try`** since R-243 (§262.5): the answer key is named rather than
    // walked into, so the skip is written from the `catch` and its own console line is the position that has to precede
    // the credential guard.
    const datasetGuard = BENCH.indexOf(
      'AACR-BENCH skipped: the named corpus version is not in the clone',
    );
    const credentialGuard = BENCH.indexOf('if (!KEY) {');
    const clear = BENCH.indexOf("rmSync(resolve(process.cwd(), 'benchmarks', FIGURE_FILE)");
    const firstRequest = BENCH.indexOf('await fetchPullPaths(');
    expect(dryRunReturn).toBeGreaterThan(0);
    expect(datasetGuard).toBeGreaterThan(dryRunReturn);
    expect(credentialGuard).toBeGreaterThan(datasetGuard);
    expect(clear).toBeGreaterThan(credentialGuard);
    expect(firstRequest).toBeGreaterThan(clear);
  });

  it('is carried off the runner, because a marker nobody can download is a run nobody can audit', () => {
    const upload = WORKFLOW.slice(WORKFLOW.indexOf('- name: Upload the figure'));
    expect(upload.slice(0, upload.indexOf('retention-days'))).toContain(
      'benchmarks/aacr-bench.skipped.json',
    );
  });
});
