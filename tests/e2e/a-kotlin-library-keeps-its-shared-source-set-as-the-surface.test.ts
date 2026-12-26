// @code-analyzer — a Kotlin Multiplatform library's shared source set, shaped like `square/okio@3.19.0`.
//
// **The user story.** "I index a Kotlin library whose shared code lives in `src/commonMain/kotlin`. Its `expect`
// declarations are implemented by the platform source sets, so an internal member of the expect class is part of the
// contract; its `internal` helpers in a shared source set are consumed by those source sets; an extension function is
// called with receiver syntax; a delegated class body still has members; an overload set is one binding; a companion's
// `operator fun invoke` runs when the class is called like a function; and an `override` runs through a base that lives
// outside the checkout. The dead-code report must not name any of them."
//
// **What the pipeline had to be taught.** tree-sitter-kotlin parsed a delegated class body as a trailing lambda, local
// functions were treated as methods, extension calls on an untyped receiver resolved to nothing, a wildcard import
// expanded to no file, a package-level call answered only the first overload, nested objects had no access edge and
// `expect` declarations looked like bodyless dead code. Every assertion below is one of those shapes; each failing
// line names the rule that regressed rather than a line number.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { getDefaultConfig } from '@code-analyzer/core';
import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { afterAll, describe, expect, it } from 'vitest';

import { computeReachability } from '../../packages/intelligence/src/impact/reachability.js';

import { fixedScratch } from './scratch-root.js';

import type { GraphEdge, GraphNode, PipelineContext } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-kotlin-commonmain');
const PACKAGE = join(SCRATCH, 'okio', 'src', 'commonMain', 'kotlin', 'okio');
const INTERNAL = join(PACKAGE, 'internal');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

const SOURCES: Record<string, string> = {
  [join(PACKAGE, 'ByteString.kt')]: [
    'package okio',
    '',
    'expect open class ByteString {',
    '  internal fun internalGet(pos: Int): Byte',
    '  internal fun write(buffer: Buffer, offset: Int, byteCount: Int)',
    '  fun hex(): String',
    '}',
    '',
  ].join('\n'),
  [join(INTERNAL, 'Path.kt')]: [
    'package okio.internal',
    '',
    'import okio.ByteString',
    '',
    'private fun String.toSlash(): ByteString = TODO()',
    'private fun Byte.toSlash(): ByteString = TODO()',
    '',
    'internal fun commonResolve(text: String): ByteString = text.toSlash()',
    '',
    'internal fun commonResolveByte(byte: Byte): ByteString = byte.toSlash()',
    '',
  ].join('\n'),
  [join(INTERNAL, 'Writes.kt')]: [
    'package okio.internal',
    '',
    'internal fun commonWrite(a: Int): Int = a',
    '',
    'internal fun commonWrite(a: Int, b: Int): Int = a + b',
    '',
  ].join('\n'),
  [join(PACKAGE, 'Use.kt')]: [
    'package okio',
    '',
    'import okio.internal.*',
    '',
    'internal fun use(): Int = commonWrite(1, 2)',
    '',
  ].join('\n'),
  [join(INTERNAL, 'ForUpdateOption.kt')]: [
    'package okio.internal',
    '',
    'internal object ForUpdateOption {',
    '  object NoForUpdateOption : ForUpdateOption()',
    '}',
    '',
    'internal fun choose(): ForUpdateOption = ForUpdateOption.NoForUpdateOption',
    '',
  ].join('\n'),
  [join(INTERNAL, 'ModOp.kt')]: [
    'package okio.internal',
    '',
    'class ModOp(val a: Int) {',
    '  companion object {',
    '    operator fun invoke(other: ModOp, flag: Boolean): ModOp = ModOp(other.a)',
    '  }',
    '}',
    '',
    'internal fun useMod(other: ModOp): ModOp = ModOp(other, true)',
    '',
  ].join('\n'),
  [join(INTERNAL, 'ResultIterator.kt')]: [
    'package okio.internal',
    '',
    'class ResultIterator : Iterator<Int> {',
    '  override fun hasNext(): Boolean = false',
    '  override fun next(): Int = 0',
    '}',
    '',
    'internal fun iterator(): ResultIterator = ResultIterator()',
    '',
  ].join('\n'),
  [join(INTERNAL, 'Transaction.kt')]: [
    'package okio.internal',
    '',
    'interface TransactionInterface {',
    '  fun commit()',
    '}',
    '',
    'private object Impl : TransactionInterface {',
    '  override fun commit() {}',
    '}',
    '',
    'class Transaction : TransactionInterface by Impl {',
    '  fun rollback() {}',
    '}',
    '',
  ].join('\n'),
};

function writeSources(): void {
  for (const [path, content] of Object.entries(SOURCES)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

describe('a Kotlin library on the multiplatform layout', () => {
  it('keeps expect members, extension calls, overloads, companion invoke and overrides out of the dead list', async () => {
    delete process.env['CODE_ANALYZER_CACHE_DIR'];
    rmSync(SCRATCH, { recursive: true, force: true });
    writeSources();

    const ctx = {
      projectId: 'kotlin-commonmain-e2e',
      rootPath: SCRATCH,
      config: { ...getDefaultConfig(), rootPath: SCRATCH },
      signal: new AbortController().signal,
      metadata: {},
    } as unknown as PipelineContext;

    const pipeline = await new PipelineOrchestrator(createAllPhases()).execute(ctx);
    const { graph } = pipeline;
    const report = computeReachability(graph);
    const dead = new Set(report.dead.map((symbol) => symbol.name));
    const published = new Set(report.published.map((symbol) => symbol.name));

    const nodeNamed = (name: string, predicate: (node: GraphNode) => boolean = () => true) =>
      [...graph.nodes.values()].filter((node) => node.name === name && predicate(node));
    const incoming = (id: number): GraphEdge[] =>
      [...graph.edges.values()].filter((edge) => edge.targetId === id);

    // **The expect contract.** A bodyless internal member of `expect open class ByteString` is implemented by the
    // platform source sets; neither it nor its class is dead.
    const byteString = nodeNamed('ByteString', (node) => node.label === 'Class')[0];
    expect(byteString?.properties['expect']).toBe('true');
    expect(dead.has('internalGet')).toBe(false);
    expect(dead.has('write')).toBe(false);
    expect(published.has('internalGet')).toBe(true);
    expect(published.has('write')).toBe(true);

    // **Messages to a receiver on a same-file extension resolve, and overloads in the same package join.** Both
    // `toSlash` overloads are reached from the two calls.
    const slashes = nodeNamed('toSlash', (node) => node.label === 'Function');
    expect(slashes).toHaveLength(2);
    for (const slash of slashes) {
      expect(dead.has('toSlash')).toBe(false);
      expect(incoming(slash.id).some((edge) => String(edge.type) === 'CALLS')).toBe(true);
    }

    // **A wildcard import names the package's top-level functions, and one call reaches every overload of the name.**
    const writes = nodeNamed('commonWrite', (node) => node.label === 'Function');
    expect(writes).toHaveLength(2);
    for (const write of writes) {
      const calls = incoming(write.id).filter((edge) => String(edge.type) === 'CALLS');
      expect(calls.length).toBeGreaterThan(0);
    }
    const use = nodeNamed('use', (node) => node.label === 'Function')[0];
    expect(use).toBeDefined();
    expect(incoming(writes[0]!.id).some((edge) => edge.sourceId === use?.id)).toBe(true);

    // **A nested object access names the object.** `ForUpdateOption.NoForUpdateOption` is an access, not a type.
    expect(dead.has('NoForUpdateOption')).toBe(false);
    const nested = nodeNamed('NoForUpdateOption')[0];
    expect(nested).toBeDefined();
    expect(incoming(nested!.id).length).toBeGreaterThan(0);

    // **A companion's `operator fun invoke` is called by `ModOp(other, true)`.**
    const invoke = nodeNamed('invoke', (node) => node.label === 'Function')[0];
    expect(invoke).toBeDefined();
    expect(
      incoming(invoke!.id).some((edge) => edge.properties['resolution'] === 'companion-invoke'),
    ).toBe(true);

    // **An override is kept alive through its live class even though the base is the JDK's `Iterator`.**
    expect(dead.has('hasNext')).toBe(false);
    expect(dead.has('next')).toBe(false);
    const hasNext = nodeNamed('hasNext', (node) => node.label === 'Function')[0];
    expect(hasNext?.properties['override']).toBe('true');

    // **A delegated class body is a body, not a trailing lambda.** `rollback` is a member of `Transaction`, not a local
    // and not dead.
    const rollback = nodeNamed('rollback', (node) => node.label === 'Function')[0];
    expect(rollback?.properties['enclosingClass']).toBe('Transaction');
    expect(rollback?.properties['local']).toBeUndefined();
    expect(dead.has('rollback')).toBe(false);
  });
});
