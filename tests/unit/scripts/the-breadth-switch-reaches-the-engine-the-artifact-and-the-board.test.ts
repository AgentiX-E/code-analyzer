/**
 * **The breadth switch, followed from the dispatch input to the row on the board.**
 *
 * §58.1 paid for this lesson on the merge arm: a device was dispatched, ran, and published under the name the other arm
 * uses, so a paired comparison matching on configuration would have compared an arm with itself. **This file is the same
 * guard for the second switch on the field's board**, written before the dispatch rather than after the run that would
 * have discovered it: a boolean that reaches the engine and not the artifact is a measurement of nothing, and a boolean
 * that reaches neither is a dispatch that spent money to run the shipped product twice.
 *
 * **Static assertions on the sources, because the alternative is buying a run to find a missing key.** Each link is a
 * string in a file and each one has a distinct failure:
 *
 *   1. the variable the script reads - absent, and `MARTIAN_BREADTH: lane` is a label with no product behind it;
 *   2. the engine option - absent, and the prompt says one thing while the cap enforces another;
 *   3. the `configuration` key - absent, and two rows look identical to the comparison that reads them;
 *   4. the dispatch input and its wiring - absent, and the arm cannot be asked for at all.
 *
 * **And one behavioural assertion**: the record's reader has to accept a run that carries the new key and still answer
 * `recorded`, because a reader that only understood `remarks` would fall through to the `script-default` route and
 * attribute a lane arm to the shipped default.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { engineOf } from '../../../scripts/martian-field.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');

/** The constructor's argument list, from `new LLMReviewEngine(` to the end of that statement. */
function constructorOptions(): string {
  const start = HARNESS.indexOf('new LLMReviewEngine(');
  expect(start, 'the harness no longer constructs the engine').toBeGreaterThan(-1);
  return HARNESS.slice(start, HARNESS.indexOf(');', start));
}

describe('the breadth switch reaches the engine, the artifact and the board', () => {
  it('is read from the environment the workflow sets', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_BREADTH']");
    expect(WORKFLOW).toContain('MARTIAN_BREADTH:');
    // **`lane` is the arm and `shared` is the product**, so the mapping is asserted rather than the presence of a name:
    // a workflow that passed `lane` straight through would reach the script's `=== 'on'` test and never turn it on.
    expect(WORKFLOW).toContain("inputs.breadth == 'lane' && 'on' || 'off'");
  });

  it('reaches the engine as an option, which is what makes it a device', () => {
    expect(constructorOptions()).toContain('breadthContract: BREADTH');
    // **And beside `remarks` rather than replacing it**, because the two arms are different devices on different axes
    // and a run that lost one of them would report a product that never existed.
    expect(constructorOptions()).toContain('remarks: REMARKS');
  });

  it('is recorded in the artifact, because that is what the comparison sees', () => {
    expect(HARNESS).toContain("breadth: BREADTH ? 'lane' : 'shared'");
    // The remark key stays: a record with one of the two switches is a record that cannot be attributed.
    expect(HARNESS).toContain("remarks: REMARKS ? 'on' : 'off'");
  });

  it('is declared as a dispatch input with the shipped arm as its default', () => {
    // **The default is `shared`**, which is the contract every published figure was measured on - a default of `lane`
    // would re-price the board for anybody who dispatched without reading the description.
    expect(WORKFLOW).toMatch(
      /breadth:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'shared'/,
    );
    expect(WORKFLOW).toContain("options: ['shared', 'lane']");
  });

  it('is read back by the record rather than mistaken for an unset switch', () => {
    // **The behavioural half.** A run that says `breadth: lane` still answered the `remarks` question, so the record's
    // reader has to keep taking the `recorded` route - and the arm it names must survive into the record beside it.
    const configuration = engineOf({ configuration: { remarks: 'off', breadth: 'lane' } }, null);
    // **And the arm it names is carried into the record**, because `configuration` is what the comparison reads: a
    // reader told only `remarks: off` cannot tell this row from the shipped one.
    expect(configuration).toEqual({ remarks: 'off', source: 'recorded', breadth: 'lane' });
  });

  it('spends what the dispatch said it could, which the workflow could not say before', () => {
    // **§282.4 prices this arm at `$1.00` and the script has always read `LLM_MAX_USD`** - but nothing passed it, so the
    // ceiling was a knob the workflow could not turn and the registration would have been a sentence about it. The
    // default stays six, which is the number every paid run before this one was actually bounded by.
    expect(HARNESS).toContain("process.env['LLM_MAX_USD']");
    expect(WORKFLOW).toContain('LLM_MAX_USD: ${{ inputs.max_usd ||');
  });
});
