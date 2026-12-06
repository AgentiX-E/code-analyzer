// @code-analyzer/intelligence — the determinism device, tested as a switch rather than a rewrite
//
// R-222 priced the generation-end of the Martian file-arm gap further. R-221 had built a quote-grounding device
// (off by default) whose +0.0281 discovery gain attenuated to +0.0142 on a disjoint confirmation slice and was
// refused promotion. Reading the verdicts rather than the aggregate feature table showed the omitted lever: findings
// written in speculative language ("if the value is a proxy", "might unwrap it") were credited 0.1205 of the time
// against 0.1838 for definite findings, on both sides of the paired comparison (competitor 0.1951 vs 0.3205), and
// 47% of our findings carried that language against 20% of the competitor's. The existing `hedged` feature flag did
// not separate them (0.168 vs 0.152), so the lever was invisible to the ranker. This device asks the model to state
// the failure the actual change causes, under the actual inputs the diff shows — not a failure under hypothetical
// states. It is a generation-side change, off by default so every published figure stays byte-identical.
//
// **What these tests settle without a model.** The switch exists, is off unless asked for, adds exactly one
// instruction to every lane and to both scopes, that instruction asks for a definite failure under the actual change
// and explicitly forbids cutting emission, and the engine carries the option from its constructor to every call.
// **They do not claim a precision gain**: that is a paid, paired Runner measurement, and a test asserting it would be
// a test of a mock.

import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../llm-review-engine.js';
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

import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';
import type { GitDiff } from '@code-analyzer/shared';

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

describe('determinism is a switch over the shipped prompt', () => {
  it('leaves every shipped lane prompt byte-identical when it is not asked for', () => {
    // Undefined is what every caller predating this device passes.
    for (const fn of LANE_FNS) {
      expect(fn(ctx())).toBe(fn(ctx({ determinism: false })));
      expect(fn(ctx({ determinism: undefined }))).toBe(fn(ctx({ determinism: false })));
    }
  });

  it('adds exactly one instruction to every lane when it is on', () => {
    for (const fn of LANE_FNS) {
      const off = fn(ctx({ determinism: false }));
      const on = fn(ctx({ determinism: true }));
      // One marker, so the device cannot silently become a paragraph rewrite.
      expect(on.match(/DETERMINISM/u) ?? []).toHaveLength(1);
      expect(on.length).toBeGreaterThan(off.length);
      // Removing the marked line restores the off prompt exactly.
      expect(on.replace(/.*DETERMINISM.*\n?/u, '')).toBe(off);
    }
  });

  it('asks for the failure under the actual change and forbids cutting emission', () => {
    const on = SECURITY_REVIEW_PROMPT(ctx({ determinism: true }));
    const line = on.split('\n').find((l) => l.includes('DETERMINISM')) ?? '';
    const lower = line.toLowerCase();
    expect(lower).toContain('actual change');
    expect(lower).toMatch(/hypothetical|hypothetically|might|could/);
    // The §17 lesson: a rule that licences silence costs recall. The device must say otherwise.
    expect(lower).toMatch(/do not report fewer|do not drop|do not omit|keep reporting/);
  });

  it('is present in both the per-file and the pull-request selection contract', () => {
    const fileOn = selectionContract(ctx({ determinism: true }));
    const prOn = selectionContract(
      ctx({ determinism: true, scope: 'pull-request', paths: ['src/retry.py'] }),
    );
    expect(fileOn).toContain('DETERMINISM');
    expect(prOn).toContain('DETERMINISM');
    expect(selectionRulesOnly(ctx({ determinism: true }))).toContain('DETERMINISM');
    expect(selectionContract(ctx({ determinism: false }))).not.toContain('DETERMINISM');
    expect(
      selectionContract(
        ctx({ determinism: false, scope: 'pull-request', paths: ['src/retry.py'] }),
      ),
    ).not.toContain('DETERMINISM');
  });

  it('is reachable through the lane registry, so the engine cannot bypass it', () => {
    for (const lane of LANES) {
      expect(LANE_PROMPTS[lane](ctx({ determinism: true }))).toContain('DETERMINISM');
    }
  });
});

// ---------------------------------------------------------------------------
// The engine must carry the switch to the provider - a prompt-level device the engine drops is not a device.
// ---------------------------------------------------------------------------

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

describe('the engine carries determinism to every lane call', () => {
  it('is absent in the shipped engine and present in every prompt when enabled', async () => {
    const offProvider = new RecordingProvider();
    await new LLMReviewEngine(offProvider).reviewDiff(gitDiff, DIFF);
    expect(offProvider.prompts.length).toBeGreaterThan(0);
    expect(offProvider.prompts.some((p) => p.includes('DETERMINISM'))).toBe(false);

    const onProvider = new RecordingProvider();
    await new LLMReviewEngine(onProvider, { determinism: true }).reviewDiff(gitDiff, DIFF);
    expect(onProvider.prompts.length).toBe(offProvider.prompts.length);
    for (const prompt of onProvider.prompts) expect(prompt).toContain('DETERMINISM');
  });
});
