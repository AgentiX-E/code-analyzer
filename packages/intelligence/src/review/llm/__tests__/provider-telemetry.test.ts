// Telemetry on the LLM transport, exercised against a real loopback server.
//
// **The transport is where a bill is incurred, and a run that cannot say how many calls, attempts, tokens and
// dollars a feature spent cannot attribute cost to a feature.** The calls below record through the shipped
// `RecordingTelemetry` (no mocked telemetry) and assert the public completion result is unchanged.

import { createServer } from 'node:http';

import { RecordingTelemetry, SPAN_NAMES } from '@code-analyzer/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CostLedger } from '../cost.js';
import { DeepSeekProvider, LLMAuthError, LLMError, LLMRateLimitError } from '../provider.js';

import type { TelemetryAttributes } from '@code-analyzer/core';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

function startServer(reply: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      req.resume();
      req.on('end', () => reply(req, res));
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      servers.push(server);
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

let servers: Server[] = [];

afterEach(() => {
  for (const server of servers) server.close();
  servers = [];
  delete process.env['DEEPSEEK_API_KEY'];
});

function answer(res: ServerResponse, body: unknown, status = 200, headers = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'cmpl-1',
    object: 'chat.completion',
    created: 1_700_000_000,
    model: 'deepseek-chat',
    choices: [
      { index: 0, message: { role: 'assistant', content: 'the answer' }, finish_reason: 'stop' },
    ],
    usage: {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
      prompt_cache_hit_tokens: 4,
      prompt_cache_miss_tokens: 6,
    },
    ...overrides,
  };
}

function providerWith(url: string, telemetry: RecordingTelemetry, extra = {}): DeepSeekProvider {
  process.env['DEEPSEEK_API_KEY'] = 'test-key';
  return new DeepSeekProvider({
    baseUrl: url,
    telemetry,
    maxRetries: 0,
    rateLimitRetries: 0,
    ...extra,
  });
}

function pointsNamed(telemetry: RecordingTelemetry, name: string): typeof telemetry.points {
  return telemetry.points.filter((point) => point.name === `code_analyzer.${name}`);
}

describe('a successful completion records the call, its attempts, tokens and price', () => {
  it('records one client span and the call-level counters and histograms', async () => {
    const url = await startServer((_req, res) => answer(res, payload()));
    const telemetry = new RecordingTelemetry();
    const provider = providerWith(url, telemetry);

    const result = await provider.complete('the question', { tag: 'review:security' });
    expect(result.content).toBe('the answer');

    expect(telemetry.spans).toHaveLength(1);
    const span = telemetry.spans[0]!;
    expect(span.name).toBe(SPAN_NAMES.llmComplete);
    expect(span.kind).toBe('client');
    expect(span.status).toBe('ok');
    expect(span.attributes).toMatchObject({
      'gen_ai.operation.name': 'chat',
      'gen_ai.system': 'deepseek',
      'gen_ai.request.model': 'deepseek-chat',
      'gen_ai.response.model': 'deepseek-chat',
      'gen_ai.response.finish_reasons': 'stop',
      'gen_ai.usage.input_tokens': 10,
      'gen_ai.usage.output_tokens': 5,
      'gen_ai.usage.cache_read_input_tokens': 4,
      'code_analyzer.llm.tag': 'review:security',
      'code_analyzer.llm.attempt': 1,
    });
    expect(span.attributes['code_analyzer.llm.cost.usd']).toBeGreaterThan(0);

    const calls = pointsNamed(telemetry, 'llm.calls');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.attributes).toEqual({
      provider: 'DeepSeek',
      model: 'deepseek-chat',
      tag: 'review:security',
      outcome: 'ok',
    });

    const attempts = pointsNamed(telemetry, 'llm.attempts');
    expect(attempts).toHaveLength(1);
    expect(attempts[0]!.attributes).toEqual({
      provider: 'DeepSeek',
      model: 'deepseek-chat',
      outcome: 'ok',
    });

    const duration = pointsNamed(telemetry, 'llm.duration');
    expect(duration).toHaveLength(1);
    expect(duration[0]!.unit).toBe('s');
    expect(duration[0]!.value).toBeGreaterThanOrEqual(0);

    const tokens = pointsNamed(telemetry, 'llm.tokens');
    const byKind = Object.fromEntries(
      tokens.map((point) => [point.attributes['kind'], point.value]),
    );
    expect(byKind).toEqual({ input: 10, output: 5, cache_hit: 4, cache_miss: 6 });
    for (const point of tokens) expect(point.attributes['tag']).toBe('review:security');

    const cost = pointsNamed(telemetry, 'llm.cost');
    expect(cost).toHaveLength(1);
    expect(cost[0]!.unit).toBe('USD');
    expect(cost[0]!.value).toBe(span.attributes['code_analyzer.llm.cost.usd']);

    expect(pointsNamed(telemetry, 'llm.unpriced_calls')).toHaveLength(0);
    expect(pointsNamed(telemetry, 'llm.retries')).toHaveLength(0);
    expect(telemetry.events).toHaveLength(0);
  });

  it('carries the tool count on a tool-call span and names it differently', async () => {
    const url = await startServer((_req, res) =>
      answer(res, {
        ...payload(),
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 't1', type: 'function', function: { name: 'read_file', arguments: '{}' } },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    );
    const telemetry = new RecordingTelemetry();
    const provider = providerWith(url, telemetry);

    await provider.completeWithTools('the question', [
      { name: 'read_file', description: 'read a file', parameters: { type: 'object' } },
    ]);

    expect(telemetry.spans[0]!.name).toBe(SPAN_NAMES.llmCompleteWithTools);
    expect(telemetry.spans[0]!.attributes).toMatchObject({
      'code_analyzer.llm.tool.count': 1,
      'gen_ai.response.finish_reasons': 'tool_calls',
    });
  });

  it('captures prompt and completion only when the host enabled content capture', async () => {
    const url = await startServer((_req, res) => answer(res, payload()));
    const off = new RecordingTelemetry();
    await providerWith(url, off).complete('the secret prompt');
    expect(off.spans[0]!.attributes['gen_ai.input.messages']).toBeUndefined();
    expect(off.spans[0]!.attributes['gen_ai.output.messages']).toBeUndefined();

    const on = new RecordingTelemetry({ captureContent: true });
    await providerWith(url, on).complete('the secret prompt');
    expect(on.spans[0]!.attributes['gen_ai.input.messages']).toContain('the secret prompt');
    expect(on.spans[0]!.attributes['gen_ai.output.messages']).toBe('the answer');
  });
});

describe('a call that is not priced or reports no usage', () => {
  it('counts an unpriced completion rather than recording a free price', async () => {
    const url = await startServer((_req, res) => answer(res, payload({ model: 'mystery-model' })));
    const telemetry = new RecordingTelemetry();
    const provider = providerWith(url, telemetry);

    const result = await provider.complete('q');
    expect(result.costUsd).toBeUndefined();

    const unpriced = pointsNamed(telemetry, 'llm.unpriced_calls');
    expect(unpriced).toHaveLength(1);
    expect(unpriced[0]!.attributes).toEqual({ provider: 'DeepSeek', model: 'mystery-model' });
    expect(pointsNamed(telemetry, 'llm.cost')).toHaveLength(0);
    // The call itself is still counted, with the model that answered.
    expect(pointsNamed(telemetry, 'llm.calls')[0]!.attributes['model']).toBe('mystery-model');
  });

  it('records no token or price sample when the response carries no usage block', async () => {
    const url = await startServer((_req, res) => {
      const body = payload();
      delete body['usage'];
      answer(res, body);
    });
    const telemetry = new RecordingTelemetry();
    await providerWith(url, telemetry).complete('q');

    expect(pointsNamed(telemetry, 'llm.tokens')).toHaveLength(0);
    expect(pointsNamed(telemetry, 'llm.cost')).toHaveLength(0);
    expect(pointsNamed(telemetry, 'llm.unpriced_calls')).toHaveLength(1);
  });
});

describe('retries are visible as counters, events and span events', () => {
  it('records a rate-limit retry that succeeded on the second attempt', async () => {
    let requests = 0;
    const url = await startServer((_req, res) => {
      requests += 1;
      if (requests === 1) {
        answer(res, { error: 'slow down' }, 429, { 'retry-after': '0' });
        return;
      }
      answer(res, payload());
    });
    const telemetry = new RecordingTelemetry();
    const provider = providerWith(url, telemetry, { rateLimitRetries: 1 });

    const result = await provider.complete('q', { tag: 'rerank' });
    expect(result.content).toBe('the answer');

    const retries = pointsNamed(telemetry, 'llm.retries');
    expect(retries).toHaveLength(1);
    expect(retries[0]!.attributes).toEqual({ provider: 'DeepSeek', reason: 'rate_limit' });

    const attempts = pointsNamed(telemetry, 'llm.attempts');
    expect(attempts.map((point) => point.attributes['outcome'])).toEqual(['error', 'ok']);
    expect(attempts[0]!.attributes['error_type']).toBe('rate_limit');
    expect(pointsNamed(telemetry, 'llm.calls')).toHaveLength(1);
    expect(pointsNamed(telemetry, 'llm.calls')[0]!.attributes['outcome']).toBe('ok');

    const span = telemetry.spans[0]!;
    expect(span.status).toBe('ok');
    expect(span.attributes['code_analyzer.llm.attempt']).toBe(2);
    const retryEvent = span.events.find((event) => event.name === 'llm.retry');
    expect(retryEvent?.attributes).toMatchObject({ reason: 'rate_limit' });

    const logged = telemetry.events.filter((event) => event.name === 'llm.retry');
    expect(logged).toHaveLength(1);
    expect(logged[0]!.level).toBe('warn');
    expect(logged[0]!.attributes).toMatchObject({ provider: 'DeepSeek', model: 'deepseek-chat' });
  });

  it('records a transient retry without spending the rate-limit budget', async () => {
    let requests = 0;
    const url = await startServer((_req, res) => {
      requests += 1;
      if (requests === 1) {
        answer(res, { error: 'boom' }, 503);
        return;
      }
      answer(res, payload());
    });
    const telemetry = new RecordingTelemetry();
    const provider = providerWith(url, telemetry, { maxRetries: 1 });
    vi.spyOn(
      provider as unknown as { sleep(ms: number): Promise<void> },
      'sleep',
    ).mockResolvedValue(undefined);

    await provider.complete('q');
    const retries = pointsNamed(telemetry, 'llm.retries');
    expect(retries).toHaveLength(1);
    expect(retries[0]!.attributes).toEqual({ provider: 'DeepSeek', reason: 'transient' });
    expect(
      pointsNamed(telemetry, 'llm.attempts').map((point) => point.attributes['error_type']),
    ).toEqual(['http', undefined]);
  });
});

describe('a failed call is counted once with the error class that explains it', () => {
  it('records a rate-limit exhaustion as an errored call and span', async () => {
    const url = await startServer((_req, res) => answer(res, { error: 'slow' }, 429));
    const telemetry = new RecordingTelemetry();
    await expect(providerWith(url, telemetry).complete('q')).rejects.toBeInstanceOf(
      LLMRateLimitError,
    );

    const span = telemetry.spans[0]!;
    expect(span.status).toBe('error');
    expect(span.attributes['error.type']).toBe('rate_limit');
    expect(span.errors.length).toBeGreaterThan(0);

    const calls = pointsNamed(telemetry, 'llm.calls');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.attributes).toEqual({
      provider: 'DeepSeek',
      model: 'deepseek-chat',
      tag: 'untagged',
      outcome: 'error',
    });
    expect(pointsNamed(telemetry, 'llm.duration')[0]!.attributes['outcome']).toBe('error');
    expect(pointsNamed(telemetry, 'llm.attempts')[0]!.attributes['error_type']).toBe('rate_limit');
  });

  it('names an auth failure, an HTTP failure and a transport failure differently', async () => {
    const authUrl = await startServer((_req, res) => answer(res, {}, 401));
    const authTelemetry = new RecordingTelemetry();
    await expect(providerWith(authUrl, authTelemetry).complete('q')).rejects.toBeInstanceOf(
      LLMAuthError,
    );
    expect(authTelemetry.spans[0]!.attributes['error.type']).toBe('auth');

    const httpUrl = await startServer((_req, res) => answer(res, { error: 'boom' }, 500));
    const httpTelemetry = new RecordingTelemetry();
    await expect(providerWith(httpUrl, httpTelemetry).complete('q')).rejects.toBeInstanceOf(
      LLMError,
    );
    expect(httpTelemetry.spans[0]!.attributes['error.type']).toBe('http');

    const transportTelemetry = new RecordingTelemetry();
    const refused = new DeepSeekProvider({
      baseUrl: 'http://127.0.0.1:1',
      timeout: 2000,
      maxRetries: 0,
      rateLimitRetries: 0,
      telemetry: transportTelemetry,
    });
    await expect(refused.complete('q')).rejects.toThrow();
    expect(transportTelemetry.spans[0]!.attributes['error.type']).toBe('transport');
  });

  it('names a timeout as its own class', async () => {
    const url = await startServer((_req, res) => {
      setTimeout(() => answer(res, payload()), 150);
    });
    const telemetry = new RecordingTelemetry();
    const provider = providerWith(url, telemetry, { timeout: 30 });
    await expect(provider.complete('q')).rejects.toThrow(/timed out/);
    expect(telemetry.spans[0]!.attributes['error.type']).toBe('timeout');
    expect(telemetry.spans[0]!.status).toBe('error');
  });

  it('records a ceiling refusal as its own class and never sends the request', async () => {
    let requests = 0;
    const url = await startServer((_req, res) => {
      requests += 1;
      answer(res, payload());
    });
    const telemetry = new RecordingTelemetry();
    process.env['DEEPSEEK_API_KEY'] = 'test-key';
    const provider = new DeepSeekProvider({
      baseUrl: url,
      telemetry,
      ledger: new CostLedger(),
      ceilingUsd: 0,
    });

    await expect(provider.complete('q')).rejects.toThrow(/ceiling/);
    expect(requests).toBe(0);
    expect(telemetry.spans[0]!.attributes['error.type']).toBe('budget');
    expect(pointsNamed(telemetry, 'llm.calls')[0]!.attributes['outcome']).toBe('error');
    const exhausted = telemetry.events.filter((event) => event.name === 'llm.budget_exhausted');
    expect(exhausted).toHaveLength(1);
    expect(exhausted[0]!.level).toBe('error');
  });
});

describe('telemetry off leaves the call untouched', () => {
  it('records nothing through a disabled recorder and still returns the completion', async () => {
    const url = await startServer((_req, res) => answer(res, payload()));
    const telemetry = new RecordingTelemetry({ mode: 'off' });
    const result = await providerWith(url, telemetry).complete('q');
    expect(result.content).toBe('the answer');
    expect(telemetry.spans).toHaveLength(0);
    expect(telemetry.points).toHaveLength(0);
    expect(telemetry.events).toHaveLength(0);
  });

  it('keeps the cost ledger and the telemetry cost in agreement', async () => {
    const url = await startServer((_req, res) => answer(res, payload()));
    const telemetry = new RecordingTelemetry();
    const ledger = new CostLedger();
    process.env['DEEPSEEK_API_KEY'] = 'test-key';
    const provider = new DeepSeekProvider({ baseUrl: url, telemetry, ledger });
    await provider.complete('q', { tag: 'review:bugs' });

    const total = ledger.totals();
    const recorded = pointsNamed(telemetry, 'llm.cost')[0]!.value;
    expect(recorded).toBeCloseTo(total.costUsd, 10);
    expect(pointsNamed(telemetry, 'llm.calls')[0]!.attributes).toMatchObject({
      tag: 'review:bugs',
    });
    const attrs: TelemetryAttributes = telemetry.spans[0]!.attributes;
    expect(attrs['code_analyzer.llm.tag']).toBe('review:bugs');
  });
});
