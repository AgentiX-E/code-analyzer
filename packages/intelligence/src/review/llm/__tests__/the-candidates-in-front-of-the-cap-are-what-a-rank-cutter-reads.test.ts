// @code-analyzer/intelligence — the candidates in front of the cap are what a rank-cutter reads
//
// **Why the emitted list is not enough.** R-262 paid for the lesson: the product ranks before the twelve-comment cap, so
// changing the ranking changes *which* comments are emitted - a selection curve over the emitted rows can only reorder
// what survived. **To price a ranking change at zero**, a record needs every candidate the lanes produced before the
// slice, in the engine's earned order, with the keys that order spent. The engine already computes that list in
// `rankFindings`; this file asserts it is reported beside the emitted slice rather than discarded.
//
// **Three shapes, one contract.** A pull request reports its full ranked list; a pull request with no sections reports
// an empty one (never the previous request's); the single-file scope reports `null`, because it spends per-lane slots
// and never ranks.

import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../llm-review-engine.js';

import type { DiffSection } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';

const SECTION: DiffSection = {
  path: 'src/load.ts',
  diffText: [
    'diff --git a/src/load.ts b/src/load.ts',
    '--- a/src/load.ts',
    '+++ b/src/load.ts',
    '@@ -1,0 +1,12 @@',
    ...Array.from(
      { length: 12 },
      (_, index) => `+const value${String(index + 1)} = read(${String(index + 1)});`,
    ),
  ].join('\n'),
};

/**
 * Three lanes, three distinct findings, one call each: a low finding names no action, a high finding quotes a line and
 * suggests a replacement, and a critical finding grounds a change - so the earned order is the reverse of the arrival
 * order and the cap at one drops two candidates the record still has to keep.
 */
class ThreeLanes implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  private call = 0;

  async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    const answer = this.call;
    this.call += 1;
    const findings =
      answer === 0
        ? [
            {
              path: 'src/load.ts',
              startLine: 1,
              endLine: 1,
              severity: 'low',
              category: 'bug',
              title: 'This might possibly be an ordering problem',
              description: 'It could perhaps matter in some situations that are hard to describe.',
              suggestion: null,
            },
          ]
        : answer === 1
          ? [
              {
                path: 'src/load.ts',
                startLine: 5,
                endLine: 5,
                severity: 'high',
                category: 'bug',
                title: 'read(5) skips the bounds check added above it',
                description:
                  'The newly added line `const value5 = read(5);` reads before validating the index.',
                suggestion: '```suggestion\nconst value5 = read(Math.min(5, limit));\n```',
              },
            ]
          : [
              {
                path: 'src/load.ts',
                startLine: 9,
                endLine: 9,
                severity: 'critical',
                category: 'security',
                title: 'read(9) is called with the raw index before the bounds check',
                description:
                  'The added line `const value9 = read(9);` passes an unbounded index to the reader.',
                suggestion: '```suggestion\nconst value9 = read(Math.min(9, limit));\n```',
              },
            ];
    return {
      content: JSON.stringify({ findings }),
      model: this.model,
      usage: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
      createdAt: '2026-12-15T00:00:00.000Z',
      finishReason: 'stop',
    };
  }

  async completeWithTools(
    prompt: string,
    _tools: unknown[],
    options?: CompletionOptions,
  ): Promise<CompletionResult> {
    return this.complete(prompt, options);
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }
}

async function reviewAtBudget(budget?: number) {
  const engine = new LLMReviewEngine(new ThreeLanes(), {
    dedupThreshold: 1,
    lanes: ['security', 'testing', 'maintainability'],
  });
  const results = await engine.reviewPullRequest(
    [SECTION],
    budget === undefined ? {} : { maxFindingsPerPullRequest: budget },
  );
  return {
    engine,
    emitted: results
      .filter((result) => result.success)
      .flatMap((result) => result.findings)
      .map((finding) => finding.title),
  };
}

describe('the engine reports every candidate the cap saw in the order it earned', () => {
  it('keeps the dropped candidates beside the emitted slice, in the engine’s earned order', async () => {
    const { engine, emitted } = await reviewAtBudget(1);
    const ranked = engine.lastRanked;
    expect(ranked).not.toBeNull();
    expect(ranked).toHaveLength(3);
    // **Three distinct arrivals, one record each**, and the arrival positions are the input order the tie-break uses.
    expect(new Set((ranked ?? []).map((entry) => entry.finding.title)).size).toBe(3);
    expect((ranked ?? []).map((entry) => entry.index).sort()).toEqual([0, 1, 2]);
    // **The critical finding earned the only slot**, so the emitted slice is its prefix and the two dropped candidates
    // carry the evidence that ordered them rather than being lost.
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toContain('before the bounds check');
    expect((ranked ?? []).map((entry) => entry.finding.title)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('might possibly'),
        expect.stringContaining('skips the bounds check'),
        expect.stringContaining('before the bounds check'),
      ]),
    );
    expect((ranked ?? [])[0]?.finding.title).toContain('before the bounds check');
    // **Each entry carries the keys the order spent**, not just the finding.
    for (const entry of ranked ?? []) {
      expect(typeof entry.score.score).toBe('number');
      expect(typeof entry.pathCrowding).toBe('number');
    }
    // **The emitted slice is the prefix of the pre-cap list**, so a cutter can trust that top-k for any k is what the
    // engine would have spent - the same property `lastRanking` promised for the emitted set, extended one level up.
    expect(engine.lastRanking).toHaveLength(1);
    expect(engine.lastRanking?.[0]).toBe(ranked?.[0]?.finding);
    // **The dropped candidates are genuinely absent from the returned findings**, or "pre-cap" would be a label rather
    // than a superset.
    expect(emitted.join(' ')).not.toContain('skips the bounds check');
  });

  it('is an empty list for a pull request with no sections, rather than the previous request’s candidates', async () => {
    const { engine } = await reviewAtBudget();
    expect(engine.lastRanked).toHaveLength(3);
    await engine.reviewPullRequest([]);
    expect(engine.lastRanked).toEqual([]);
  });

  it('is absent for the single-file scope, which spends slots rather than a ranked budget', async () => {
    const { engine } = await reviewAtBudget();
    const { createDiff } = await import('../../../benchmark/benchmark-runner.js');
    await engine.reviewDiff(createDiff(SECTION.path, 'added', SECTION.diffText), SECTION.diffText);
    expect(engine.lastRanked).toBeNull();
  });
});
