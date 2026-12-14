// @code-analyzer/intelligence — a finding carries the name of what wrote it
//
// **Why the field is not decoration.** `LLMFinding.lane` has been declared since the type was written and **no code path
// ever set it**: every review this repository produced carried findings whose `lane` was `undefined`, so the harness that
// writes the Martian corpus recorded `lane: ''` for all 512 comments and the board's "which lane carries the goldens"
// table came out as one row called *unspecified*. **The ranking change that table is the input to cannot be aimed at
// anything until the bucket is real** - a ranker cannot learn to discount a lane it is never told about.
//
// **The property under test is the producer's identity, not the presence of a string.** A stamp applied once at the end
// would give every finding the same lane; what the table needs is that the comment a lane wrote is filed under *that*
// lane, and the remark and idiom passes - which are not lanes - are filed under themselves rather than under the lane
// whose number they borrowed.

import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../llm-review-engine.js';

import type { DiffSection } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';

/** Twenty added lines, and a provider that answers every lane with one finding on a line it can see. */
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

class OneAnswerPerCall implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  private call = 0;

  async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    const answer = this.call;
    this.call += 1;
    const findings = [
      {
        path: 'src/load.ts',
        startLine: 4 + answer,
        endLine: 4 + answer,
        severity: 'medium',
        category: 'bug',
        title: `answer ${String(answer)}`,
        description: `The added line \`const value${String(4 + answer)} = read(${String(4 + answer)});\` is unguarded.`,
        suggestion: '```suggestion\nconst value = read(Math.min(index, limit));\n```',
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

describe('the lane a comment is filed under', () => {
  it('names the lane that produced it, per finding rather than per review', async () => {
    const engine = new LLMReviewEngine(new OneAnswerPerCall(), {
      dedupThreshold: 1,
      lanes: ['security', 'architecture'],
    });
    const results = await engine.reviewPullRequest([SECTION]);
    const filed = results
      .filter((result) => result.success)
      .flatMap((result) => result.findings.map((finding) => [result.lane, finding.lane]));
    expect(filed).toHaveLength(2);
    // **Each finding under the lane whose call produced it**, which a single stamp at the end of the review could not
    // produce: both would carry whichever lane ran last.
    for (const [lane, stamped] of filed) expect(stamped).toBe(lane);
    expect(new Set(filed.map(([lane]) => lane))).toEqual(new Set(['security', 'architecture']));
  });

  it('files the single-file scope by the same rule', async () => {
    // The board's first arm was measured through `reviewDiff`, so a stamp only the pull-request path applied would leave
    // every figure before §285 in the same one-bucket table this change exists to end.
    const engine = new LLMReviewEngine(new OneAnswerPerCall(), {
      dedupThreshold: 1,
      lanes: ['security'],
    });
    const { createDiff } = await import('../../../benchmark/benchmark-runner.js');
    const results = await engine.reviewDiff(
      createDiff(SECTION.path, 'added', SECTION.diffText),
      SECTION.diffText,
    );
    const findings = results.flatMap((result) => result.findings);
    expect(findings.length).toBeGreaterThan(0);
    for (const finding of findings) expect(finding.lane).toBe('security');
  });

  it('files the passes that are not lanes under themselves', async () => {
    // **`maintainability` is the lane whose number the remark pass borrows**, and it is not the lane that wrote the
    // comment: a table that merged them would credit a lane with a producer it does not own, which is the confusion
    // `LLMReviewResult.source` was added to prevent.
    const engine = new LLMReviewEngine(new OneAnswerPerCall(), { dedupThreshold: 1 });
    const { createDiff } = await import('../../../benchmark/benchmark-runner.js');
    const result = await engine.reviewRemarks(
      createDiff(SECTION.path, 'added', SECTION.diffText),
      SECTION.diffText,
    );
    expect(result.source).toBe('remarks');
    expect(result.findings.length).toBeGreaterThan(0);
    for (const finding of result.findings) expect(finding.lane).toBe('remarks');
  });
});
