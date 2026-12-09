// **A second arithmetic is allowed only when it reproduces the first one, figure for figure.**
//
// `aacr-policy-sweep.mjs` re-scores a bench artifact because a cut is a decision over verdicts the artifact already owns,
// and a decision over owned data costs nothing to price. That is worth a second implementation of the *matching* - and it
// is worth nothing at all if the copy disagrees with the original, because then every row of §248's table is a number
// about this file rather than about the run.
//
// **So the test is a replay, not a unit test of arithmetic in the abstract.** Each artifact publishes `operatingPoints`:
// the cuts the bench itself scored with its own arithmetic, printed when the run finished. This file applies the
// artifact's own recorded steps to the artifact's own ranked findings with its own copy of the matching, and asserts the
// three numbers a reader would check - **emitted, true positives and F1** - land on the published value exactly.
//
// **The two rows that must match are the two the document quotes**: `shipped` (the headline every figure since §106 is
// filed under) and `previousShipped` (the point before §106, kept so a device can be told from a corpus that moved). A
// sweep that reproduces the headline and not the previous point has silently changed which rule it is comparing against.

import { describe, expect, it } from 'vitest';

import {
  POLICIES,
  halfOf,
  maximumMatching,
  rankSplitOf,
  readArtifact,
  ratios,
  sweep,
} from '../../../.github/scripts/aacr-policy-sweep.mjs';
// **The cut, from the source rather than from `dist/`.** The command line imports the built module; this test imports the
// file that compiles into it, because the unit-test job does not build anything and a test that needs a build to run is a
// test that runs in one job out of five. **The arithmetic under test is the same arithmetic** - the build is a copy.
import { applyEmissionPolicy } from '../../../packages/intelligence/src/review/emission-policy';

/** Both corpora, because a matcher that agrees on one and not the other is a matcher that agrees by luck. */
const CORPORA = [
  { label: 'AACR', path: 'benchmarks/aacr-run-47967866401-contract-shared.json', key: 'shipped' },
  { label: 'Martian', path: 'benchmarks/martian-bench.json', key: 'shipped' },
];

describe('the sweep reproduces every published operating point it claims to replay', () => {
  for (const corpus of CORPORA) {
    it(`agrees with ${corpus.label}'s own headline, to the finding`, () => {
      const loaded = readArtifact(corpus.path);
      const published = loaded.artifact.emissionRules?.['shipped']?.['point'];
      expect(published).toBeDefined();
      const row = sweep({ ...loaded, applyPolicy: applyEmissionPolicy }).rows[0];
      expect(row).toBeDefined();
      if (published === undefined) return;
      expect(row?.full.emitted).toBe(published.k);
      expect(row?.full.truePositives).toBe(published.truePositives);
      expect(row?.full.precision).toBeCloseTo(published.precision, 4);
      expect(row?.full.recall).toBeCloseTo(published.recall, 4);
      expect(row?.full.f1).toBeCloseTo(published.f1, 4);
    });

    it(`agrees with ${corpus.label}'s pre-§106 point where the corpus has one`, () => {
      const loaded = readArtifact(corpus.path);
      const published = loaded.artifact.emissionRules?.['previousShipped']?.['point'];
      // **A corpus that never published a previous point gets no previous row**, and asserting the absence is the point:
      // a sweep that invented one would print the full emission under a name that means "before §106".
      if (published === undefined) {
        expect(
          sweep({ ...loaded, applyPolicy: applyEmissionPolicy }).rows.some((row) =>
            row.policy.startsWith('previous'),
          ),
        ).toBe(false);
        return;
      }
      const row = sweep({ ...loaded, applyPolicy: applyEmissionPolicy }).rows[1];
      expect(row?.full.emitted).toBe(published.k);
      expect(row?.full.truePositives).toBe(published.truePositives);
      expect(row?.full.f1).toBeCloseTo(published.f1, 4);
    });
  }
});

describe('the matching is a matching, not a union', () => {
  it('gives one golden to one finding, so a second claimant does not count it twice', () => {
    // Two findings, one golden, both judged to describe it: the corpus credits the golden once.
    expect(maximumMatching([[0], [0]])).toBe(1);
    expect(maximumMatching([[0], [0], [0]])).toBe(1);
  });

  it('augments rather than walking greedily, which is the case a greedy walk gets wrong', () => {
    // The first finding can only take golden 0; the second can take 0 or 1. Greedy gives 0 to the first and then finds
    // both of the second's options taken - 1 credited. The maximum is 2, and it is reached by moving the first.
    expect(maximumMatching([[0], [0, 1]])).toBe(2);
    // And the ceiling is the goldens, not the findings: three findings over two goldens credit two.
    expect(maximumMatching([[0], [0, 1], [1]])).toBe(2);
  });

  it('counts nothing when no finding was judged to describe anything', () => {
    expect(maximumMatching([[], [], []])).toBe(0);
    expect(maximumMatching([])).toBe(0);
  });
});

describe('the ratios are derived from the counts rather than carried beside them', () => {
  it('computes precision over emissions and recall over the corpus, so the two denominators cannot be swapped', () => {
    const point = ratios({ emitted: 20, truePositives: 10, goldens: 40 });
    expect(point.falsePositives).toBe(10);
    expect(point.falseNegatives).toBe(30);
    expect(point.precision).toBeCloseTo(0.5, 6);
    expect(point.recall).toBeCloseTo(0.25, 6);
    expect(point.f1).toBeCloseTo(1 / 3, 6);
  });

  it('reports zero rather than NaN when a policy emits nothing', () => {
    const point = ratios({ emitted: 0, truePositives: 0, goldens: 10 });
    expect(point.precision).toBe(0);
    expect(point.f1).toBe(0);
  });
});

describe('the split is stable and the policies are named', () => {
  it('splits a pull request the same way on every machine, because the hash is of the URL', () => {
    const url = 'https://github.com/FreeCAD/FreeCAD/pull/19411';
    expect(halfOf(url)).toBe(halfOf(url));
    const halves = new Set(
      ['FreeCAD/FreeCAD', 'microsoft/typescript-go', 'calcom/cal.com', 'ClickHouse/ClickHouse'].map(
        (slug) => halfOf(`https://github.com/${slug}/pull/1`),
      ),
    );
    expect(halves.size).toBeGreaterThan(1);
  });

  it('names the two published points first, so the table opens with the figures a reader can check', () => {
    expect(POLICIES[0]?.steps).toBe('shipped');
    expect(POLICIES[1]?.steps).toBe('previous');
    for (const policy of POLICIES) {
      expect(policy.name.length).toBeGreaterThan(3);
    }
  });

  it('reads the steps out of the artifact rather than assuming them', () => {
    const loaded = readArtifact('benchmarks/aacr-run-47967866401-contract-shared.json');
    expect(loaded.shippedSteps.length).toBeGreaterThan(0);
    expect(loaded.shippedSteps.some((step) => step['kind'] === 'budget')).toBe(true);
  });
});

describe('one artifact can be two arms when the merge rule is a rank', () => {
  /** Two findings at one site, then a third that a different pull request owns. */
  const pulls = [
    {
      pr: 'https://example.test/a/pull/1',
      goldens: 2,
      findings: [
        {
          pr: 'https://example.test/a/pull/1',
          a: 0,
          matchedGoldens: [0],
          sameSiteRank: 0,
          category: 'bug',
          severity: 'high',
        },
        {
          pr: 'https://example.test/a/pull/1',
          a: 0,
          matchedGoldens: [1],
          sameSiteRank: 1,
          category: 'bug',
          severity: 'low',
        },
      ],
    },
    {
      pr: 'https://example.test/b/pull/2',
      goldens: 1,
      findings: [
        {
          pr: 'https://example.test/b/pull/2',
          a: 0,
          matchedGoldens: [0],
          sameSiteRank: 0,
          category: 'bug',
          severity: 'high',
        },
      ],
    },
  ];

  it('counts the pool and the subset that the shipped cap would have kept', () => {
    const split = rankSplitOf(pulls);
    expect(split.kept).toBe(3);
    expect(split.firstKept).toBe(2);
    expect(split.split).toBe(1);
    // **The subset keeps the pull requests**, not only the findings: a policy is scored per pull request, and a subset
    // that dropped an empty one would change the recall denominator.
    expect(split.pulls.map((pull) => pull.pr)).toEqual(pulls.map((pull) => pull.pr));
    expect(split.pulls[0]?.findings).toHaveLength(1);
  });

  it('prints the subset beside the pool only when the artifact carries a rank above zero', () => {
    const shipped = [{ kind: 'budget', k: 12 }];
    const withRanks = sweep({
      artifact: {},
      pulls,
      shippedSteps: shipped,
      previousSteps: [],
      applyPolicy: applyEmissionPolicy,
      splitPool: true,
    });
    expect(withRanks.pool).toEqual({ kept: 3, firstAtSite: 2, split: 1 });
    expect(withRanks.rows[0]?.firstAtSite?.emitted).toBe(2);

    // **A cap-1 artifact has no split and must not print one.** Every published artifact this repository owns is in this
    // state, and two identical columns under two names is a table inviting a reader to subtract them.
    const flat = sweep({
      artifact: {},
      pulls: pulls.map((pull) => ({
        ...pull,
        findings: pull.findings.map((finding) => ({ ...finding, sameSiteRank: 0 })),
      })),
      shippedSteps: shipped,
      previousSteps: [],
      applyPolicy: applyEmissionPolicy,
      splitPool: true,
    });
    expect(flat.pool).toBeUndefined();
    expect(flat.rows[0]?.firstAtSite).toBeUndefined();
  });
});
