/**
 * **The page a verdict is read on is drawn from the artifact, and it refuses to be stale.**
 *
 * A hand-drawn picture of a confirmation is the artefact most likely to lie in this campaign: it keeps saying
 * `confirmedOn: null` after the field was filled, or it draws the run that passed and forgets the two that refused, and a
 * reader has no way to tell which file is the record. So the page is a function of
 * `benchmarks/aacr-grounded-confirm.json`, `--check` compares it byte for byte, and this file holds three properties:
 *
 * - **every look is on it**, with the `p` its own record states and the ceiling it was judged at - a page with only the
 *   passing look would make the correction invisible;
 * - **the divisor is arithmetic on the page**, `1 - (1 - alpha)^draws`, so the ceiling is not a convention a reader has to
 *   take on trust;
 * - **the field follows the artifact both ways**: a reading with `confirmedOn: null` draws "not confirmed", and the same
 *   reading with the run filled draws "confirmed" - because a page that always says confirmed is a page that cannot
 *   report a refusal.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { page } from '../../../scripts/aacr-confirm-page.mjs';

const ARTIFACT = 'benchmarks/aacr-grounded-confirm.json';
const html = (): string => readFileSync('docs/aacr-confirm.html', 'utf8');
const reading = (): any => JSON.parse(readFileSync(ARTIFACT, 'utf8'));

describe('the confirmation page', () => {
  it('draws every look with its own p and the ceiling it was judged at', () => {
    const one = reading();
    const drawn = page(one);
    for (const look of one.family.looks) {
      expect(drawn).toContain(look.runId);
      expect(drawn).toContain(Number(look.p).toFixed(4));
      expect(drawn).toContain(`${String(look.better)} / ${String(look.worse)}`);
    }
    // **Two refusals and one clearance**, because a page that drew only the clearance would hide that the rule needed a
    // third look at all.
    expect((drawn.match(/refused<\/td>/gu) ?? []).length).toBe(2);
    expect((drawn.match(/holds<\/td>/gu) ?? []).length).toBe(1);
  });

  it('shows the divisor as arithmetic rather than as a convention', () => {
    const one = reading();
    const drawn = page(one);
    const spent = (1 - (1 - one.family.alpha) ** one.family.draws) * 100;
    expect(drawn).toContain(`1 − (1 − ${one.family.alpha.toFixed(4)})^${String(one.family.draws)}`);
    expect(drawn).toContain(`${spent.toFixed(2)} %`);
    expect(drawn).toContain(`${one.family.familyWise} / ${String(one.family.draws)}`);
  });

  it('says confirmed only when the artifact fills the field', () => {
    const confirmed = reading();
    expect(page(confirmed)).toContain('>confirmed<');
    // **The same artifact with the field emptied**, which is the state two rounds were published in: the page has to be
    // able to draw a refusal, or it is a decoration.
    const refused = { ...confirmed, holds: false, confirmedOn: null };
    const drawn = page(refused);
    expect(drawn).toContain('not confirmed');
    expect(drawn).not.toContain('>confirmed<');
    expect(drawn).toContain('confirmedOn <code>null</code>');
  });

  it('is what the committed artifact draws, and carries no markdown', () => {
    // **The command CI runs.** A stale page fails here before it fails in a job, and the second assertion is the defect the
    // first draft of this page actually had: a `**bold**` from the prose left inside an HTML paragraph.
    expect(() =>
      execFileSync('node', ['scripts/aacr-confirm-page.mjs', '--check', 'docs/aacr-confirm.html'], {
        encoding: 'utf8',
      }),
    ).not.toThrow();
    expect(html()).not.toContain('**');
  });
});
