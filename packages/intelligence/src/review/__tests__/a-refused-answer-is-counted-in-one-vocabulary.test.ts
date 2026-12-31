// Every refused model answer is counted in one vocabulary
//
// **A parse site that refuses in silence reports a model that answered nothing.** Each device outside the lane engine
// used to return its own fallback with its own free-text reason, so `llm.validation.failures` could not say which
// feature met prose instead of JSON, or how often. These tests hold the tuple - feature, validator, reason - at
// every site that was handed the recorder, and hold the helper that classifies a refusal without re-deciding it.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RecordingTelemetry } from '@code-analyzer/core';
import { describe, expect, it } from 'vitest';

import { expandQuestion } from '../../search/query-expansion.js';
import { rerankCandidates, type RerankCandidate } from '../../search/rerank.js';
import { ClaimAdjudicator } from '../adjudication/adjudicator.js';
import { FALSIFIER_CONTRACTS, FalsifierGate } from '../adjudication/falsifier.js';
import { DirectoryRepository } from '../agent/repository.js';
import { ReviewAgent } from '../agent/review-agent.js';
import { answerHasJsonObject, classifyRefusal, recordRefusal } from '../llm/validation.js';
import { mergeReviewers } from '../merge-reviewers.js';
import { SymbolCrosscheck } from '../symbol-crosscheck.js';
import { synthesizeReviews } from '../synthesize-reviews.js';

import type { LLMFinding } from '../llm/prompts.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../llm/provider.js';

const FINDING: LLMFinding = {
  startLine: 2,
  endLine: 2,
  severity: 'medium',
  category: 'bug',
  title: 'the value is never stored',
  description: 'The branch reads the value and never stores it.',
  suggestion: null,
};

/** A provider that answers from a script and is a real provider while it does it. */
function scripted(answers: string | ReadonlyArray<string>): LLMProvider {
  const list = typeof answers === 'string' ? [answers] : answers;
  let calls = 0;
  return {
    name: 'scripted',
    model: 'scripted-1',
    async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
      const content = list[Math.min(calls, list.length - 1)] ?? '';
      calls += 1;
      return {
        content,
        model: 'scripted-1',
        createdAt: '2026-12-31T00:00:00.000Z',
        finishReason: 'stop',
      };
    },
    async completeWithTools(
      prompt: string,
      _tools: unknown[],
      options?: CompletionOptions,
    ): Promise<CompletionResult> {
      return this.complete(prompt, options);
    },
    async healthCheck(): Promise<boolean> {
      return true;
    },
  };
}

function refusals(telemetry: RecordingTelemetry) {
  return telemetry.points
    .filter((point) => point.name === 'code_analyzer.llm.validation.failures')
    .map((point) => ({
      feature: point.attributes['feature'],
      validator: point.attributes['validator'],
      reason: point.attributes['reason'],
    }));
}

describe('the refusal classifier', () => {
  it('finds an object inside a fence or a sentence', () => {
    expect(answerHasJsonObject('```json\n{"findings": []}\n```')).toBe(true);
    expect(answerHasJsonObject('Sure: {"keep": ["a"]} - done')).toBe(true);
  });

  it('does not accept an array, a scalar, or prose as an object', () => {
    expect(answerHasJsonObject('[]')).toBe(false);
    expect(answerHasJsonObject('null')).toBe(false);
    expect(answerHasJsonObject('42')).toBe(false);
    expect(answerHasJsonObject('I think the finding holds.')).toBe(false);
  });

  it('treats a missing answer as no object rather than throwing', () => {
    expect(answerHasJsonObject(null as unknown as string)).toBe(false);
    expect(answerHasJsonObject(undefined as unknown as string)).toBe(false);
  });

  it('calls unparseable text invalid-json and a parsed-but-refused object shape', () => {
    expect(classifyRefusal('not json at all')).toBe('invalid-json');
    expect(classifyRefusal('{"verdict":"maybe"}')).toBe('shape');
  });

  it('records nothing without a telemetry instance', () => {
    expect(() => recordRefusal(undefined, 'review.merge', 'json', 'invalid-json')).not.toThrow();
  });
});

describe('each parse site records its refusal under its own feature', () => {
  it('adjudicator: prose from the second reader is review.adjudicate invalid-json', async () => {
    const telemetry = new RecordingTelemetry();
    const adjudicator = new ClaimAdjudicator(scripted('the claim holds, I agree'), { telemetry });
    const result = await adjudicator.adjudicateOne(
      { finding: FINDING, addedCode: '+const x = load();', addedLines: new Set([1, 2]) },
      'src/load.ts',
    );
    expect(result.call).toBe('unreadable');
    expect(refusals(telemetry)).toEqual([
      { feature: 'review.adjudicate', validator: 'json', reason: 'invalid-json' },
    ]);
  });

  it('falsifier: a malformed object is review.falsifier shape', async () => {
    const telemetry = new RecordingTelemetry();
    const gate = new FalsifierGate(scripted('{"refuted": "nope"}'), {
      telemetry,
      contract: FALSIFIER_CONTRACTS.v1,
    });
    const outcome = await gate.gate({
      path: 'src/load.ts',
      findings: [FINDING],
      addedLines: [{ line: 1, text: 'const x = load();' }],
    });
    expect(outcome.report.unreadable).toBe(1);
    expect(refusals(telemetry)).toEqual([
      { feature: 'review.falsifier', validator: 'json', reason: 'shape' },
    ]);
  });

  it('merge: an unparseable answer is review.merge invalid-json', async () => {
    const telemetry = new RecordingTelemetry();
    const candidates = Array.from({ length: 3 }, (_, at) => ({
      ref: `r${String(at)}`,
      source: 'lanes' as const,
      path: 'src/a.ts',
      line: at + 1,
      category: 'bug',
      score: 1 - at * 0.1,
      text: `claim ${String(at)}`,
    }));
    const outcome = await mergeReviewers({
      lanes: [candidates[0]!],
      reader: [candidates[1]!, candidates[2]!],
      budget: 2,
      provider: scripted('no json here'),
      telemetry,
    });
    expect(outcome.decidedBy).toBe('fallback');
    expect(refusals(telemetry)).toEqual([
      { feature: 'review.merge', validator: 'json', reason: 'invalid-json' },
    ]);
  });

  it('synthesize: a refusal is review.synthesize shape when the object parsed', async () => {
    const telemetry = new RecordingTelemetry();
    const candidates = Array.from({ length: 3 }, (_, at) => ({
      ref: `r${String(at)}`,
      review: 1,
      path: 'src/a.ts',
      line: at + 1,
      category: 'bug',
      score: 1 - at * 0.1,
      text: `claim ${String(at)}`,
    }));
    const outcome = await synthesizeReviews({
      candidates,
      budget: 2,
      provider: scripted('{"keep": "r0", "drop": []}'),
      telemetry,
    });
    expect(outcome.decidedBy).toBe('fallback');
    expect(refusals(telemetry)).toEqual([
      { feature: 'review.synthesize', validator: 'json', reason: 'shape' },
    ]);
  });

  it('symbol crosscheck: an unreadable verdict is symbol.crosscheck invalid-json', async () => {
    const telemetry = new RecordingTelemetry();
    const lines = [
      ' 41| export async function refresh(credentialId: string) {',
      ' 42|   const user = await store.findUser(credentialId);',
      ' 43|   return user;',
      ' 44| }',
    ];
    const pass = new SymbolCrosscheck(scripted('I cannot tell from these lines.'), {
      maxCalls: 1,
      telemetry,
    });
    const outcome = await pass.run(
      [
        {
          path: 'src/auth/refresh.ts',
          startLine: 42,
          pr: 'pr-1',
          description: '`refresh` passes `credentialId` to `findUser`, which expects a user id.',
        },
      ],
      () => lines,
    );
    expect(outcome.report.kept['unreadable']).toBe(1);
    expect(refusals(telemetry)).toEqual([
      { feature: 'symbol.crosscheck', validator: 'json', reason: 'invalid-json' },
    ]);
  });

  it('rerank: an answer with no usable id is search.rerank shape', async () => {
    const telemetry = new RecordingTelemetry();
    const candidates = [
      { rank: 1, name: 'a' },
      { rank: 2, name: 'b' },
    ];
    const result = await rerankCandidates(
      'where is a',
      candidates,
      (value): RerankCandidate => ({ ...value, qualifiedName: value.name, filePath: null }),
      scripted('I would keep the current order.'),
      { telemetry },
    );
    expect(result.applied).toBe(false);
    expect(refusals(telemetry)).toEqual([
      { feature: 'search.rerank', validator: 'order', reason: 'shape' },
    ]);
  });

  it('query expansion: a hypothesis that cleans to nothing is search.query_expansion empty', async () => {
    const telemetry = new RecordingTelemetry();
    const expanded = await expandQuestion('where is a', scripted('```\n```'), { telemetry });
    expect(expanded.hypothesis).toBe('');
    expect(refusals(telemetry)).toEqual([
      { feature: 'search.query_expansion', validator: 'text', reason: 'empty' },
    ]);
  });

  it('review agent: unparseable filter prose is review.agent invalid-json', async () => {
    const telemetry = new RecordingTelemetry();
    const root = mkdtempSync(join(tmpdir(), 'refusal-agent-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    const source = [
      'export function isFastRoute(url) {',
      '  return authRoutes.some((r) => url.pathname === r.pattern);',
      '}',
    ].join('\n');
    writeFileSync(join(root, 'src/middleware.ts'), source);
    const diffs = new Map([
      [
        'src/middleware.ts',
        [
          'diff --git a/src/middleware.ts b/src/middleware.ts',
          '--- a/src/middleware.ts',
          '+++ b/src/middleware.ts',
          '@@ -1,1 +1,3 @@',
          '+export function isFastRoute(url) {',
          '+  return authRoutes.some((r) => url.pathname === r.pattern);',
          '+}',
        ].join('\n'),
      ],
    ]);
    let round = 0;
    const provider: LLMProvider = {
      name: 'scripted',
      model: 'scripted-1',
      async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
        return {
          content: 'The comments look right to me.',
          model: 'scripted-1',
          createdAt: '2026-12-31T00:00:00.000Z',
          finishReason: 'stop',
        };
      },
      async completeWithTools(): Promise<CompletionResult> {
        round += 1;
        if (round === 1) {
          return {
            content: 'Filing one finding.',
            model: 'scripted-1',
            createdAt: '2026-12-31T00:00:00.000Z',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'call-0',
                name: 'file_comment',
                arguments: JSON.stringify({
                  comments: [
                    {
                      path: 'src/middleware.ts',
                      content:
                        'The fast path compares `url.pathname === r.pattern`, but the routes are path templates, so a concrete URL never reaches the branch.',
                      existing_code: '  return authRoutes.some((r) => url.pathname === r.pattern);',
                      category: 'bug',
                      severity: 'medium',
                    },
                  ],
                }),
              },
            ],
          };
        }
        return {
          content: 'Done.',
          model: 'scripted-1',
          createdAt: '2026-12-31T00:00:00.000Z',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'call-1',
              name: 'task_done',
              arguments: JSON.stringify({ reviewed: ['src/middleware.ts'], skipped: [] }),
            },
          ],
        };
      },
      async healthCheck(): Promise<boolean> {
        return true;
      },
    };
    await new ReviewAgent(provider, { telemetry }).review({
      repository: new DirectoryRepository({ root, changed: diffs }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(refusals(telemetry)).toEqual([
      { feature: 'review.agent', validator: 'json', reason: 'invalid-json' },
    ]);
  });
});
