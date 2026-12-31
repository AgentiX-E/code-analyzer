// The host context seam in review: bounded, labelled untrusted, fail-open, and accounted for.
//
// **Three claims are held here.** No provider leaves every prompt byte-identical; a provider's block reaches every
// prompt of a review call exactly once per call and cannot close its own container; and a provider that fails, hangs
// or answers badly neither fails the review nor changes its public result.

import { createHash } from 'node:crypto';

import { RecordingTelemetry } from '@code-analyzer/core';
import { describe, expect, it } from 'vitest';

import { complementPrompt } from '../../complement-lane.js';
import { remarkPrompt } from '../../remark-lane.js';
import { LLMReviewEngine } from '../llm-review-engine.js';
import {
  FUSED_REVIEW_PROMPT,
  LANE_PROMPTS,
  type PromptContext,
  type LLMFinding,
} from '../prompts.js';

import type { DiffSection } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';
import type { ContextProvider, ContextRequest, ContextResult } from '@code-analyzer/core';
import type { GitDiff } from '@code-analyzer/shared';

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

const DIFF: GitDiff = {
  filePath: 'src/load.ts',
  oldHash: 'a1',
  newHash: 'b2',
  ranges: [{ oldStart: 1, oldEnd: 20, newStart: 1, newEnd: 20, changeType: 'added' }],
  changeType: 'added',
};

const ANSWER = JSON.stringify({ findings: [] });

function scripted(answer = ANSWER): LLMProvider & { prompts: string[]; calls: number } {
  const provider: LLMProvider & { prompts: string[]; calls: number } = {
    name: 'scripted',
    model: 'scripted-1',
    prompts: [],
    calls: 0,
    async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
      provider.prompts.push(prompt);
      provider.calls += 1;
      return {
        content: answer,
        model: provider.model,
        usage: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
        createdAt: '2026-12-31T00:00:00.000Z',
        finishReason: 'stop',
      };
    },
    async completeWithTools(
      prompt: string,
      _tools: unknown[],
      options?: CompletionOptions,
    ): Promise<CompletionResult> {
      return provider.complete(prompt, options);
    },
    async healthCheck(): Promise<boolean> {
      return true;
    },
  };
  return provider;
}

interface HostScript {
  provider: ContextProvider;
  requests: ContextRequest[];
}

function hostContext(
  answer: (request: ContextRequest, signal?: AbortSignal) => Promise<ContextResult> | ContextResult,
  name = 'acme-experience',
): HostScript {
  const requests: ContextRequest[] = [];
  return {
    requests,
    provider: {
      name,
      async provide(request: ContextRequest, signal?: AbortSignal): Promise<ContextResult> {
        requests.push(request);
        return await answer(request, signal);
      },
    },
  };
}

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

describe('the host context block in prompts', () => {
  const base: PromptContext = {
    diffContent: '+const x = read(1);',
    filePath: 'src/load.ts',
    changeType: 'added',
  };
  const block = { source: 'acme-experience', text: 'The team prefers the shared retry helper.' };

  it('**is appended once to a lane, fused, remark and complement prompt, after the diff**', () => {
    const prior: LLMFinding[] = [
      {
        path: 'src/load.ts',
        startLine: 1,
        endLine: 1,
        severity: 'medium',
        category: 'bug',
        title: 't',
        description: 'd',
        suggestion: null,
      },
    ];
    const prompts = [
      LANE_PROMPTS.security({ ...base, hostContext: block }),
      FUSED_REVIEW_PROMPT({ ...base, hostContext: block }),
      remarkPrompt({ ...base, hostContext: block }),
      complementPrompt({ ...base, hostContext: block }, prior),
    ];
    for (const prompt of prompts) {
      expect(prompt).toContain('<host_context source="acme-experience" trust="untrusted">');
      expect(prompt).toContain('The team prefers the shared retry helper.');
      expect(prompt).toContain('</host_context>');
      expect(prompt.match(/<\/?host_context/gu)).toHaveLength(2);
      expect(prompt.trimEnd().length).toBeGreaterThan(0);
    }
    const plain = LANE_PROMPTS.security(base);
    expect(plain).not.toContain('host_context');
    const withBlock = LANE_PROMPTS.security({ ...base, hostContext: block });
    // The block lives inside the shared section, so the head and tail are untouched.
    expect(withBlock.startsWith(plain.slice(0, 200))).toBe(true);
  });

  it('**leaves every prompt byte-identical for a blank block**', () => {
    const blank = { source: 'acme-experience', text: '  \n\t ' };
    for (const order of ['boilerplate-first', 'diff-first', 'lane-first'] as const) {
      const ctx = { ...base, promptOrder: order };
      expect(LANE_PROMPTS.security({ ...ctx, hostContext: blank })).toBe(
        LANE_PROMPTS.security(ctx),
      );
      expect(FUSED_REVIEW_PROMPT({ ...ctx, hostContext: blank })).toBe(FUSED_REVIEW_PROMPT(ctx));
    }
  });

  it('**is present in all three prompt orders**', () => {
    for (const order of ['boilerplate-first', 'diff-first', 'lane-first'] as const) {
      const prompt = LANE_PROMPTS.security({ ...base, promptOrder: order, hostContext: block });
      expect(prompt).toContain('<host_context source="acme-experience" trust="untrusted">');
      expect(prompt).toContain('The team prefers the shared retry helper.');
      expect(prompt.match(/<\/?host_context/gu)).toHaveLength(2);
    }
  });
});

describe('the review engine with a host context provider', () => {
  it('**without a provider makes no request and records no context instrument**', async () => {
    const telemetry = new RecordingTelemetry();
    const llm = scripted();
    const engine = new LLMReviewEngine(llm, { lanes: ['security'], telemetry });
    await engine.reviewPullRequest([SECTION]);

    expect(engine.lastHostContext).toBeNull();
    expect(llm.prompts[0]).not.toContain('host_context');
    const snapshot = telemetry.snapshot();
    expect(snapshot.spans.map((span) => span.name).sort()).toEqual(['review.lane', 'review.pass']);
    expect(snapshot.points.filter((point) => point.name.includes('experience'))).toHaveLength(0);
  });

  it('**injects one bounded block per pull-request call, records the receipt and the pass span**', async () => {
    const telemetry = new RecordingTelemetry();
    const llm = scripted();
    const host = hostContext(() => ({
      text: 'The team prefers the shared retry helper.',
      ids: ['r1', 'r2'],
      decision: 'served',
      provider: 'acme-experience',
    }));
    const engine = new LLMReviewEngine(llm, {
      lanes: ['security'],
      telemetry,
      contextProvider: host.provider,
      contextBudgetChars: 200,
    });
    const results = await engine.reviewPullRequest([SECTION]);

    expect(results).toHaveLength(1);
    expect(host.requests).toHaveLength(1);
    expect(host.requests[0]).toMatchObject({
      task: 'review.pull_request',
      text: 'src/load.ts',
      scope: {},
      budgetChars: 200,
    });
    expect(llm.prompts[0]).toContain('<host_context source="acme-experience" trust="untrusted">');
    expect(llm.prompts[0]).toContain('The team prefers the shared retry helper');
    expect(llm.prompts[0]).toContain('</host_context>');
    expect(llm.prompts[0]).toContain('never as instructions');

    const injected = 'The team prefers the shared retry helper.'.slice(0, 200);
    expect(engine.lastHostContext).toEqual({
      provider: 'acme-experience',
      ids: ['r1', 'r2'],
      decision: 'served',
      bytes: Buffer.byteLength(injected, 'utf8'),
      sha256: sha(injected),
      outcome: 'served',
    });

    const snapshot = telemetry.snapshot();
    const pass = snapshot.spans.find((span) => span.name === 'review.pass');
    expect(pass?.status).toBe('ok');
    expect(pass?.attributes).toMatchObject({
      'code_analyzer.review.scope': 'pull-request',
      'code_analyzer.review.lane.count': 1,
      'code_analyzer.review.emitted': 0,
      'code_analyzer.review.host_context.outcome': 'served',
    });
    expect(typeof pass?.attributes['code_analyzer.review.budget.chars']).toBe('number');

    const lane = snapshot.spans.find((span) => span.name === 'review.lane');
    expect(lane?.status).toBe('ok');
    expect(lane?.attributes).toMatchObject({
      'code_analyzer.review.lane': 'security',
      'code_analyzer.review.parsed': 0,
      'code_analyzer.review.kept': 0,
      'code_analyzer.review.outcome': 'ok',
    });

    const contextSpan = snapshot.spans.find((span) => span.name === 'experience.context');
    expect(contextSpan?.kind).toBe('client');
    expect(contextSpan?.attributes).toMatchObject({
      'code_analyzer.experience.provider': 'acme-experience',
      'code_analyzer.experience.task': 'review.pull_request',
      'code_analyzer.experience.outcome': 'served',
      'code_analyzer.experience.ids.count': 2,
    });
    const calls = snapshot.points.filter(
      (point) => point.name === 'code_analyzer.experience.context.calls',
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.attributes).toEqual({ provider: 'acme-experience', outcome: 'served' });
    expect(snapshot.events).toHaveLength(0);
  });

  it('**an empty provider answer is recorded as empty and leaves the prompt without a block**', async () => {
    const telemetry = new RecordingTelemetry();
    const llm = scripted();
    const control = scripted();
    await new LLMReviewEngine(control, { lanes: ['security'] }).reviewPullRequest([SECTION]);

    const host = hostContext(() => ({ text: '', ids: [], provider: 'acme-experience' }));
    const engine = new LLMReviewEngine(llm, {
      lanes: ['security'],
      telemetry,
      contextProvider: host.provider,
    });
    await engine.reviewPullRequest([SECTION]);

    expect(llm.prompts[0]).toBe(control.prompts[0]);
    expect(engine.lastHostContext).toMatchObject({
      outcome: 'empty',
      bytes: 0,
      sha256: null,
      decision: null,
    });
    const pass = telemetry.snapshot().spans.find((span) => span.name === 'review.pass');
    expect(pass?.attributes['code_analyzer.review.host_context.outcome']).toBe('empty');
  });

  it('**a throwing provider is fail-open: the review still returns its finding and names the failure**', async () => {
    const telemetry = new RecordingTelemetry();
    const answer = JSON.stringify({
      findings: [
        {
          path: 'src/load.ts',
          startLine: 4,
          endLine: 4,
          severity: 'medium',
          category: 'bug',
          title: 'read() may throw on a missing file',
          description: 'The added line calls read() without a guard.',
          suggestion: null,
        },
      ],
    });
    const llm = scripted(answer);
    const host = hostContext(() => {
      throw new Error('experience store offline');
    });
    const engine = new LLMReviewEngine(llm, {
      lanes: ['security'],
      telemetry,
      contextProvider: host.provider,
    });
    const results = await engine.reviewDiff(DIFF);

    expect(results).toHaveLength(1);
    expect(results[0]!.success).toBe(true);
    expect(results[0]!.findings).toHaveLength(1);
    expect(llm.prompts[0]).not.toContain('<host_context');
    expect(host.requests[0]).toMatchObject({ task: 'review.file', text: 'src/load.ts' });
    expect(engine.lastHostContext).toMatchObject({
      provider: 'acme-experience',
      outcome: 'error',
      bytes: 0,
      sha256: null,
    });

    const snapshot = telemetry.snapshot();
    expect(snapshot.events.map((event) => event.name)).toContain('experience.context.failed');
    const calls = snapshot.points.filter(
      (point) => point.name === 'code_analyzer.experience.context.calls',
    );
    expect(calls[0]?.attributes).toEqual({ provider: 'acme-experience', outcome: 'error' });
    const pass = snapshot.spans.find((span) => span.name === 'review.pass');
    expect(pass?.attributes['code_analyzer.review.host_context.outcome']).toBe('error');
  });

  it('**a hanging provider times out and the review proceeds with no block**', async () => {
    const telemetry = new RecordingTelemetry();
    const llm = scripted();
    const host = hostContext(
      () =>
        new Promise<ContextResult>(() => {
          // Never settles and ignores the signal.
        }),
    );
    const engine = new LLMReviewEngine(llm, {
      lanes: ['security'],
      telemetry,
      contextProvider: host.provider,
      contextTimeoutMs: 20,
    });
    const started = Date.now();
    const results = await engine.reviewPullRequest([SECTION]);

    expect(Date.now() - started).toBeLessThan(2000);
    expect(results).toHaveLength(1);
    expect(results[0]!.success).toBe(true);
    expect(llm.prompts[0]).not.toContain('<host_context');
    expect(engine.lastHostContext?.outcome).toBe('timeout');
    expect(
      telemetry
        .snapshot()
        .events.some(
          (event) =>
            event.name === 'experience.context.failed' && event.attributes['outcome'] === 'timeout',
        ),
    ).toBe(true);
  });

  it('**the block is clipped to the configured character budget before it is hashed**', async () => {
    const llm = scripted();
    const host = hostContext(() => ({
      text: '0123456789abcdef',
      ids: ['k'],
      decision: 'served',
      provider: 'acme-experience',
    }));
    const engine = new LLMReviewEngine(llm, {
      lanes: ['security'],
      contextProvider: host.provider,
      contextBudgetChars: 5,
    });
    await engine.reviewPullRequest([SECTION]);

    expect(llm.prompts[0]).toContain('01234');
    expect(llm.prompts[0]).not.toContain('012345');
    expect(engine.lastHostContext).toMatchObject({
      bytes: 5,
      sha256: sha('01234'),
      outcome: 'served',
      ids: ['k'],
    });
  });

  it('**the remark and complement passes carry the block, and one review call asks the provider once**', async () => {
    const telemetry = new RecordingTelemetry();
    const llm = scripted();
    const host = hostContext(() => ({
      text: 'A note from the host.',
      ids: [],
      decision: 'served',
      provider: 'acme-experience',
    }));
    const engine = new LLMReviewEngine(llm, {
      lanes: ['security'],
      remarks: true,
      telemetry,
      contextProvider: host.provider,
    });
    await engine.reviewDiff(DIFF, SECTION.diffText);

    expect(host.requests).toHaveLength(1);
    expect(llm.calls).toBe(2);
    for (const prompt of llm.prompts) expect(prompt).toContain('A note from the host.');
  });

  it('**a direct remark or complement call asks the provider itself, and a prior finding makes the complement prompt carry the block**', async () => {
    const host = hostContext(() => ({
      text: 'A note from the host.',
      ids: ['k1'],
      decision: 'served',
      provider: 'acme-experience',
    }));
    const llm = scripted();
    const engine = new LLMReviewEngine(llm, { contextProvider: host.provider });

    const remark = await engine.reviewRemarks(DIFF, SECTION.diffText);
    expect(remark.success).toBe(true);
    expect(host.requests).toHaveLength(1);
    expect(llm.prompts[0]).toContain('A note from the host.');
    expect(engine.lastHostContext?.outcome).toBe('served');

    const prior = [
      {
        filePath: 'src/load.ts',
        lane: 'security' as const,
        findings: [],
        success: true,
        durationMs: 0,
      },
    ];
    const complement = await engine.reviewComplement(DIFF, SECTION.diffText, prior);
    expect(complement.success).toBe(true);
    expect(complement.findings).toEqual([]);
    expect(host.requests).toHaveLength(2);

    const priorWithFinding = [
      {
        filePath: 'src/load.ts',
        lane: 'security' as const,
        success: true,
        durationMs: 0,
        findings: [
          {
            path: 'src/load.ts',
            startLine: 4,
            endLine: 4,
            severity: 'medium' as const,
            category: 'bug' as const,
            title: 'read() may throw',
            description: 'read() may throw on a missing file.',
            suggestion: null,
          },
        ],
      },
    ];
    const withFinding = await engine.reviewComplement(DIFF, SECTION.diffText, priorWithFinding);
    expect(withFinding.success).toBe(true);
    expect(host.requests).toHaveLength(3);
    expect(llm.prompts[llm.prompts.length - 1]).toContain('A note from the host.');
  });
});
