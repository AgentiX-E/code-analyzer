// @code-analyzer — A corroborated finding leads before a second comment on another file
//
// **What this file is about.** R-261 put breadth across paths ahead of the score, and R-262 moved the fold count
// `agreement` ahead of that breadth key: on the identical `504` comments and verdicts of the R-261 matrix, ordering by
// severity, then agreement, then path crowding, then score raises `k = 5` F1 from `0.3405` to `0.3549` and `k = 4`
// from `0.3360` to `0.3415`. A defect independently named by several passes is likelier to be a real defect than a
// single angle's view, so it leads even when it revisits a file the reader has already heard from.
//
// **The crowding count is stated so a re-cut can reproduce it.** Sort by the un-crowded order (severity, agreement,
// score, arrival), give each finding the number of earlier findings on the same path, then sort by severity, agreement,
// crowding, score, arrival. An absent or non-finite agreement reads as one, matching the score default.

import { describe, expect, it } from 'vitest';

import { collectDiffFacts, rankFindings, weighFinding } from '../actionability.js';

import type { LocatedFinding } from '../actionability.js';
import type { LLMFinding } from '../llm/prompts.js';

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,0 +1,3 @@',
  '+const total = read(input);',
  '+if (total > limit) {',
  '+  report(total);',
  'diff --git a/src/b.ts b/src/b.ts',
  '--- a/src/b.ts',
  '+++ b/src/b.ts',
  '@@ -1,0 +1,2 @@',
  '+const checked = validate(input);',
  '+return checked;',
].join('\n');

const facts = collectDiffFacts(DIFF);

const finding = (path: string, overrides: Partial<LLMFinding> = {}): LocatedFinding => ({
  path,
  finding: {
    startLine: 2,
    endLine: 2,
    severity: 'high',
    category: 'bug',
    title: 'Guard is missing around the limit comparison',
    description:
      '`limit` is never checked, so total can exceed it and report runs with a bad value.',
    suggestion: 'Add a check before the comparison: `if (limit > 0 && total > limit)`.',
    lane: 'security',
    ...overrides,
  },
});

describe('agreement is the second key of the ranking', () => {
  it('leads with a corroborated finding even when another file has a fresh single view', () => {
    const once = finding('src/b.ts', {
      title: 'single view on fresh file',
      agreement: 1,
    });
    const corroborated = finding('src/a.ts', {
      title: 'three passes agree',
      agreement: 3,
      description: 'maybe maybe this is unclear',
      suggestion: undefined,
    });
    expect(weighFinding(once, facts).score).toBeGreaterThan(
      weighFinding(corroborated, facts).score,
    );
    const ranked = rankFindings([once, corroborated], facts);
    expect(ranked.map((entry) => entry.finding.title)).toEqual([
      'three passes agree',
      'single view on fresh file',
    ]);
  });

  it('keeps severity ahead of agreement, so a critical single view still leads a high five-pass finding', () => {
    const mildCorroborated = finding('src/a.ts', {
      severity: 'high',
      agreement: 5,
      title: 'high five pass',
    });
    const critical = finding('src/b.ts', {
      severity: 'critical',
      agreement: 1,
      title: 'critical one pass',
    });
    const ranked = rankFindings([mildCorroborated, critical], facts);
    expect(ranked.map((entry) => entry.finding.title)).toEqual([
      'critical one pass',
      'high five pass',
    ]);
  });

  it('uses crowding and score only to order findings with the same agreement', () => {
    const firstA = finding('src/a.ts', { title: 'first on a', agreement: 2 });
    const secondA = finding('src/a.ts', {
      title: 'second on a',
      agreement: 2,
      description: 'The total value needs attention here.',
      suggestion: undefined,
    });
    const freshB = finding('src/b.ts', {
      title: 'fresh on b',
      agreement: 2,
      description: 'this could perhaps be improved somehow',
      suggestion: undefined,
    });
    expect(weighFinding(secondA, facts).score).toBeGreaterThan(weighFinding(freshB, facts).score);
    const ranked = rankFindings([firstA, secondA, freshB], facts);
    expect(ranked.map((entry) => entry.finding.title)).toEqual([
      'first on a',
      'fresh on b',
      'second on a',
    ]);
  });

  it('treats absent, zero and non-finite agreement as the same single view', () => {
    for (const agreement of [undefined, 0, Number.NaN]) {
      const corroborated = finding('src/a.ts', {
        title: 'two passes agree',
        agreement: 2,
      });
      const single = finding('src/b.ts', {
        title: 'single bad',
        ...(agreement === undefined ? {} : { agreement }),
      });
      const crowded = finding('src/b.ts', {
        title: 'single crowded',
        agreement: 1,
        description: 'vague',
        suggestion: undefined,
      });
      const ranked = rankFindings([crowded, single, corroborated], facts);
      // The corroborated finding leads by agreement; then among the two single views the fresh path leads the crowded
      // one, which only holds when the bad value read as agreement 1.
      expect(ranked.map((entry) => entry.finding.title)).toEqual([
        'two passes agree',
        'single bad',
        'single crowded',
      ]);
    }
  });

  it('is a pure function of the set, so a permutation reads the same order', () => {
    const items = [
      finding('src/a.ts', { title: 'a1', agreement: 1 }),
      finding('src/b.ts', { title: 'b1', agreement: 3 }),
      finding('src/a.ts', {
        title: 'a2',
        agreement: 2,
        startLine: 3,
        description: 'vague',
        suggestion: undefined,
      }),
      finding('src/b.ts', { title: 'b2', severity: 'critical', agreement: 1 }),
    ];
    const forward = rankFindings(items, facts).map((entry) => entry.finding.title);
    const reversed = rankFindings(items.slice().reverse(), facts).map(
      (entry) => entry.finding.title,
    );
    expect(reversed).toEqual(forward);
  });
});
