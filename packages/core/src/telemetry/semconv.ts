// @code-analyzer/core — telemetry semantic convention names
//
// Every span, metric and event name the library emits lives here, so the instrument that records a
// signal and the test that pins it name the same constant. Metric names are unqualified: the port
// applies the `code_analyzer.` prefix once, in `qualifyMetricName`.

/** Span names. */
export const SPAN_NAMES = Object.freeze({
  pipelineRun: 'pipeline.run',
  pipelinePhase: 'pipeline.phase',
  llmComplete: 'llm.complete',
  llmCompleteWithTools: 'llm.complete_with_tools',
  reviewPass: 'review.pass',
  reviewLane: 'review.lane',
  experienceContext: 'experience.context',
  mcpTool: 'mcp.tool',
});

/** Metric names, relative to the `code_analyzer.` namespace. */
export const METRIC_NAMES = Object.freeze({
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

/** Event (structured log) names. */
export const EVENT_NAMES = Object.freeze({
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
