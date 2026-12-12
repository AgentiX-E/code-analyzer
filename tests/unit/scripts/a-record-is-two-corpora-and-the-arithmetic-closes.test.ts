// The record is two corpora, and the document that called it one is corrected by counting
//
// **§260.5 and §261.3 wrote "the ninety-five pull requests their baseline covers" and treated forty-seven of them as a
// part of that ninety-five.** The file's own provenance says it holds both corpora on purpose - *"one file holds both
// because `resolveCompetitor` looks a row up by pull request"* - so the sentence was wrong in the direction that made a
// target look unreachable: **the shared AACR row set was never a sample of their record, it was all of their AACR rows.**
//
// **These cases pin the arithmetic rather than the sentence.** A partition that two answer keys both claim is a refusal,
// because a row with two golden sets has no unambiguous goldens; a row in neither corpus is named rather than dropped,
// because those are the rows a future record could still be bought for.

import { describe, expect, it } from 'vitest';

import { recordGeometry } from '../../../scripts/lib/record-geometry.mjs';

const baselineOf = (...pulls: string[]) =>
  ({
    pulls: Object.fromEntries(pulls.map((pull) => [pull, { goldens: 1, matches: [], keep: [] }])),
  }) as unknown as {
    pulls: Record<string, unknown>;
  };

describe('recordGeometry — which corpora a recorded result is over', () => {
  it('partitions ninety-five recorded rows into forty-seven and forty-eight, with nothing left over', () => {
    const aacr = Array.from({ length: 47 }, (_, at) => `aacr/${at}`);
    const martian = Array.from({ length: 48 }, (_, at) => `martian/${at}`);
    const geometry = recordGeometry({
      baseline: baselineOf(...aacr, ...martian),
      corpora: { aacr, martian },
    });

    expect(geometry.recorded).toBe(95);
    expect(geometry.byCorpus).toEqual({ aacr: 47, martian: 48 });
    expect(geometry.inNeither).toEqual([]);
    expect(geometry.closes).toBe(true);
  });

  it('refuses a row two corpora both claim, because its goldens are not unambiguous', () => {
    const shared = ['o/r#1'];
    expect(() =>
      recordGeometry({ baseline: baselineOf('o/r#1'), corpora: { aacr: shared, martian: shared } }),
    ).toThrow(/o\/r#1/);
  });

  it('names a row that belongs to no corpus instead of dropping it', () => {
    const geometry = recordGeometry({
      baseline: baselineOf('o/r#1', 'o/r#2'),
      corpora: { aacr: ['o/r#1'] },
    });
    expect(geometry.inNeither).toEqual(['o/r#2']);
    expect(geometry.closes).toBe(true);
  });

  it('counts a row once when a corpus lists a pull request twice', () => {
    const geometry = recordGeometry({
      baseline: baselineOf('o/r#1'),
      corpora: { aacr: ['o/r#1', 'o/r#1'] },
    });
    expect(geometry.byCorpus).toEqual({ aacr: 1 });
  });
});
