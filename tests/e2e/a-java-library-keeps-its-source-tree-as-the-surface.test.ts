// @code-analyzer — a Java library on the standard Maven layout, and the surface Maven ships.
//
// **The user story.** "I index a Java library whose source tree is `src/main/java`. Its public classes and methods are
// the API; a package-private base class its public class extends and a package-private helper it calls in the same
// package are working code; an enum's `values()` / `valueOf()` are members of the enum. The dead-code report should
// name only the orphan class nothing reaches."
//
// **What the pipeline had to be taught.** Java has no entry module, so `publishedRoots` found no package until
// `src/main/java` became the published tree; the Java provider had no `exportedNames` so every node carried
// `exported=false`; same-package `extends`, `implements` and static mentions resolved to nothing without the
// package-scope fallback; and the enum's implicit members were filed on the file instead of the enum.
//
// **The decoys in both directions.** An orphan package-private class with an uncalled static method is still a
// finding, and the `@Override` on the API's own method is attached to that method (roots include it as `entry`) rather
// than to the next declaration.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getDefaultConfig } from '@code-analyzer/core';
import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { afterAll, describe, expect, it } from 'vitest';

import { computeReachability } from '../../packages/intelligence/src/impact/reachability.js';

import { fixedScratch } from './scratch-root.js';

import type { GraphNode, PipelineContext } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-java-published-surface');
const ROOT = join(SCRATCH, 'src', 'main', 'java', 'org', 'demo');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

const API_JAVA = [
  'package org.demo;',
  '',
  'public class Api extends Base {',
  '    public static final Api INSTANCE = new Api();',
  '',
  '    @Override public String name() {',
  '        return "api";',
  '    }',
  '',
  '    public int entry() {',
  '        return Helper.compute() + shared();',
  '    }',
  '',
  '    public String read() {',
  '        return name() + current();',
  '    }',
  '',
  '    private int secret() {',
  '        return 0;',
  '    }',
  '}',
  '',
].join('\n');

const BASE_JAVA = [
  'package org.demo;',
  '',
  'class Base {',
  '    protected String current() {',
  '        return name();',
  '    }',
  '',
  '    String name() {',
  '        return "base";',
  '    }',
  '',
  '    static int shared() {',
  '        return 1;',
  '    }',
  '}',
  '',
].join('\n');

const HELPER_JAVA = [
  'package org.demo;',
  '',
  'class Helper {',
  '    static int compute() {',
  '        return 2;',
  '    }',
  '}',
  '',
].join('\n');

const MODE_JAVA = [
  'package org.demo;',
  '',
  'public enum Mode {',
  '    ON, OFF;',
  '',
  '    public static Mode parse(String text) {',
  '        return valueOf(text);',
  '    }',
  '',
  '    public boolean isOn() {',
  '        return this == ON;',
  '    }',
  '}',
  '',
].join('\n');

const ORPHAN_JAVA = [
  'package org.demo;',
  '',
  'class Orphan {',
  '    static int never() {',
  '        return 9;',
  '    }',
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

function hasEdge(
  graph: {
    nodes: Map<number, GraphNode>;
    edges: Map<number, { sourceId: number; targetId: number; type: string }>;
  },
  type: string,
  from: GraphNode,
  to: GraphNode,
): boolean {
  for (const edge of graph.edges.values()) {
    if (edge.type === type && edge.sourceId === from.id && edge.targetId === to.id) return true;
  }
  return false;
}

describe('a Java library keeps its Maven source tree as the surface', () => {
  it('publishes public API, resolves same-package bases and helpers, and reports only the orphan', async () => {
    delete process.env['CODE_ANALYZER_CACHE_DIR'];
    rmSync(SCRATCH, { recursive: true, force: true });
    mkdirSync(ROOT, { recursive: true });
    writeFileSync(join(ROOT, 'Api.java'), API_JAVA);
    writeFileSync(join(ROOT, 'Base.java'), BASE_JAVA);
    writeFileSync(join(ROOT, 'Helper.java'), HELPER_JAVA);
    writeFileSync(join(ROOT, 'Mode.java'), MODE_JAVA);
    writeFileSync(join(ROOT, 'Orphan.java'), ORPHAN_JAVA);

    const ctx = {
      projectId: 'java-published-surface-e2e',
      rootPath: SCRATCH,
      config: { ...getDefaultConfig(), rootPath: SCRATCH },
      signal: new AbortController().signal,
      metadata: {},
    } as unknown as PipelineContext;

    const { graph } = await new PipelineOrchestrator(createAllPhases()).execute(ctx);

    const api = nodesNamed(graph, 'Api', 'Class')[0]!;
    const base = nodesNamed(graph, 'Base', 'Class')[0]!;
    const helper = nodesNamed(graph, 'Helper', 'Class')[0]!;
    const mode = nodesNamed(graph, 'Mode', 'Enum')[0]!;
    const entry = nodesNamed(graph, 'entry', 'Method')[0]!;
    const read = nodesNamed(graph, 'read', 'Method')[0]!;
    const current = nodesNamed(graph, 'current', 'Method')[0]!;
    const compute = nodesNamed(graph, 'compute', 'Method')[0]!;
    const shared = nodesNamed(graph, 'shared', 'Method')[0]!;
    const parse = nodesNamed(graph, 'parse', 'Method')[0]!;
    const isOn = nodesNamed(graph, 'isOn', 'Method')[0]!;
    const apiName = [...graph.nodes.values()].find(
      (node) =>
        node.name === 'name' && node.label === 'Method' && node.filePath?.endsWith('Api.java'),
    )!;
    const values = nodesNamed(graph, 'values', 'Method')[0]!;
    const valueOf = nodesNamed(graph, 'valueOf', 'Method')[0]!;

    // **The `public` modifier is the export bit.** Every Java node carried `exported=false` before `exportedNames`
    // read modifiers, so the API was unpublished and its members were reported dead.
    expect(api.properties['exported']).toBe('true');
    expect(entry.properties['exported']).toBe('true');
    expect(apiName.properties['exported']).toBe('true');
    expect(parse.properties['exported']).toBe('true');
    expect(isOn.properties['exported']).toBe('true');
    expect(nodesNamed(graph, 'secret', 'Method')[0]?.properties['exported']).toBe('false');
    expect(base.properties['exported']).toBe('false');
    expect(current.properties['exported']).toBe('false');

    // **Same package, no import line**: the base class, the helper class and the inherited static method all resolve
    // through the package-scope fallback.
    expect(hasEdge(graph, 'EXTENDS', api, base)).toBe(true);
    expect(hasEdge(graph, 'CALLS', entry, compute)).toBe(true);
    expect(hasEdge(graph, 'ACCESSES', entry, helper)).toBe(true);
    expect(hasEdge(graph, 'CALLS', entry, shared)).toBe(true);
    expect(hasEdge(graph, 'CALLS', read, current)).toBe(true);

    // **An enum holds the two methods the language writes for it**, and its own method's call resolves to one.
    expect(values.label).toBe('Method');
    expect(valueOf.label).toBe('Method');
    expect(hasEdge(graph, 'HAS_METHOD', mode, values)).toBe(true);
    expect(hasEdge(graph, 'HAS_METHOD', mode, valueOf)).toBe(true);
    expect(hasEdge(graph, 'CALLS', parse, valueOf)).toBe(true);

    // **A same-line annotation belongs to the method on its line**, not to the declaration below it.
    expect(apiName.properties['decoratorNames']).toBe('Override');
    expect(entry.properties['decoratorNames']).toBeUndefined();

    const report = computeReachability(graph);
    const deadNames = report.dead.map((symbol) => symbol.name).sort();
    expect(deadNames).toEqual(['Orphan', 'never']);
    expect(report.dead.find((symbol) => symbol.name === 'never')?.because).toContain(
      'not a public member of `Orphan`',
    );

    const publishedNames = report.published.map((symbol) => symbol.name);
    for (const name of ['Api', 'entry', 'read', 'current', 'parse', 'isOn', 'values', 'valueOf']) {
      expect(publishedNames).toContain(name);
    }
    expect(publishedNames).not.toContain('Orphan');
    expect(publishedNames).not.toContain('never');

    const entryRoots = report.roots.filter((root) => root.nodeId === entry.id);
    expect(entryRoots.map((root) => root.kind)).toEqual(['published']);
    const nameRoots = report.roots.filter((root) => root.nodeId === apiName.id);
    expect(nameRoots.some((root) => root.kind === 'entry' && /@Override/.test(root.because))).toBe(
      true,
    );
  });
});
