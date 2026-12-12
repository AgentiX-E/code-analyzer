import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **A run that did not finish must not publish a number, and the number it published on R-30 was three weeks old.**
 *
 * `benchmarks/aacr-bench.json` is a tracked file: it is the figure this repository publishes, so it exists in every
 * checkout. The upload step was `always()` - deliberately, because a *skipped* run (no corpus, no credential) still has
 * a marker to publish and exits zero. **The consequence was not intended**: a run that died during the review step also
 * uploaded whatever was at that path, and on R-30 that was the figure from 2026-11-10 - `F1 0.2026`, produced by a
 * different device - published as
 * `aacr-bench-advisory-off-off-off-on-on-off`, which is the merge arm's name.
 *
 * **Nothing downstream could tell.** The name matched the matrix, the schema matched the reader, the numbers added up,
 * and the run's own status was `cancelled` only in the API - not in the artifact. The two guards below are the two
 * halves of the repair, and each is asserted here because **neither can be observed from a figure**: a stale artifact and
 * a fresh one are the same file.
 */
const BENCH = readFileSync(resolve(__dirname, '../../../.github/scripts/aacr-bench.mjs'), 'utf8');
const WORKFLOW = readFileSync(
  resolve(__dirname, '../../../.github/workflows/aacr-bench.yml'),
  'utf8',
);

describe('the figure a run publishes', () => {
  it('is cleared before the first request, because the path is a tracked file', () => {
    // **`force: true`, because absent is the normal case** - the file only exists in a checkout, and a run whose first
    // act is a crash on a missing file would fail for the wrong reason.
    expect(BENCH).toContain(
      "rmSync(resolve(process.cwd(), 'benchmarks', FIGURE_FILE), { force: true });",
    );
    // **And it happens after the dry run**, which is a local arithmetic check that must not delete a published figure,
    // **and after the two guards that decide whether this run will measure anything** (§231 - before the repair, a run
    // with no credential deleted the figure and then wrote a marker in its place), and before the first request, which
    // is the thing the position is for.
    const dryRunReturn = BENCH.indexOf('await dryRun();');
    const datasetGuard = BENCH.indexOf('if (!positive) {');
    const credentialGuard = BENCH.indexOf('if (!KEY) {');
    const clear = BENCH.indexOf("rmSync(resolve(process.cwd(), 'benchmarks', FIGURE_FILE)");
    const firstCorpusRead = BENCH.indexOf('await fetchPullPaths(');
    expect(dryRunReturn).toBeGreaterThan(0);
    expect(clear).toBeGreaterThan(dryRunReturn);
    expect(clear).toBeGreaterThan(datasetGuard);
    expect(clear).toBeGreaterThan(credentialGuard);
    expect(firstCorpusRead).toBeGreaterThan(clear);
  });

  it('carries the run that wrote it, and the moment it finished, which only a run that finished can carry', () => {
    // The base object names the run, so every artifact - result, skip, shutout - inherits it.
    expect(BENCH).toContain("runId: process.env['GITHUB_RUN_ID'] ?? null");
    expect(BENCH).toContain("sha: process.env['GITHUB_SHA'] ?? null");
    // **`finishedAt` is stamped at the single point of writing**, so a path out of this script cannot forget it - and a
    // file that lacks it is a file this script did not finish, which is the whole test.
    expect(BENCH).toContain(
      'provenance: { ...(payload.provenance ?? {}), finishedAt: new Date().toISOString() }',
    );
  });

  it('is uploaded only by a job that succeeded', () => {
    // The step, its condition and its position, read from the workflow rather than from a comment: `always()` on the
    // figure upload is the line that published a cancelled run's predecessor.
    const upload = WORKFLOW.slice(WORKFLOW.indexOf('- name: Upload the figure'));
    const head = upload.slice(0, upload.indexOf('uses:'));
    // **`always()` is back, and the reason it left is the reason it returns.** Without it, a step whose `if` names no
    // status function is implicitly `success() && …` - so a *derived* table that failed **after** the figure was sound
    // suppressed the upload. That is not hypothetical: run 45411086146 reviewed fifty pull requests, passed both proofs,
    // scored the competitor, failed `martian_profile`, and published nothing (§154.4).
    //
    // **What keeps a cancelled run out is the replay proof, not the absence of `always()`.** It sits on a step that can
    // only have run after the review wrote a file, so a run that died mid-review fails the condition - and the assertion
    // below is on that proof, because `always()` alone would publish a stale tracked file, which is the defect this case
    // was written for.
    expect(head).toContain('always()');
    expect(head).toContain("steps.replay.outcome == 'success'");
    expect(head).not.toMatch(/if:\s*always\(\)\s*$/m);
    for (const proof of ['replay', 'audit']) {
      const step = WORKFLOW.slice(WORKFLOW.indexOf(`id: ${proof}`));
      expect(step.slice(0, step.indexOf('- name:', 10)), `${proof} runs no command`).toContain(
        'run:',
      );
    }
  });

  it('is not withheld by the audit that judges it, because a verdict cannot destroy its evidence', () => {
    /**
     * **Run 45449046424 is the case, and it is the second time this exact repair was needed.** The review succeeded, the
     * replay proof passed, the competitor was scored on the same forty-nine pull requests - and the detail-layer audit
     * found one real inconsistency (`50 accounted for of 49 scored`) and went red. The upload's condition named
     * `steps.audit.outcome == 'success'`, so the artifact of a two-hour, ¥8 reading was never published: **the only
     * surviving account of it is the log**, which cannot be re-read into the derived tables the next iteration needs.
     *
     * **A gate decides whether a claim may be believed, not whether the evidence may be read.** The statement is
     * positional as well as conditional: the figure lands first, the verdict is pronounced on it afterwards. Both halves
     * are asserted, because either one alone reintroduces the withholding.
     */
    const upload = WORKFLOW.indexOf('- name: Upload the figure');
    const audit = WORKFLOW.indexOf('id: audit');
    expect(upload).toBeGreaterThan(0);
    expect(audit).toBeGreaterThan(0);
    // **Position**: the evidence is published before the verdict on it is computed.
    expect(upload).toBeLessThan(audit);
    // **Condition**: the verdict is not a precondition of the publication.
    const head = WORKFLOW.slice(upload, WORKFLOW.indexOf('uses:', upload));
    expect(head).not.toContain('steps.audit.outcome');
    // **And the verdict still runs when something above it failed**, or a red derived table would silence the audit
    // rather than let it report - which is the same defect one level down.
    const auditStep = WORKFLOW.slice(audit);
    expect(auditStep.slice(0, auditStep.indexOf('run:'))).toContain('always()');
  });

  it('still publishes the marker a skipped run writes, because that is what the old condition was for', () => {
    // **The repair removes the case it was not meant to cover.** A run with no corpus or no credential returns zero and
    // writes a `skipped` artifact, so `success()` keeps it; only a run that died mid-flight loses its upload.
    expect(BENCH).toContain("skipped: { reason: 'no judge credential configured' }");
    /**
     * **The missing-corpus skip now carries the resolver's message rather than a hand-written line** (R-243, §262.4):
     * the harness used to pick the answer key by walking the clone, and the skip said only that the file was not found.
     * It now names **which version** it wanted, because `alibaba/aacr-bench` ships three of them - so the assertion is
     * on the shape of the skip and on the version being named, not on a string that no longer exists.
     */
    expect(BENCH).toMatch(
      /skipped: \{\s*reason: String\(error instanceof Error \? error\.message : error\)/,
    );
    expect(BENCH).toContain("process.env['AACR_CORPUS_VERSION']");
  });
});
