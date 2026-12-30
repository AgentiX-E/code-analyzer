// @code-analyzer — a Swift package resolves its own module and keeps a reached type alive.
//
// **The user story.** "I index a Swift Package Manager library whose code lives under `Sources/`. Files in one target
// share a module namespace with no imports between them, so `ReadWriteLock` declared in `Lock.swift` is visible from
// `Logger.swift`. A private field initialised as `let lock = ReadWriteLock()` has that type, and calling one of its
// methods keeps the type alive. A `public` class is the API. An internal type nothing reaches is still a finding."
//
// **What the pipeline had to be taught.** The Swift provider did not record the type of a property initialised by a
// constructor call, did not mark a type member as a `Method` (so the class's `HAS_METHOD` edge did not exist), and
// the resolver had no Swift module scope — a bare name in one file could not see a sibling file's declaration. On
// the reachability side, a member reached from a public method did not keep its declaring type alive, so
// `ReadWriteLock` was reported dead while its method was live — a report a reader cannot act on.
//
// **The decoy.** `Orphan` in `Sources/Demo/Orphan.swift` is internal, reached by nothing, and its private helper and
// method stay findings with it.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getDefaultConfig } from '@code-analyzer/core';
import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { afterAll, describe, expect, it } from 'vitest';

import { computeReachability } from '../../packages/intelligence/src/impact/reachability.js';

import { fixedScratch } from './scratch-root.js';

import type { GraphNode, PipelineContext } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-swift-module-surface');
const SOURCES = join(SCRATCH, 'Sources', 'Demo');
const TESTS = join(SCRATCH, 'Tests', 'DemoTests');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

const LOGGER_SWIFT = [
  'public struct LogEvent {',
  '    public let message: String',
  '}',
  '',
  'public final class Logger {',
  '    private let lock = ReadWriteLock()',
  '',
  '    public func log(_ message: String) -> LogEvent {',
  '        return lock.withReaderLock {',
  '            return LogEvent(message: message)',
  '        }',
  '    }',
  '',
  '    private func format(_ message: String) -> String {',
  '        return message',
  '    }',
  '}',
  '',
].join('\n');

const LOCK_SWIFT = [
  'struct ReadWriteLock {',
  '    func withReaderLock<T>(_ body: () -> T) -> T {',
  '        return body()',
  '    }',
  '}',
  '',
].join('\n');

const ORPHAN_SWIFT = [
  'struct Orphan {',
  '    private func unused() -> Int {',
  '        return 1',
  '    }',
  '',
  '    func run() {}',
  '}',
  '',
].join('\n');

const LOGGER_TESTS_SWIFT = [
  'func testLogging() {',
  '    let logger = Logger()',
  '    _ = logger.log("hello")',
  '}',
  '',
].join('\n');

function nodesNamed(
  graph: { nodes: Map<number, GraphNode> },
  name: string,
  label: string,
): GraphNode[] {
  return [...graph.nodes.values()].filter((node) => node.name === name && node.label === label);
}

describe('a Swift package resolves its own module and keeps a reached type alive', () => {
  it('resolves a sibling-file initializer, marks members as methods and reports only the orphan type', async () => {
    delete process.env['CODE_ANALYZER_CACHE_DIR'];
    rmSync(SCRATCH, { recursive: true, force: true });
    mkdirSync(SOURCES, { recursive: true });
    mkdirSync(TESTS, { recursive: true });
    writeFileSync(join(SOURCES, 'Logger.swift'), LOGGER_SWIFT);
    writeFileSync(join(SOURCES, 'Lock.swift'), LOCK_SWIFT);
    writeFileSync(join(SOURCES, 'Orphan.swift'), ORPHAN_SWIFT);
    writeFileSync(join(TESTS, 'LoggerTests.swift'), LOGGER_TESTS_SWIFT);

    const ctx = {
      projectId: 'swift-module-surface-e2e',
      rootPath: SCRATCH,
      config: { ...getDefaultConfig(), rootPath: SCRATCH },
      signal: new AbortController().signal,
      metadata: {},
    } as unknown as PipelineContext;

    const pipeline = await new PipelineOrchestrator(createAllPhases()).execute(ctx);
    const { graph } = pipeline;
    expect(pipeline.errors.filter((error) => error.phaseId !== 'tools')).toEqual([]);

    const logger = nodesNamed(graph, 'Logger', 'Class')[0];
    const log = nodesNamed(graph, 'log', 'Method')[0];
    const lock = nodesNamed(graph, 'ReadWriteLock', 'Struct')[0];
    const withReaderLock = nodesNamed(graph, 'withReaderLock', 'Method')[0];
    expect(logger).toBeDefined();
    expect(log).toBeDefined();
    expect(lock).toBeDefined();
    expect(withReaderLock).toBeDefined();

    // **The public modifier is the export bit.** The `public` class and its `public` method are the API; the private
    // field's internal struct is not exported.
    expect(logger?.properties['exported']).toBe('true');
    expect(log?.properties['exported']).toBe('true');
    expect(lock?.properties['exported']).toBe('false');

    // **A Swift constructor call names the sibling file's type.** `private let lock = ReadWriteLock()` records the
    // field type even though `ReadWriteLock` is declared in another file with no import between them.
    expect(logger?.properties['fieldTypes']).toBe('{"lock":"ReadWriteLock"}');
    expect(
      [...graph.edges.values()].some(
        (edge) =>
          edge.type === 'CALLS' &&
          edge.sourceId === log?.id &&
          edge.targetId === withReaderLock?.id,
      ),
    ).toBe(true);

    const report = computeReachability(graph);
    const dead = report.dead.map((symbol) => symbol.name);

    // **A reached member keeps its declaring type alive.** The public method calls `withReaderLock`, and the type
    // that declares it is working code even though no file writes `ReadWriteLock()` outside the field initializer.
    expect(dead).not.toContain('Logger');
    expect(dead).not.toContain('ReadWriteLock');
    expect(dead).not.toContain('withReaderLock');
    expect(
      report.roots.some((root) => root.nodeId === logger?.id && root.kind === 'published'),
    ).toBe(true);
    expect(report.roots.some((root) => root.nodeId === log?.id && root.kind === 'published')).toBe(
      true,
    );

    // **The decoy stays a finding**, with its own members: nothing reaches the internal type or calls its method.
    expect(dead).toContain('Orphan');
    expect(dead).toContain('unused');
    expect(dead).toContain('run');

    // **The test target is collected, not published**: `Tests/DemoTests` is outside `Sources/`, and a function named
    // `test…` is a root because the runner calls it.
    expect(
      report.roots.some((root) => root.kind === 'test' && root.because.includes('test runner')),
    ).toBe(true);
  });
});
