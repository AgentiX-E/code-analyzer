// An operator turns telemetry on without changing what the product answers.
//
// **The user story.** "I am wiring my deployment into our dashboards. With telemetry off, the HTTP tool route and the
// search reranker answer exactly as before. With it on, `GET /metrics` exposes the tool call I just made, and a
// refused model answer is counted under one vocabulary while the reranker still returns the fused order." The
// E2E runs the built server with a real registry and the public intelligence entry points, over local sockets and
// transports only - no model call and no network.

import { RecordingTelemetry } from '@code-analyzer/core';
import { expandQuestion, rerankCandidates } from '@code-analyzer/intelligence';
import { createToolRegistry } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { describe, expect, it } from 'vitest';

import type { LLMProvider } from '@code-analyzer/intelligence';

function scripted(answer: string): LLMProvider {
  return {
    name: 'scripted',
    model: 'scripted-1',
    async complete() {
      return {
        content: answer,
        model: 'scripted-1',
        createdAt: '2026-12-31T00:00:00.000Z',
        finishReason: 'stop' as const,
      };
    },
    async completeWithTools(prompt: string, _tools: unknown[], options?: unknown) {
      return this.complete(prompt as never, options as never);
    },
    async healthCheck() {
      return true;
    },
  };
}

describe('telemetry on does not change the answer', () => {
  it('answers a tool call identically with telemetry off and exposes it on /metrics when on', async () => {
    const tools = createToolRegistry();
    const quiet = await createServer({
      registry: tools,
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      },
    });
    let quietAnswer: string;
    try {
      // With the scrape route off the path does not exist.
      const metrics = await quiet.app.inject({ method: 'GET', url: '/metrics' });
      expect(metrics.statusCode).toBe(404);
      const health = await quiet.app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(JSON.parse(health.body) as { telemetryErrorCount: number }).toMatchObject({
        telemetryErrorCount: 0,
      });
      const list = await quiet.app.inject({ method: 'GET', url: '/api/v1/tools/list' });
      expect(list.statusCode).toBe(200);
      quietAnswer = list.body;
    } finally {
      await quiet.app.close();
    }

    const loud = await createServer({
      registry: createToolRegistry(),
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
        telemetry: { enabled: true, mode: 'metrics', prometheus: { enabled: true } },
      },
    });
    try {
      const listed = await loud.app.inject({ method: 'GET', url: '/api/v1/tools/list' });
      expect(listed.body).toBe(quietAnswer);
      const metrics = await loud.app.inject({ method: 'GET', url: '/metrics' });
      expect(metrics.statusCode).toBe(200);
      expect(metrics.headers['content-type']).toContain('text/plain; version=0.0.4');
    } finally {
      await loud.app.close();
    }
  });

  it('counts a refused rerank and a blank hypothesis without moving the fused order', async () => {
    const telemetry = new RecordingTelemetry();
    const candidates = [
      { rank: 1, name: 'alpha' },
      { rank: 2, name: 'beta' },
    ];
    const reranked = await rerankCandidates(
      'where is alpha',
      candidates,
      (value) => ({ ...value, qualifiedName: value.name, filePath: null }),
      scripted('I prefer the current order.'),
      { telemetry },
    );
    expect(reranked.ordered).toEqual(candidates);
    expect(reranked.applied).toBe(false);
    const expanded = await expandQuestion('where is alpha', scripted('```\n```'), { telemetry });
    expect(expanded.hypothesis).toBe('');
    const failures = telemetry.points
      .filter((point) => point.name === 'code_analyzer.llm.validation.failures')
      .map(
        (point) => `${String(point.attributes['feature'])}:${String(point.attributes['reason'])}`,
      );
    expect(failures).toEqual(['search.rerank:shape', 'search.query_expansion:empty']);
  });
});
