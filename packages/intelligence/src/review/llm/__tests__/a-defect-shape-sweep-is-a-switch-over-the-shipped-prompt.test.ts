// @code-analyzer/intelligence — the defect-shape sweep, tested as a switch rather than a rewrite
//
// R-264's generation gap left 29 competitor-only and 43 neither goldens, with 18 of 29 and 19 of 43 in the corpus's
// `bug` category (§292). R-265 bought a sixth lane and was rejected because the shared twelve-comment budget displaced
// rather than widened (§295). This device stays inside the five shipped calls: one shared `DEFECT-SHAPE SWEEP` paragraph
// prepended to every lane's selection contract, off by default so every figure already published stays byte-identical.
//
// **What these tests settle without a model.** The switch exists, it is off unless asked for, it adds one marker to every
// lane and to both scopes, the marker names the concrete failure shapes the gap recorded, and the engine carries the
// option from its constructor to every lane call. **They do not claim an F1 gain**: that is the paid measurement the
// decision table in `docs/EVAL-CONTRACT.md` §296 registers.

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

import type { DiffSection, LLMReviewOptions } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';

const DIFF = [
  'diff --git a/src/retry.py b/src/retry.py',
  '@@ -1,4 +1,6 @@',
  '+    token = cached_token',
  '+    if payload.get("timestamp"):',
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

const SECTION: DiffSection = {
  path: 'src/retry.py',
  diffText: DIFF,
};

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

async function promptsFor(defectShapes: boolean | undefined): Promise<string[]> {
  const provider = new RecordingProvider();
  const options: LLMReviewOptions = defectShapes === undefined ? {} : { defectShapes };
  const engine = new LLMReviewEngine(provider, options);
  await engine.reviewPullRequest([SECTION]);
  return provider.prompts;
}

describe('defectShapes is a switch over the shipped prompt', () => {
  it('leaves every shipped lane prompt byte-identical when it is not asked for', () => {
    for (const fn of LANE_FNS) {
      expect(fn(ctx())).toBe(fn(ctx({ defectShapes: false })));
      expect(fn(ctx({ defectShapes: undefined }))).toBe(fn(ctx({ defectShapes: false })));
      expect(fn(ctx())).not.toContain('DEFECT-SHAPE SWEEP');
    }
  });

  it('adds one shared sweep to every lane and to both scopes', () => {
    for (const fn of LANE_FNS) {
      const on = fn(ctx({ defectShapes: true }));
      expect(on.match(/DEFECT-SHAPE SWEEP/gu) ?? []).toHaveLength(1);
      expect(on.length).toBeGreaterThan(fn(ctx({ defectShapes: false })).length);
    }
    const file = selectionContract(ctx({ defectShapes: true }));
    const pr = selectionContract(
      ctx({ defectShapes: true, scope: 'pull-request', paths: ['src/retry.py'] }),
    );
    expect(file).toContain('DEFECT-SHAPE SWEEP');
    expect(pr).toContain('DEFECT-SHAPE SWEEP');
    expect(selectionRulesOnly(ctx({ defectShapes: true }))).toContain('DEFECT-SHAPE SWEEP');
    expect(selectionContract(ctx({ defectShapes: false }))).not.toContain('DEFECT-SHAPE SWEEP');
    expect(
      selectionContract(
        ctx({ defectShapes: false, scope: 'pull-request', paths: ['src/retry.py'] }),
      ),
    ).not.toContain('DEFECT-SHAPE SWEEP');
  });

  it('names the failure shapes the generation gap recorded and keeps the emission guard', () => {
    const on = SECURITY_REVIEW_PROMPT(ctx({ defectShapes: true }));
    for (const needle of [
      'route or request key',
      '0, false or the empty string',
      'nil/null/undefined',
      'unchecked error',
      'token, cache entry',
      'unreachable branch',
      'case-sensitive comparison',
      'OS/locale-specific',
      'misspelled or missing member',
      'report nothing for this sweep',
    ]) {
      expect(on).toContain(needle);
    }
    // **A finding reported by the sweep is a bug in the corpus's own vocabulary**, and the sentence that stops the sweep
    // from becoming a licence to invent comments stays beside it.
    expect(on).toContain('report it as a "bug" finding');
  });

  it('is reachable through the lane registry, so the engine cannot bypass it', () => {
    for (const lane of LANES) {
      expect(LANE_PROMPTS[lane](ctx({ defectShapes: true }))).toContain('DEFECT-SHAPE SWEEP');
    }
  });
});

describe('the engine carries defectShapes to every lane call', () => {
  it('adds the sweep to all five prompts on and to none off', async () => {
    const on = await promptsFor(true);
    expect(on).toHaveLength(5);
    for (const prompt of on) expect(prompt).toContain('DEFECT-SHAPE SWEEP');

    const off = await promptsFor(false);
    expect(off).toHaveLength(5);
    for (const prompt of off) expect(prompt).not.toContain('DEFECT-SHAPE SWEEP');

    const unset = await promptsFor(undefined);
    expect(unset).toEqual(off);
  });
});
