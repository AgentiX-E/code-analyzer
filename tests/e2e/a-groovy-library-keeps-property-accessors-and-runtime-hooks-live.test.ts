// @code-analyzer — a Groovy library's property accessors, closure calls, GString calls and runtime hooks, shaped like
// Apache Groovy's `groovy-ginq` module.
//
// **The user story.** "I index a Groovy library whose sources live under `src/main/groovy`. A private `getX` / `isX`
// accessor is called by writing the property name (`visitingWindowFunction`), a private helper is called inside a
// closure, another is called inside a `${…}` GString interpolation, a `$static_methodMissing` hook is invoked by the
// Groovy runtime, and a Groovy parser that cannot read the file still has to know what calls what. The dead-code
// report must name only the two private methods that nothing calls."
//
// **What the pipeline had to be taught.** tree-sitter-groovy 0.1.2 fails on eight of the module's nine files, and the
// regex reader it falls back to emitted declarations, imports and no calls at all; it also knew six return-type words,
// so `private MethodCallExpression putMetaDataMethodCall(` was not a declaration. Groovy reads a property name as its
// accessor, the `${…}` island of a GString is code, and the `$static_methodMissing` / `$static_propertyMissing` hooks
// are entry points the runtime invokes by name. Every assertion below names one of those rules.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { getDefaultConfig } from '@code-analyzer/core';
import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { afterAll, describe, expect, it } from 'vitest';

import { computeReachability } from '../../packages/intelligence/src/impact/reachability.js';

import { fixedScratch } from './scratch-root.js';

import type { GraphEdge, GraphNode, PipelineContext } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-groovy-ginq');
const PACKAGE = join(
  SCRATCH,
  'subprojects',
  'groovy-ginq',
  'src',
  'main',
  'groovy',
  'org',
  'apache',
  'groovy',
  'ginq',
);
const WALKER = join(PACKAGE, 'provider', 'collection', 'GinqAstWalker.groovy');
const NULL = join(PACKAGE, 'provider', 'collection', 'runtime', 'Null.groovy');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

const SOURCES: Record<string, string> = {
  [WALKER]: [
    'package org.apache.groovy.ginq.provider.collection',
    '',
    'class GinqAstWalker {',
    "    private String getMetaDataMapName() { 'metadata' }",
    "    private String getSupplyAsyncLambdaParamName() { 'lambda' }",
    '    private boolean isVisitingWindowFunction() { false }',
    '    private boolean isRowNumberUsed() { false }',
    '    private boolean isVisitingSelect() { false }',
    '    private boolean isAggregateFunction(Object call) { call != null }',
    '    private String constantLiteral(Object value) { "$value" }',
    '    private Object putMetaDataMethodCall(String key, Object value) { [key, value] }',
    '',
    '    void walk() {',
    '        def name = metaDataMapName',
    '        def lambda = supplyAsyncLambdaParamName',
    '        def window = visitingWindowFunction',
    '        def used = rowNumberUsed',
    '        items.each { isAggregateFunction(it) }',
    '        def text = "value ${constantLiteral(used)}"',
    '        def safe = current?.value',
    '    }',
    '}',
    '',
  ].join('\n'),
  [NULL]: [
    'package org.apache.groovy.ginq.provider.collection.runtime',
    '',
    'class Null {',
    '    static $static_methodMissing(String name, def args) { null }',
    '    static $static_propertyMissing(String name) { null }',
    '    def propertyMissing(String name, def value) { null }',
    '}',
    '',
  ].join('\n'),
};

describe('a Groovy library on the Maven source layout', () => {
  it('keeps property accessors, closure calls, GString calls and runtime hooks out of the dead list', async () => {
    delete process.env['CODE_ANALYZER_CACHE_DIR'];
    rmSync(SCRATCH, { recursive: true, force: true });
    for (const [path, content] of Object.entries(SOURCES)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }

    const ctx = {
      projectId: 'groovy-ginq-e2e',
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
      [...graph.nodes.values()].filter(
        (node) => node.name === name && node.filePath === WALKER && predicate(node),
      );
    const incoming = (id: number): GraphEdge[] =>
      [...graph.edges.values()].filter((edge) => edge.targetId === id);

    // **A Groovy accessor is called by its property name.** `metaDataMapName` reaches `getMetaDataMapName` and the
    // three predicates reach their `is…` accessors, although no call site writes parentheses.
    for (const [accessor, property] of [
      ['getMetaDataMapName', 'metaDataMapName'],
      ['getSupplyAsyncLambdaParamName', 'supplyAsyncLambdaParamName'],
      ['isVisitingWindowFunction', 'visitingWindowFunction'],
      ['isRowNumberUsed', 'rowNumberUsed'],
    ] as const) {
      expect(dead.has(accessor)).toBe(false);
      const node = nodeNamed(accessor)[0];
      expect(node, `${accessor} should be a node`).toBeDefined();
      // **The graph files a property accessor reference as an access, not as a written call.** What the reachability
      // pass asks of it is whether the accessor has a referrer at all, and `ACCESSES` is that fact.
      expect(
        incoming(node!.id).some(
          (edge) => String(edge.type) === 'CALLS' || String(edge.type) === 'ACCESSES',
        ),
        `${accessor} should be reached by the property ${property}`,
      ).toBe(true);
    }

    // **A call inside a closure is a call.** `isAggregateFunction(it)` runs inside `items.each { }`.
    expect(dead.has('isAggregateFunction')).toBe(false);

    // **A call inside a GString interpolation is a call.** `"value ${constantLiteral(used)}"` invokes it.
    expect(dead.has('constantLiteral')).toBe(false);

    // **The two methods nothing calls are the only findings.** `putMetaDataMethodCall` is the declaration the old
    // six-word reader did not see at all, and `isVisitingSelect` is a predicate whose property `visitingSelect` is
    // never read.
    const deadInModule = report.dead
      .filter((symbol) => String(symbol.filePath ?? '').includes('/subprojects/groovy-ginq'))
      .map((symbol) => symbol.name)
      .sort();
    expect(deadInModule).toEqual(['isVisitingSelect', 'putMetaDataMethodCall']);

    // **The Groovy runtime's named hooks are entry points.** `$static_methodMissing` and `$static_propertyMissing`
    // are invoked by the runtime when a static member is missing; no call site exists to find.
    expect(nodeNamed('$static_methodMissing').length).toBe(0);
    const hook = [...graph.nodes.values()].find((node) => node.name === '$static_methodMissing');
    expect(hook).toBeDefined();
    expect(report.dead.some((symbol) => symbol.name === '$static_methodMissing')).toBe(false);
    expect(report.dead.some((symbol) => symbol.name === '$static_propertyMissing')).toBe(false);

    // **The published surface is the `src/main/groovy` tree.** The class and its public `walk` method are API, not
    // dead code; the private helpers are not.
    expect(published.has('GinqAstWalker')).toBe(true);
    expect(published.has('walk')).toBe(true);
  });
});
