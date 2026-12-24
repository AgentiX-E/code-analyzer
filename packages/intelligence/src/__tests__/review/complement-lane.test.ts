// @code-analyzer/intelligence — the at-line complement pass: one call, the existing comments in the prompt, three rails
//
// **What is tested, and why each assertion is a way the device could be wrong while sounding right.**
//
// 1. **The rails read the patch**: a candidate outside an added line, outside the three-line at-line window, or
//    restating an existing comment at that site is refused rather than emitted as a second comment.
// 2. **Off is off**: a review with the option absent makes no call tagged `review:complement` and returns no finding
//    filed under `complement`.
// 3. **The call is conditional on a commented site**: a file with no existing finding buys no call, and no patch buys
//    none either.
// 4. **The engine records what it kept and what it refused** and names the pass under itself rather than under a lane.

import { describe, expect, it, vi } from 'vitest';

import {
  AT_LINE_WINDOW,
  COMPLEMENT_DUPLICATE_SHARE,
  COMPLEMENT_PER_FILE_CEILING,
  complementPrompt,
  priorCommentLine,
  selectComplements,
} from '../../review/complement-lane.js';
import { LLMReviewEngine } from '../../review/llm/llm-review-engine.js';

import type { LLMFinding, PromptContext } from '../../review/llm/prompts.js';
import type { CompletionResult, LLMProvider } from '../../review/llm/provider.js';
import type { GitDiff } from '@code-analyzer/shared';

const PATCH = [
  '@@ -10,3 +10,5 @@ export function gain(factor) {',
  '  const before = factor;',
  '+  const gain = 2.0 * factor;',
  '+  //   this.cache.clear();',
  '  return gain;',
].join('\n');

const diff = (): GitDiff => ({
  filePath: 'src/subject.ts',
  oldHash: 'aaa',
  newHash: 'bbb',
  ranges: [{ oldStart: 10, oldEnd: 12, newStart: 10, newEnd: 14, changeType: 'modified' }],
  changeType: 'modified',
});

const finding = (
  startLine: number,
  title: string,
  description = 'The added line dereferences a value that can be null.',
  category: LLMFinding['category'] = 'bug',
): LLMFinding => ({
  startLine,
  endLine: startLine,
  severity: 'medium',
  category,
  title,
  description,
  suggestion: 'Guard the value before the call.',
});

const ctx = (): PromptContext => ({
  diffContent: PATCH,
  filePath: 'src/subject.ts',
  changeType: 'modified',
  fileContext: PATCH,
});

describe('the at-line complement rail', () => {
  it('refuses text that is not a patch rather than guessing a coordinate', () => {
    const selection = selectComplements(
      [finding(11, 'Other')],
      [finding(11, 'First')],
      'not a patch',
    );
    expect(selection).toEqual({
      kept: [],
      notAddedLine: 0,
      notAtSite: 0,
      duplicate: 0,
      capped: 0,
      notAPatch: true,
    });
  });

  it('keeps a distinct claim within three lines of an existing comment on an added line', () => {
    const selection = selectComplements(
      [
        finding(
          12,
          'Quadratic erase in loop',
          'Erasing inside the loop shifts every later element.',
        ),
      ],
      [
        finding(
          11,
          'Float product widened',
          'The literal 2.0 promotes the float product to a double.',
        ),
      ],
      PATCH,
    );
    expect(selection.notAPatch).toBe(false);
    expect(selection.kept).toHaveLength(1);
    expect(selection.kept[0]?.title).toBe('Quadratic erase in loop');
    expect(AT_LINE_WINDOW).toBe(3);
  });

  it('refuses a candidate outside an added line, outside the window, and a restatement', () => {
    const prior = [
      finding(
        11,
        'Float product widened',
        'The literal 2.0 promotes the float product to a double.',
      ),
    ];
    const outsidePatch = selectComplements(
      [finding(13, 'Other concern', 'A different thing entirely.')],
      prior,
      PATCH,
    );
    expect(outsidePatch.notAddedLine).toBe(1);
    expect(outsidePatch.kept).toHaveLength(0);
    // Line 11 is added, but no prior comment is within the window of a line that has a comment at 11? use line 11 vs
    // prior at 11: the far case needs a prior at another added line, so shift the prior to a context line.
    const farPrior = [finding(1, 'Earlier concern', 'Something at line one.')];
    const notAtSite = selectComplements(
      [finding(12, 'Another problem', 'Unrelated to the earlier comment.')],
      farPrior,
      PATCH,
    );
    expect(notAtSite.notAtSite).toBe(1);
    const restatement = selectComplements(
      [
        finding(
          11,
          'Float product widened by literal',
          'The literal 2.0 promotes the float product to a double.',
        ),
      ],
      prior,
      PATCH,
    );
    expect(restatement.duplicate).toBe(1);
    expect(restatement.kept).toHaveLength(0);
    expect(COMPLEMENT_DUPLICATE_SHARE).toBe(0.5);
  });

  it('treats a finding with no content words as sharing nothing', () => {
    const prior = [finding(11, '', '')];
    const candidate = finding(11, '', '');
    const selection = selectComplements([candidate], prior, PATCH);
    expect(selection.duplicate).toBe(0);
    expect(selection.kept).toHaveLength(1);
  });

  it('caps the pass at three findings per file', () => {
    const prior = [finding(11, 'Floating widening', 'The literal promotes the float product.')];
    const candidates = [
      finding(11, 'Null dereference in the cache', 'The cache may be empty when read.'),
      finding(12, 'Integer overflow in the loop', 'The counter overflows before the bound.'),
      finding(12, 'Leaked file handle', 'The descriptor is never closed on the error path.'),
      finding(12, 'Race on shared state', 'Two threads mutate the map without a lock.'),
    ];
    const selection = selectComplements(candidates, prior, PATCH);
    expect(selection.kept).toHaveLength(COMPLEMENT_PER_FILE_CEILING);
    expect(selection.capped).toBe(1);
  });

  it('formats each prior comment for the prompt and truncates its body', () => {
    const line = priorCommentLine(finding(11, 'Title', 'x'.repeat(400)), 2);
    expect(line.startsWith('3. line 11-11 [bug] Title: ')).toBe(true);
    expect(line.length).toBeLessThan(310);
  });

  it('names the prior comments and the diff in the prompt', () => {
    const prompt = complementPrompt(ctx(), [
      finding(11, 'Float product widened', 'Promoted to double.'),
    ]);
    expect(prompt).toContain('Prior comments already posted on this file:');
    expect(prompt).toContain('Float product widened');
    expect(prompt).toContain('const gain = 2.0 * factor;');
  });
});

function providerWith(
  laneFindings: LLMFinding[],
  complementAnswer: string,
  failComplement: boolean | 'non-error' = false,
  answer: { usage?: CompletionResult['usage'] | null; costUsd?: number | null } = {},
) {
  const usage =
    answer.usage === undefined
      ? { promptTokens: 40, completionTokens: 8, totalTokens: 48, cacheHitTokens: 5 }
      : answer.usage;
  const costUsd = answer.costUsd === undefined ? 0.001 : answer.costUsd;
  const seen: Array<{ tag?: string; prompt: string }> = [];
  const complete = vi.fn(
    (prompt: string, options?: { tag?: string }): Promise<CompletionResult> => {
      seen.push({ tag: options?.tag, prompt });
      if (options?.tag === 'review:complement') {
        if (failComplement === 'non-error') {
          // **A rejection with a string reason**, typed as an Error only so the lint rule about reject reasons stays on:
          // the catch in `reviewComplement` has to read `String(err)` when the thrown value is not an Error.
          const reason = 'complement failed as a string' as unknown as Error;
          return Promise.reject(reason);
        }
        if (failComplement) return Promise.reject(new Error('complement failed'));
        return Promise.resolve({
          content: complementAnswer,
          model: 'scripted-1',
          ...(usage === null ? {} : { usage }),
          createdAt: '2026-12-24T00:00:00.000Z',
          finishReason: 'stop',
          ...(costUsd === null ? {} : { costUsd }),
        });
      }
      return Promise.resolve({
        content: JSON.stringify({ findings: laneFindings }),
        model: 'scripted-1',
        usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
        createdAt: '2026-12-24T00:00:00.000Z',
        finishReason: 'stop',
        costUsd: 0.001,
      });
    },
  );
  const provider: LLMProvider = {
    name: 'scripted',
    model: 'scripted-1',
    complete,
    completeWithTools: (prompt, _tools, options) => complete(prompt, options),
    healthCheck: () => Promise.resolve(true),
  };
  return { provider, seen, complete };
}

const EMBEDDED_LANE_FINDING = {
  path: 'src/subject.ts',
  startLine: 11,
  endLine: 11,
  severity: 'low' as const,
  category: 'maintainability' as const,
  title: 'Float product widened to double',
  description: 'The literal 2.0 promotes the float product to a double.',
  suggestion: 'Write 2.0f.',
};

const EMBEDDED_COMPLEMENT = {
  path: 'src/subject.ts',
  startLine: 11,
  endLine: 11,
  severity: 'high' as const,
  category: 'bug' as const,
  title: 'Null dereference when the cache is empty',
  description: 'The dereference below the widened product assumes the cache entry exists.',
  suggestion: 'Guard the lookup.',
};

describe('the complement pass in the review engine', () => {
  it('is off by default: no complement call and no complement result', async () => {
    const { provider, seen } = providerWith(
      [EMBEDDED_LANE_FINDING],
      JSON.stringify({ findings: [] }),
    );
    const engine = new LLMReviewEngine(provider, { lanes: ['security'] });
    const results = await engine.reviewDiff(diff(), PATCH);
    expect(seen.some((call) => call.tag === 'review:complement')).toBe(false);
    expect(results.some((result) => result.source === 'complement')).toBe(false);
  });

  it('adds one distinct claim at an already-commented line and files it under the pass', async () => {
    const { provider, seen } = providerWith(
      [EMBEDDED_LANE_FINDING],
      JSON.stringify({ findings: [EMBEDDED_COMPLEMENT] }),
    );
    const engine = new LLMReviewEngine(provider, { lanes: ['security'], complement: true });
    const results = await engine.reviewDiff(diff(), PATCH);
    const complement = results.find((result) => result.source === 'complement');
    expect(complement).toBeDefined();
    expect(complement?.findings).toHaveLength(1);
    expect(complement?.findings[0]?.lane).toBe('complement');
    expect(engine.lastComplement.kept).toHaveLength(1);
    const call = seen.find((entry) => entry.tag === 'review:complement');
    expect(call?.prompt).toContain('Float product widened to double');
    expect(call?.prompt).toContain('const gain = 2.0 * factor;');
  });

  it('spends no call when the file carries no finding to complement', async () => {
    const { provider, seen } = providerWith(
      [],
      JSON.stringify({ findings: [EMBEDDED_COMPLEMENT] }),
    );
    const engine = new LLMReviewEngine(provider, { lanes: ['security'], complement: true });
    const results = await engine.reviewDiff(diff(), PATCH);
    const complement = results.find((result) => result.source === 'complement');
    expect(complement?.findings).toEqual([]);
    expect(seen.some((entry) => entry.tag === 'review:complement')).toBe(false);
  });

  it('spends no call without a patch, because the rail could not name a line', async () => {
    const { provider, seen } = providerWith(
      [EMBEDDED_LANE_FINDING],
      JSON.stringify({ findings: [] }),
    );
    const engine = new LLMReviewEngine(provider, { lanes: ['security'], complement: true });
    const results = await engine.reviewDiff(diff(), undefined);
    expect(results.some((result) => result.source === 'complement')).toBe(true);
    expect(seen.some((entry) => entry.tag === 'review:complement')).toBe(false);
  });

  it('records a failed complement call without losing the lane findings', async () => {
    const { provider } = providerWith([EMBEDDED_LANE_FINDING], '{}', true);
    const engine = new LLMReviewEngine(provider, { lanes: ['security'], complement: true });
    const results = await engine.reviewDiff(diff(), PATCH);
    const complement = results.find((result) => result.source === 'complement');
    expect(complement?.success).toBe(false);
    expect(complement?.error).toContain('complement failed');
    const lanes = results.filter((result) => result.source !== 'complement');
    expect(lanes.flatMap((result) => result.findings).length).toBeGreaterThan(0);
  });

  it('records a complement answer that reports neither usage nor a price', async () => {
    const { provider } = providerWith(
      [EMBEDDED_LANE_FINDING],
      JSON.stringify({ findings: [] }),
      false,
      { usage: null, costUsd: null },
    );
    const engine = new LLMReviewEngine(provider, { lanes: ['security'], complement: true });
    const results = await engine.reviewDiff(diff(), PATCH);
    const complement = results.find((result) => result.source === 'complement');
    expect(complement?.success).toBe(true);
    expect(complement?.costUsd).toBeUndefined();
    expect(engine.lastComplement.notAPatch).toBe(false);
  });

  it('accepts a usage block without the cache split, reading it as no cache hit', async () => {
    const { provider } = providerWith(
      [EMBEDDED_LANE_FINDING],
      JSON.stringify({ findings: [] }),
      false,
      { usage: { promptTokens: 40, completionTokens: 8, totalTokens: 48 } },
    );
    const engine = new LLMReviewEngine(provider, { lanes: ['security'], complement: true });
    const results = await engine.reviewDiff(diff(), PATCH);
    const complement = results.find((result) => result.source === 'complement');
    expect(complement?.success).toBe(true);
    expect(complement?.tokenUsage?.cacheHitTokens).toBeUndefined();
  });

  it('records a rejection that is not an Error by its text', async () => {
    const { provider } = providerWith([EMBEDDED_LANE_FINDING], '{}', 'non-error');
    const engine = new LLMReviewEngine(provider, { lanes: ['security'], complement: true });
    const results = await engine.reviewDiff(diff(), PATCH);
    const complement = results.find((result) => result.source === 'complement');
    expect(complement?.success).toBe(false);
    expect(complement?.error).toBe('complement failed as a string');
  });
});
