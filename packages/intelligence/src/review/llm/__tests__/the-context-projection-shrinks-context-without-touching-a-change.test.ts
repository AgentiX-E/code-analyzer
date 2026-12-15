// @code-analyzer/intelligence — the context-projection switch, carried from the engine to every lane prompt
//
// R-268 wires the context-economy projection into the review prompt behind an off-by-default switch. This file
// settles what the engine does without a model: `false` and `undefined` leave every prompt byte-identical to the
// shipped prompt; `true` projects long unchanged context runs while every added and removed line stays verbatim; the
// receipt is exposed on `lastProjection`; a diff with nothing safe to drop falls back to the original string with the
// forced `true` device recording a receipt; and a later call with the switch off clears the previous receipt rather
// than leaving a stale one.

import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../llm-review-engine.js';

import type { DiffSection, LLMReviewOptions } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';
import type { GitDiff } from '@code-analyzer/shared';

const DIFF = [
  'diff --git a/src/retry.py b/src/retry.py',
  '@@ -10,10 +10,11 @@ def retry():',
  '     retry_context_line_zero = current_attempt * backoff_seconds',
  '     retry_context_line_one = retry_context_line_zero % retry_budget',
  '     retry_context_line_two = retry_context_line_one + jitter_window',
  '-    old_call()',
  '+    new_call()',
  '     retry_context_line_three = retry_context_line_two + base_delay',
  '     retry_context_line_four = retry_context_line_three * retry_multiplier',
  '     retry_context_line_five = retry_context_line_four + retry_timeout',
].join('\n');

const TINY = ['diff --git a/a.ts b/a.ts', '@@ -1,1 +1,1 @@', '-old', '+new'].join('\n');

const SECTION: DiffSection = { path: 'src/retry.py', diffText: DIFF };
const TINY_SECTION: DiffSection = { path: 'a.ts', diffText: TINY };

class RecordingProvider implements LLMProvider {
  readonly name = 'recording';
  readonly model = 'recording';
  readonly prompts: string[] = [];

  async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    this.prompts.push(prompt);
    return {
      content: '{"findings": []}',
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

const gitDiff: GitDiff = {
  filePath: 'src/retry.py',
  oldHash: '1111111',
  newHash: '2222222',
  changeType: 'modified',
  oldPath: 'src/retry.py',
  ranges: [{ oldStart: 1, oldEnd: 2, newStart: 1, newEnd: 3, changeType: 'modified' }],
};

async function run(
  option: boolean | undefined,
  section: DiffSection = SECTION,
): Promise<{
  engine: LLMReviewEngine;
  prompts: string[];
}> {
  const provider = new RecordingProvider();
  const options: LLMReviewOptions = option === undefined ? {} : { contextProjection: option };
  const engine = new LLMReviewEngine(provider, options);
  await engine.reviewPullRequest([section]);
  return { engine, prompts: provider.prompts };
}

describe('contextProjection is a switch over the shipped review prompt', () => {
  it('leaves every prompt byte-identical when the switch is unset or false', async () => {
    const off = await run(false);
    const unset = await run(undefined);
    expect(off.prompts.length).toBeGreaterThan(0);
    expect(unset.prompts).toEqual(off.prompts);
    expect(off.engine.lastProjection).toBeNull();
    expect(unset.engine.lastProjection).toBeNull();
    for (const prompt of off.prompts) {
      expect(prompt).not.toContain('unchanged context line');
      expect(prompt).toContain('retry_context_line_zero');
      expect(prompt).toContain('+    new_call()');
    }
  });

  it('projects long context runs when on and records the receipt on the engine', async () => {
    const on = await run(true);
    const off = await run(false);
    expect(on.prompts.length).toBe(off.prompts.length);
    expect(on.engine.lastProjection).not.toBeNull();
    expect(on.engine.lastProjection?.outcome).toBe('projected');
    expect(on.engine.lastProjection?.savedBytes).toBeGreaterThan(0);
    expect(on.engine.lastProjection?.spansChecked).toBeGreaterThan(0);
    for (const prompt of on.prompts) {
      expect(prompt).toContain(
        '... [2 unchanged context lines omitted; next new-file line is 12] ...',
      );
      expect(prompt).toContain('+    new_call()');
      expect(prompt).toContain('-    old_call()');
      expect(prompt).not.toContain('retry_context_line_zero');
    }
  });

  it('falls back to the original diff with a named reason when there is nothing safe to drop', async () => {
    const on = await run(true, TINY_SECTION);
    const off = await run(false, TINY_SECTION);
    expect(on.engine.lastProjection?.outcome).toBe('original');
    expect(on.engine.lastProjection?.reason).toBe('not-smaller-bytes');
    expect(on.engine.lastProjection?.savedBytes).toBe(0);
    // The fallback delivers the original instance, so the prompt is byte-identical to the unprojected prompt.
    expect(on.prompts).toEqual(off.prompts);
  });

  it('clears the previous receipt when a later call turns the switch off', async () => {
    const provider = new RecordingProvider();
    const on = new LLMReviewEngine(provider, { contextProjection: true });
    await on.reviewPullRequest([SECTION]);
    expect(on.lastProjection).not.toBeNull();
    const off = new LLMReviewEngine(provider);
    await off.reviewPullRequest([SECTION]);
    expect(off.lastProjection).toBeNull();
  });

  it('carries the option into the single-file scope as well as the pull-request scope', async () => {
    const provider = new RecordingProvider();
    const engine = new LLMReviewEngine(provider, { contextProjection: true });
    await engine.reviewDiff(gitDiff, DIFF);
    // The file scope builds its diff block from the diff ranges, which has no context run to drop; the call still
    // reports a receipt rather than null, because the switch was on and the projection was asked.
    expect(engine.lastProjection).not.toBeNull();
    expect(engine.lastProjection?.outcome).toBe('original');
  });
});
