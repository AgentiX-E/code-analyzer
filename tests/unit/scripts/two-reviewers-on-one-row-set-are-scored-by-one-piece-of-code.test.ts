/**
 * **Two reviewers on one row set have to be scored by one piece of code, or the comparison is a second score.**
 *
 * §140.5 printed a margin of `+10.19` against the competitor's tool. It was `31.44` on fifty pull requests minus
 * `21.25` on forty-seven: **two row sets and one instrument apart**, which is precisely the subtraction §121.2 refused
 * to draw and §121.3 turned into a gate for the figures in `benchmarks/`. The repair is not a better sentence about
 * that number - it is a scorer that cannot produce it, because it only scores rows both artifacts hold, with one
 * denominator and each side's own shipped cut.
 *
 * The cases here are the four ways such a scorer can lie:
 *
 * - **the row set**, where a pull request only one side holds must be excluded *and named*, since an invisible
 *   exclusion is an exclusion that can be tuned;
 * - **the matching**, where two comments that claim one reference comment are credited once, as the protocol says;
 * - **the denominator**, which belongs to the row set and not to whichever side is being scored;
 * - **the cut**, which is each side's own - a comparison of our full emission against their shipped cut measures two
 *   things at once and reports neither.
 */
import { describe, expect, it } from 'vitest';

import {
  likeForLike,
  scoreSide,
  sharedRows,
  atVolume,
} from '../../../scripts/lib/like-for-like.mjs';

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

describe('a comparison is one row set, one denominator, one scorer', () => {
  it('scores only the pull requests both artifacts hold, and names the ones it left out', () => {
    const shared = sharedRows([ours('p1', 'a.ts', [0]), ours('p9', 'a.ts', [0])], {
      pulls: { p1: theirs(1, [{ goldens: [0], path: 'a.ts' }]), p8: theirs(1, []) },
    });

    expect(shared.rows.map((row) => row.pr)).toEqual(['p1']);
    expect(shared.onlyThisRepository).toEqual(['p9']);
    expect(shared.onlyTheCompetitor).toEqual(['p8']);
  });

  it('credits two comments that claim one reference comment once, as the protocol does', () => {
    const side = scoreSide({
      findings: [ours('p1', 'a.ts', [3]), ours('p1', 'a.ts', [3]), ours('p1', 'b.ts', [7])],
      goldens: 20,
    });

    // Two comments, one reference comment, one more with a claimant of its own: a greedy walk would report three.
    expect(side.protocol.tp).toBe(2);
    expect(side.protocol.precision).toBeCloseTo(2 / 3, 12);
    expect(side.protocol.recall).toBeCloseTo(2 / 20, 12);
  });

  it('takes the recall denominator from the row set, so the same findings score the same on either side', () => {
    const findings = [ours('p1', 'a.ts', [0])];
    expect(scoreSide({ findings, goldens: 4 }).protocol.recall).toBeCloseTo(0.25, 12);
    expect(scoreSide({ findings, goldens: 8 }).protocol.recall).toBeCloseTo(0.125, 12);
  });

  it('scores each side at the cut that side shipped, not at the one that suits the comparison', () => {
    const comparison = likeForLike({
      // The second finding is a `test` comment, which is what the shipped policy drops - **`actionable: false` is not
      // what makes an emission unshipped here**, because the artifact's own headline is the policy cut and not the gate.
      ourFindings: [
        ours('p1', 'a.ts', [0]),
        ours('p1', 'tests/a.test.ts', [1], { category: 'test' }),
      ],
      competitorBaseline: {
        pulls: {
          p1: theirs(4, [
            { goldens: [1], path: 'a.ts' },
            { goldens: [2], path: 'a.ts', keep: false },
          ]),
        },
      },
    });

    // One comment each: ours is the actionable one, theirs is the kept one, and neither list is the full emission.
    expect(comparison.sides.ours.emitted).toBe(1);
    expect(comparison.sides.theirs.emitted).toBe(1);
    expect(comparison.sides.ours.protocol.tp).toBe(1);
    expect(comparison.sides.theirs.protocol.tp).toBe(1);
    expect(comparison.goldens).toBe(4);
  });

  it('takes the row set from the artifact and not from the cut, so a cut cannot shrink the corpus', () => {
    // Every comment on p2 is one the shipped cut removes - it is a `test` finding - and p2 still contributes its two
    // reference comments to the denominator. **A row set built from surviving comments would silently delete p2's
    // goldens and raise the recall of whatever was left.**
    const comparison = likeForLike({
      ourFindings: [
        ours('p1', 'src/a.ts', [0]),
        ours('p2', 'tests/a.test.ts', [0], { category: 'test' }),
      ],
      competitorBaseline: {
        pulls: { p1: theirs(2, [{ goldens: [0], path: 'src/a.ts' }]), p2: theirs(2, []) },
      },
    });

    expect(comparison.pullRequests).toBe(2);
    expect(comparison.goldens).toBe(4);
    expect(comparison.sides.ours.emitted).toBe(1);
    expect(comparison.sides.ours.protocol.recall).toBeCloseTo(0.25, 12);
  });

  it('refuses to compare artifacts that share no pull request, rather than printing two zeros', () => {
    expect(() =>
      likeForLike({ ourFindings: [ours('p1', 'a.ts', [0])], competitorBaseline: { pulls: {} } }),
    ).toThrow(/share no pull request/);
  });

  it('reaches a requested volume exactly, so a volume comparison is not also a rounding comparison', () => {
    const findings = Array.from({ length: 30 }, (_, at) =>
      ours(`p${at % 3}`, 'a.ts', at % 7 === 0 ? [at % 5] : [], { score: 1 - at / 100 }),
    );
    for (const total of [0, 1, 5, 29, 30]) {
      expect(atVolume({ findings, goldens: 40, total }).emitted).toBe(total);
    }
  });

  it('allocates the same volume no matter what order the rows arrived in', () => {
    // **R-243 found this the expensive way.** The same 47-row shared set scored 63 credited comments when the rows
    // came from the first hundred pull requests and 64 when they came from the 196-row union - same goldens, same
    // requested volume, same function. The remainder went to whichever pulls tied at the boundary in encounter
    // order, so a §86.3 verdict moved when a slice was appended. **A reading that changes when its input is reversed
    // is not a reading**, so the allocation sorts the pulls and breaks its boundary tie by pull.
    const findings = Array.from({ length: 60 }, (_, at) =>
      ours(`p${at % 7}`, 'a.ts', at % 5 === 0 ? [at % 4] : [], { score: 0.9 - (at % 3) * 0.1 }),
    );
    const forward = atVolume({ findings, goldens: 30, total: 17 });
    const backward = atVolume({ findings: [...findings].reverse(), goldens: 30, total: 17 });

    expect(backward.emitted).toBe(forward.emitted);
    expect(backward.protocol.tp).toBe(forward.protocol.tp);
    expect(backward.protocol.precision).toBe(forward.protocol.precision);
  });

  it('reaches the volume by going deeper when a pull request is too short to give its share', () => {
    // **The defect R-243 found while recomputing the §86.3 reading**: an even share of two comments for a pull request
    // that holds one left the total short - the cut asked for the competitor's 110 comments and emitted 105, while the
    // doc beside it said the two sides post the same number. **A volume comparison five comments short is a volume
    // comparison**, so the remainder now keeps descending until the number is reached.
    const findings = [
      ours('p1', 'a.ts', [0], { score: 0.9 }),
      ours('p1', 'a.ts', [1], { score: 0.8 }),
      ours('p1', 'a.ts', [2], { score: 0.7 }),
      ours('p2', 'a.ts', [3], { score: 0.95 }),
    ];
    const volume = atVolume({ findings, goldens: 4, total: 3 });

    expect(volume.emitted).toBe(3);
    expect(volume.shortfall).toBe(0);
    // The third comment is p1's second, and no other pull request stands at that depth.
    expect(volume.boundary).toEqual({ score: 0.8, tied: 1, selected: 1 });
  });

  it('says how far short it fell, rather than reporting a volume it did not reach', () => {
    const findings = [ours('p1', 'a.ts', [0]), ours('p2', 'a.ts', [1])];
    const volume = atVolume({ findings, goldens: 4, total: 4 });

    // Four comments asked of a pool that holds two: **the instrument reports the two it emitted and the two it could
    // not**, and claims no tie, because exhaustion is not a boundary.
    expect(volume.emitted).toBe(2);
    expect(volume.shortfall).toBe(2);
    expect(volume.boundary).toBeNull();
  });

  it('names the tie the cut ran through, because a cut inside equal scores has a band', () => {
    // Three pulls at the same boundary score, one of them taken: **the reading is one of three possible emissions** and
    // the instrument says so rather than handing back whichever one its loop happened to reach first.
    const findings = [
      ...Array.from({ length: 2 }, (_, at) => ours('p1', 'a.ts', [at], { score: 0.9 })),
      ...Array.from({ length: 2 }, (_, at) => ours('p2', 'a.ts', [at], { score: 0.9 })),
      ...Array.from({ length: 2 }, (_, at) => ours('p3', 'a.ts', [at], { score: 0.9 })),
    ];
    const volume = atVolume({ findings, goldens: 6, total: 5 });

    expect(volume.emitted).toBe(5);
    expect(volume.boundary).toEqual({ score: 0.9, tied: 3, selected: 2 });
  });

  it('reports no boundary when the cut lands exactly on a share with nothing left over', () => {
    const findings = [
      ours('p1', 'a.ts', [0], { score: 0.9 }),
      ours('p1', 'a.ts', [1], { score: 0.8 }),
      ours('p2', 'a.ts', [2], { score: 0.7 }),
      ours('p2', 'a.ts', [3], { score: 0.6 }),
    ];
    // Two pulls, four comments, all four wanted: every pull gives its whole bucket and no remainder is allocated.
    expect(atVolume({ findings, goldens: 4, total: 4 }).boundary).toBeNull();
  });

  it('charges a comment that covers nothing to precision and not to recall', () => {
    const withMiss = scoreSide({
      findings: [ours('p1', 'a.ts', [0]), ours('p1', 'a.ts', [])],
      goldens: 4,
    });
    const without = scoreSide({ findings: [ours('p1', 'a.ts', [0])], goldens: 4 });

    expect(withMiss.corpus.recall).toBeCloseTo(without.corpus.recall, 12);
    expect(withMiss.corpus.precision).toBeLessThan(without.corpus.precision);
  });

  it('reports the file-shaped reading beside the comparison and never as part of it', () => {
    const filed = scoreSide({
      findings: [{ ...ours('p1', 'a.ts', [0]), fileLevelGoldens: [0, 1] }, ours('p1', 'a.ts', [2])],
      goldens: 4,
    });
    // The second instrument covered one more reference comment than the pairwise verdicts on the same finding did.
    expect(filed.corpus.coveredGoldens).toBe(2);
    expect(filed.filed?.coveredGoldens).toBe(3);

    const pairwiseOnly = scoreSide({ findings: [ours('p1', 'a.ts', [0])], goldens: 4 });
    expect(pairwiseOnly.filed).toBeNull();
  });
});
