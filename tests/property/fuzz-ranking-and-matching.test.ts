// @code-analyzer — Fuzzed invariants: ranking, matching, and diff reading
//
// **These are fast-check properties, not example tables.** The previous "property" suites ran a fixed list of inputs
// and called themselves property-based; `checks/raw/fuzzing.go` in OpenSSF Scorecard credits this language when a
// `.ts` file imports `fast-check`, and a comment claiming the library is not a fuzzer. Every property below states an
// invariant the production code must hold for *arbitrary* input, and fast-check shrinks any counterexample to a
// minimal one before failing.
//
// The three surfaces are the ones a ranking change can silently break:
//   1. `rankFindings` - a permutation of the input, ordered by `compareRankKeys`, deterministic, and indifferent to
//      arrival order except where two findings share a key (the second key is a tie-break, the third a stable one).
//   2. `maximumMatchingCount` / `topKCurve` - the graph property is permutation-invariant, the prefix curve is
//      monotone, and the two readings of the same matching cannot disagree.
//   3. `collectDiffFacts` / `coversAddedLine` - arbitrary text never throws, an interval is an interval, and widening
//      a range never turns a covered line uncovered.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  SEVERITY_ORDER,
  collectDiffFacts,
  compareRankKeys,
  coversAddedLine,
  maximumMatchingCount,
  matchedGoldenIndices,
  rankFindings,
  topKCurve,
  weighFinding,
} from '../../packages/intelligence/src/review/actionability.js';

import type {
  RankKey,
  LocatedFinding,
} from '../../packages/intelligence/src/review/actionability.js';
import type { ReviewCategory, Severity } from '@code-analyzer/shared';

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const CATEGORIES: ReviewCategory[] = [
  'bug',
  'security',
  'performance',
  'maintainability',
  'test',
  'style',
  'documentation',
  'architecture',
  'api',
  'other',
];

const findingArb = fc
  .record({
    path: fc.constantFrom('src/a.ts', 'src/b.ts', 'lib/c.py', ''),
    title: fc.string({ maxLength: 40 }),
    description: fc.string({ maxLength: 60 }),
    severity: fc.constantFrom(...SEVERITIES),
    category: fc.constantFrom(...CATEGORIES),
    lane: fc.constantFrom('maintainability', 'security', 'correctness', undefined),
    startLine: fc.integer({ min: -3, max: 30 }),
    endLine: fc.integer({ min: -3, max: 30 }),
    snippet: fc.option(fc.string({ maxLength: 30 }), { nil: undefined }),
    agreement: fc.option(fc.integer({ min: 0, max: 6 }), { nil: undefined }),
  })
  .map((raw): LocatedFinding => ({
    path: raw.path,
    finding: {
      startLine: raw.startLine,
      endLine: raw.endLine,
      severity: raw.severity,
      category: raw.category,
      title: raw.title,
      description: raw.description,
      suggestion: null,
      ...(raw.lane === undefined ? {} : { lane: raw.lane }),
      ...(raw.snippet === undefined ? {} : { snippet: raw.snippet }),
      ...(raw.agreement === undefined ? {} : { agreement: raw.agreement }),
    },
  }));

const diffLineArb = fc.constantFrom(
  'diff --git a/src/a.ts b/src/a.ts',
  'diff --git a/src/b.ts b/src/b.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,2 +1,4 @@',
  '@@ -10,0 +11,2 @@',
  '+const guarded = check(input);',
  '+return guarded;',
  '-const old = value;',
  ' ctx line',
  '+',
  '',
);

const diffArb = fc.array(diffLineArb, { maxLength: 24 }).map((lines) => lines.join('\n'));

const keyArb: fc.Arbitrary<RankKey> = fc.record({
  severityRank: fc.integer({ min: -1, max: 5 }),
  agreement: fc.option(fc.integer({ min: 1, max: 6 }), { nil: undefined }),
  pathCrowding: fc.integer({ min: 0, max: 10 }),
  score: fc.integer({ min: -20, max: 20 }).map((n) => n / 4),
  index: fc.integer({ min: 0, max: 50 }),
});

const agreementOf = (finding: { agreement?: number }): number =>
  typeof finding.agreement === 'number' && Number.isFinite(finding.agreement)
    ? Math.max(1, finding.agreement)
    : 1;

const matchesArb = fc.array(fc.array(fc.integer({ min: -2, max: 6 }), { maxLength: 4 }), {
  maxLength: 8,
});

const goldensArb = fc.integer({ min: 0, max: 6 });

const keyOf = (entry: LocatedFinding, facts: ReturnType<typeof collectDiffFacts>): string =>
  `${SEVERITY_ORDER[entry.finding.severity]}:${agreementOf(entry.finding)}:${weighFinding(entry, facts).score}`;

describe('fuzz: rankFindings preserves the set and orders by the five keys', () => {
  it('returns a permutation of the input, with a recomputable score and sorted keys', () => {
    fc.assert(
      fc.property(fc.array(findingArb, { maxLength: 12 }), diffArb, (items, diff) => {
        const before = items.slice();
        const facts = collectDiffFacts(diff);
        const ranked = rankFindings(items, facts);

        // The input array is not mutated.
        expect(items).toEqual(before);
        expect(ranked).toHaveLength(items.length);

        // Every input entry is in the output exactly once, at a distinct original index.
        const indices = ranked.map((entry) => entry.index).sort((a, b) => a - b);
        expect(indices).toEqual(items.map((_, index) => index));

        // The recorded score is exactly what weighFinding answers for that entry.
        for (const entry of ranked) {
          expect(entry.score).toEqual(weighFinding(items[entry.index]!, facts));
        }

        // Adjacent entries are in non-increasing lexicographic order: severity, agreement, path crowding, score,
        // then arrival.
        for (let i = 1; i < ranked.length; i += 1) {
          const prev = ranked[i - 1]!;
          const cur = ranked[i]!;
          const cmp = compareRankKeys(
            {
              severityRank: SEVERITY_ORDER[prev.finding.severity],
              agreement: agreementOf(prev.finding),
              pathCrowding: prev.pathCrowding,
              score: prev.score.score,
              index: prev.index,
            },
            {
              severityRank: SEVERITY_ORDER[cur.finding.severity],
              agreement: agreementOf(cur.finding),
              pathCrowding: cur.pathCrowding,
              score: cur.score.score,
              index: cur.index,
            },
          );
          expect(cmp).toBeLessThanOrEqual(0);
        }
      }),
      { numRuns: 150 },
    );
  });

  it('is deterministic for the same input and diff', () => {
    fc.assert(
      fc.property(fc.array(findingArb, { maxLength: 10 }), diffArb, (items, diff) => {
        const facts = collectDiffFacts(diff);
        const first = rankFindings(items, facts);
        const second = rankFindings(items.slice(), facts);
        expect(second).toEqual(first);
      }),
      { numRuns: 80 },
    );
  });

  it('does not depend on arrival order where the key pair differs', () => {
    fc.assert(
      fc.property(fc.array(findingArb, { maxLength: 10 }), diffArb, (items, diff) => {
        // Give each entry a unique title so identity survives a permutation.
        const tagged = items.map((item, index) => ({
          ...item,
          finding: { ...item.finding, title: `item-${index}` },
        }));
        const facts = collectDiffFacts(diff);

        // Only compare entries whose (severity, score) pair is unique among the input: otherwise arrival is the
        // documented tie-break and a permutation is entitled to change their order.
        const keyCounts = new Map<string, number>();
        for (const entry of tagged) {
          const k = keyOf(entry, facts);
          keyCounts.set(k, (keyCounts.get(k) ?? 0) + 1);
        }
        const uniqueKeys = new Set(
          [...keyCounts.entries()].filter(([, count]) => count === 1).map(([k]) => k),
        );

        const forward = rankFindings(tagged, facts)
          .filter((entry) => uniqueKeys.has(keyOf(entry, facts)))
          .map((entry) => entry.finding.title);
        const reversed = rankFindings(tagged.slice().reverse(), facts)
          .filter((entry) => uniqueKeys.has(keyOf(entry, facts)))
          .map((entry) => entry.finding.title);

        expect(reversed).toEqual(forward);
      }),
      { numRuns: 100 },
    );
  });
});

describe('fuzz: compareRankKeys is a strict total order', () => {
  it('is reflexive, antisymmetric and transitive', () => {
    fc.assert(
      fc.property(keyArb, keyArb, keyArb, (a, b, c) => {
        expect(compareRankKeys(a, a)).toBe(0);
        expect(Math.sign(compareRankKeys(a, b))).toBe(-Math.sign(compareRankKeys(b, a)));
        if (compareRankKeys(a, b) <= 0 && compareRankKeys(b, c) <= 0) {
          expect(compareRankKeys(a, c)).toBeLessThanOrEqual(0);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('answers zero only when all five keys are equal', () => {
    fc.assert(
      fc.property(keyArb, keyArb, (a, b) => {
        const equal = compareRankKeys(a, b) === 0;
        expect(equal).toBe(
          a.severityRank === b.severityRank &&
            (a.agreement ?? 1) === (b.agreement ?? 1) &&
            (a.pathCrowding ?? 0) === (b.pathCrowding ?? 0) &&
            a.score === b.score &&
            a.index === b.index,
        );
      }),
      { numRuns: 200 },
    );
  });

  it('reads agreement before crowding and score inside one severity', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1, max: 5 }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 6 }),
        (severityRank, agreeA, agreeB, crowdA, crowdB) => {
          const corroborated = {
            severityRank,
            agreement: agreeA,
            pathCrowding: crowdA,
            score: 0.1,
            index: 0,
          };
          const single = {
            severityRank,
            agreement: agreeB,
            pathCrowding: crowdB,
            score: 0.9,
            index: 1,
          };
          const expected = agreeA > agreeB ? -1 : agreeA < agreeB ? 1 : 0;
          if (expected !== 0)
            expect(Math.sign(compareRankKeys(corroborated, single))).toBe(expected);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('reads crowding before score inside one severity', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1, max: 5 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 20 }),
        (severityRank, crowdA, crowdB, score) => {
          const crowded = { severityRank, pathCrowding: crowdA, score: score / 4, index: 0 };
          const fresh = {
            severityRank,
            pathCrowding: crowdB,
            score: (20 - score) / 4,
            index: 1,
          };
          const expected = crowdA < crowdB ? -1 : crowdA > crowdB ? 1 : 0;
          if (expected !== 0) expect(Math.sign(compareRankKeys(crowded, fresh))).toBe(expected);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('fuzz: path crowding is a pure count over the un-crowded order', () => {
  it('assigns each finding the number of earlier same-path findings and never crowds an empty path', () => {
    fc.assert(
      fc.property(fc.array(findingArb, { maxLength: 14 }), diffArb, (items, diff) => {
        const facts = collectDiffFacts(diff);
        const ranked = rankFindings(items, facts);
        const unCrowded = items
          .map((item, index) => ({ item, index, score: weighFinding(item, facts).score }))
          .sort(
            (left, right) =>
              SEVERITY_ORDER[right.item.finding.severity] -
                SEVERITY_ORDER[left.item.finding.severity] ||
              agreementOf(right.item.finding) - agreementOf(left.item.finding) ||
              right.score - left.score ||
              left.index - right.index,
          );
        const seen = new Map<string, number>();
        const expected = new Map<number, number>();
        for (const entry of unCrowded) {
          const path = entry.item.path;
          const count = path === '' ? 0 : (seen.get(path) ?? 0);
          expected.set(entry.index, count);
          if (path !== '') seen.set(path, count + 1);
        }
        for (const entry of ranked) {
          expect(entry.pathCrowding).toBe(expected.get(entry.index));
          if (entry.path === '') expect(entry.pathCrowding).toBe(0);
        }
      }),
      { numRuns: 150 },
    );
  });

  it('gives the same crowding values to every permutation of the same findings', () => {
    fc.assert(
      fc.property(fc.array(findingArb, { maxLength: 10 }), diffArb, (items, diff) => {
        // **The count is a property of the set, not of the arrival order**: two permutations must assign the same
        // crowding to the same finding whenever the finding's severity and score are unique in the set.
        const tagged = items.map((item, index) => ({
          ...item,
          finding: { ...item.finding, title: `item-${index}` },
        }));
        const facts = collectDiffFacts(diff);
        // **Only findings whose (severity, score) key is unique** have a crowding count independent of arrival: two rows
        // that tie on both keys are ordered by arrival, so a permutation is entitled to swap which one is the first on
        // its path.
        const counts = new Map<string, number>();
        for (const entry of tagged) {
          const key = keyOf(entry, facts);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        const unique = new Set([...counts.entries()].filter(([, n]) => n === 1).map(([k]) => k));
        const keyOfEntry = (entry: LocatedFinding): string => keyOf(entry, facts);
        const crowdingByTitle = (list: LocatedFinding[]): Map<string, number> => {
          const ranked = rankFindings(list, facts);
          return new Map(
            ranked
              .filter((entry) => unique.has(keyOfEntry(entry)))
              .map((entry) => [entry.finding.title, entry.pathCrowding]),
          );
        };
        const forward = crowdingByTitle(tagged);
        const reversed = crowdingByTitle(tagged.slice().reverse());
        expect([...reversed.entries()].sort()).toEqual([...forward.entries()].sort());
      }),
      { numRuns: 100 },
    );
  });
});

describe('fuzz: matching and curve invariants', () => {
  it('the two readings of one matching agree and the owned set is well-formed', () => {
    fc.assert(
      fc.property(matchesArb, goldensArb, (matches, goldens) => {
        const count = maximumMatchingCount(matches, goldens);
        const owned = matchedGoldenIndices(matches, goldens);
        expect(owned).toHaveLength(count);
        expect(new Set(owned).size).toBe(owned.length);
        for (const golden of owned) {
          expect(golden).toBeGreaterThanOrEqual(0);
          expect(golden).toBeLessThan(goldens);
        }
        // No matching can own more goldens than there are goldens or than there are findings.
        expect(count).toBeLessThanOrEqual(Math.min(goldens, matches.length));
      }),
      { numRuns: 200 },
    );
  });

  it('the maximum matching is a graph property and ignores row order', () => {
    fc.assert(
      fc.property(matchesArb, goldensArb, (matches, goldens) => {
        const shuffled = fc.sample(
          fc.shuffledSubarray(matches, { minLength: matches.length, maxLength: matches.length }),
          1,
        )[0]!;
        expect(maximumMatchingCount(shuffled, goldens)).toBe(
          maximumMatchingCount(matches, goldens),
        );
      }),
      { numRuns: 120 },
    );
  });

  it('the curve is monotone, ends at the full matching, and every point is a valid rate', () => {
    fc.assert(
      fc.property(matchesArb, goldensArb, (matches, goldens) => {
        const curve = topKCurve(matches, goldens);
        expect(curve).toHaveLength(matches.length);
        if (matches.length === 0) return;
        for (let i = 0; i < curve.length; i += 1) {
          const at = curve[i]!;
          expect(at.k).toBe(i + 1);
          expect(at.truePositives + at.falsePositives).toBe(i + 1);
          expect(at.falseNegatives).toBe(Math.max(0, goldens - at.truePositives));
          expect(at.precision).toBeGreaterThanOrEqual(0);
          expect(at.precision).toBeLessThanOrEqual(1);
          expect(at.recall).toBeGreaterThanOrEqual(0);
          expect(at.recall).toBeLessThanOrEqual(1);
          expect(at.f1).toBeGreaterThanOrEqual(0);
          expect(at.f1).toBeLessThanOrEqual(1);
          if (i > 0) {
            expect(at.truePositives).toBeGreaterThanOrEqual(curve[i - 1]!.truePositives);
          }
        }
        const last = curve[curve.length - 1]!;
        expect(last.truePositives).toBe(maximumMatchingCount(matches, goldens));
      }),
      { numRuns: 120 },
    );
  });
});

describe('fuzz: arbitrary diff text never breaks the reader', () => {
  it('collectDiffFacts accepts arbitrary text and coversAddedLine is total and symmetric', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 200 }),
        fc.integer({ min: -20, max: 20 }),
        fc.integer({ min: -20, max: 20 }),
        fc.constantFrom('src/a.ts', 'src/b.ts', 'missing.ts', ''),
        (text, startLine, endLine, path) => {
          const facts = collectDiffFacts(text);

          // Non-integer or undefined bounds are never a covered line, and never throw.
          expect(coversAddedLine(facts, path, undefined, endLine)).toBe(false);
          expect(coversAddedLine(facts, path, startLine, undefined)).toBe(false);
          expect(coversAddedLine(facts, path, startLine + 0.5, endLine)).toBe(false);

          // An inverted interval is the same interval.
          expect(coversAddedLine(facts, path, startLine, endLine)).toBe(
            coversAddedLine(facts, path, endLine, startLine),
          );

          // A path the diff never mentions has no added lines.
          if (!facts.added.has(path)) {
            expect(coversAddedLine(facts, path, startLine, endLine)).toBe(false);
          }

          // Widening an interval never loses a covered line.
          if (coversAddedLine(facts, path, startLine, endLine)) {
            expect(coversAddedLine(facts, path, startLine - 1, endLine + 1)).toBe(true);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
