/**
 * **A pull request we read and said nothing on is still a row we hold.**
 *
 * §265 grew the competitor record to the pool and the guard it was grown for refused the result: the record holds
 * 161 AACR rows and `sharedRows` returned 160. The missing row is
 * `linera-io/linera-protocol/pull/3151` — in the corpus, in the record, reviewed by this arm, and **empty on our
 * side**, because the reviewer emitted no comment there. `sharedRows` decides membership from the presence of
 * findings, so a row with no findings is filed under "only the competitor", and the table then prints a row set that
 * is one row and one golden smaller than the sentence above it claims.
 *
 * **The defect is the same one §265.2 repaired one layer up.** `coveredKeys` was the set of rows a reviewer *had*
 * rows for, and a crashed pull request was counted as zero rows while staying in the denominator; here the row set is
 * the set of rows a reviewer *had findings for*, and a silent pull request leaves the denominator altogether. Both
 * read an outcome as a membership test. The fix is the same shape: **membership comes from what was reviewed, not
 * from what was produced**, and the `reviewedPulls` option is how an artifact says so.
 *
 * The cases below pin the four ways this can go wrong:
 *
 * - the row enters the shared set, **and the denominator grows with it**, so the silent row costs recall instead of
 *   being quietly dropped;
 * - a caller whose artifact carries no review statement keeps the old reading, because inventing rows from an
 *   absence of information is the opposite defect;
 * - the option cannot add a row the competitor does not hold — the record is the ceiling;
 * - a reviewed row that also has findings is counted once, not twice.
 */
import { describe, expect, it } from 'vitest';

import { likeForLike, sharedRows } from '../../../scripts/lib/like-for-like.mjs';

const ours = (
  pr: string,
  path: string,
  goldens: number[],
  extra: Record<string, unknown> = {},
) => ({
  pr,
  path,
  matchedGoldens: goldens,
  actionable: true,
  score: 0.5,
  ...extra,
});

const theirs = (
  goldens: number,
  comments: { goldens: number[]; path: string; keep?: boolean }[],
) => ({
  goldens,
  matches: comments.map((comment) => comment.goldens),
  keep: comments.map((comment) => comment.keep !== false),
  detail: comments.map((comment) => ({ path: comment.path })),
});

const baseline = {
  pulls: {
    'p-silent': theirs(2, [{ goldens: [0], path: 'a.ts' }]),
    'p-loud': theirs(1, [{ goldens: [0], path: 'b.ts' }]),
  },
};

describe('a row we reviewed and emitted nothing on is a row we hold', () => {
  it('puts the silent row in the shared set and keeps it out of "only the competitor"', () => {
    const shared = sharedRows([ours('p-loud', 'b.ts', [0])], baseline, {
      reviewedPulls: ['p-silent', 'p-loud'],
    });

    expect(shared.rows.map((row) => row.pr)).toEqual(['p-silent', 'p-loud']);
    expect(shared.rows[0]?.ours).toEqual([]);
    expect(shared.onlyTheCompetitor).toEqual([]);
    expect(shared.onlyThisRepository).toEqual([]);
  });

  it('carries the silent row golden into the denominator instead of shrinking it', () => {
    const silent = sharedRows([ours('p-loud', 'b.ts', [0])], baseline, {
      reviewedPulls: ['p-silent', 'p-loud'],
    });
    const withoutIt = sharedRows([ours('p-loud', 'b.ts', [0])], baseline);

    expect(silent.goldens).toBe(3);
    expect(withoutIt.goldens).toBe(1);
  });

  it('scores both sides on the larger denominator, so the silent row costs recall', () => {
    const withSilent = likeForLike({
      ourFindings: [ours('p-loud', 'b.ts', [0])],
      competitorBaseline: baseline,
      reviewedPulls: ['p-silent', 'p-loud'],
    });
    const without = likeForLike({
      ourFindings: [ours('p-loud', 'b.ts', [0])],
      competitorBaseline: baseline,
    });

    expect(withSilent.pullRequests).toBe(2);
    expect(withSilent.goldens).toBe(3);
    expect(withSilent.sides.ours.protocol.tp).toBe(1);
    expect(withSilent.sides.ours.protocol.recall).toBeCloseTo(1 / 3, 12);
    expect(without.sides.ours.protocol.recall).toBeCloseTo(1, 12);
    expect(withSilent.sides.ours.protocol.f1).toBeLessThan(without.sides.ours.protocol.f1);
  });

  it('leaves the old reading alone when the artifact states no reviewed set', () => {
    const shared = sharedRows([ours('p-loud', 'b.ts', [0])], baseline);

    expect(shared.rows.map((row) => row.pr)).toEqual(['p-loud']);
    expect(shared.onlyTheCompetitor).toEqual(['p-silent']);
  });

  it('cannot add a row the record does not hold, whatever the reviewed set says', () => {
    const shared = sharedRows([ours('p-loud', 'b.ts', [0])], baseline, {
      reviewedPulls: ['p-loud', 'p-silent', 'p-never-recorded'],
    });

    expect(shared.rows.map((row) => row.pr)).toEqual(['p-silent', 'p-loud']);
    // The reviewed row the record does not hold is named on our side, not smuggled into the shared set.
    expect(shared.onlyThisRepository).toEqual(['p-never-recorded']);
  });

  it('counts a reviewed row that also has findings once', () => {
    const shared = sharedRows([ours('p-loud', 'b.ts', [0]), ours('p-loud', 'c.ts', [])], baseline, {
      reviewedPulls: ['p-loud', 'p-loud'],
    });

    expect(shared.rows.map((row) => row.pr)).toEqual(['p-loud']);
    expect(shared.rows[0]?.ours).toHaveLength(2);
  });

  it('names a row we read but the record does not hold under "only this repository"', () => {
    const shared = sharedRows([ours('p-loud', 'b.ts', [0])], baseline, {
      reviewedPulls: ['p-loud', 'p-ours-alone'],
    });

    expect(shared.onlyThisRepository).toEqual(['p-ours-alone']);
    expect(shared.onlyTheCompetitor).toEqual(['p-silent']);
  });
});
