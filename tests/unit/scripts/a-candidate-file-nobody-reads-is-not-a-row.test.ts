// **A candidate file nobody reads is not a row.**
//
// The Martian head-to-head of 2026-12-12 ran fifty pull requests through the competitor and six through our engine, then
// scored our arm at `precision 0`, `tp 0`, `fn 20` - because **our candidates were written to
// `results/openai_gpt-4o-mini/candidates.json` and the judge read `results/deepseek-chat/candidates.json`**. Two env
// vars, one step:
//
// | variable       | what it decides                                      | what the step set |
// | -------------- | ---------------------------------------------------- | ----------------- |
// | `MARTIAN_MODEL`| which `results/{model}/` the candidates are filed in  | nothing - the script defaulted to `openai/gpt-4o-mini` |
// | `MAX_PRS`      | how many of the fifty pull requests our arm reviews   | nothing - the script defaulted to `6` |
//
// **The result was a green job and a row of zeros**, which is the most expensive kind of defect this repository can ship:
// it reads as a weak reviewer rather than as a wiring mistake. So both are now stated where they cannot be forgotten -
// `MARTIAN_MODEL` once at the job level, `MAX_PRS` on the step that reads it - and the script refuses to run without the
// model, because a run that cannot say which model is judging it cannot file its own evidence.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const HARNESS = '.github/scripts/run-martian-harness.mjs';
const WORKFLOW = '.github/workflows/martian-harness.yml';

describe('a candidate file nobody reads is not a row', () => {
  it('refuses to review without the model the judge reads, before spending anything', () => {
    // **A real child process**, because the guard is at import time and the point is that nothing is bought: the error is
    // raised before the first model call, which is the only place a wiring mistake is still free.
    let failure: { status: number | null; stderr: string } | null = null;
    try {
      execFileSync('node', [HARNESS], {
        encoding: 'utf8',
        env: { ...process.env, MARTIAN_DIR: '/tmp/martian-does-not-exist', MARTIAN_MODEL: '' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      const thrown = error as { status: number | null; stderr: string };
      failure = { status: thrown.status, stderr: String(thrown.stderr) };
    }
    expect(failure).not.toBeNull();
    expect(failure!.status).not.toBe(0);
    expect(failure!.stderr).toContain(
      'MARTIAN_MODEL is not set, so these candidates would be filed under a model no judge reads',
    );
  });

  it('has no model default left to fall back to', () => {
    // **The line that caused it**, asserted gone: a default is how the defect survived fifty rows of review.
    expect(readFileSync(HARNESS, 'utf8')).not.toContain("?? 'openai/gpt-4o-mini'");
  });

  it('states the model once for the whole job, so no step can forget it', () => {
    const workflow = readFileSync(WORKFLOW, 'utf8');
    // Job-level, in the `env:` block that sits between `timeout-minutes` and `steps:`.
    expect(workflow).toMatch(
      /timeout-minutes: \d+\n[\s\S]{0,900}?\n {4}env:\n {6}MARTIAN_MODEL: deepseek-chat\n\n {4}steps:/u,
    );
  });

  it('gives our arm the slice the dispatch asked for', () => {
    const workflow = readFileSync(WORKFLOW, 'utf8');
    const step = workflow.slice(workflow.indexOf('- name: Score the 50 PRs with our engine'));
    const body = step.slice(0, step.indexOf('- name: Prove the competitor arm'));
    // **The default here is the dispatch's, not the script's**: `max_pull_requests: 50` has to buy fifty rows of ours, or
    // the comparison is fifty of theirs against six of ours and the artifact says `prsScored 6` underneath a fifty-row
    // ranking.
    expect(body).toContain("MAX_PRS: ${{ inputs.max_pull_requests || '50' }}");
  });
});
