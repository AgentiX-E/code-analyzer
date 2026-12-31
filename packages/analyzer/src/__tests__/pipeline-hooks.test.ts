// Pipeline hooks: the observer contract on a real orchestrator run.
//
// A hook sees the graph delta of every phase (including nodes a phase deleted), receives frozen
// snapshots, cannot change the result, and cannot fail the pipeline. With no hook registered the graph
// and phase results are byte-identical to a run with hooks.

import { getDefaultConfig, RecordingTelemetry } from '@code-analyzer/core';
import { describe, expect, it } from 'vitest';

import {
  createGraphView,
  freezeNodeProjection,
  hookErrorMessage,
  invokeLifecycleHook,
} from '../pipeline/hooks.js';
import { PipelineOrchestrator } from '../pipeline/orchestrator.js';

import type { ExecutablePhase, PhaseExecutionResult } from '../pipeline/phases/index.js';
import type {
  GraphDeltaEvent,
  GraphEdge,
  GraphNode,
  KnowledgeGraph,
  NodeLabel,
  PhaseEndEvent,
  PipelineContext,
  PipelineHooks,
  PipelinePhaseId,
  RelationshipType,
} from '@code-analyzer/shared';

function makeNode(id: number, label: NodeLabel = 'Function', name = `n${id}`): GraphNode {
  return {
    id,
    projectId: 'p',
    label,
    name,
    qualifiedName: `p.${name}`,
    filePath: 'src/a.ts',
    startLine: 1,
    endLine: 2,
    language: 'typescript',
    properties: { exported: true },
    signature: null,
    docstring: null,
    complexity: null,
    isExported: true,
    fingerprint: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeEdge(
  id: number,
  sourceId: number,
  targetId: number,
  type: RelationshipType = 'CALLS',
): GraphEdge {
  return {
    id,
    projectId: 'p',
    sourceId,
    targetId,
    type,
    properties: { confidence: 1 },
    weight: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function emptyGraph(): KnowledgeGraph {
  return {
    projectId: 'p',
    rootPath: '/repo',
    nodes: new Map(),
    edges: new Map(),
    qnameIndex: new Map(),
    fileIndex: new Map(),
  };
}

function makeContext(graph: KnowledgeGraph = emptyGraph()): PipelineContext {
  return {
    projectId: 'p',
    rootPath: '/repo',
    phaseData: new Map(),
    config: getDefaultConfig(),
    graph,
  };
}

function phase(
  id: PipelinePhaseId,
  dependencies: PipelinePhaseId[],
  run: (ctx: PipelineContext) => Promise<void> | void,
  outcome: Omit<PhaseExecutionResult, 'phaseId'> = { status: 'success' },
): ExecutablePhase {
  return {
    id,
    dependencies,
    description: `${id} test phase`,
    parallelizable: false,
    async execute(ctx: PipelineContext): Promise<PhaseExecutionResult> {
      await run(ctx);
      return { phaseId: id, ...outcome };
    },
  };
}

function digestGraph(graph: KnowledgeGraph): string {
  const nodes = [...graph.nodes.values()]
    .map((n) => ({ id: n.id, label: n.label, name: n.name, qualifiedName: n.qualifiedName }))
    .sort((a, b) => a.id - b.id);
  const edges = [...graph.edges.values()]
    .map((e) => ({ id: e.id, source: e.sourceId, target: e.targetId, type: e.type }))
    .sort((a, b) => a.id - b.id);
  return JSON.stringify({ nodes, edges });
}

describe('pipeline hooks — lifecycle order and graph deltas', () => {
  it('emits start, per-node/edge, delta and end in order, with monotonic sequence numbers', async () => {
    const log: string[] = [];
    const deltaRemoved: number[][] = [];
    const nodeIds: number[] = [];
    const edgeIds: number[] = [];
    const sequences: number[] = [];
    const phases = [
      phase('scan', [], (ctx) => {
        ctx.graph!.nodes.set(1, makeNode(1));
        ctx.graph!.nodes.set(2, makeNode(2));
        ctx.phaseData.set('scan', { secret: 'not for hooks' });
      }),
      phase('parse', ['scan'], (ctx) => {
        ctx.graph!.nodes.set(3, makeNode(3));
        ctx.graph!.edges.set(10, makeEdge(10, 1, 2));
        ctx.graph!.nodes.delete(2);
        ctx.phaseData.set('parse', 'done');
      }),
      phase('config', ['parse'], () => undefined),
    ];
    const hooks: PipelineHooks = {
      onPipelineStart(e) {
        log.push(`pipeline.start:${e.runId}:${e.rootPath}`);
        expect(Object.isFrozen(e.config)).toBe(true);
      },
      onPhaseStart(e) {
        log.push(`phase.start:${e.phaseId}:${[...e.phaseDataKeys].join(',')}`);
      },
      onNode(e) {
        log.push(`node:${e.phase}:${e.node.id}`);
        nodeIds.push(e.node.id);
        sequences.push(e.sequence);
        expect(Object.isFrozen(e)).toBe(true);
        expect(Object.isFrozen(e.node)).toBe(true);
        expect(Object.isFrozen(e.node.properties)).toBe(true);
        expect(() => {
          (e.node as { name: string }).name = 'mutated';
        }).toThrow();
      },
      onEdge(e) {
        log.push(`edge:${e.phase}:${e.edge.id}`);
        edgeIds.push(e.edge.id);
        sequences.push(e.sequence);
      },
      onGraphDelta(e) {
        deltaRemoved.push([...e.removed.nodeIds]);
        log.push(
          `delta:${e.phase}:+${e.added.nodes.length}n+${e.added.edges.length}e-${e.removed.nodeIds.length}n`,
        );
      },
      onPhaseEnd(e) {
        log.push(`phase.end:${e.phaseId}:${e.status}`);
      },
      onPipelineEnd(e) {
        log.push(`pipeline.end:${e.status}:${e.graph.nodeCount}:${e.graph.edgeCount}`);
      },
    };

    const telemetry = new RecordingTelemetry();
    const orchestrator = new PipelineOrchestrator(phases, {
      hooks,
      telemetry,
      runId: 'run-1',
    });
    const result = await orchestrator.execute(makeContext());

    expect(result.status).toBe('complete');
    expect(log).toEqual([
      'pipeline.start:run-1:/repo',
      'phase.start:scan:',
      'node:scan:1',
      'node:scan:2',
      'delta:scan:+2n+0e-0n',
      'phase.end:scan:success',
      'phase.start:parse:scan',
      'node:parse:3',
      'edge:parse:10',
      'delta:parse:+1n+1e-1n',
      'phase.end:parse:success',
      'phase.start:config:parse,scan',
      'delta:config:+0n+0e-0n',
      'phase.end:config:success',
      'pipeline.end:complete:2:1',
    ]);
    expect(nodeIds).toEqual([1, 2, 3]);
    expect(edgeIds).toEqual([10]);
    expect(sequences).toEqual([1, 2, 3, 4]);
    expect(deltaRemoved).toEqual([[], [2], []]);
    expect(result.graph.nodes.has(2)).toBe(false);
    expect(result.errors).toEqual([]);

    // The run-scoped telemetry child is installed on the context and every span landed.
    expect(result.graph.nodes.size).toBe(2);
    const runSpan = telemetry.spans.find((s) => s.name === 'pipeline.run');
    expect(runSpan?.attributes).toMatchObject({
      status: 'complete',
      'phase.count': 3,
      'error.count': 0,
      'graph.nodes': 2,
      'graph.edges': 1,
      'pipeline.id': 'run-1',
    });
    expect(runSpan?.status).toBe('ok');
    const phaseSpans = telemetry.spans.filter((s) => s.name === 'pipeline.phase');
    expect(phaseSpans.map((s) => s.attributes['phase'])).toEqual(['scan', 'parse', 'config']);
    expect(telemetry.points.some((p) => p.name === 'code_analyzer.pipeline.duration')).toBe(true);
    expect(
      telemetry.points.some(
        (p) => p.name === 'code_analyzer.hooks.invocations' && p.attributes['hook'] === 'onNode',
      ),
    ).toBe(true);
  });

  it('reports multi-entry deltas in id order and records removed edges', async () => {
    const deltas: GraphDeltaEvent[] = [];
    const sequences: number[] = [];
    const phases = [
      phase('scan', [], (ctx) => {
        ctx.graph!.nodes.set(1, makeNode(1));
        ctx.graph!.nodes.set(2, makeNode(2));
        ctx.graph!.edges.set(1, makeEdge(1, 1, 2));
        ctx.graph!.edges.set(2, makeEdge(2, 2, 1));
      }),
      phase('parse', ['scan'], (ctx) => {
        ctx.graph!.edges.set(4, makeEdge(4, 1, 1));
        ctx.graph!.edges.set(3, makeEdge(3, 2, 2));
        ctx.graph!.nodes.delete(1);
        ctx.graph!.nodes.delete(2);
        ctx.graph!.edges.delete(1);
        ctx.graph!.edges.delete(2);
      }),
    ];
    await new PipelineOrchestrator(phases, {
      hooks: {
        onGraphDelta(d) {
          deltas.push(d);
        },
        onEdge(e) {
          sequences.push(e.sequence);
        },
      },
      runId: 'multi-delta',
    }).execute(makeContext());
    expect(deltas).toHaveLength(2);
    expect(deltas[1]?.added.nodes).toEqual([]);
    expect(deltas[1]?.added.edges.map((e) => e.id)).toEqual([3, 4]);
    expect(deltas[1]?.removed.nodeIds).toEqual([1, 2]);
    expect(deltas[1]?.removed.edgeIds).toEqual([1, 2]);
    expect(deltas[1]?.totals).toEqual({ nodeCount: 0, edgeCount: 2 });
    expect(sequences).toEqual([3, 4, 5, 6]);
  });

  it('invokes multiple hooks in registration order with the hook object as receiver', async () => {
    const order: string[] = [];
    const first: PipelineHooks = {
      tag: 'first',
      onPipelineStart() {
        order.push(`${(this as { tag: string }).tag}.start`);
      },
      onNode() {
        order.push(`${(this as { tag: string }).tag}.node`);
      },
    } as PipelineHooks;
    const second: PipelineHooks = {
      tag: 'second',
      onPipelineStart() {
        order.push(`${(this as { tag: string }).tag}.start`);
      },
      onNode() {
        order.push(`${(this as { tag: string }).tag}.node`);
      },
    } as PipelineHooks;
    const phases = [
      phase('scan', [], (ctx) => {
        ctx.graph!.nodes.set(1, makeNode(1));
      }),
    ];
    await new PipelineOrchestrator(phases, {
      hooks: [first, second],
      runId: 'multi',
    }).execute(makeContext());
    expect(order).toEqual(['first.start', 'second.start', 'first.node', 'second.node']);
  });

  it('reports skipped phases and failed phases, and notifies onError', async () => {
    const seen: string[] = [];
    const errors: string[] = [];
    const phases = [
      phase('scan', [], () => undefined, { status: 'failed', error: 'scan broke' }),
      phase('parse', ['scan'], () => undefined),
      phase('config', [], () => undefined, { status: 'failed' }),
      phase('markdown', ['config'], () => undefined),
      phase('routes', [], () => undefined),
    ];
    const hooks: PipelineHooks = {
      onPhaseEnd(e: PhaseEndEvent) {
        seen.push(`${e.phaseId}:${e.status}:${e.duration >= 0}:${e.error ?? ''}`);
      },
      onError(e) {
        errors.push(`${e.phaseId}:${e.message}`);
      },
    };
    const result = await new PipelineOrchestrator(phases, {
      hooks: [hooks, {}],
      runId: 'r',
    }).execute(makeContext());
    expect(result.status).toBe('partial');
    expect(seen).toContain('parse:skipped:true:Skipped due to failed dependency');
    expect(seen).toContain('config:failed:true:');
    expect(seen).toContain('markdown:skipped:true:Skipped due to failed dependency');
    expect(seen).toContain('routes:success:true:');
    expect(seen).toContain('scan:failed:true:scan broke');
    expect(errors).toEqual(['config:phase failed', 'scan:scan broke']);
    expect(result.errors).toEqual([{ phaseId: 'scan', message: 'scan broke' }]);
  });

  it('turns a thrown phase rejection into a failed result and an onError event', async () => {
    const errors: string[] = [];
    const phases = [
      phase('scan', [], () => {
        throw new Error('exploded');
      }),
      phase('parse', ['scan'], () => undefined),
    ];
    const telemetry = new RecordingTelemetry();
    const result = await new PipelineOrchestrator(phases, {
      hooks: {
        onError(e) {
          errors.push(`${e.phaseId}:${e.message}`);
        },
      },
      telemetry,
    }).execute(makeContext());
    expect(result.status).toBe('failed');
    expect(result.phases.map((p) => `${p.phaseId}:${p.status}`)).toEqual([
      'scan:failed',
      'parse:skipped',
    ]);
    expect(result.errors[0]?.message).toBe('exploded');
    expect(errors).toEqual(['scan:exploded']);
    expect(telemetry.events.some((e) => e.name === 'pipeline.phase.failed')).toBe(true);
    expect(
      telemetry.spans.find((s) => s.name === 'pipeline.phase' && s.attributes['phase'] === 'scan')
        ?.status,
    ).toBe('error');
  });

  it('fails early with hooks on a missing dependency and on a cycle', async () => {
    const errors: string[] = [];
    const starts: string[] = [];
    const hooks: PipelineHooks = {
      onPipelineStart() {
        starts.push('start');
      },
      onError(e) {
        errors.push(`${e.phaseId}:${e.message}`);
      },
      onPipelineEnd(e) {
        starts.push(`end:${e.status}`);
      },
    };
    const missing = new PipelineOrchestrator([phase('scan', ['parse'], () => undefined)], {
      hooks,
      runId: 'missing',
    });
    const telemetry = new RecordingTelemetry();
    const missingResult = await new PipelineOrchestrator(
      [phase('scan', ['parse'], () => undefined)],
      { hooks, telemetry, runId: 'missing' },
    ).execute(makeContext());
    expect(missingResult.status).toBe('failed');
    expect(missingResult.phases).toEqual([]);
    expect(errors[0]).toContain('is not registered');
    expect(starts).toEqual(['start', 'end:failed']);
    expect(telemetry.spans.find((s) => s.name === 'pipeline.run')?.status).toBe('error');
    expect(missing.validatePipeline().valid).toBe(false);

    const cyclic = new PipelineOrchestrator(
      [phase('scan', ['parse'], () => undefined), phase('parse', ['scan'], () => undefined)],
      { hooks, runId: 'cycle' },
    );
    const cyclicResult = await cyclic.execute(makeContext());
    expect(cyclicResult.status).toBe('failed');
    expect(cyclicResult.errors[0]?.message).toContain('cycle');
  });

  it('swallows hook failures and timeouts without changing the result', async () => {
    const phases = [
      phase('scan', [], (ctx) => {
        ctx.graph!.nodes.set(1, makeNode(1));
        ctx.graph!.edges.set(5, makeEdge(5, 1, 1));
      }),
    ];

    const cleanResult = await new PipelineOrchestrator(phases).execute(makeContext());

    const telemetry = new RecordingTelemetry();
    const seenPhases: string[] = [];
    const noisy: PipelineHooks = {
      onPipelineStart() {
        return Promise.reject(new Error('start rejected'));
      },
      onPhaseStart() {
        throw new Error('phase start threw');
      },
      onNode() {
        throw new Error('node threw');
      },
      onEdge() {
        throw new Error('edge threw');
      },
      onGraphDelta() {
        return Promise.reject(new Error('delta rejected'));
      },
      onPhaseEnd() {
        throw new Error('phase end threw');
      },
      onError() {
        throw new Error('error hook threw');
      },
      onPipelineEnd() {
        throw new Error('pipeline end threw');
      },
    };
    const healthy: PipelineHooks = {
      onPhaseEnd(e) {
        seenPhases.push(e.phaseId);
      },
    };
    const noisyResult = await new PipelineOrchestrator(phases, {
      hooks: [noisy, healthy],
      telemetry,
      runId: 'noisy',
    }).execute(makeContext());

    expect(noisyResult.status).toBe(cleanResult.status);
    expect(noisyResult.phases.map((p) => `${p.phaseId}:${p.status}`)).toEqual(
      cleanResult.phases.map((p) => `${p.phaseId}:${p.status}`),
    );
    expect(digestGraph(noisyResult.graph)).toBe(digestGraph(cleanResult.graph));
    expect(seenPhases).toEqual(['scan']);
    const errorCounts = telemetry.points.filter(
      (p) => p.name === 'code_analyzer.hooks.errors' && p.kind === 'counter',
    );
    expect(errorCounts.length).toBeGreaterThanOrEqual(7);
    expect(errorCounts.every((p) => p.attributes['outcome'] === 'error')).toBe(true);
    expect(telemetry.events.filter((e) => e.name === 'hook.failed').length).toBeGreaterThanOrEqual(
      7,
    );

    const timeoutTelemetry = new RecordingTelemetry();
    const started = Date.now();
    const withTimeout = await new PipelineOrchestrator(phases, {
      hooks: {
        onPipelineStart() {
          return new Promise<void>(() => undefined);
        },
      },
      telemetry: timeoutTelemetry,
      hookTimeoutMs: 15,
      runId: 'slow',
    }).execute(makeContext());
    expect(withTimeout.status).toBe('complete');
    expect(Date.now() - started).toBeLessThan(2000);
    expect(timeoutTelemetry.events.some((e) => e.name === 'hook.timeout')).toBe(true);
    expect(
      timeoutTelemetry.points.some(
        (p) => p.name === 'code_analyzer.hooks.errors' && p.attributes['outcome'] === 'timeout',
      ),
    ).toBe(true);
  });

  it('warns once per phase when synchronous node callbacks average over a millisecond', async () => {
    const phases = [
      phase('scan', [], (ctx) => {
        ctx.graph!.nodes.set(1, makeNode(1));
        ctx.graph!.nodes.set(2, makeNode(2));
      }),
    ];
    const slowTelemetry = new RecordingTelemetry();
    await new PipelineOrchestrator(phases, {
      hooks: {
        onNode() {
          const until = Date.now() + 3;
          while (Date.now() < until) {
            /* busy wait: synchronous callbacks cannot be pre-empted */
          }
        },
      },
      telemetry: slowTelemetry,
      runId: 'slow-node',
    }).execute(makeContext());
    const slowEvents = slowTelemetry.events.filter((e) => e.name === 'hook.slow');
    expect(slowEvents).toHaveLength(1);
    expect(slowEvents[0]!.attributes).toMatchObject({ phase: 'scan', callbacks: 2 });

    const fastTelemetry = new RecordingTelemetry();
    await new PipelineOrchestrator(phases, {
      hooks: { onNode() {} },
      telemetry: fastTelemetry,
      runId: 'fast-node',
    }).execute(makeContext());
    expect(fastTelemetry.events.some((e) => e.name === 'hook.slow')).toBe(false);
  });

  it('keeps the graph and phase results identical with and without hooks', async () => {
    const phases = [
      phase('scan', [], (ctx) => {
        ctx.graph!.nodes.set(1, makeNode(1));
        ctx.graph!.nodes.set(2, makeNode(2, 'Class', 'C'));
        ctx.graph!.nodes.set(3, makeNode(3, 'File', 'F'));
      }),
      phase('parse', ['scan'], (ctx) => {
        ctx.graph!.edges.set(1, makeEdge(1, 1, 2, 'CALLS'));
        ctx.graph!.edges.set(2, makeEdge(2, 1, 3, 'IMPORTS'));
        ctx.graph!.nodes.delete(3);
        ctx.graph!.edges.delete(2);
      }),
    ];
    const plain = await new PipelineOrchestrator(phases).execute(makeContext());
    const telemetry = new RecordingTelemetry();
    const hooked = await new PipelineOrchestrator(phases, {
      hooks: {
        onPipelineStart() {},
        onPhaseStart() {},
        onPhaseEnd() {},
        onGraphDelta() {},
        onNode() {},
        onEdge() {},
        onError() {},
        onPipelineEnd() {},
      },
      telemetry,
      runId: 'digest',
    }).execute(makeContext());
    expect(digestGraph(hooked.graph)).toBe(digestGraph(plain.graph));
    expect(hooked.status).toBe(plain.status);
    expect(hooked.phases.map((p) => [p.phaseId, p.status])).toEqual(
      plain.phases.map((p) => [p.phaseId, p.status]),
    );
    expect(hooked.errors).toEqual(plain.errors);
  });

  it('accepts explicit and default hook timeouts and ignores invalid values', async () => {
    const phases = [phase('scan', [], () => undefined)];
    const ok = await new PipelineOrchestrator(phases, { hookTimeoutMs: 50 }).execute(makeContext());
    expect(ok.status).toBe('complete');
    const fallback = await new PipelineOrchestrator(phases, { hookTimeoutMs: -5 }).execute(
      makeContext(),
    );
    expect(fallback.status).toBe('complete');
    const zero = await new PipelineOrchestrator(phases, { hookTimeoutMs: 0 }).execute(
      makeContext(),
    );
    expect(zero.status).toBe('complete');
  });
});

describe('graph view and invocation helpers', () => {
  it('exposes a frozen read-only view of nodes and edges', () => {
    const graph = emptyGraph();
    graph.nodes.set(1, makeNode(1, 'Function', 'alpha'));
    graph.nodes.set(2, makeNode(2, 'Class', 'Beta'));
    graph.nodes.set(3, makeNode(3, 'Function', 'gamma'));
    graph.edges.set(10, makeEdge(10, 1, 2, 'CALLS'));
    graph.edges.set(11, makeEdge(11, 2, 3, 'IMPORTS'));
    const view = createGraphView(graph);

    expect(view.nodeCount()).toBe(3);
    expect(view.edgeCount()).toBe(2);
    expect(view.getNode(1)?.name).toBe('alpha');
    expect(view.getNode(99)).toBeUndefined();
    expect(view.getEdge(10)?.type).toBe('CALLS');
    expect(view.getEdge(99)).toBeUndefined();
    expect(Object.isFrozen(view.getNode(1))).toBe(true);
    expect(view.nodesByLabel('Function').map((n) => n.id)).toEqual([1, 3]);
    expect(view.nodesByLabel('Function', 1).map((n) => n.id)).toEqual([1]);
    expect(view.nodesByLabel('Enum')).toEqual([]);
    expect(view.edgesOf(2).map((e) => e.id)).toEqual([10, 11]);
    expect(view.edgesOf(2, 'CALLS').map((e) => e.id)).toEqual([10]);
    expect(view.edgesOf(2, 'CALLS', 1).map((e) => e.id)).toEqual([10]);
    expect(view.edgesOf(1, 'IMPORTS')).toEqual([]);
    expect(view.edgesOf(99)).toEqual([]);
    expect(Object.isFrozen(view.nodesByLabel('Function'))).toBe(true);
  });

  it('reports error messages for errors and non-errors alike', () => {
    expect(hookErrorMessage(new Error('msg'))).toBe('msg');
    expect(hookErrorMessage('plain')).toBe('plain');
  });

  it('reports ok, error and timeout outcomes from invokeLifecycleHook', async () => {
    const sync = await invokeLifecycleHook(() => undefined, 50);
    expect(sync.status).toBe('ok');
    expect(sync.durationMs).toBeGreaterThanOrEqual(0);

    const asyncOk = await invokeLifecycleHook(async () => Promise.resolve(), 50);
    expect(asyncOk.status).toBe('ok');

    const rejected = await invokeLifecycleHook(() => Promise.reject(new Error('nope')), 50);
    expect(rejected.status).toBe('error');
    expect(rejected.error).toBe('nope');

    const thrown = await invokeLifecycleHook(() => {
      // A non-Error throw is the case `hookErrorMessage` exists to handle.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw 'string failure';
    }, 50);
    expect(thrown.status).toBe('error');
    expect(thrown.error).toBe('string failure');

    const timedOut = await invokeLifecycleHook(() => new Promise<void>(() => undefined), 10);
    expect(timedOut.status).toBe('timeout');
    expect(timedOut.error).toBeUndefined();
  });

  it('freezes node projections without touching the original node', () => {
    const node = makeNode(7);
    const projection = freezeNodeProjection(node);
    expect(projection).not.toBe(node);
    expect(projection.name).toBe('n7');
    expect(Object.isFrozen(projection.properties)).toBe(true);
    expect(Object.isFrozen(node)).toBe(false);
  });
});
