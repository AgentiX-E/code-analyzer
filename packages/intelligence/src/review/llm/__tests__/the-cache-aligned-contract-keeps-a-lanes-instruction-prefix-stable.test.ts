// @code-analyzer/intelligence — the cache-aligned pull-request contract, tested as a switch over the shipped prompt
//
// A provider's automatic prefix cache reuses a request only up to its first differing byte. The shipped
// pull-request contract interpolates the file count and the enumerated path list into rule 2, about 3 200
// characters into a lane's boilerplate; those bytes differ for every pull request, so the reusable prefix stops
// there. This device leaves every rule, the budget, the defect-shape sweep and the schema intact and states those
// two facts from the target block that follows the contract. Undefined and false leave the shipped prompt
// byte-identical; the paid arm is registered in docs/EVAL-CONTRACT.md §302 before dispatch.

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
  '@@ -1,4 +1,6 @@',
  '+    token = cached_token',
  '+    if payload.get("timestamp"):',
  '     while attempt < RETRIES:',
].join('\n');

function ctx(overrides: Partial<PromptContext> = {}): PromptContext {
  return {
    diffContent: DIFF,
    filePath: 'src/load.ts',
    changeType: 'modified',
    paths: ['src/load.ts', 'src/store.ts'],
    maxFindings: 12,
    scope: 'pull-request',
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
  path: 'src/load.ts',
  diffText: DIFF,
};

function commonPrefixLength(left: string, right: string): number {
  let at = 0;
  while (at < left.length && at < right.length && left[at] === right[at]) at += 1;
  return at;
}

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

describe('cachePrefix is a switch over the shipped pull-request contract', () => {
  it('leaves the shipped contract and every lane prompt byte-identical when absent or false', () => {
    expect(selectionContract(ctx())).toBe(selectionContract(ctx({ cachePrefix: false })));
    expect(selectionContract(ctx({ cachePrefix: undefined }))).toBe(selectionContract(ctx()));
    for (const fn of LANE_FNS) {
      expect(fn(ctx())).toBe(fn(ctx({ cachePrefix: false })));
      expect(fn(ctx())).toContain('2 files in one diff');
    }
  });

  it('keeps every rule, the budget, the sweep and the schema while moving the variable facts out', () => {
    const aligned = selectionContract(ctx({ cachePrefix: true, defectShapes: true }));
    expect(aligned).toContain('every file in the diff below');
    expect(aligned).not.toContain('2 files in one diff');
    expect(aligned).not.toContain('   - src/load.ts');
    expect(aligned).toContain('the paths listed under "Paths in');
    expect(aligned).toContain('Every finding names its file');
    expect(aligned).toContain('A defect that spans files is one finding');
    expect(aligned).toContain('12 findings for the pull request, not per file');
    expect(aligned).toContain('A defect first');
    expect(aligned).toContain('One finding per defect, not one per observation');
    expect(aligned).toContain('DEFECT-SHAPE SWEEP');
    expect(aligned).toContain(
      '"path": "<one of the paths listed under Paths in this pull request below, exactly>"',
    );
  });

  it('leaves the per-lane contract aligned too, and still names its own question', () => {
    const aligned = selectionContract(
      ctx({ cachePrefix: true, breadthContract: true, maxFindings: 3, defectShapes: true }),
    );
    expect(aligned).toContain('every file in the diff below');
    expect(aligned).not.toContain('2 files in one diff');
    expect(aligned).toContain('asks **your');
    expect(aligned).toContain('3 findings for the question this call asks');
    expect(aligned).toContain('the paths listed under "Paths in');
    // The rules-only projection shares the same rule builders, so the switch has to reach it as well.
    expect(selectionRulesOnly(ctx({ cachePrefix: true }))).toContain(
      'every file in the diff below',
    );
  });

  it('keeps every path in the prompt but lists it once, in the target block', () => {
    for (const fn of LANE_FNS) {
      const shipped = fn(ctx());
      const aligned = fn(ctx({ cachePrefix: true }));
      for (const path of ['src/load.ts', 'src/store.ts']) {
        expect(shipped.split(`- ${path}`).length - 1, `shipped ${path}`).toBe(2);
        expect(aligned.split(`- ${path}`).length - 1, `aligned ${path}`).toBe(1);
        expect(aligned).toContain(`Paths in this pull request:\n`);
      }
    }
  });

  it('extends the reusable prefix across two pull requests in every lane past the flag from a third to most of the prompt', () => {
    const one = ctx({ paths: ['src/alpha.ts', 'src/beta.ts'], diffContent: 'A'.repeat(1_200) });
    const two = ctx({ paths: ['lib/gamma.py', 'lib/delta.py'], diffContent: 'B'.repeat(2_000) });
    for (const [lane, fn] of [
      ['security', SECURITY_REVIEW_PROMPT],
      ['architecture', ARCHITECTURE_REVIEW_PROMPT],
      ['performance', PERFORMANCE_REVIEW_PROMPT],
      ['maintainability', MAINTAINABILITY_REVIEW_PROMPT],
      ['testing', TESTING_REVIEW_PROMPT],
    ] as const) {
      const shipped = commonPrefixLength(fn(one), fn(two));
      const aligned = commonPrefixLength(fn(one), fn(two));
      const alignedOne = fn({ ...one, cachePrefix: true });
      const alignedTwo = fn({ ...two, cachePrefix: true });
      const alignedCommon = commonPrefixLength(alignedOne, alignedTwo);
      expect(aligned, lane).toBe(shipped);
      // The aligned prefix reaches the target block's own path list; the shipped one stops in rule 2.
      expect(alignedCommon, lane).toBeGreaterThanOrEqual(
        alignedOne.indexOf('Paths in this pull request:'),
      );
      expect(shipped, lane).toBeLessThan(fn(one).indexOf('Paths in this pull request:'));
      expect(alignedCommon, lane).toBeGreaterThan(shipped * 2);
      expect(alignedCommon, lane).toBeGreaterThan(5_000);
    }
  });

  it('carries the option from the engine constructor to every lane prompt it sends', async () => {
    const on = new RecordingProvider();
    await new LLMReviewEngine(on, { cachePrefix: true }).reviewPullRequest([SECTION]);
    expect(on.prompts).toHaveLength(5);
    for (const prompt of on.prompts) {
      expect(prompt).toContain(
        'This call covers one pull request - every file in the diff below - and you return',
      );
      expect(prompt).not.toContain('This call covers one pull request - 1 file in one diff');
    }

    for (const options of [{}, { cachePrefix: false }] as LLMReviewOptions[]) {
      const off = new RecordingProvider();
      await new LLMReviewEngine(off, options).reviewPullRequest([SECTION]);
      for (const prompt of off.prompts) {
        expect(prompt).toContain('This call covers one pull request - 1 file in one diff');
      }
    }
  });

  it('leaves the single-file contract unchanged by the pull-request-only device', () => {
    const file = ctx({ scope: 'file', cachePrefix: true });
    delete file.paths;
    expect(selectionContract(file)).toBe(selectionContract({ ...file, cachePrefix: false }));
    expect(selectionContract(file)).not.toContain('every file in the diff below');
  });

  it('keeps the lane prompt text intact for every lane when aligned', () => {
    for (const lane of LANES) {
      const prompt = LANE_PROMPTS[lane](ctx({ cachePrefix: true }));
      expect(prompt).toContain('every file in the diff below');
      expect(prompt).toContain('Paths in this pull request:\n- src/load.ts\n- src/store.ts');
    }
  });
});
