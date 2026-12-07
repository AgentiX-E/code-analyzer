// **A field whose name promises a judgment has to carry one.**
//
// `rejectedGoldens.rows[].accepted` was read, by this round's own author, as *"a judge looked at this golden and our
// nearest comment and accepted they are the same concern"* - and 20 of 56 such rows would then be ~80 goldens of
// recoverable recall, which is more than the eight recall points this campaign needs. **The field does not mean that.**
// It is `ourMatrix.matches[nearest.at].length > 0`: the nearest comment of ours on the golden's path earned credit for a
// *different* golden. The manual reading of the same population - fifty samples, sorted by hand - found five that were
// the same concern in other words.
//
// **So the name was the defect, and the repair is to name the derivation rather than to keep a word that invites a
// reading the value cannot support.** Thirty-five per cent is not a measurement of what we missed; it is a measurement
// of how often we were standing on the file and right about something else.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const REPO = resolve(import.meta.dirname, '../../..');
const SCRIPT = readFileSync(resolve(REPO, '.github/scripts/aacr-bench.mjs'), 'utf8');

/** The block that builds one `rejectedGoldens` row, so an assertion cannot match a look-alike elsewhere in 6 000 lines. */
function rowBuilder(): string {
  const start = SCRIPT.indexOf('rejectedGoldens.push({');
  expect(start).toBeGreaterThan(-1);
  const end = SCRIPT.indexOf('});', start);
  expect(end).toBeGreaterThan(start);
  return SCRIPT.slice(start, end);
}

/** The block that publishes the rows, which is where the derivation of every column has to be stated. */
function publishedBlock(): string {
  const start = SCRIPT.indexOf('rejectedGoldens: {');
  expect(start).toBeGreaterThan(-1);
  const end = SCRIPT.indexOf('rows: goldenDiagnosis,', start);
  expect(end).toBeGreaterThan(start);
  return SCRIPT.slice(start, end);
}

describe('the flag on a rejected golden', () => {
  it('is named for what it derives: the nearest comment earned credit somewhere else', () => {
    const builder = rowBuilder();
    expect(builder).toContain('creditedElsewhere:');
    // **A half-rename is worse than either name**: one writer with two fields, one of them unread and stale.
    expect(builder).not.toMatch(/\baccepted\s*:/);
  });

  it('states that derivation beside the rows, not only in the code that fills them', () => {
    // The artifact is the claim. A reader who has the JSON and not this repository must be able to tell what 35 % means.
    const block = publishedBlock();
    expect(block).toMatch(/derivation:\s*'/);
    expect(block.toLowerCase()).toContain('different golden');
  });

  it('is not the same rate as the hand-sorted reading of the same population', () => {
    // **The calibration, pinned where a reader meets the claim.** If a later round re-sorts the same fifty samples and
    // finds a different rate, the contract's sentence and the artifact's field have to be re-derived together.
    const contract = readFileSync(resolve(REPO, 'docs/EVAL-CONTRACT.md'), 'utf8');
    const section = contract.slice(contract.indexOf('### 245.4'));
    expect(section).toContain('20 of 56');
    expect(section).toContain('5 of 50');
    expect(section.toLowerCase()).toContain('overstates');
  });
});
