// @code-analyzer — A second comment on one file waits behind the first on another
//
// **What this file is about.** Severity is the first key of the ranking (R-259); inside one severity class the additive
// score was the only tie-break, so a strong second comment about a file the reader has already heard from still
// preceded a weaker comment about a file nobody had mentioned. **The Martian matrix says that is the wrong trade at a
// small budget**: on the identical `510` comments and verdicts, ordering within a severity by how crowded the path
// already is (severity, then path crowding, then score, then arrival) raises `k = 3` F1 from `0.2928` to `0.3115`
// (`+0.0187`, `47` to `50` credited goldens) and `k = 4` from `0.2919` to `0.3081`, while leaving `k = 12` untouched
// because every comment is kept there.
//
// **The crowding count is stated so a re-cut can reproduce it.** Sort by the un-crowded order (severity, score,
// arrival), give each finding the number of earlier findings on the same path, then sort by severity, crowding, score,
// arrival. It is a pure function of the set, and an empty path is not a file and never crowds.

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

describe('path crowding is the second key of the ranking', () => {
  it('moves a strong second comment on one file behind a weak first comment on another', () => {
    // **The trade, stated with numbers.** `first` and `second` are both on `src/a.ts` and both score well; `other` is
    // on `src/b.ts` and is the weakest of the three. Under the score-first tie-break `second` would precede `other`;
    // the matrix says the reader should hear from `src/b.ts` before hearing a second time about `src/a.ts`.
    const first = finding('src/a.ts', { title: 'first on a' });
    const second = finding('src/a.ts', {
      title: 'second on a',
      description: 'The total value needs attention here.',
      suggestion: undefined,
    });
    const other = finding('src/b.ts', {
      title: 'first on b',
      description: 'this could perhaps be improved somehow',
      suggestion: undefined,
    });
    expect(weighFinding(second, facts).score).toBeGreaterThan(weighFinding(other, facts).score);

    const ranked = rankFindings([first, second, other], facts);
    expect(ranked.map((entry) => entry.finding.title)).toEqual([
      'first on a',
      'first on b',
      'second on a',
    ]);
    expect(ranked.find((entry) => entry.finding.title === 'second on a')?.pathCrowding).toBe(1);
    expect(ranked.find((entry) => entry.finding.title === 'first on b')?.pathCrowding).toBe(0);
  });

  it('keeps severity ahead of breadth, so a severe second comment still leads a mild fresh one', () => {
    const critical = finding('src/a.ts', { severity: 'critical', title: 'critical one' });
    const criticalAgain = finding('src/a.ts', {
      severity: 'critical',
      title: 'critical two',
      description: 'vague',
      suggestion: undefined,
    });
    const mild = finding('src/b.ts', { severity: 'high', title: 'high fresh' });
    const ranked = rankFindings([mild, criticalAgain, critical], facts);
    expect(ranked.map((entry) => entry.finding.title)).toEqual([
      'critical one',
      'critical two',
      'high fresh',
    ]);
  });

  it('keeps the score order among equally fresh comments, and among comments on one path', () => {
    const strongA = finding('src/a.ts', { title: 'strong a' });
    const weakA = finding('src/a.ts', {
      title: 'weak a',
      description: 'vague',
      suggestion: undefined,
    });
    const strongB = finding('src/b.ts', { title: 'strong b' });
    const weakB = finding('src/b.ts', {
      title: 'weak b',
      description: 'vague',
      suggestion: undefined,
    });
    const ranked = rankFindings([weakA, weakB, strongA, strongB], facts);
    // **Crowding 0 first, score inside it; then crowding 1, score inside it** - on two paths the same score decides
    // where the paths are equally fresh.
    expect(ranked.map((entry) => entry.finding.title)).toEqual([
      'strong a',
      'strong b',
      'weak a',
      'weak b',
    ]);
  });

  it('never crowds an empty path, because there is no file to revisit', () => {
    const strong = finding('', { title: 'strong' });
    const weak = finding('', {
      title: 'weak',
      description: 'vague',
      suggestion: undefined,
    });
    const ranked = rankFindings([weak, strong], facts);
    expect(ranked.map((entry) => entry.finding.title)).toEqual(['strong', 'weak']);
    expect(ranked.every((entry) => entry.pathCrowding === 0)).toBe(true);
  });

  it('is a pure function of the set, so a permutation reads the same order', () => {
    const items = [
      finding('src/a.ts', { title: 'a1' }),
      finding('src/b.ts', { title: 'b1' }),
      finding('src/a.ts', {
        title: 'a2',
        startLine: 3,
        description: 'vague',
        suggestion: undefined,
      }),
      finding('src/b.ts', { title: 'b2', severity: 'critical' }),
    ];
    const forward = rankFindings(items, facts).map((entry) => entry.finding.title);
    const reversed = rankFindings(items.slice().reverse(), facts).map(
      (entry) => entry.finding.title,
    );
    expect(reversed).toEqual(forward);
  });
});
