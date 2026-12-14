/**
 * **The same verdicts in a new order is a different question, and it costs nothing to ask.**
 *
 * `orderedBy` and `byRecordedRankKey` exist so that a ranking change can be priced against verdicts a dispatch already
 * bought. **The pair of assertions that carries the claim is one test, not two**: a re-order leaves the *maximum
 * matching* of the full row set untouched - it is a property of the bipartite graph and not of the listing - while it
 * changes the *greedy* count, which is exactly the order-dependence §285 removed from the metric. **A test that only
 * checked the first would pass on a no-op, and a test that only checked the second would pass on a broken sort.**
 *
 * **And the boundaries are asserted rather than assumed**: rows arrive without the recorded keys (every matrix written
 * before R-259), a comparator has to be stable on a full tie, and a budget is per pull request so no ordering may reach
 * across one.
 */
import { describe, expect, it } from 'vitest';

import {
  byCorroboratedRankKey,
  byCrowdedRankKey,
  byLegacyRankKey,
  byRecordedRankKey,
  candidateRowOf,
  ceilingOf,
  curveOf,
  greedyCount,
  matchingOf,
  orderedBy,
  shippedOf,
} from '../../../scripts/lib/judge-matrix.mjs';

import type { MatrixArmView, MatrixRow } from '../../../scripts/lib/judge-matrix.mjs';

/** A row with its verdicts and, on request, the two keys a ranker records. */
function row(
  index: number,
  matches: number[],
  keys: { severityRank?: number | null; score?: number | null; agreement?: number } = {},
): MatrixRow {
  return {
    i: index,
    text: `comment ${String(index)}`,
    path: null,
    line: null,
    lane: '',
    severity: '',
    severityRank: keys.severityRank ?? null,
    score: keys.score ?? null,
    evidence: {
      grounded: false,
      proposesChange: false,
      quotesDiff: false,
      namesSymbol: false,
      hedged: false,
      agreement: keys.agreement ?? 1,
    },
    matches,
    unanswered: 0,
  };
}

/** One arm over the given pull requests, each of which is a fresh list of rows. */
function armOf(pulls: MatrixRow[][], goldens: number): MatrixArmView {
  return {
    tool: 'ours',
    goldens,
    pullRequests: pulls.map((rows, at) => ({
      pr: `pr-${String(at)}`,
      goldens,
      ranked: true,
      rows,
    })),
  };
}

describe('orderedBy', () => {
  it('changes the greedy count and leaves the maximum matching where it was, which is what makes a re-cut free', () => {
    // **The smallest counterexample to the walk, and the reason the metric is a matching.** Row 0 can take either golden;
    // row 1 can only take golden 0. Read in that order the first-match walk gives golden 0 to row 0 and leaves row 1
    // with nothing, so it credits **one** of the two goldens that are reachable - which is exactly the under-count §285
    // removed. Read in the other order it credits both. The matching credits both either way, because it is a property
    // of the pair set and not of the listing.
    const rows = [row(0, [0, 1]), row(1, [0])];
    const arm = armOf([rows], 2);

    const before = greedyCount(arm.pullRequests[0]?.rows ?? []);
    const reversed = orderedBy(arm, (_left, leftAt, _right, rightAt) => rightAt - leftAt);
    const after = greedyCount(reversed.pullRequests[0]?.rows ?? []);

    expect(before).toBe(1);
    expect(after).toBe(2);
    expect(reversed.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([1, 0]);
    // **The metric is the invariant**: two goldens reachable, two credited, in both orders.
    expect(matchingOf(rows).truePositives).toBe(2);
    expect(shippedOf(reversed).truePositives).toBe(shippedOf(arm).truePositives);
  });

  it('spends a budget in the order it was given, so the same rows at k=1 read differently', () => {
    // Row 1 carries a golden and row 0 does not; at a budget of one, arrival order misses it entirely.
    const rows = [row(0, []), row(1, [0])];
    const arm = armOf([rows], 1);
    expect(curveOf(arm, [1])[0]?.truePositives).toBe(0);

    const reordered = orderedBy(arm, (left, leftAt, right, rightAt) => {
      const key = (entry: MatrixRow): number => ((entry.matches?.length ?? 0) > 0 ? 1 : 0);
      return key(right) - key(left) || leftAt - rightAt;
    });
    expect(curveOf(reordered, [1])[0]?.truePositives).toBe(1);
  });

  it('breaks a full tie by arrival, so two runs of the same record agree', () => {
    const rows = [
      row(0, [0], { severityRank: 3, score: 0.5 }),
      row(1, [0], { severityRank: 3, score: 0.5 }),
    ];
    const reordered = orderedBy(armOf([rows], 1), byRecordedRankKey);
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 1]);
  });

  it('keeps a row with no recorded key where it was rather than promoting or demoting it', () => {
    // **An arm that does not score itself has no ranking to re-cut.** Every key is absent, every comparison is zero, and
    // the arrival index decides - which is the emitted order, stated rather than invented.
    const rows = [row(0, [0]), row(1, [1]), row(2, [])];
    const reordered = orderedBy(armOf([rows], 2), byRecordedRankKey);
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 1, 2]);
  });

  it('never moves a row across a pull request, because a budget is per pull request', () => {
    const arm = armOf(
      [
        [row(0, [], { severityRank: 1, score: 0.1 })],
        [row(1, [], { severityRank: 4, score: 0.9 })],
      ],
      1,
    );
    const reordered = orderedBy(arm, byRecordedRankKey);
    expect(reordered.pullRequests.map((pull) => pull.rows.map((entry) => entry.i))).toEqual([
      [0],
      [1],
    ]);
  });

  it('leaves the ceiling alone, because a bound over all rows cannot depend on their order', () => {
    const rows = [
      row(0, [0], { severityRank: 1 }),
      row(1, [0, 1], { severityRank: 4 }),
      row(2, [1], { severityRank: 2 }),
    ];
    const arm = armOf([rows], 2);
    expect(ceilingOf(orderedBy(arm, byRecordedRankKey), [1, 2, 3])).toEqual(
      ceilingOf(arm, [1, 2, 3]),
    );
  });
});

describe('byRecordedRankKey', () => {
  it('reads severity before score, so a worse reading is kept over a better-phrased mild one', () => {
    const severe = row(0, [], { severityRank: 4, score: 0.1 });
    const mild = row(1, [], { severityRank: 1, score: 0.9 });
    const reordered = orderedBy(armOf([[mild, severe]], 1), byRecordedRankKey);
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 1]);
  });

  it('reads the score inside a severity class', () => {
    const weaker = row(0, [], { severityRank: 3, score: 0.2 });
    const stronger = row(1, [], { severityRank: 3, score: 0.8 });
    const reordered = orderedBy(armOf([[weaker, stronger]], 1), byRecordedRankKey);
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([1, 0]);
  });

  it('sorts a row that records a null key behind one that records a zero', () => {
    // **`null` is "this arm does not score", and `0` is "it scored nothing".** The two are different states and a
    // comparator that collapsed them would rank an unmeasured comment as a measured empty one.
    const absent = row(0, [], { severityRank: null, score: null });
    const zeroed = row(1, [], { severityRank: 0, score: 0 });
    const reordered = orderedBy(armOf([[absent, zeroed]], 1), byRecordedRankKey);
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([1, 0]);
  });

  it('is a total order on the three keys, so any shuffle of the same rows lands in one place', () => {
    const rows = [
      row(0, [], { severityRank: 2, score: 0.4 }),
      row(1, [], { severityRank: 4, score: 0.1 }),
      row(2, [], { severityRank: 2, score: 0.7 }),
      row(3, [], { severityRank: 1, score: 0.9 }),
    ];
    const shuffles = [
      rows,
      [...rows].reverse(),
      [rows[2], rows[0], rows[3], rows[1]] as MatrixRow[],
    ];
    for (const start of shuffles) {
      const reordered = orderedBy(armOf([start], 1), byRecordedRankKey);
      // The rank orders the groups; inside rank `2` the score decides, and the two rows that share nothing else keep
      // their relative arrival position. **Every shuffle has to read the same two lists.**
      expect(reordered.pullRequests[0]?.rows.map((entry) => entry.severityRank)).toEqual([
        4, 2, 2, 1,
      ]);
      expect(reordered.pullRequests[0]?.rows.map((entry) => entry.score)).toEqual([
        0.1, 0.7, 0.4, 0.9,
      ]);
    }
  });
});

describe('byLegacyRankKey', () => {
  it('reads the additive score before severity, which is the policy R-259 replaced', () => {
    // **The same two comments the new comparison reads the other way.** This is what makes the change measurable on one
    // purchase: the old policy puts the well-phrased mild comment first, the new one puts the critical first, and both
    // orders are derivable from the same two rows.
    const severeButVague = row(0, [], { severityRank: 4, score: 0.1, agreement: 1 });
    const mildButGrounded = row(1, [], { severityRank: 1, score: 0.72, agreement: 1 });

    const legacy = orderedBy(armOf([[severeButVague, mildButGrounded]], 1), byLegacyRankKey);
    const current = orderedBy(armOf([[severeButVague, mildButGrounded]], 1), byRecordedRankKey);

    expect(legacy.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([1, 0]);
    expect(current.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 1]);
  });

  it('breaks a score tie by agreement, then by severity, exactly as the old comparator did', () => {
    const shared = row(0, [], { severityRank: 1, score: 0.4, agreement: 1 });
    const corroborated = row(1, [], { severityRank: 1, score: 0.4, agreement: 3 });
    const corroboratedSevere = row(2, [], { severityRank: 4, score: 0.4, agreement: 3 });

    const legacy = orderedBy(
      armOf([[shared, corroborated, corroboratedSevere]], 1),
      byLegacyRankKey,
    );
    // Agreement outranks severity under the old policy, so the two corroborated rows lead and severity orders them.
    expect(legacy.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([2, 1, 0]);
  });

  it('falls back to arrival on a matrix that records no score, so the column is not an invented order', () => {
    const rows = [row(0, []), row(1, []), row(2, [])];
    const legacy = orderedBy(armOf([rows], 1), byLegacyRankKey);
    expect(legacy.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 1, 2]);
  });
});

describe('candidateRowOf', () => {
  it('carries the rank keys through every shape a candidate arrives in', () => {
    // **One mapping point, because there were four and each dropped something.** The matrix's rank keys travelled from
    // the harness into `candidates.json` and were then lost by the *third* copy of this map - the one that reads our own
    // file - which is why the R-259 dispatch recorded `score` and `severityRank` on every candidate and shipped a matrix
    // with neither. **A field that has to be remembered in four places is remembered in three.**
    const written = candidateRowOf({
      text: 'the guard reads an unvalidated value',
      path: 'src/geom.ts',
      line: 12,
      lane: 'security',
      severity: 'high',
      severityRank: 3,
      score: 0.71,
      evidence: {
        grounded: true,
        proposesChange: true,
        quotesDiff: true,
        namesSymbol: false,
        hedged: false,
        agreement: 2,
      },
    });
    expect(written).toMatchObject({
      text: 'the guard reads an unvalidated value',
      path: 'src/geom.ts',
      line: 12,
      lane: 'security',
      severity: 'high',
      severityRank: 3,
      score: 0.71,
    });
    expect(written.evidence?.agreement).toBe(2);
  });

  it('turns a bare sentence into a row with no location and no score, rather than dropping it', () => {
    // **Their `review.candidates` is a list of strings**, and a comparison that discarded those would report a
    // field-wide silence - which is the defect the fallback in `candidatesFor` exists to prevent.
    expect(candidateRowOf('a comment with no row')).toMatchObject({
      text: 'a comment with no row',
      path: null,
      line: null,
      lane: '',
      severity: '',
      severityRank: null,
      score: null,
      evidence: null,
    });
  });

  it('keeps a null score as null rather than as zero, because an absent measurement is not an empty one', () => {
    const theirs = candidateRowOf({ text: 'their comment', score: null, severityRank: null });
    expect(theirs.score).toBeNull();
    expect(theirs.severityRank).toBeNull();
  });
});

describe('byCrowdedRankKey', () => {
  it('puts the weak first comment on a fresh file ahead of a strong second comment on a crowded one', () => {
    // **The breadth trade inside one severity class.** Rows 0 and 1 are on the same path; row 2 is on a fresh path.
    // The un-crowded order gives row 0 crowding 0, row 1 crowding 1 and row 2 crowding 0, so the breadth order is
    // row 0, row 2, row 1 even though row 1 scores above row 2.
    const rows = [
      { ...row(0, [], { severityRank: 3, score: 0.8 }), path: 'src/a.ts' },
      { ...row(1, [], { severityRank: 3, score: 0.7 }), path: 'src/a.ts' },
      { ...row(2, [], { severityRank: 3, score: 0.1 }), path: 'src/b.ts' },
    ];
    const crowded = byCrowdedRankKey(armOf([rows], 1));
    expect(crowded.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 2, 1]);
  });

  it('keeps the score order on equally fresh paths and inside one path', () => {
    const rows = [
      { ...row(0, [], { severityRank: 3, score: 0.2 }), path: 'src/a.ts' },
      { ...row(1, [], { severityRank: 3, score: 0.9 }), path: 'src/b.ts' },
      { ...row(2, [], { severityRank: 3, score: 0.5 }), path: 'src/a.ts' },
      { ...row(3, [], { severityRank: 3, score: 0.4 }), path: 'src/b.ts' },
    ];
    const crowded = byCrowdedRankKey(armOf([rows], 1));
    expect(crowded.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([1, 2, 3, 0]);
  });

  it('never crowds an empty path, because there is no file to revisit', () => {
    const rows = [
      { ...row(0, [], { severityRank: 3, score: 0.2 }), path: null },
      { ...row(1, [], { severityRank: 3, score: 0.9 }), path: '' },
    ];
    const crowded = byCrowdedRankKey(armOf([rows], 1));
    expect(crowded.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([1, 0]);
  });

  it('keeps the order of severity classes the arm already held', () => {
    // **Only the order inside a class is re-cut**, so a matrix written under an older ordering is not moved on two axes
    // at once: a low-severity row stays where it was relative to a critical one.
    const rows = [
      { ...row(0, [], { severityRank: 1, score: 0.9 }), path: 'src/a.ts' },
      { ...row(1, [], { severityRank: 4, score: 0.1 }), path: 'src/b.ts' },
    ];
    const crowded = byCrowdedRankKey(armOf([rows], 1));
    expect(crowded.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 1]);
  });

  it('returns an arm with no recorded rank keys untouched, because it has no ranking to re-cut', () => {
    const arm = armOf([[row(0, [0]), row(1, [1]), row(2, [])]], 2);
    expect(byCrowdedRankKey(arm)).toBe(arm);
  });
});

describe('byCorroboratedRankKey', () => {
  it('puts a corroborated second comment ahead of an uncorroborated comment on a fresh path', () => {
    const singleFresh = {
      ...row(0, [], { severityRank: 3, score: 0.8, agreement: 1 }),
      path: 'src/b.ts',
    };
    const corroborated = {
      ...row(1, [], { severityRank: 3, score: 0.2, agreement: 3 }),
      path: 'src/a.ts',
    };
    const reordered = byCorroboratedRankKey(armOf([[singleFresh, corroborated]], 1));
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([1, 0]);
  });

  it('keeps severity ahead of agreement', () => {
    const criticalSingle = {
      ...row(0, [], { severityRank: 4, score: 0.1, agreement: 1 }),
      path: 'src/a.ts',
    };
    const highCorroborated = {
      ...row(1, [], { severityRank: 3, score: 0.9, agreement: 5 }),
      path: 'src/b.ts',
    };
    const reordered = byCorroboratedRankKey(armOf([[highCorroborated, criticalSingle]], 1));
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 1]);
  });

  it('applies crowding and score only to rows with the same agreement', () => {
    const rows = [
      { ...row(0, [], { severityRank: 3, score: 0.8, agreement: 2 }), path: 'src/a.ts' },
      { ...row(1, [], { severityRank: 3, score: 0.7, agreement: 2 }), path: 'src/a.ts' },
      { ...row(2, [], { severityRank: 3, score: 0.1, agreement: 2 }), path: 'src/b.ts' },
    ];
    const reordered = byCorroboratedRankKey(armOf([rows], 1));
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([0, 2, 1]);
  });

  it('reads an absent or non-finite agreement as one, matching the product default', () => {
    const rows = [
      { ...row(0, [], { severityRank: 3, score: 0.5 }), path: 'src/a.ts', evidence: null },
      { ...row(1, [], { severityRank: 3, score: 0.5, agreement: 2 }), path: 'src/b.ts' },
    ];
    const reordered = byCorroboratedRankKey(armOf([rows], 1));
    expect(reordered.pullRequests[0]?.rows.map((entry) => entry.i)).toEqual([1, 0]);
  });

  it('returns an arm with no recorded rank keys untouched', () => {
    const arm = armOf([[row(0, [0]), row(1, [1])]], 2);
    expect(byCorroboratedRankKey(arm)).toBe(arm);
  });
});
