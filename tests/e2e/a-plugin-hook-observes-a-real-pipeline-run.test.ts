// @code-analyzer — a plugin's hooks observe a real pipeline run, and only observe.
//
// **The user story.** "I ship an internal plugin that feeds our search index from the analyzer: it registers
// `onNode`/`onEdge` for element-level updates and `onGraphDelta` for the batch, and it is installed through the
// plugin registry like any other plugin." The hook is registered on a `PluginRegistry` entry, collected with
// `getHooks()`, and handed to a full `createAllPhases()` run over a small checkout; the assertions are about what
// the hook saw and about the run it did not change.
//
// **What would make this pass for the wrong reason.** A hook that fires only on synthetic phases would say nothing
// about a real run; so this test runs every phase against real files, requires the function node to arrive in a
// delta, and pins the sequence numbers and final totals to the graph the run produced.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { getDefaultConfig, PluginRegistry, RecordingTelemetry } from '@code-analyzer/core';
import { afterAll, describe, expect, it } from 'vitest';

import { fixedScratch } from './scratch-root.js';

import type { CodeAnalyzerPlugin } from '@code-analyzer/core';
import type { GraphDeltaEvent, PipelineContext, PipelineHooks } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-plugin-hook-e2e');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

const GREETER_TS = [
  'export function greet(name: string): string {',
  '  return helper(name);',
  '}',
  '',
  'function helper(name: string): string {',
  "  return 'hi ' + name;",
  '}',
  '',
].join('\n');

describe('a plugin hook observes a real pipeline run', () => {
  it('receives lifecycle, node and delta events with monotonic sequences, and changes nothing', async () => {
    delete process.env['CODE_ANALYZER_CACHE_DIR'];
    mkdirSync(join(SCRATCH, 'src'), { recursive: true });
    writeFileSync(join(SCRATCH, 'src', 'greeter.ts'), GREETER_TS);

    const events: string[] = [];
    const seenNodes: Array<{ phase: string; name: string; sequence: number }> = [];
    const deltas: GraphDeltaEvent[] = [];
    const sequences: number[] = [];
    let started: { runId: string; projectId: string; rootPath: string } | undefined;
    let ended: { status: string; nodeCount: number; edgeCount: number } | undefined;

    const hook: PipelineHooks = {
      onPipelineStart(e) {
        started = { runId: e.runId, projectId: e.projectId, rootPath: e.rootPath };
        events.push('pipeline.start');
      },
      onPhaseStart(e) {
        events.push(`phase.start:${e.phaseId}`);
      },
      onNode(e) {
        seenNodes.push({ phase: e.phase, name: e.node.name, sequence: e.sequence });
        sequences.push(e.sequence);
      },
      onGraphDelta(e) {
        deltas.push(e);
        events.push(`delta:${e.phase}`);
      },
      onPhaseEnd(e) {
        events.push(`phase.end:${e.phaseId}:${e.status}`);
      },
      onPipelineEnd(e) {
        ended = { status: e.status, nodeCount: e.graph.nodeCount, edgeCount: e.graph.edgeCount };
        events.push(`pipeline.end:${e.status}`);
      },
    };

    const registry = new PluginRegistry();
    const plugin: CodeAnalyzerPlugin = {
      name: 'host-graph-feed',
      version: '1.0.0',
      description: 'Feeds a host search index from pipeline graph events',
      hooks: hook,
    };
    registry.register(plugin);

    const telemetry = new RecordingTelemetry();
    const ctx = {
      projectId: 'plugin-hook-e2e',
      rootPath: SCRATCH,
      config: { ...getDefaultConfig(), rootPath: SCRATCH },
      signal: new AbortController().signal,
      metadata: {},
    } as unknown as PipelineContext;
    const result = await new PipelineOrchestrator(createAllPhases(), {
      hooks: registry.getHooks(),
      telemetry,
      runId: 'plugin-hook-e2e',
    }).execute(ctx);

    expect(result.status).toBe('complete');
    expect(started).toEqual({
      runId: 'plugin-hook-e2e',
      projectId: 'plugin-hook-e2e',
      rootPath: SCRATCH,
    });
    expect(events[0]).toBe('pipeline.start');
    expect(events[events.length - 1]).toBe('pipeline.end:complete');
    expect(events.indexOf('phase.start:scan')).toBeLessThan(
      events.indexOf('phase.end:scan:success'),
    );

    // The function the parser found arrived through a real phase's delta, not through a fixture shortcut.
    const parsedGreet = seenNodes.find((node) => node.phase === 'parse' && node.name === 'greet');
    expect(parsedGreet).toBeDefined();
    expect(sequences.length).toBeGreaterThan(0);
    for (let at = 1; at < sequences.length; at += 1) {
      expect(sequences[at]!).toBeGreaterThan(sequences[at - 1]!);
    }

    const parseDelta = deltas.find((delta) => delta.phase === 'parse');
    expect(parseDelta?.added.nodes.some((node) => node.name === 'greet')).toBe(true);
    const last = deltas[deltas.length - 1]!;
    expect(last.totals).toEqual({
      nodeCount: result.graph.nodes.size,
      edgeCount: result.graph.edges.size,
    });
    expect(ended).toEqual({
      status: 'complete',
      nodeCount: result.graph.nodes.size,
      edgeCount: result.graph.edges.size,
    });

    // Telemetry recorded the same run the hook observed.
    const runSpan = telemetry.spans.find((span) => span.name === 'pipeline.run');
    expect(runSpan?.attributes).toMatchObject({
      status: 'complete',
      'pipeline.id': 'plugin-hook-e2e',
    });
    expect(
      telemetry.points.some(
        (point) =>
          point.name === 'code_analyzer.hooks.invocations' && point.attributes['hook'] === 'onNode',
      ),
    ).toBe(true);
  });
});
