// **A pair is read on the figure its registration names, and that has to be true of every device, not the first one.**
//
// §243 built the reading for the code window and gated it on `window == 'pair'`. §243.4 then handed the window's refusal
// to `agent: pair` as the next arm on the same population - and a pair bought to answer that, printed by the legacy
// subtraction, would be §243's defect one device later. **A join that exists for one device and not for its successor is
// the same class of hole as a comparison job reading a path the upload stopped producing.**
//
// **And the second half is a coupling that would break the pair silently.** `agent: on` entails `codeContext: true` by
// construction, so an agent pair differs in two configuration keys and is still one device. The reading declares both.
// If someone decoupled them - made the reader work without a file, or let `codeContext` be off under `agent: on` - the
// declared set would name a key that does not differ, `assertPaired` would refuse every agent pair with
// `extra-varied-field`, and the refusal would look like a corpus problem rather than an edit.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const REPO = resolve(import.meta.dirname, '../../..');
const WORKFLOW = readFileSync(resolve(REPO, '.github/workflows/aacr-bench.yml'), 'utf8');
const HARNESS = readFileSync(resolve(REPO, '.github/scripts/aacr-bench.mjs'), 'utf8');

/** The `run:` body of the step whose name matches, and the `if:` line above it. */
function step(name: string) {
  const at = WORKFLOW.indexOf(`- name: ${name}`);
  if (at === -1) return null;
  const after = WORKFLOW.slice(at);
  const end = after.indexOf('\n      - name: ');
  const block = end === -1 ? after : after.slice(0, end);
  const condition = /if: (.+)/.exec(block)?.[1] ?? '';
  return { block, condition };
}

describe('every paired device is read on the figure it was registered against', () => {
  it('fires for the code window, which registered on file-semantic F1 (§242.4)', () => {
    const window = step('Read the pair on the figure it was registered against');
    expect(window).not.toBeNull();
    expect(window?.condition).toContain("(inputs.window || 'off') == 'pair'");
  });

  it('fires for the reading agent, which inherited that registration (§243.4)', () => {
    // **The device the window's refusal handed to.** Without this clause the step is skipped and the only pair printed
    // is `aacr-ablation-compare.mjs`'s, which reads the artifact's top-level `f1` - the legacy arithmetic §240 measured
    // 2.00 points away from the registered one on the same rows.
    const window = step('Read the pair on the figure it was registered against');
    expect(window?.condition).toContain("(inputs.agent || 'off') == 'pair'");
  });

  it('runs the reading from the two artifacts and nothing else', () => {
    const window = step('Read the pair on the figure it was registered against');
    expect(window?.block).toContain('aacr-file-semantic-pair.mjs');
    expect(window?.block).toContain('/tmp/with/benchmarks/aacr-bench.json');
    expect(window?.block).toContain('/tmp/without/benchmarks/aacr-bench.json');
    // A reading that needed a credential could not run in `compare`, which deliberately has none.
    expect(window?.block).not.toContain('DEEPSEEK_API_KEY');
    expect(window?.block).not.toContain('ZHIPU_API_KEY');
  });

  it('declares both keys an agent pair varies in, because the device entails the second', () => {
    const window = step('Read the pair on the figure it was registered against');
    expect(window?.block).toContain('--varied-field agent --varied-field codeContext');
    // And the window's own, so the generalised step does not lose the case it was built for.
    expect(window?.block).toContain('VARIED="--varied-field codeContext"');
  });

  it('keeps the entailment the declared set rests on: the reader computes code context', () => {
    // **The coupling, asserted where it lives.** `CODE_CONTEXT` is `AGENT || …`; if that `||` goes, an agent pair
    // differs in one key and the declared set names a key that does not differ - refused as `extra-varied-field` for a
    // reason that is not the corpus's.
    expect(HARNESS).toMatch(/const CODE_CONTEXT =\s*\n?\s*AGENT \|\|/);
  });

  it('is reachable, because both the job and the step admit an agent pair', () => {
    // **Two clauses, and one without the other is inert.** The job's condition decides whether the comparison runs at
    // all; the step's decides whether the registered reading runs inside it. A step gated correctly inside a job that
    // never starts is the "green because it did not run" shape §243.3 found in the artifact paths.
    const occurrences = WORKFLOW.split("(inputs.agent || 'off') == 'pair'").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });
});

describe('the declared field follows the input value, because a hard-coded one refuses the pair it was meant to read', () => {
  // **Run `47967866401` bought a lane-contract pair and lost its second reading to this.** Both arms downloaded, both
  // compared, the delta printed - and then `aacr-file-semantic-pair.mjs` refused with `extra-varied-field` because the
  // step still declared `codeContext` for a pair that varies `laneContract`, exiting 2 and failing the job one step after
  // the comparison it was annotating had succeeded. **The refusal was correct; the declaration was not.** The registered
  // figures were recovered from the same two artifacts by the same script, which is how the hole is known to be
  // recoverable rather than fatal - but a pair whose second reading is skipped after both arms are paid for has bought
  // half an answer, so the mapping is asserted per value rather than left to the next reader.

  it('fires for the lane-contract pair, which registered on the same figure (§246.5)', () => {
    const step = readFileSync(resolve(REPO, '.github/workflows/aacr-bench.yml'), 'utf8');
    const at = step.indexOf('- name: Read the pair on the figure it was registered against');
    const block = step.slice(at, step.indexOf('\n      - name: ', at));
    expect(block).toContain("(inputs.pair || 'off') == 'contract'");
  });

  it('names `laneContract` as the key that pair varies, and not `codeContext`', () => {
    const workflow = readFileSync(resolve(REPO, '.github/workflows/aacr-bench.yml'), 'utf8');
    const at = workflow.indexOf('- name: Read the pair on the figure it was registered against');
    const block = workflow.slice(at, workflow.indexOf('\n      - name: ', at));
    expect(block).toContain('VARIED="--varied-field laneContract"');
    // **And the branch is selected by the input rather than appended**, because the agent pair varies two keys and a
    // declaration that accumulated both would be refused for the third.
    expect(block).toContain(`if [ "\${{ inputs.pair || 'off' }}" = "contract" ]; then`);
  });

  it('leaves the window and agent declarations intact, since a substitution that loses a case loses the one it replaced', () => {
    const workflow = readFileSync(resolve(REPO, '.github/workflows/aacr-bench.yml'), 'utf8');
    const at = workflow.indexOf('- name: Read the pair on the figure it was registered against');
    const block = workflow.slice(at, workflow.indexOf('\n      - name: ', at));
    expect(block).toContain('VARIED="--varied-field codeContext"');
    expect(block).toContain('VARIED="--varied-field agent --varied-field codeContext"');
  });
});
