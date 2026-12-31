// @code-analyzer/analyzer — Pipeline Orchestrator
// DAG-based execution engine using Kahn's algorithm for topological sort.

import { randomUUID } from 'node:crypto';

import {
  EVENT_NAMES,
  getDefaultConfig,
  METRIC_NAMES,
  NOOP_TELEMETRY,
  SPAN_NAMES,
} from '@code-analyzer/core';

import {
  freezeEdgeProjection,
  freezeNodeProjection,
  hookErrorMessage,
  invokeLifecycleHook,
} from './hooks.js';

import type { ExecutablePhase } from './phases/index.js';
import type { Telemetry, TelemetrySpan } from '@code-analyzer/core';
import type {
  GraphDeltaEvent,
  GraphEdgeEvent,
  GraphNodeEvent,
  GraphStats,
  KnowledgeGraph,
  PhaseEndEvent,
  PipelineContext,
  PipelineHooks,
  PipelinePhaseId,
  PipelineStatus,
} from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

export interface ValidationError {
  type: 'cycle' | 'missing_dependency';
  message: string;
  phaseId?: PipelinePhaseId;
}

export interface PipelineResult {
  status: PipelineStatus;
  phases: PhaseResult[];
  graph: KnowledgeGraph;
  duration: number;
  errors: PhaseError[];
}

export interface PhaseResult {
  phaseId: PipelinePhaseId;
  status: 'success' | 'failed' | 'skipped';
  duration: number;
  output?: unknown;
  error?: string;
}

export interface PhaseError {
  phaseId: PipelinePhaseId;
  file?: string;
  message: string;
}

/** Options accepted by the orchestrator. Every field is optional; existing callers need no change. */
export interface PipelineOrchestratorOptions {
  /** One hook object or a list, invoked in registration order. */
  hooks?: PipelineHooks | readonly PipelineHooks[];
  /** Telemetry port; defaults to the no-op singleton. */
  telemetry?: Telemetry;
  /** Bound for each awaited lifecycle hook, in milliseconds. Default 5 000. */
  hookTimeoutMs?: number;
  /** Explicit run id (tests, resumptions); defaults to a random UUID per execution. */
  runId?: string;
}

/** Default bound for a lifecycle hook, in milliseconds. */
export const DEFAULT_HOOK_TIMEOUT_MS = 5000;

interface GraphIdSnapshot {
  readonly nodes: ReadonlySet<number>;
  readonly edges: ReadonlySet<number>;
}

type HookOutcomeReport =
  | { readonly status: 'ok' }
  | { readonly status: 'timeout' }
  | { readonly status: 'error'; readonly message: string };

function normaliseHookList(
  hooks: PipelineHooks | readonly PipelineHooks[] | undefined,
): PipelineHooks[] {
  if (hooks === undefined) return [];
  if (Array.isArray(hooks)) return [...(hooks as readonly PipelineHooks[])];
  return [hooks as PipelineHooks];
}

function snapshotGraphIds(graph: KnowledgeGraph): GraphIdSnapshot {
  return { nodes: new Set(graph.nodes.keys()), edges: new Set(graph.edges.keys()) };
}

function phaseDataKeysOf(ctx: PipelineContext): readonly string[] {
  return Object.freeze([...ctx.phaseData.keys()].sort());
}

function sortedIds(ids: Iterable<number>): readonly number[] {
  return Object.freeze([...ids].sort((a, b) => a - b));
}

// ---------------------------------------------------------------------------
// PipelineOrchestrator
// ---------------------------------------------------------------------------

export class PipelineOrchestrator {
  private readonly phases: Map<PipelinePhaseId, ExecutablePhase>;
  private readonly hookList: PipelineHooks[];
  private readonly telemetry: Telemetry;
  private readonly hookTimeoutMs: number;
  private readonly runIdOption?: string;

  constructor(phases: ExecutablePhase[], options: PipelineOrchestratorOptions = {}) {
    this.phases = new Map();
    for (const phase of phases) {
      if (this.phases.has(phase.id)) {
        throw new Error(`Duplicate phase ID: ${phase.id}`);
      }
      this.phases.set(phase.id, phase);
    }
    this.hookList = normaliseHookList(options.hooks);
    this.telemetry = options.telemetry ?? NOOP_TELEMETRY;
    this.hookTimeoutMs =
      typeof options.hookTimeoutMs === 'number' && options.hookTimeoutMs > 0
        ? options.hookTimeoutMs
        : DEFAULT_HOOK_TIMEOUT_MS;
    this.runIdOption = options.runId;
  }

  /** Execute the pipeline with DAG-based dependency ordering */
  async execute(ctx: PipelineContext): Promise<PipelineResult> {
    const startTime = Date.now();
    const errors: PhaseError[] = [];
    const phaseResults: PhaseResult[] = [];

    // **The channel the phases talk through, and the graph they write into, are the orchestrator's to guarantee.**
    // `scan` opens with `ctx.phaseData.set('scan', ...)` and five later phases read what it wrote, and `PipelineContext`
    // requires both fields - so a caller that assembles a context by hand has to remember them. The CLI did not, and
    // **six of the eighteen phases crashed on `analyze` of an ordinary directory**: `scan` on the missing `phaseData`,
    // and `crossFile`, `scopeResolution`, `routes`, `tools` and `di` on the map they could not read. The CLI needed
    // `as unknown as PipelineContext` to compile, which is the type system saying the same thing.
    if (!ctx.phaseData) ctx.phaseData = new Map();
    if (!ctx.graph) ctx.graph = this.createEmptyGraph(ctx.projectId, ctx.rootPath);

    // **And the two the phases read that a caller can get wrong without a type error.** `scan` reads `ctx.rootPath`
    // and `ctx.config.maxFiles`; the CLI built its context with `rootDir` and no `config` at all, behind an
    // `as unknown as PipelineContext` cast that silenced the compiler. `existsSync(undefined)` is false, so scan took
    // its "directory does not exist" branch, **returned success, and reported zero files** - six phases crashing had
    // become one phase quietly doing nothing, which is worse because the exit code says the run worked.
    const loose = ctx as unknown as Record<string, unknown>;
    if (!ctx.rootPath && typeof loose['rootDir'] === 'string') ctx.rootPath = loose['rootDir'];
    if (!ctx.config) ctx.config = getDefaultConfig();

    const runId = this.runIdOption ?? randomUUID();
    const telemetry = this.telemetry.child({ 'pipeline.id': runId });
    ctx.telemetry = telemetry;
    const hasHooks = this.hookList.length > 0;
    const runSpan = telemetry.startSpan(SPAN_NAMES.pipelineRun, {
      kind: 'internal',
      attributes: { 'project.id': ctx.projectId },
    });

    await this.fireLifecycle(telemetry, 'onPipelineStart', 'pipeline.start', (hook) => {
      if (!hook.onPipelineStart) return undefined;
      const event = {
        runId,
        projectId: ctx.projectId,
        rootPath: ctx.rootPath,
        config: Object.freeze({ ...ctx.config }),
      };
      return () => hook.onPipelineStart!(event);
    });

    const failEarly = async (): Promise<PipelineResult> => {
      for (const err of errors) {
        await this.fireError(telemetry, runId, err.phaseId, err.message);
      }
      const duration = Date.now() - startTime;
      await this.finishPipeline(telemetry, runSpan, runId, 'failed', duration, {
        nodeCount: 0,
        edgeCount: 0,
      });
      return {
        status: 'failed',
        phases: [],
        graph: this.createEmptyGraph(ctx.projectId, ctx.rootPath),
        duration,
        errors,
      };
    };

    // Validate first
    const validation = this.validatePipeline();
    if (!validation.valid) {
      for (const err of validation.errors) {
        errors.push({ phaseId: 'scan', message: err.message });
      }
      return failEarly();
    }

    // Topological sort using Kahn's algorithm
    const order = this.topologicalSort();
    if (!order) {
      errors.push({ phaseId: 'scan', message: 'Pipeline DAG contains a cycle — cannot execute' });
      return failEarly();
    }

    // Execute phases in topological order
    const completedPhases = new Set<PipelinePhaseId>();
    const graph = ctx.graph;
    let hasFailure = false;
    let sequence = 0;

    for (const phaseId of order) {
      // order is derived from this.phases.keys(), so the lookup always resolves
      const phase = this.phases.get(phaseId)!;

      await this.fireLifecycle(telemetry, 'onPhaseStart', 'phase.start', (hook) => {
        if (!hook.onPhaseStart) return undefined;
        const event = {
          phaseId,
          runId,
          phaseDataKeys: phaseDataKeysOf(ctx),
        };
        return () => hook.onPhaseStart!(event);
      });

      // Check if dependencies completed successfully
      let skipPhase = false;
      for (const dep of phase.dependencies) {
        const depResult = phaseResults.find((r) => r.phaseId === dep);
        if (depResult && depResult.status === 'failed') {
          skipPhase = true;
          break;
        }
      }

      if (skipPhase) {
        const skipped: PhaseResult = {
          phaseId: phase.id,
          status: 'skipped',
          duration: 0,
          output: undefined,
          error: `Skipped due to failed dependency`,
        };
        phaseResults.push(skipped);
        telemetry.histogram(
          METRIC_NAMES.pipelinePhaseDuration,
          0,
          { phase: phase.id, status: 'skipped' },
          's',
        );
        await this.firePhaseEnd(telemetry, runId, ctx, skipped);
        continue;
      }

      const before = hasHooks ? snapshotGraphIds(graph) : undefined;
      const phaseStart = Date.now();
      const phaseSpan = telemetry.startSpan(SPAN_NAMES.pipelinePhase, {
        kind: 'internal',
        attributes: { phase: phase.id },
      });
      let result: PhaseResult;
      try {
        const phaseResult = await phase.execute(ctx);
        result = {
          phaseId: phase.id,
          status: phaseResult.status,
          duration: Date.now() - phaseStart,
          output: phaseResult.output,
          error: phaseResult.error,
        };
        if (phaseResult.status === 'failed') {
          hasFailure = true;
          if (phaseResult.error) {
            errors.push({
              phaseId: phase.id,
              message: phaseResult.error,
            });
          }
        }
        completedPhases.add(phase.id);
      } catch (err) {
        hasFailure = true;
        const message = err instanceof Error ? err.message : String(err);
        result = {
          phaseId: phase.id,
          status: 'failed',
          duration: Date.now() - phaseStart,
          error: message,
        };
        errors.push({
          phaseId: phase.id,
          message,
        });
      }
      phaseResults.push(result);
      if (phase.id === 'parse') this.recordFilesProcessed(telemetry, ctx);

      const phaseSeconds = result.duration / 1000;
      phaseSpan.setAttribute('status', result.status);
      phaseSpan.setAttribute('duration', phaseSeconds);
      if (result.status === 'failed') {
        phaseSpan.setStatus('error', result.error);
        telemetry.event(
          EVENT_NAMES.pipelinePhaseFailed,
          {
            phase: phase.id,
            ...(result.error !== undefined ? { message: result.error } : {}),
          },
          'error',
        );
      } else {
        phaseSpan.setStatus('ok');
      }
      phaseSpan.end();
      telemetry.histogram(
        METRIC_NAMES.pipelinePhaseDuration,
        phaseSeconds,
        { phase: phase.id, status: result.status },
        's',
      );

      if (before) {
        await this.emitGraphDelta(telemetry, phase.id, before, graph, () => (sequence += 1));
      }

      await this.firePhaseEnd(telemetry, runId, ctx, result);
    }

    let status: PipelineStatus = 'complete';
    if (hasFailure && completedPhases.size > 0) {
      status = 'partial';
    } else if (hasFailure && completedPhases.size === 0) {
      status = 'failed';
    }

    const duration = Date.now() - startTime;
    const graphStats: GraphStats = Object.freeze({
      nodeCount: graph.nodes.size,
      edgeCount: graph.edges.size,
    });
    await this.finishPipeline(telemetry, runSpan, runId, status, duration, graphStats, {
      phaseCount: phaseResults.length,
      errorCount: errors.length,
    });

    return {
      status,
      phases: phaseResults,
      graph,
      duration,
      errors,
    };
  }

  // -------------------------------------------------------------------------
  // Hook invocation (ordered, bounded, isolated)
  // -------------------------------------------------------------------------

  private async fireLifecycle(
    telemetry: Telemetry,
    hookName: string,
    eventName: string,
    build: (hook: PipelineHooks) => (() => void | Promise<void>) | undefined,
  ): Promise<void> {
    for (const hook of this.hookList) {
      const callback = build(hook);
      if (!callback) continue;
      const outcome = await invokeLifecycleHook(callback, this.hookTimeoutMs);
      this.recordHookOutcome(
        telemetry,
        hookName,
        eventName,
        outcome.status === 'error'
          ? { status: 'error', message: outcome.error! }
          : { status: outcome.status },
        outcome.durationMs,
      );
    }
  }

  private recordHookOutcome(
    telemetry: Telemetry,
    hook: string,
    event: string,
    report: HookOutcomeReport,
    durationMs: number,
  ): void {
    const outcome = report.status;
    telemetry.counter(METRIC_NAMES.hooksInvocations, 1, { hook, event, outcome });
    telemetry.histogram(
      METRIC_NAMES.hooksDuration,
      durationMs / 1000,
      { hook, event, outcome },
      's',
    );
    if (report.status === 'ok') return;
    telemetry.counter(METRIC_NAMES.hooksErrors, 1, { hook, event, outcome });
    if (report.status === 'timeout') {
      telemetry.event(EVENT_NAMES.hookTimeout, { hook, event }, 'warn');
    } else {
      telemetry.event(EVENT_NAMES.hookFailed, { hook, event, message: report.message }, 'warn');
    }
  }

  private async fireError(
    telemetry: Telemetry,
    runId: string,
    phaseId: PipelinePhaseId,
    message: string,
  ): Promise<void> {
    await this.fireLifecycle(telemetry, 'onError', 'error', (hook) => {
      if (!hook.onError) return undefined;
      const event = { runId, phaseId, message };
      return () => hook.onError!(event);
    });
  }

  private async firePhaseEnd(
    telemetry: Telemetry,
    runId: string,
    ctx: PipelineContext,
    result: PhaseResult,
  ): Promise<void> {
    const event: PhaseEndEvent = Object.freeze({
      phaseId: result.phaseId,
      status: result.status,
      duration: result.duration,
      ...(result.error !== undefined ? { error: result.error } : {}),
      runId,
      phaseDataKeys: phaseDataKeysOf(ctx),
    });
    await this.fireLifecycle(telemetry, 'onPhaseEnd', 'phase.end', (hook) => {
      if (!hook.onPhaseEnd) return undefined;
      return () => hook.onPhaseEnd!(event);
    });
    if (result.status === 'failed') {
      await this.fireError(telemetry, runId, result.phaseId, result.error ?? 'phase failed');
    }
  }

  private callSyncHooks(
    telemetry: Telemetry,
    hookName: 'onNode' | 'onEdge',
    eventName: 'node' | 'edge',
    event: GraphNodeEvent | GraphEdgeEvent,
  ): number {
    let totalMs = 0;
    for (const hook of this.hookList) {
      const started = Date.now();
      try {
        if (hookName === 'onNode') {
          if (!hook.onNode) continue;
          hook.onNode(event as GraphNodeEvent);
        } else {
          if (!hook.onEdge) continue;
          hook.onEdge(event as GraphEdgeEvent);
        }
        const duration = Date.now() - started;
        totalMs += duration;
        this.recordHookOutcome(telemetry, hookName, eventName, { status: 'ok' }, duration);
      } catch (error) {
        const duration = Date.now() - started;
        totalMs += duration;
        this.recordHookOutcome(
          telemetry,
          hookName,
          eventName,
          { status: 'error', message: hookErrorMessage(error) },
          duration,
        );
      }
    }
    return totalMs;
  }

  private async emitGraphDelta(
    telemetry: Telemetry,
    phaseId: PipelinePhaseId,
    before: GraphIdSnapshot,
    graph: KnowledgeGraph,
    nextSequence: () => number,
  ): Promise<void> {
    const addedNodeIds: number[] = [];
    for (const id of graph.nodes.keys()) if (!before.nodes.has(id)) addedNodeIds.push(id);
    const addedEdgeIds: number[] = [];
    for (const id of graph.edges.keys()) if (!before.edges.has(id)) addedEdgeIds.push(id);
    const removedNodeIds: number[] = [];
    for (const id of before.nodes) if (!graph.nodes.has(id)) removedNodeIds.push(id);
    const removedEdgeIds: number[] = [];
    for (const id of before.edges) if (!graph.edges.has(id)) removedEdgeIds.push(id);

    const addedNodes = addedNodeIds
      .sort((a, b) => a - b)
      .map((id) => freezeNodeProjection(graph.nodes.get(id)!));
    const addedEdges = addedEdgeIds
      .sort((a, b) => a - b)
      .map((id) => freezeEdgeProjection(graph.edges.get(id)!));

    let callbackMs = 0;
    for (const node of addedNodes) {
      const event: GraphNodeEvent = Object.freeze({
        phase: phaseId,
        sequence: nextSequence(),
        node,
      });
      callbackMs += this.callSyncHooks(telemetry, 'onNode', 'node', event);
    }
    for (const edge of addedEdges) {
      const event: GraphEdgeEvent = Object.freeze({
        phase: phaseId,
        sequence: nextSequence(),
        edge,
      });
      callbackMs += this.callSyncHooks(telemetry, 'onEdge', 'edge', event);
    }
    const callbackCount = addedNodes.length + addedEdges.length;
    if (callbackCount > 0) {
      const averageMs = callbackMs / callbackCount;
      if (averageMs > 1) {
        telemetry.event(
          EVENT_NAMES.hookSlow,
          { phase: phaseId, avg_ms: Number(averageMs.toFixed(2)), callbacks: callbackCount },
          'warn',
        );
      }
    }

    const delta: GraphDeltaEvent = Object.freeze({
      phase: phaseId,
      added: Object.freeze({
        nodes: Object.freeze(addedNodes),
        edges: Object.freeze(addedEdges),
      }),
      removed: Object.freeze({
        nodeIds: sortedIds(removedNodeIds),
        edgeIds: sortedIds(removedEdgeIds),
      }),
      totals: Object.freeze({ nodeCount: graph.nodes.size, edgeCount: graph.edges.size }),
    });
    await this.fireLifecycle(telemetry, 'onGraphDelta', 'graph.delta', (hook) => {
      if (!hook.onGraphDelta) return undefined;
      return () => hook.onGraphDelta!(delta);
    });
  }

  /**
   * **How many files each language got through `parse`, by outcome.**
   *
   * The count comes from what the phases recorded rather than from a promise the caller made: `scan` holds every
   * discovered file with its language, `parse` holds the parsed files, the failure paths and the unsupported paths.
   * A language is attributed from the scan record when a path is named there and `unknown` for the remainder whose
   * paths were capped out of the artifact - so the sums always equal the phase's own totals.
   */
  private recordFilesProcessed(telemetry: Telemetry, ctx: PipelineContext): void {
    if (telemetry.enabled !== true) return;
    const scan = ctx.phaseData.get('scan') as
      { files?: ReadonlyArray<{ filePath?: unknown; language?: unknown }> } | undefined;
    const parsed = ctx.phaseData.get('parse') as
      | {
          parsedFiles?: ReadonlyArray<{ filePath?: unknown; language?: unknown }>;
          filesFailed?: unknown;
          failurePaths?: ReadonlyArray<{ filePath?: unknown }>;
          filesUnsupported?: unknown;
          unsupportedPaths?: ReadonlyArray<{ filePath?: unknown; language?: unknown }>;
        }
      | undefined;
    if (parsed === undefined) return;
    const languageByPath = new Map<string, string>();
    for (const file of scan?.files ?? []) {
      if (typeof file.filePath === 'string') {
        languageByPath.set(
          file.filePath,
          typeof file.language === 'string' ? file.language : 'unknown',
        );
      }
    }
    const count = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0);

    for (const file of parsed.parsedFiles ?? []) {
      const language =
        typeof file.language === 'string'
          ? file.language
          : ((typeof file.filePath === 'string' ? languageByPath.get(file.filePath) : undefined) ??
            'unknown');
      telemetry.counter(METRIC_NAMES.pipelineFilesProcessed, 1, { language, status: 'parsed' });
    }

    const failedPaths = parsed.failurePaths ?? [];
    for (const entry of failedPaths) {
      const language =
        typeof entry.filePath === 'string'
          ? (languageByPath.get(entry.filePath) ?? 'unknown')
          : 'unknown';
      telemetry.counter(METRIC_NAMES.pipelineFilesProcessed, 1, { language, status: 'failed' });
    }
    const failedRemainder = count(parsed.filesFailed) - failedPaths.length;
    if (failedRemainder > 0) {
      telemetry.counter(METRIC_NAMES.pipelineFilesProcessed, failedRemainder, {
        language: 'unknown',
        status: 'failed',
      });
    }

    const unsupportedPaths = parsed.unsupportedPaths ?? [];
    for (const entry of unsupportedPaths) {
      const language =
        typeof entry.language === 'string'
          ? entry.language
          : typeof entry.filePath === 'string'
            ? (languageByPath.get(entry.filePath) ?? 'unknown')
            : 'unknown';
      telemetry.counter(METRIC_NAMES.pipelineFilesProcessed, 1, {
        language,
        status: 'unsupported',
      });
    }
    const unsupportedRemainder = count(parsed.filesUnsupported) - unsupportedPaths.length;
    if (unsupportedRemainder > 0) {
      telemetry.counter(METRIC_NAMES.pipelineFilesProcessed, unsupportedRemainder, {
        language: 'unknown',
        status: 'unsupported',
      });
    }
  }

  private async finishPipeline(
    telemetry: Telemetry,
    runSpan: TelemetrySpan,
    runId: string,
    status: PipelineStatus,
    duration: number,
    graph: GraphStats,
    counts: { phaseCount: number; errorCount: number } = { phaseCount: 0, errorCount: 0 },
  ): Promise<void> {
    const seconds = duration / 1000;
    telemetry.histogram(METRIC_NAMES.pipelineDuration, seconds, { status }, 's');
    telemetry.histogram(METRIC_NAMES.pipelineGraphNodes, graph.nodeCount, { status }, '{node}');
    telemetry.histogram(METRIC_NAMES.pipelineGraphEdges, graph.edgeCount, { status }, '{edge}');

    await this.fireLifecycle(telemetry, 'onPipelineEnd', 'pipeline.end', (hook) => {
      if (!hook.onPipelineEnd) return undefined;
      const event = {
        runId,
        status,
        duration,
        graph,
      };
      return () => hook.onPipelineEnd!(event);
    });

    runSpan.setAttributes({
      status,
      'phase.count': counts.phaseCount,
      'error.count': counts.errorCount,
      'graph.nodes': graph.nodeCount,
      'graph.edges': graph.edgeCount,
      duration: seconds,
    });
    if (status === 'failed') runSpan.setStatus('error');
    else runSpan.setStatus('ok');
    runSpan.end();
  }

  /** Validate the DAG: check for missing dependencies.
   *  Duplicate IDs are rejected by the constructor; cycle detection is
   *  deferred to execute() via topologicalSort. */
  validatePipeline(): ValidationResult {
    const errors: ValidationError[] = [];

    // Duplicate phase IDs are rejected in the constructor, so the
    // phases map keys are always unique — no duplicate check is needed here.

    // Check for missing dependencies
    for (const phase of this.phases.values()) {
      for (const dep of phase.dependencies) {
        if (!this.phases.has(dep)) {
          errors.push({
            type: 'missing_dependency',
            message: `Phase "${phase.id}" depends on "${dep}" which is not registered`,
            phaseId: phase.id,
          });
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  // -------------------------------------------------------------------------
  // Kahn's algorithm for topological sort
  // -------------------------------------------------------------------------

  private topologicalSort(): PipelinePhaseId[] | null {
    const allPhases = Array.from(this.phases.keys());
    const inDegree = new Map<PipelinePhaseId, number>();
    const adjacency = new Map<PipelinePhaseId, PipelinePhaseId[]>();

    // Initialize
    for (const id of allPhases) {
      inDegree.set(id, 0);
      adjacency.set(id, []);
    }

    // Build graph
    for (const phase of this.phases.values()) {
      for (const dep of phase.dependencies) {
        // adjacency and inDegree are seeded for every registered phase, and
        // validatePipeline() rejects missing dependencies before we get here
        adjacency.get(dep)!.push(phase.id);
        inDegree.set(phase.id, inDegree.get(phase.id)! + 1);
      }
    }

    // Queue phases with no dependencies
    const queue: PipelinePhaseId[] = [];
    for (const [id, degree] of inDegree) {
      if (degree === 0) {
        queue.push(id);
      }
    }

    const result: PipelinePhaseId[] = [];

    // Sort initial queue once for deterministic ordering (O(V log V), not O(V² log V))
    queue.sort();

    while (queue.length > 0) {
      const current = queue.shift()!;
      result.push(current);

      // adjacency is seeded for every registered phase, so the lookups resolve
      const neighbors = adjacency.get(current)!;
      for (const neighbor of neighbors) {
        const newDegree = inDegree.get(neighbor)! - 1;
        inDegree.set(neighbor, newDegree);
        if (newDegree === 0) {
          queue.push(neighbor);
        }
      }
    }

    // If not all phases are in the result, there's a cycle
    if (result.length !== allPhases.length) {
      return null;
    }

    return result;
  }

  private createEmptyGraph(projectId: string, rootPath: string): KnowledgeGraph {
    return {
      projectId,
      // **Where the analysis was rooted**, for the rules that read a path as a statement about a repository.
      rootPath,
      nodes: new Map(),
      edges: new Map(),
      qnameIndex: new Map(),
      fileIndex: new Map(),
    };
  }
}
