// @code-analyzer — Severity is the first key of the ranking, and actionability breaks its ties
//
// **What this file is about.** The ranking used to be a single additive score in which severity was worth at most
// `0.12` - less than the `0.5` that being grounded and proposing a change are worth together - so a well-phrased reading
// of a cosmetic problem outranked a badly-phrased reading of a critical one. **The Martian matrix says that is the wrong
// trade**: over `512` recorded comments, the share carrying a golden falls `0.750` (critical) / `0.371` (high) /
// `0.129` (medium) / `0.024` (low), a factor of thirty-one between the ends of one four-valued field that the ranker was
// treating as a rounding term.
//
// **So the order becomes a lexicographic one and the additive score becomes its tie-break.** That is a real change of
// policy and not a re-weighting: a `low` comment that is grounded, quotes the diff and proposes a replacement now sits
// behind a `critical` comment that does none of those things. **The test states that trade explicitly** rather than
// asserting only that the new order is sorted, because a test that only checked monotonicity would pass on the old
// ranking too.

import { describe, expect, it } from 'vitest';

import { collectDiffFacts, rankFindings, weighFinding } from '../actionability.js';

import type { LocatedFinding } from '../actionability.js';
import type { LLMFinding } from '../llm/prompts.js';

/**
 * One file, one hunk: new-file lines 11, 12 and 13 are added, 10 and 14 are context.
 *
 * The distinction matters here, because `grounded` is what separates the two comments in the first case below and it is
 * exactly the term that used to outrank severity.
 */
const ONE_FILE = [
  'diff --git a/src/geom.ts b/src/geom.ts',
  'index 1111111..2222222 100644',
  '--- a/src/geom.ts',
  '+++ b/src/geom.ts',
  '@@ -10,5 +10,8 @@',
  ' const angle = compute();',
  '+const total = angle * 2;',
  '+if (total > limit) {',
  '+  report(total);',
  ' }',
];

const facts = collectDiffFacts(ONE_FILE.join('\n'));

const at = (overrides: Partial<LLMFinding> = {}): LocatedFinding => ({
  finding: {
    startLine: 12,
    endLine: 12,
    severity: 'high',
    category: 'bug',
    title: 'Guard is missing around limit comparison',
    description:
      '`limit` is never checked, so total can exceed it and report is called on a bad value.',
    suggestion: 'Add a check before the comparison: `if (limit > 0 && total > limit)`.',
    ...overrides,
  },
  path: 'src/geom.ts',
});

describe('severity is the first key of the ranking', () => {
  it('puts the worst reading ahead of the best-phrased mild one, which the additive score did not', () => {
    // **The mild one is the ideal comment and the worse one is the poor comment**: grounded, quoting, with a
    // replacement against ungrounded, unquoted, no suggestion. The additive score prefers the first by `0.58`; the
    // matrix says the second is thirty times likelier to carry a golden.
    const mild = at({ severity: 'low', startLine: 12, endLine: 12 });
    const severe = at({
      severity: 'critical',
      startLine: 14,
      endLine: 14,
      description: 'this looks risky',
      suggestion: undefined,
    });

    expect(weighFinding(mild, facts).score).toBeGreaterThan(weighFinding(severe, facts).score);

    const ranked = rankFindings([mild, severe], facts);
    expect(ranked.map((entry) => entry.finding.severity)).toEqual(['critical', 'low']);
  });

  it('orders the four severities worst-first regardless of how well each is phrased', () => {
    const order: LLMFinding['severity'][] = ['low', 'medium', 'high', 'critical'];
    // Every comment is the same sentence at the same line, so nothing but severity can separate them.
    const ranked = rankFindings(
      order.map((severity) => at({ severity })),
      facts,
    );
    expect(ranked.map((entry) => entry.finding.severity)).toEqual([
      'critical',
      'high',
      'medium',
      'low',
    ]);
  });

  it('breaks a severity tie by the additive score, so actionability still decides inside a class', () => {
    // Same severity, same line: one quotes the added line and proposes a replacement, the other does neither.
    const actionable = at({ severity: 'high', startLine: 12, endLine: 12 });
    const vague = at({
      severity: 'high',
      startLine: 14,
      endLine: 14,
      description: 'this could perhaps be improved somehow',
      suggestion: undefined,
    });
    const ranked = rankFindings([vague, actionable], facts);
    expect(ranked.map((entry) => entry.finding.startLine)).toEqual([12, 14]);
  });

  it('breaks a full tie by input order, so two runs of the same input agree', () => {
    const first = at({ severity: 'medium' });
    const second = at({ severity: 'medium' });
    expect(rankFindings([first, second], facts).map((entry) => entry.index)).toEqual([0, 1]);
    expect(rankFindings([second, first], facts).map((entry) => entry.index)).toEqual([0, 1]);
  });

  it('is deterministic across repeated calls and returns nothing for nothing', () => {
    const items = [
      at({ severity: 'low' }),
      at({ severity: 'critical' }),
      at({ severity: 'medium' }),
    ];
    expect(rankFindings(items, facts).map((entry) => entry.finding.severity)).toEqual(
      rankFindings(items, facts).map((entry) => entry.finding.severity),
    );
    expect(rankFindings([], facts)).toEqual([]);
  });

  it('keeps the score on every entry, because the tie-break is read from it and a reader quotes it', () => {
    const ranked = rankFindings([at({ severity: 'low' }), at({ severity: 'high' })], facts);
    for (const entry of ranked) expect(entry.score.score).toBeGreaterThanOrEqual(0);
    expect(ranked.every((entry) => typeof entry.index === 'number')).toBe(true);
  });
});
