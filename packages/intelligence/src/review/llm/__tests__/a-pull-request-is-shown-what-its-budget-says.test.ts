// @code-analyzer/intelligence — a pull request is shown what its own budget says
//
// **The pull-request scope has two budgets and it was honouring the smaller one.** `maxDiffLength` (8 000) is sized for
// one file; `maxDiffLengthPerPullRequest` (48 000) exists because a pull request that touches a hundred files exceeds the
// first by an order of magnitude. `showPullRequestDiff` spends the second one carefully - an equal share per section, the
// spare returned to the sections that wanted more, in file order - and then `reviewPullRequest` passed the result through
// `truncateDiff`, which reads **the first budget** and keeps the head half and the tail half.
//
// **What that line did to the corpus.** 41 of the fifty Martian rows are longer than 8 000 characters and 76% of the
// corpus's diff text never reached a lane; **the allocation above was computed and then discarded**, so the fairness it
// implements existed in the code and not in the prompt. And the board could not see it, because both the file scope and
// the pull-request scope produced an 8 000-character prompt: the arm that was dispatched to test "the view" would have
// tested "the clip" once more.
//
// **Why the report and not only the prompt.** `lastBudget` is the engine saying, in characters, what the last call showed
// and through which scope - it is what lets an artifact record the number a reader needs to interpret recall, instead of
// a `configuration.scope` that says `pull-request` while the prompt held a quarter of it.

import { describe, expect, it } from 'vitest';

import { createDiff } from '../../../benchmark/benchmark-runner.js';
import { LLMReviewEngine } from '../llm-review-engine.js';

import type { DiffSection } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';

/** A provider that answers every lane with nothing and keeps the prompt it was given. */
class Silent implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];

  async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    this.prompts.push(prompt);
    return {
      content: JSON.stringify({ findings: [] }),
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

/** A section of `lines` added lines, each about sixty characters, with one distinctive token in the middle. */
function section(path: string, lines: number, marker?: string): DiffSection {
  const body = Array.from({ length: lines }, (_, index) => {
    const at = index + 1;
    return at === Math.floor(lines / 2) && marker !== undefined
      ? `+const ${marker} = readThroughTheCache(${String(at)});`
      : `+const value${String(at)} = readThroughTheCache(${String(at)}, config);`;
  });
  return {
    path,
    diffText: [
      `diff --git a/${path} b/${path}`,
      `--- a/${path}`,
      `+++ b/${path}`,
      '@@ -1,0 +1,' + String(lines) + ' @@',
      ...body,
    ].join('\n'),
  };
}

async function review(
  sections: DiffSection[],
  options: { maxDiffLength?: number; maxDiffLengthPerPullRequest?: number } = {},
): Promise<{ prompt: string; budget: { scope: string; chars: number } | null }> {
  const provider = new Silent();
  const engine = new LLMReviewEngine(provider, options);
  await engine.reviewPullRequest(sections);
  return { prompt: provider.prompts[0] ?? '', budget: engine.lastBudget };
}

describe('the pull-request scope is shown its own budget', () => {
  it('keeps a file that sits in the middle of a diff longer than the single-file budget', async () => {
    // **Three sections of sixty lines**: about 4 600 characters each, so the pull request is ~13 800 - longer than the
    // 8 000-character clip and shorter than the 48 000-character one. The marker is in the middle of the middle section,
    // which is exactly what a head-half-tail-half clip removes.
    const sections = [
      section('src/load.ts', 60),
      section('src/store.ts', 60, 'MARKER_IN_THE_MIDDLE'),
      section('src/render.ts', 60),
    ];
    const { prompt, budget } = await review(sections);
    expect(prompt).toContain('MARKER_IN_THE_MIDDLE');
    expect(budget).not.toBeNull();
    expect(budget?.scope).toBe('pull-request');
    // **What the model saw, in characters**, which is the number an artifact has to carry for a recall figure to be
    // read: with the clip in place this read 8 000 and the prompt held a quarter of the pull request.
    expect(budget?.chars).toBeGreaterThan(8000);
  });

  it('still stops at the pull-request budget rather than at the sum of the sections', async () => {
    // Six sections of a hundred and twenty lines is ~55 000 characters. **The big budget is a budget, not an absence of
    // one**: what it buys is that the clip happens on a pull request's own terms, through `showPullRequestDiff`'s
    // per-section allocation, rather than on one file's.
    const sections = Array.from({ length: 6 }, (_, at) => section(`src/file${String(at)}.ts`, 120));
    const { prompt, budget } = await review(sections);
    expect(budget?.chars).toBeLessThanOrEqual(48000);
    expect(prompt.length).toBeLessThan(60000);
  });

  it('leaves the file scope on the single-file budget', async () => {
    // **The two scopes keep their own numbers**, because the fix is a parameter and not a constant: a single diff is still
    // shown eight thousand characters, which is what every published file-scope figure was measured with.
    const provider = new Silent();
    const engine = new LLMReviewEngine(provider);
    const one = section('src/load.ts', 200);
    await engine.reviewDiff(createDiff(one.path, 'added', one.diffText), one.diffText);
    expect(engine.lastBudget?.scope).toBe('file');
    expect(engine.lastBudget?.chars).toBeLessThanOrEqual(8000);
  });
});
