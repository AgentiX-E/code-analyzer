// The cost of accounting for one LLM call.
//
// **Two claims from the design's overhead budget, held where a unit test can hold them.** With telemetry off the hot
// path is a branch and records nothing; with an in-memory recorder on, the accounting one instrumented call performs
// (one span, nine metric points, one event) stays under the 1 ms-per-call budget by two orders of magnitude.
//
// **What this does not claim.** Wall-clock overhead of the 2 000-file pipeline against a live exporter is a benchmark
// workflow measurement, not a unit assertion - a shared runner turns a 2 % threshold into a coin toss.

import { describe, expect, it } from 'vitest';

import { RecordingTelemetry } from '../recording.js';
import { EVENT_NAMES, METRIC_NAMES, SPAN_NAMES } from '../semconv.js';

/** The accounting one instrumented LLM call performs: one span, nine points, one retry event. */
function accountOneCall(telemetry: RecordingTelemetry): void {
  const span = telemetry.startSpan(SPAN_NAMES.llmComplete, {
    kind: 'client',
    attributes: {
      'gen_ai.operation.name': 'chat',
      'gen_ai.system': 'deepseek',
      'gen_ai.request.model': 'deepseek-chat',
      'code_analyzer.llm.tag': 'review:security',
    },
  });
  const base = { provider: 'deepseek', model: 'deepseek-chat', tag: 'review:security' };
  telemetry.counter(METRIC_NAMES.llmCalls, 1, { ...base, outcome: 'ok' });
  telemetry.counter(METRIC_NAMES.llmAttempts, 1, { ...base, outcome: 'ok', error_type: 'none' });
  telemetry.histogram(METRIC_NAMES.llmDuration, 0.42, { ...base, outcome: 'ok' }, 's');
  for (const kind of ['input', 'output', 'cache_hit', 'cache_miss']) {
    telemetry.counter(METRIC_NAMES.llmTokens, 100, { ...base, kind });
  }
  telemetry.counter(METRIC_NAMES.llmCost, 0.0002, base, 'USD');
  telemetry.counter(METRIC_NAMES.llmRetries, 1, { provider: 'deepseek', reason: 'rate_limit' });
  span.setAttributes({
    'gen_ai.response.model': 'deepseek-chat',
    'gen_ai.usage.input_tokens': 3_000,
    'gen_ai.usage.output_tokens': 200,
    'code_analyzer.llm.cost.usd': 0.0002,
  });
  span.addEvent(EVENT_NAMES.llmRetry, { provider: 'deepseek', reason: 'rate_limit', attempt: 1 });
  telemetry.event(
    EVENT_NAMES.llmRetry,
    { provider: 'deepseek', reason: 'rate_limit', attempt: 1 },
    'warn',
  );
  span.setStatus('ok');
  span.end();
}

describe('telemetry overhead accounting', () => {
  it('**with telemetry off the hot path is a branch and nothing is recorded**', () => {
    const telemetry = new RecordingTelemetry({ mode: 'off' });
    expect(telemetry.enabled).toBe(false);
    accountOneCall(telemetry);
    const snapshot = telemetry.snapshot();
    expect(snapshot.spans).toHaveLength(0);
    expect(snapshot.points).toHaveLength(0);
    expect(snapshot.events).toHaveLength(0);
  });

  it('**one instrumented call costs less than 1 ms of in-memory accounting (budget: ≤ 1 ms per LLM call)**', () => {
    const iterations = 500;
    const telemetry = new RecordingTelemetry({ maxSpans: iterations + 10, maxPoints: 20_000 });
    accountOneCall(telemetry);
    expect(telemetry.spans).toHaveLength(1);
    expect(telemetry.points.length).toBeGreaterThanOrEqual(9);

    const started = performance.now();
    for (let index = 0; index < iterations; index += 1) accountOneCall(telemetry);
    const perCallMs = (performance.now() - started) / iterations;

    expect(telemetry.spans.length).toBe(iterations + 1);
    expect(perCallMs).toBeLessThan(1);
  });
});
