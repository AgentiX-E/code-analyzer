// @code-analyzer/analyzer — an anonymous class's `super.m()` names the type the `new` constructs.
//
// **The call graph lost a scored edge where Java writes `super.m()` inside an anonymous class body.** In
// `apache/commons-lang@3.14.0`, `AnnotationUtils.toString` writes `new ToStringStyle() { … super.appendDetail(...) }`.
// The independent javac oracle scores that as a call to the base `ToStringStyle.appendDetail`. The base type is a stated
// fact: it is the type named in `new ToStringStyle()`, as plain as an extends clause. The provider reads that type for
// the object-creation call, but the anonymous body is not a container the graph holds, so the `super` receiver inside it
// had no class to walk to and no edge was written. These cases drive the real `PipelineOrchestrator` over a checkout,
// as `java-receiver-paths` does.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getDefaultConfig } from '@code-analyzer/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PipelineOrchestrator } from '../pipeline/orchestrator.js';
import { createAllPhases } from '../pipeline/phases/index.js';

import type { KnowledgeGraph, PipelineContext } from '@code-analyzer/shared';

const ROOT = mkdtempSync(join(tmpdir(), 'ca-java-anon-super-'));
const SOURCE = join(ROOT, 'src', 'main', 'java', 'demo');

interface Call {
  readonly caller: string;
  readonly callee: string;
  readonly calleeFile: string;
  readonly arm: string;
}

let graph: KnowledgeGraph;

function write(name: string, body: string): void {
  mkdirSync(SOURCE, { recursive: true });
  writeFileSync(join(SOURCE, name), body, 'utf8');
}

function calls(): Call[] {
  const byId = new Map([...graph.nodes.values()].map((node) => [node.id, node]));
  return [...graph.edges.values()]
    .filter((edge) => edge.type === 'CALLS')
    .flatMap((edge) => {
      const source = byId.get(edge.sourceId);
      const target = byId.get(edge.targetId);
      if (source === undefined || target === undefined) return [];
      const arm = edge.properties?.['resolution'];
      return [
        {
          caller: String(source.name),
          callee: String(target.name),
          calleeFile: (target.filePath ?? '').split(/[\\/]/).pop() ?? '',
          arm: typeof arm === 'string' ? arm : '',
        },
      ];
    });
}

function callsFrom(caller: string, callee: string): Call | undefined {
  return calls().find((call) => call.caller === caller && call.callee === callee);
}

beforeAll(async () => {
  write(
    'ToStringStyle.java',
    `package demo;
public class ToStringStyle {
    protected void appendDetail(String x) { }
    protected String label() { return "base"; }
}
`,
  );
  write(
    'AnnotationUtils.java',
    `package demo;
public class AnnotationUtils {
    private static final ToStringStyle STYLE = new ToStringStyle() {
        @Override
        protected void appendDetail(String x) {
            super.appendDetail(x);
        }
        @Override
        protected String label() {
            return super.label() + "!";
        }
    };
    public static String render() { return STYLE.label(); }
}
`,
  );
  const ctx = {
    projectId: 'java-anon-super',
    rootPath: ROOT,
    config: getDefaultConfig(),
    signal: new AbortController().signal,
    metadata: {},
  } as unknown as PipelineContext;
  graph = (await new PipelineOrchestrator(createAllPhases()).execute(ctx)).graph;
});

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe('an anonymous class super call reaches the constructed type', () => {
  it('resolves super.appendDetail() to the base the new constructs', () => {
    expect(callsFrom('appendDetail', 'appendDetail')).toMatchObject({
      calleeFile: 'ToStringStyle.java',
    });
  });

  it('resolves super.label() to the base the new constructs', () => {
    expect(callsFrom('label', 'label')).toMatchObject({ calleeFile: 'ToStringStyle.java' });
  });
});
