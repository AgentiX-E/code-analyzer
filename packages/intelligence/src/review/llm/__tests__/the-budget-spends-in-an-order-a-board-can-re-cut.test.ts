// @code-analyzer/intelligence — the budget spends in an order a board can re-cut
//
// **Why the engine has to say what it chose, in the order it chose it.** A pull request's budget is filled by
// `rankFindings`' score and the five lanes return in whatever order they finished, so the array a caller receives is not
// the order the engine spent. **Every Martian figure this repository published before §285 was scored on the arrival
// order** - which is a property of which lane answered first - and the question the last round's result actually raises,
// *would this reviewer score better at five comments than at twelve*, could not even be asked: a cut needs the order, and
// the order was not in the record.
//
// **The property under test is stronger than "there is a field".** A ranking that merely sorts the emitted comments is
// decoration; what a cut needs is that the first `k` of the ranking **are the comments the engine would have emitted at a
// budget of `k`**. So the test reviews the same fixture at two budgets and asserts the smaller emission is the prefix of
// the larger ranking - one fact that no bookkeeping bug can fake, because the cap selects by the same order.

import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../llm-review-engine.js';

import type { DiffSection } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';

/**
 * Twenty added lines, and two lanes answering it: the first lane's finding is a hedge with no suggestion, the second's
 * quotes an added line and proposes a replacement. **The order the answers arrive in is therefore the *reverse* of the
 * order they earn**, which is the only arrangement that tells a ranking apart from an arrival.
 */
const SECTION: DiffSection = {
  path: 'src/load.ts',
  diffText: [
    'diff --git a/src/load.ts b/src/load.ts',
    '--- a/src/load.ts',
    '+++ b/src/load.ts',
    '@@ -1,0 +1,20 @@',
    ...Array.from(
      { length: 20 },
      (_, index) => `+const value${String(index + 1)} = read(${String(index + 1)});`,
    ),
  ].join('\n'),
};

class TwoAnswers implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  private call = 0;

  async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    this.prompts.push(prompt);
    const answer = this.call;
    this.call += 1;
    // **The hedge arrives first and is worth least.** It names no action, quotes nothing, and says "might" - three
    // terms of `weighFinding` at zero on a comment whose only merit is that it is on a changed line.
    const findings =
      answer === 0
        ? [
            {
              path: 'src/load.ts',
              startLine: 4,
              endLine: 4,
              severity: 'low',
              category: 'bug',
              title: 'This might possibly be an ordering problem',
              description: 'It could perhaps matter in some situations that are hard to describe.',
              suggestion: null,
            },
          ]
        : [
            {
              path: 'src/load.ts',
              startLine: 7,
              endLine: 7,
              severity: 'critical',
              category: 'security',
              title: 'read() is called with the raw index before the bounds check',
              description:
                'The newly added line `const value7 = read(7);` reads before validating, so an out-of-range index ' +
                'reaches the reader.',
              suggestion: '```suggestion\nconst value7 = read(Math.min(7, limit));\n```',
            },
          ];
    return {
      content: JSON.stringify({ findings }),
      model: this.model,
      usage: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
      createdAt: '2026-12-14T00:00:00.000Z',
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

async function reviewAt(budget?: number): Promise<{
  arrival: string[];
  ranking: string[] | null;
  emitted: string[];
}> {
  const provider = new TwoAnswers();
  const engine = new LLMReviewEngine(provider, { dedupThreshold: 1 });
  const results = await engine.reviewPullRequest(
    [SECTION],
    budget === undefined ? {} : { maxFindingsPerPullRequest: budget },
  );
  const arrival = results
    .filter((result) => result.success)
    .flatMap((result) => result.findings)
    .map((finding) => finding.title);
  return {
    arrival,
    ranking:
      engine.lastRanking === null ? null : engine.lastRanking.map((finding) => finding.title),
    emitted: arrival,
  };
}

describe('the order the budget spent', () => {
  it('reports the ranking in earned order, which is not the order the lanes answered in', async () => {
    const { arrival, ranking } = await reviewAt();
    expect(arrival).toHaveLength(2);
    expect(ranking).toHaveLength(2);
    // **The arrival order is the hedge first**, because its lane was asked first - so an artifact that recorded the
    // emitted array would rank the worst comment above the best one.
    expect(arrival[0]).toContain('might possibly');
    expect(ranking?.[0]).toContain('before the bounds check');
    // And the two arrays hold the same comments: this is an ordering, not a filter.
    expect([...(ranking ?? [])].sort()).toEqual([...arrival].sort());
  });

  it('is the prefix the cap would have emitted at that budget', async () => {
    // **The property a cut depends on.** `lastRanking` at full budget must start with exactly what the engine emits when
    // the budget is one, or the curve a board draws is a curve about a ranker that is not this one.
    const full = await reviewAt();
    const one = await reviewAt(1);
    expect(full.ranking?.[0]).toBe(one.ranking?.[0]);
    expect(one.emitted).toHaveLength(1);
    expect(one.emitted[0]).toBe(one.ranking?.[0]);
  });

  it('is empty for a pull request with no sections, rather than the last pull request’s order', async () => {
    const provider = new TwoAnswers();
    const engine = new LLMReviewEngine(provider, { dedupThreshold: 1 });
    await engine.reviewPullRequest([SECTION]);
    await engine.reviewPullRequest([]);
    expect(engine.lastRanking).toEqual([]);
  });

  it('is absent for the single-file scope, which spends slots rather than a ranked budget', async () => {
    const provider = new TwoAnswers();
    const engine = new LLMReviewEngine(provider, { dedupThreshold: 1 });
    await engine.reviewPullRequest([SECTION]);
    const { createDiff } = await import('../../../benchmark/benchmark-runner.js');
    await engine.reviewDiff(createDiff(SECTION.path, 'added', SECTION.diffText), SECTION.diffText);
    // **Absent rather than stale**, which is the difference between "this scope does not rank" and "this scope ranked
    // the previous pull request and is handing its order to a file that was never scored".
    expect(engine.lastRanking).toBeNull();
  });
});
