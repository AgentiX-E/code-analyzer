// @code-analyzer — a Java type and its constructor are one name, and both a static rule table and an anonymous
// subclass keep the type they name alive.
//
// **The user story.** "I index a Java library whose private rule classes declare constructors and publish themselves
// through a static `INSTANCE` the public entry selects, and whose abstract base is extended only by an anonymous
// class body. The dead-code report should call none of them dead."
//
// **What the pipeline had to be taught.** A file index filed `TwoDigitMonthField` (class) and `TwoDigitMonthField`
// (constructor) as two declarations of one name and marked the name ambiguous, so every mention of the type answered
// nothing - the static `INSTANCE` access, the anonymous subclass's type reference, a field declaration. The class and
// its constructor are one name, and the constructor yields to the type the same way the local scope map already does.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getDefaultConfig } from '@code-analyzer/core';
import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { afterAll, describe, expect, it } from 'vitest';

import { computeReachability } from '../../packages/intelligence/src/impact/reachability.js';

import { fixedScratch } from './scratch-root.js';

import type { GraphNode, PipelineContext } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-java-type-constructor');
const ROOT = join(SCRATCH, 'src', 'main', 'java', 'org', 'demo');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

const PARSER_JAVA = [
  'package org.demo;',
  '',
  'public class RuleParser {',
  '    private interface Rule {',
  '        int parse(String text);',
  '    }',
  '',
  '    private static class TwoDigitMonthField implements Rule {',
  '        static final Rule INSTANCE = new TwoDigitMonthField();',
  '',
  '        private TwoDigitMonthField() { }',
  '',
  '        @Override',
  '        public int parse(String text) {',
  '            return text.length() % 100;',
  '        }',
  '    }',
  '',
  '    private abstract static class BaseRule implements Rule {',
  '        BaseRule() { }',
  '    }',
  '',
  '    public int select(String text) {',
  '        Rule field = TwoDigitMonthField.INSTANCE;',
  '        Rule base = new BaseRule() {',
  '            @Override',
  '            public int parse(String text) {',
  '                return text.length();',
  '            }',
  '        };',
  '        return field.parse(text) + base.parse(text);',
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

describe('a Java type and its constructor are one name', () => {
  it('keeps the selected rule class and the anonymously extended base alive', async () => {
    delete process.env['CODE_ANALYZER_CACHE_DIR'];
    rmSync(SCRATCH, { recursive: true, force: true });
    mkdirSync(ROOT, { recursive: true });
    writeFileSync(join(ROOT, 'RuleParser.java'), PARSER_JAVA, 'utf8');

    const ctx = {
      projectId: 'java-type-constructor-e2e',
      rootPath: SCRATCH,
      config: { ...getDefaultConfig(), rootPath: SCRATCH },
      signal: new AbortController().signal,
      metadata: {},
    } as unknown as PipelineContext;

    const { graph } = await new PipelineOrchestrator(createAllPhases()).execute(ctx);

    const field = nodesNamed(graph, 'TwoDigitMonthField', 'Class')[0]!;
    const fieldConstructor = nodesNamed(graph, 'TwoDigitMonthField', 'Constructor')[0]!;
    const base = nodesNamed(graph, 'BaseRule', 'Class')[0]!;
    const select = nodesNamed(graph, 'select', 'Method')[0]!;

    // **The class owns the name; its constructor is the body.** A mention of the type is an edge to the class, never
    // to the constructor node and never to nothing.
    expect(field.id).not.toBe(fieldConstructor.id);
    expect(hasEdge(graph, 'ACCESSES', select, field)).toBe(true);
    expect(hasEdge(graph, 'USES_TYPE', select, base)).toBe(true);

    const report = computeReachability(graph);
    const dead = report.dead.map((symbol) => symbol.name);
    expect(dead).not.toContain('TwoDigitMonthField');
    expect(dead).not.toContain('BaseRule');
    expect(dead).not.toContain('select');
    expect(dead).not.toContain('INSTANCE');
  });
});
