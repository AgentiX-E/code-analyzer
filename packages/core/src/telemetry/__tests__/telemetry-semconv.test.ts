// The published instrument vocabulary: one constant per name, pinned independently here so a rename
// cannot sound the same in the record and the assertion.

import { describe, expect, it } from 'vitest';

import { EVENT_NAMES, METRIC_NAMES, SPAN_NAMES } from '../semconv.js';

describe('telemetry semantic convention names', () => {
  it('pins span names', () => {
    expect(SPAN_NAMES).toEqual({
      pipelineRun: 'pipeline.run',
      pipelinePhase: 'pipeline.phase',
      llmComplete: 'llm.complete',
      llmCompleteWithTools: 'llm.complete_with_tools',
      reviewPass: 'review.pass',
      reviewLane: 'review.lane',
      experienceContext: 'experience.context',
      mcpTool: 'mcp.tool',
    });
    expect(Object.isFrozen(SPAN_NAMES)).toBe(true);
  });

  it('pins metric names without the namespace prefix, so the port qualifies them once', () => {
    expect(METRIC_NAMES).toEqual({
      pipelineDuration: 'pipeline.duration',
      pipelinePhaseDuration: 'pipeline.phase.duration',
      pipelineGraphNodes: 'pipeline.graph.nodes',
      pipelineGraphEdges: 'pipeline.graph.edges',
      pipelineFilesProcessed: 'pipeline.files.processed',
      hooksInvocations: 'hooks.invocations',
      hooksErrors: 'hooks.errors',
      hooksDuration: 'hooks.duration',
      llmCalls: 'llm.calls',
      llmAttempts: 'llm.attempts',
      llmDuration: 'llm.duration',
      llmTokens: 'llm.tokens',
      llmCost: 'llm.cost',
      llmUnpricedCalls: 'llm.unpriced_calls',
      llmRetries: 'llm.retries',
      reviewFindings: 'review.findings',
      reviewDropped: 'review.dropped',
      llmValidationFailures: 'llm.validation.failures',
      llmValidationRepairs: 'llm.validation.repairs',
      experienceContextCalls: 'experience.context.calls',
      experienceContextDuration: 'experience.context.duration',
      experienceContextBytes: 'experience.context.bytes',
      mcpToolCalls: 'mcp.tool.calls',
      mcpToolDuration: 'mcp.tool.duration',
    });
    for (const name of Object.values(METRIC_NAMES)) {
      expect(name.startsWith('code_analyzer.')).toBe(false);
    }
    expect(Object.isFrozen(METRIC_NAMES)).toBe(true);
  });

  it('pins event names', () => {
    expect(EVENT_NAMES).toEqual({
      pipelinePhaseFailed: 'pipeline.phase.failed',
      hookFailed: 'hook.failed',
      hookTimeout: 'hook.timeout',
      hookSlow: 'hook.slow',
      llmRetry: 'llm.retry',
      llmBudgetExhausted: 'llm.budget_exhausted',
      llmValidationFailed: 'llm.validation.failed',
      llmValidationRepaired: 'llm.validation.repaired',
      experienceContextFailed: 'experience.context.failed',
    });
    expect(Object.isFrozen(EVENT_NAMES)).toBe(true);
  });
});
