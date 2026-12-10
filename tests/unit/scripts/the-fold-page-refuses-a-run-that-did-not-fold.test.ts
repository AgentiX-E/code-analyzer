// @code-analyzer/scripts — the fold page refuses to render a run that did not fold
//
// **The failure this guards is the one every generated document has**: a page that renders happily over the wrong file.
// The fold page's whole claim is *this artifact was produced by an engine with the fold on and a cap of three*, and a
// generator that drew a table from any artifact would publish that sentence about a run that never turned the knob on.
//
// So the assertion is tested by pointing the generator at the **control** - the cap-3 artifact that is a real, valid,
// committed run with the fold off - and expecting a refusal that names the arm. A test that only ever ran the generator
// on the right file would be testing that the file exists.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const CAP3 = 'benchmarks/aacr-run-48433962583-pool-cap3.json';

function render(run: string): { status: number | null; stderr: string } {
  const result = spawnSync('node', ['scripts/aacr-fold-page.mjs', `--run=${run}`], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr };
}

describe('the fold page', () => {
  it('refuses the cap-3 control, because that run did not fold', () => {
    // **The control is the perfect wrong input**: it is the artifact the fold arm is compared against, it carries a cap
    // of three, and its `foldedConcerns` were never written. If the generator rendered it, every number on the page would
    // be a real number about the wrong arm.
    const { status, stderr } = render(CAP3);
    expect(status).toBe(1);
    expect(stderr).toContain('the page refuses to render');
    expect(stderr).toContain('the-arm');
  });

  it('refuses a file that is not an artifact at all', () => {
    const { status, stderr } = render('benchmarks/aacr-cap3-recall-decomposition.json');
    expect(status).toBe(1);
    expect(stderr).toContain('the page refuses to render');
  });

  it('refuses a run whose lanes went unanswered, by the name of the check', () => {
    // **The failure §253.3 found**: the first fold dispatch lost 1 040 of its 2 655 lane calls to `402 Insufficient
    // Balance` and still published a point, because every gate in the tree asked a question that arm could not answer.
    // The artifact below is the real control with the knob flipped on and no `reviewIntegrity` block, which is exactly
    // what a run dispatched before the gate existed produces.
    const artifact = JSON.parse(readFileSync(join(ROOT, CAP3), 'utf8')) as Record<string, unknown>;
    artifact['configuration'] = { ...(artifact['configuration'] as object), foldSameSite: true };
    delete artifact['reviewIntegrity'];
    const path = join(mkdtempSync(join(tmpdir(), 'fold-page-')), 'aacr-bench.json');
    writeFileSync(path, JSON.stringify(artifact));

    const { status, stderr } = render(path);
    expect(status).toBe(1);
    expect(stderr).toContain('the page refuses to render');
    expect(stderr).toContain('the-lanes-answered');
  });

  it('prints its usage rather than guessing a run', () => {
    const result = spawnSync('node', ['scripts/aacr-fold-page.mjs'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(result.status).toBe(64);
    expect(result.stderr).toContain('--run=');
  });
});
