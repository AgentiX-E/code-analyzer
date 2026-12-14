/**
 * **A sentence about a clip is worth what its arithmetic is worth.**
 *
 * §284 says 76% of the Martian corpus's diff text never reached the model, because the arm that produced every published
 * figure read each pull request through the single-file entry point and that entry point truncates at 8 000 characters.
 * **That sentence is the whole reason the round exists**, so it is derived from committed sizes rather than measured once
 * in a terminal: the record carries fifty rows, this script recomputes the totals from them, and the test below holds both
 * the arithmetic and the refusal.
 *
 * **The refusal earned its keep on the first run**: the record's first version wrote the row list and the row *count*
 * under the same key, and the audit compared an array to a number and refused to pass. A hand-written record would have
 * been published.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { audit, profile, recordOf } from '../../../scripts/martian-corpus-view.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const COMMITTED = JSON.parse(
  readFileSync(join(ROOT, 'benchmarks', 'martian-corpus-view.json'), 'utf8'),
) as Record<string, unknown>;

describe('the profile of a corpus against a budget', () => {
  it('counts what fits, what does not, and what the model never sees', () => {
    const rows = [{ chars: 100 }, { chars: 8000 }, { chars: 10000 }];
    const derived = profile(rows, 8000);
    expect(derived.rowsOverClip).toBe(1);
    expect(derived.charsClipped).toBe(2000);
    expect(derived.chars).toBe(18100);
    // **A fraction, not a percentage**, so a reader can multiply it by a recall without a second rounding.
    expect(derived.clippedFraction).toBeCloseTo(2000 / 18100, 12);
  });

  it('takes the median of an even number of rows rather than the lower of the two', () => {
    // One 252 000-character pull request moves a mean by five thousand characters and says nothing about the typical row,
    // which is why the sentence quotes a median.
    expect(profile([{ chars: 10 }, { chars: 20 }], 8000).medianChars).toBe(15);
    expect(profile([{ chars: 10 }, { chars: 20 }, { chars: 40 }], 8000).medianChars).toBe(20);
  });

  it('reports a corpus that wrote nothing as zero rather than as NaN', () => {
    const empty = profile([], 8000);
    expect(empty.clippedFraction).toBe(0);
    expect(empty.medianChars).toBe(0);
    expect(empty.maxChars).toBe(0);
  });

  it('refuses a total that does not follow from the rows', () => {
    const record = recordOf({
      corpus: { board: 'test' },
      clip: 8000,
      rows: [
        { pr: 'https://github.com/o/r/pull/1', chars: 100 },
        { pr: 'https://github.com/o/r/pull/2', chars: 9000 },
      ],
      measuredAt: '2026-12-14',
    }) as unknown as Record<string, unknown>;
    expect(() => audit(record)).not.toThrow();
    expect(() => audit({ ...record, charsClipped: 0 })).toThrow(/does not follow from the rows/u);
    expect(() => audit({ ...record, clippedFraction: 0.5 })).toThrow(/clipped fraction/u);
    expect(() => audit({ ...record, rowsOverClip: 0 })).toThrow(/does not follow/u);
  });
});

describe('the committed record of what the board measured', () => {
  it('follows from its own fifty rows', () => {
    expect(() => audit(COMMITTED)).not.toThrow();
  });

  it('carries the numbers §284 quotes, so the prose cannot drift from them', () => {
    // **Four numbers and no adjectives.** If a future run changes the corpus, this fails and the paragraph that says
    // "76%" has to be re-derived with it.
    expect(COMMITTED['rows']).toBe(50);
    expect(COMMITTED['clip']).toBe(8000);
    expect(COMMITTED['rowsOverClip']).toBe(41);
    expect((COMMITTED['clippedFraction'] as number).toFixed(3)).toBe('0.759');
    expect(COMMITTED['chars']).toBe(1533094);
  });
});
