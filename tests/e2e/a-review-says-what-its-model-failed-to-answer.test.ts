// @code-analyzer — End-to-end: a review says what its model failed to answer, and a zero is two states no longer
//
// **The user story.** "Our review runs against a real OpenAI-compatible endpoint with telemetry on. When a pull request
// comes back with no comments, the dashboard has to say whether the model answered an empty list or answered something
// the parser could not read - and the review's public result must not change either way."
//
// **Why this is an E2E and not a unit test.** The provider, the engine and the recorder are three separately correct
// pieces: the unit suites hold the provider's spans and the engine's validation records in isolation. Only the join
// shows one trace of one review carrying both - a `llm.complete` span from the transport, a `llm.validation.failures`
// point from the engine, the host's dimensions on both, and the call still counted as paid when its answer was prose.

import { createServer } from 'node:http';

import { RecordingTelemetry } from '@code-analyzer/core';
import { DeepSeekProvider, LLMReviewEngine } from '@code-analyzer/intelligence';
import { describe, expect, it } from 'vitest';

import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GitDiff } from '@code-analyzer/shared';

/** One file changed in the hunk a finding belongs to. */
const DIFF: GitDiff = {
  filePath: '/src/retry.ts',
  oldHash: 'c0ffee',
  newHash: 'deadbe',
  ranges: [{ oldStart: 10, oldEnd: 14, newStart: 10, newEnd: 18, changeType: 'modified' }],
  changeType: 'modified',
};

const VALID_ANSWER = JSON.stringify({
  findings: [
    {
      startLine: 12,
      endLine: 14,
      severity: 'high',
      category: 'bug',
      title: 'The retry drops the request timeout',
      description: 'The new call reads no timeout, so a hung socket is retried forever.',
      suggestion: 'Pass the timeout through: fetch(url, { timeout }).',
    },
  ],
});

/** A loopback server that answers every chat call with the content its test chose. */
function startAnswering(content: string): Promise<{
  server: Server;
  url: string;
  requests: () => number;
}> {
  let requests = 0;
  return new Promise((resolve) => {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      req.resume();
      req.on('end', () => {
        requests += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'deepseek-chat',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: 3_000,
              completion_tokens: 200,
              total_tokens: 3_200,
              prompt_cache_hit_tokens: 2_000,
              prompt_cache_miss_tokens: 1_000,
            },
          }),
        );
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${port}`, requests: () => requests });
    });
  });
}

/** The host's dimensions: a span always carries both, a metric only the ones the host allowlisted. */
function recorder(): RecordingTelemetry {
  return new RecordingTelemetry({
    attributes: { tenant: 'acme', env: 'prod' },
    metricDimensions: ['tenant', 'env'],
  });
}

function points(telemetry: RecordingTelemetry, name: string): RecordingTelemetry['points'] {
  return telemetry.points.filter((point) => point.name === `code_analyzer.${name}`);
}

describe('a review with a real endpoint records what the model did and what it could not answer', () => {
  it('joins the provider span and the engine counters on one host-dimensioned trace for a valid answer', async () => {
    process.env['DEEPSEEK_API_KEY'] = 'test-key';
    const { server, url, requests } = await startAnswering(VALID_ANSWER);
    try {
      const telemetry = recorder();
      const provider = new DeepSeekProvider({
        baseUrl: url,
        timeout: 2_000,
        maxRetries: 0,
        telemetry,
      });
      const engine = new LLMReviewEngine(provider, { lanes: ['security'], telemetry });
      const results = await engine.reviewDiff(DIFF);

      expect(requests()).toBe(1);
      expect(results.flatMap((result) => result.findings)).toHaveLength(1);

      const call = telemetry.spans.filter((span) => span.name === 'llm.complete');
      expect(call).toHaveLength(1);
      expect(call[0]!.attributes).toMatchObject({
        tenant: 'acme',
        env: 'prod',
        'gen_ai.request.model': 'deepseek-chat',
        'gen_ai.usage.input_tokens': 3_000,
        'gen_ai.usage.output_tokens': 200,
      });
      // The provider's own tag on the span, and the host's dimensions on every metric the host allowlisted.
      expect(call[0]!.attributes['code_analyzer.llm.tag']).toBe('review:security');
      expect(points(telemetry, 'llm.calls')[0]!.attributes).toMatchObject({
        provider: 'DeepSeek',
        model: 'deepseek-chat',
        tag: 'review:security',
        outcome: 'ok',
        tenant: 'acme',
        env: 'prod',
      });
      expect(
        points(telemetry, 'llm.tokens')
          .map((point) => point.attributes['kind'])
          .sort(),
      ).toEqual(['cache_hit', 'cache_miss', 'input', 'output']);

      // Parsed, kept and emitted for the one finding; no rejection anywhere.
      const findingCounts = points(telemetry, 'review.findings').map(
        (point) => point.attributes['stage'],
      );
      expect(findingCounts).toEqual(['parsed', 'kept', 'emitted']);
      expect(points(telemetry, 'llm.validation.failures')).toHaveLength(0);
    } finally {
      server.close();
      delete process.env['DEEPSEEK_API_KEY'];
    }
  });

  it('names a prose answer as invalid-json while still counting the call and leaving the review empty', async () => {
    process.env['DEEPSEEK_API_KEY'] = 'test-key';
    const { server, url } = await startAnswering('I looked at the diff and it seems fine to me.');
    try {
      const telemetry = recorder();
      const provider = new DeepSeekProvider({ baseUrl: url, maxRetries: 0, telemetry });
      const engine = new LLMReviewEngine(provider, { lanes: ['security'], telemetry });
      const results = await engine.reviewDiff(DIFF);

      // The public result is a successful lane that found nothing - what it always was.
      expect(results).toHaveLength(1);
      expect(results[0]!.success).toBe(true);
      expect(results[0]!.findings).toEqual([]);

      const failures = points(telemetry, 'llm.validation.failures');
      expect(failures).toHaveLength(1);
      expect(failures[0]!.value).toBe(1);
      expect(failures[0]!.attributes).toMatchObject({
        feature: 'review.lane',
        stage: 'parse',
        validator: 'json',
        reason: 'invalid-json',
        outcome: 'rejected',
        tenant: 'acme',
      });
      // The call was made and paid for, so it is counted even though the answer could not be parsed.
      expect(points(telemetry, 'llm.calls')[0]!.attributes['outcome']).toBe('ok');
      expect(points(telemetry, 'llm.tokens')).toHaveLength(4);

      const logged = telemetry.events.filter((event) => event.name === 'llm.validation.failed');
      expect(logged).toHaveLength(1);
      expect(logged[0]!.attributes).toMatchObject({ reason: 'invalid-json' });
    } finally {
      server.close();
      delete process.env['DEEPSEEK_API_KEY'];
    }
  });

  it('records no failure for a legitimate empty answer, so the two zero-comment states differ', async () => {
    process.env['DEEPSEEK_API_KEY'] = 'test-key';
    const { server, url } = await startAnswering('{"findings":[]}');
    try {
      const telemetry = recorder();
      const provider = new DeepSeekProvider({ baseUrl: url, maxRetries: 0, telemetry });
      const engine = new LLMReviewEngine(provider, { lanes: ['security'], telemetry });
      const results = await engine.reviewDiff(DIFF);

      expect(results[0]!.findings).toEqual([]);
      expect(points(telemetry, 'llm.validation.failures')).toHaveLength(0);
      expect(points(telemetry, 'review.findings')).toHaveLength(0);
      expect(points(telemetry, 'llm.calls')).toHaveLength(1);
    } finally {
      server.close();
      delete process.env['DEEPSEEK_API_KEY'];
    }
  });
});
