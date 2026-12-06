// @code-analyzer/intelligence — the quote-grounding device, tested as a switch rather than a rewrite
//
// R-221 priced the generation-end of the Martian file-arm gap. Under the same LLM and the same judge the competitor's
// findings were credited 0.2955 of the time against our 0.1540, and the single largest structural difference was that
// the competitor quoted an added line in 209/616 findings (33.9%) while ours did so in 89/935 (9.5%). R-220 had already
// proved that flipping the `quotesDiff` FLAG on an unchanged finding lowers F1 (-0.0069): quoting is a correlate, not a
// cause, and only a change to the text the judge reads can test the causal claim. This device asks the model to quote
// the added line it describes - a generation-side change, off by default so every figure already published stays
// byte-identical.
//
// **What these tests settle without a model.** The switch exists, it is off unless asked for, it adds exactly one
// instruction to every lane and to both scopes, that instruction names an added line and a verbatim quote, and the
// engine carries the option from its constructor to every lane call. **They do not claim a precision gain**: that is a
// paid, paired Runner measurement, and a test that asserted it would be a test of a mock.

import { describe, expect, it } from 'vitest';

import {
  ARCHITECTURE_REVIEW_PROMPT,
  LANE_PROMPTS,
  MAINTAINABILITY_REVIEW_PROMPT,
  PERFORMANCE_REVIEW_PROMPT,
  SECURITY_REVIEW_PROMPT,
  TESTING_REVIEW_PROMPT,
  selectionContract,
  selectionRulesOnly,
  type PromptContext,
  type ReviewLane,
} from '../prompts.js';

const DIFF = [
  'diff --git a/src/retry.py b/src/retry.py',
  '@@ -1,4 +1,6 @@',
  '+import time',
  '+    attempt = 0  # the budget is never checked',
  '     while attempt < RETRIES:',
].join('\n');

function ctx(overrides: Partial<PromptContext> = {}): PromptContext {
  return {
    diffContent: DIFF,
    filePath: 'src/retry.py',
    changeType: 'modified',
    ...overrides,
  };
}

const LANES: ReviewLane[] = [
  'security',
  'architecture',
  'performance',
  'maintainability',
  'testing',
];

const LANE_FNS = [
  SECURITY_REVIEW_PROMPT,
  ARCHITECTURE_REVIEW_PROMPT,
  PERFORMANCE_REVIEW_PROMPT,
  MAINTAINABILITY_REVIEW_PROMPT,
  TESTING_REVIEW_PROMPT,
];

describe('quoteGrounding is a switch over the shipped prompt', () => {
  it('leaves every shipped lane prompt byte-identical when it is not asked for', () => {
    // The default is undefined, which is what every caller that predates this device passes.
    for (const fn of LANE_FNS) {
      expect(fn(ctx())).toBe(fn(ctx({ quoteGrounding: false })));
      expect(fn(ctx({ quoteGrounding: undefined }))).toBe(fn(ctx({ quoteGrounding: false })));
    }
  });

  it('adds exactly one instruction to every lane when it is on', () => {
    for (const fn of LANE_FNS) {
      const off = fn(ctx({ quoteGrounding: false }));
      const on = fn(ctx({ quoteGrounding: true }));
      // One marker, so the device cannot silently become a paragraph rewrite.
      expect(on.match(/QUOTE-GROUNDING/u) ?? []).toHaveLength(1);
      expect(on.length).toBeGreaterThan(off.length);
      // The off prompt is a strict prefix/suffix-free insertion: removing the marked sentence restores it.
      expect(on.replace(/.*QUOTE-GROUNDING.*\n?/u, '')).toBe(off);
    }
  });

  it('names an added line and a verbatim quote, which is what the judge can verify', () => {
    const on = SECURITY_REVIEW_PROMPT(ctx({ quoteGrounding: true }));
    const line = on.split('\n').find((l) => l.includes('QUOTE-GROUNDING')) ?? '';
    expect(line.toLowerCase()).toContain('added line');
    expect(line.toLowerCase()).toContain('verbatim');
    expect(line.toLowerCase()).toMatch(/quote|copy/u);
  });

  it('is present in both the per-file and the pull-request selection contract', () => {
    const fileOn = selectionContract(ctx({ quoteGrounding: true }));
    const prOn = selectionContract(
      ctx({ quoteGrounding: true, scope: 'pull-request', paths: ['src/retry.py'] }),
    );
    expect(fileOn).toContain('QUOTE-GROUNDING');
    expect(prOn).toContain('QUOTE-GROUNDING');
    expect(selectionRulesOnly(ctx({ quoteGrounding: true }))).toContain('QUOTE-GROUNDING');
    // And absent when off, in both scopes.
    expect(selectionContract(ctx({ quoteGrounding: false }))).not.toContain('QUOTE-GROUNDING');
    expect(
      selectionContract(
        ctx({ quoteGrounding: false, scope: 'pull-request', paths: ['src/retry.py'] }),
      ),
    ).not.toContain('QUOTE-GROUNDING');
  });

  it('is reachable through the lane registry, so the engine cannot bypass it', () => {
    for (const lane of LANES) {
      const prompt = LANE_PROMPTS[lane](ctx({ quoteGrounding: true }));
      expect(prompt).toContain('QUOTE-GROUNDING');
    }
  });
});

// ---------------------------------------------------------------------------
// The engine must carry the switch to the provider - a prompt-level device the engine drops is not a device.
// ---------------------------------------------------------------------------

import { LLMReviewEngine } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';
import type { GitDiff } from '@code-analyzer/shared';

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
      createdAt: '2026-11-10T00:00:00.000Z',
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

describe('the engine carries quoteGrounding to every lane call', () => {
  it('is absent in the shipped engine and present in every prompt when enabled', async () => {
    const offProvider = new RecordingProvider();
    await new LLMReviewEngine(offProvider).reviewDiff(gitDiff, DIFF);
    expect(offProvider.prompts.length).toBeGreaterThan(0);
    expect(offProvider.prompts.some((p) => p.includes('QUOTE-GROUNDING'))).toBe(false);

    const onProvider = new RecordingProvider();
    await new LLMReviewEngine(onProvider, { quoteGrounding: true }).reviewDiff(gitDiff, DIFF);
    expect(onProvider.prompts.length).toBe(offProvider.prompts.length);
    for (const prompt of onProvider.prompts) expect(prompt).toContain('QUOTE-GROUNDING');
  });
});
