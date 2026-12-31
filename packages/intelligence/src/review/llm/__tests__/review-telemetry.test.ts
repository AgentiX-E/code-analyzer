// The review engine's validation-failure taxonomy and finding counters, through the shipped recorder.
//
// **A zero-comment review used to be one state.** `parseLLMResponse` returned `[]` for `{"findings": []}` and for a
// model that answered prose, so an artifact could not tell a quiet corpus from a reviewer that had stopped parsing.
// These tests hold the distinction: the public result is unchanged, and `llm.validation.failures` names the reason.

import { RecordingTelemetry } from '@code-analyzer/core';
import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../llm-review-engine.js';

import type { DiffSection } from '../llm-review-engine.js';
import type { CompletionOptions, CompletionResult, LLMProvider } from '../provider.js';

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

/** A provider that returns whatever the test scripted, with no network and no behaviour of its own. */
function scripted(answer: string, finishReason = 'stop'): LLMProvider & { calls: number } {
  const provider: LLMProvider & { calls: number } = {
    name: 'scripted',
    model: 'scripted-1',
    calls: 0,
    async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
      provider.calls += 1;
      return {
        content: answer,
        model: provider.model,
        usage: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
        createdAt: '2026-12-31T00:00:00.000Z',
        finishReason,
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

function validationPoints(telemetry: RecordingTelemetry): RecordingTelemetry['points'] {
  return telemetry.points.filter((point) => point.name === 'code_analyzer.llm.validation.failures');
}

function pointsNamed(telemetry: RecordingTelemetry, name: string): RecordingTelemetry['points'] {
  return telemetry.points.filter((point) => point.name === `code_analyzer.${name}`);
}

function finding(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    path: 'src/load.ts',
    startLine: 4,
    endLine: 4,
    severity: 'medium',
    category: 'bug',
    title: 'read() may throw on a missing file',
    description: 'The added line calls read() without a guard.',
    suggestion: null,
    ...overrides,
  };
}

describe('a malformed answer is named rather than folded into an empty result', () => {
  it('records invalid-json once for the lane and leaves the public result unchanged', async () => {
    const telemetry = new RecordingTelemetry();
    const engine = new LLMReviewEngine(scripted('I could not find anything wrong.'), {
      lanes: ['security'],
      telemetry,
    });
    const results = await engine.reviewPullRequest([SECTION]);

    expect(results).toHaveLength(1);
    expect(results[0]!.success).toBe(true);
    expect(results[0]!.findings).toEqual([]);
    expect(engine.lastCounts?.parsed).toBe(0);

    const failures = validationPoints(telemetry);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.value).toBe(1);
    expect(failures[0]!.attributes).toMatchObject({
      feature: 'review.lane',
      stage: 'parse',
      validator: 'json',
      reason: 'invalid-json',
      outcome: 'rejected',
    });
    const logged = telemetry.events.filter((event) => event.name === 'llm.validation.failed');
    expect(logged).toHaveLength(1);
    expect(logged[0]!.level).toBe('warn');
    expect(logged[0]!.attributes).toMatchObject({ reason: 'invalid-json', feature: 'review.lane' });
  });

  it('names a truncated completion as truncated rather than invalid', async () => {
    const telemetry = new RecordingTelemetry();
    const engine = new LLMReviewEngine(
      scripted('{"findings":[{"path":"src/load.ts","startLine":4', 'length'),
      { lanes: ['security'], telemetry },
    );
    await engine.reviewPullRequest([SECTION]);
    const failures = validationPoints(telemetry);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.attributes['reason']).toBe('truncated');
  });

  it('separates a legitimate empty answer from an unreadable one', async () => {
    const emptyTelemetry = new RecordingTelemetry();
    const empty = new LLMReviewEngine(scripted('{"findings":[]}'), {
      lanes: ['security'],
      telemetry: emptyTelemetry,
    });
    const emptyResults = await empty.reviewPullRequest([SECTION]);
    expect(validationPoints(emptyTelemetry)).toHaveLength(0);
    expect(emptyResults.flatMap((result) => result.findings)).toEqual([]);

    const brokenTelemetry = new RecordingTelemetry();
    const broken = new LLMReviewEngine(scripted('no json here'), {
      lanes: ['security'],
      telemetry: brokenTelemetry,
    });
    const brokenResults = await broken.reviewPullRequest([SECTION]);
    expect(brokenResults.flatMap((result) => result.findings)).toEqual([]);
    expect(validationPoints(brokenTelemetry)).toHaveLength(1);
  });

  it('records the fused answer failure under the same feature and validator', async () => {
    const telemetry = new RecordingTelemetry();
    const engine = new LLMReviewEngine(scripted('still not json'), {
      lanes: ['security', 'architecture'],
      laneMode: 'fused',
      telemetry,
    });
    const results = await engine.reviewDiff(
      (await import('../../../benchmark/benchmark-runner.js')).createDiff(
        SECTION.path,
        'added',
        SECTION.diffText,
      ),
      SECTION.diffText,
    );
    expect(results).toHaveLength(2);
    const failures = validationPoints(telemetry);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.attributes).toMatchObject({
      feature: 'review.lane',
      stage: 'parse',
      validator: 'json',
      reason: 'invalid-json',
    });
  });
});

describe('a finding dropped for its fields names the field rule that dropped it', () => {
  it('records missing-path, unknown-path and bad-severity while keeping the valid finding', async () => {
    const telemetry = new RecordingTelemetry();
    const answer = JSON.stringify({
      findings: [
        finding({ path: undefined, title: 'no path at all' }),
        finding({ path: 'src/not-shown.ts', title: 'path the call never showed' }),
        finding({ severity: 'urgent', title: 'severity outside the vocabulary' }),
      ],
    });
    const engine = new LLMReviewEngine(scripted(answer), {
      lanes: ['security'],
      telemetry,
    });
    const results = await engine.reviewPullRequest([SECTION]);

    const failures = validationPoints(telemetry);
    const reasons = failures.map((point) => point.attributes['reason']).sort();
    expect(reasons).toEqual(['bad-severity', 'missing-path', 'unknown-path']);
    for (const point of failures) {
      expect(point.attributes).toMatchObject({
        feature: 'review.lane',
        stage: 'field',
        validator: 'finding-fields',
        outcome: 'rejected',
      });
    }

    const dropped = pointsNamed(telemetry, 'review.dropped');
    const byReason = Object.fromEntries(
      dropped.map((point) => [point.attributes['reason'], point.value]),
    );
    expect(byReason).toEqual({ missingPath: 1, unknownPath: 1 });

    // The one finding whose fields are valid survives, normalised to the medium severity.
    const kept = results.flatMap((result) => result.findings);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.severity).toBe('medium');
    expect(kept[0]!.category).toBe('bug');
  });

  it('records beyond-diff and bad-category for a finding outside the shown hunk', async () => {
    const telemetry = new RecordingTelemetry();
    const answer = JSON.stringify({
      findings: [finding({ category: 'weird', startLine: 900, endLine: 900 })],
    });
    const engine = new LLMReviewEngine(scripted(answer), { lanes: ['security'], telemetry });
    await engine.reviewDiff(
      (await import('../../../benchmark/benchmark-runner.js')).createDiff(
        SECTION.path,
        'added',
        SECTION.diffText,
      ),
      SECTION.diffText,
    );

    const reasons = validationPoints(telemetry).map((point) => point.attributes['reason']);
    expect(reasons).toContain('beyond-diff');
    expect(reasons).toContain('bad-category');
    expect(pointsNamed(telemetry, 'review.dropped')[0]!.attributes).toEqual({
      reason: 'beyondDiffLength',
    });
  });
});

describe('the finding counters report the parsed, kept and emitted sets', () => {
  it('counts one valid finding at each stage under its lane and category', async () => {
    const telemetry = new RecordingTelemetry();
    const engine = new LLMReviewEngine(scripted(JSON.stringify({ findings: [finding()] })), {
      lanes: ['security'],
      telemetry,
    });
    const results = await engine.reviewPullRequest([SECTION]);
    expect(results.flatMap((result) => result.findings)).toHaveLength(1);

    const counts = pointsNamed(telemetry, 'review.findings');
    expect(counts.map((point) => [point.attributes['stage'], point.value])).toEqual([
      ['parsed', 1],
      ['kept', 1],
      ['emitted', 1],
    ]);
    for (const point of counts) {
      expect(point.attributes).toMatchObject({ lane: 'security', category: 'bug' });
    }
    expect(validationPoints(telemetry)).toHaveLength(0);
  });

  it('records a capped finding under review.dropped with the capped reason', async () => {
    const telemetry = new RecordingTelemetry();
    // Two files, so the merge keeps both and the pull-request budget is the only thing that drops one.
    const second: DiffSection = {
      path: 'src/save.ts',
      diffText: SECTION.diffText.replaceAll('src/load.ts', 'src/save.ts'),
    };
    const findings = [
      finding({ title: 'load defect' }),
      finding({ path: 'src/save.ts', title: 'save defect' }),
    ];
    const engine = new LLMReviewEngine(scripted(JSON.stringify({ findings })), {
      lanes: ['security'],
      telemetry,
    });
    const results = await engine.reviewPullRequest([SECTION, second], {
      maxFindingsPerPullRequest: 1,
    });
    expect(results.flatMap((result) => result.findings)).toHaveLength(1);

    const capped = pointsNamed(telemetry, 'review.dropped').find(
      (point) => point.attributes['reason'] === 'capped',
    );
    expect(capped?.value).toBe(1);
  });
});

describe('the remark and complement passes record their own parse failures', () => {
  it('records review.remarks when the remark answer is unreadable', async () => {
    const { createDiff } = await import('../../../benchmark/benchmark-runner.js');
    const telemetry = new RecordingTelemetry();
    const engine = new LLMReviewEngine(scripted('{broken remark answer'), {
      lanes: ['maintainability'],
      remarks: true,
      telemetry,
    });
    const result = await engine.reviewRemarks(
      createDiff(SECTION.path, 'added', SECTION.diffText),
      SECTION.diffText,
    );
    expect(result.success).toBe(true);
    expect(validationPoints(telemetry)[0]!.attributes).toMatchObject({
      feature: 'review.remarks',
      stage: 'parse',
      validator: 'json',
      reason: 'invalid-json',
    });
  });

  it('records review.complements when the complement answer is unreadable', async () => {
    const { createDiff } = await import('../../../benchmark/benchmark-runner.js');
    const diff = createDiff(SECTION.path, 'added', SECTION.diffText);
    const telemetry = new RecordingTelemetry();
    const engine = new LLMReviewEngine(scripted('not complement json'), {
      lanes: ['maintainability'],
      complement: true,
      telemetry,
    });
    const prior = [
      {
        filePath: SECTION.path,
        lane: 'security' as const,
        findings: [
          {
            path: SECTION.path,
            startLine: 4,
            endLine: 4,
            severity: 'medium' as const,
            category: 'bug' as const,
            title: 'a prior finding',
            description: 'a prior description',
            suggestion: null,
          },
        ],
        success: true,
        durationMs: 0,
      },
    ];
    const result = await engine.reviewComplement(diff, SECTION.diffText, prior);
    expect(result.success).toBe(true);
    expect(validationPoints(telemetry)[0]!.attributes).toMatchObject({
      feature: 'review.complements',
      stage: 'parse',
      validator: 'json',
      reason: 'invalid-json',
    });
  });
});
