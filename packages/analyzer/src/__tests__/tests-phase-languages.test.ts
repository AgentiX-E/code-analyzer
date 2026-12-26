// @code-analyzer/analyzer — Tests phase over the languages this repository supports
//
// **The story:** "I keep a TypeScript service and a Python service side by side. A test file that imports a module
// covers the symbols declared in that module, whichever language it is written in, and my agent asks `tests_for`
// before refactoring." The edges the phase writes are what that tool reads, so the assertions are on edges and on
// the symbols they name - not on a count, because a count would pass while every edge pointed at a File node.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { EDGE_IMPORTS, EDGE_TESTS } from '@code-analyzer/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { GraphBuilder } from '../graph/graph-builder.js';
import { CrossFilePhase } from '../pipeline/phases/cross-file.js';
import { ParsePhase } from '../pipeline/phases/parse.js';
import { ScanPhase } from '../pipeline/phases/scan.js';
import { ScopeResolutionPhase } from '../pipeline/phases/scope-resolution.js';
import { TestsPhase } from '../pipeline/phases/tests.js';

import type { GraphNode, PipelineContext } from '@code-analyzer/shared';

let roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'tests-phase-languages-'));
  mkdirSync(root, { recursive: true });
  roots.push(root);
  return root;
}

function write(root: string, relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

afterEach(() => {
  for (const root of roots) if (existsSync(root)) rmSync(root, { recursive: true, force: true });
  roots = [];
});

function contextFor(projectId: string, rootPath: string): PipelineContext {
  const store = new InMemoryGraphStore();
  const builder = new GraphBuilder(store);
  const ctx: PipelineContext = {
    projectId,
    rootPath,
    phaseData: new Map(),
    config: {
      projectId,
      rootPath,
      excludePatterns: [],
      includePatterns: ['**/*'],
      maxFileSize: 10 * 1024 * 1024,
      maxFiles: 10000,
      parseWorkers: 2,
      ignorePaths: [],
    },
  };
  ctx.graph = builder.build(ctx);
  return ctx;
}

async function runThroughTests(root: string): Promise<PipelineContext> {
  const ctx = contextFor('fixture', root);
  const scan = new ScanPhase();
  const parse = new ParsePhase();
  const scope = new ScopeResolutionPhase();
  const crossFile = new CrossFilePhase();
  const tests = new TestsPhase();
  await scan.execute(ctx);
  await parse.execute(ctx);
  await scope.execute(ctx);
  await crossFile.execute(ctx);
  const result = await tests.execute(ctx);
  expect(result.status).toBe('success');
  return ctx;
}

/** The `source label:name -> target label:name` strings of every TESTS edge in the graph. */
function testsEdges(ctx: PipelineContext): string[] {
  const nodes = new Map<number, GraphNode>(ctx.graph!.nodes);
  const describeNode = (id: number): string => {
    const node = nodes.get(id);
    return `${node?.label ?? '?'}:${node?.name ?? '?'}`;
  };
  return [...ctx.graph!.edges.values()]
    .filter((edge) => edge.type === EDGE_TESTS)
    .map((edge) => `${describeNode(edge.sourceId)} -> ${describeNode(edge.targetId)}`);
}

describe('TestsPhase across languages', () => {
  it('links a TypeScript test file to every symbol of the module it imports', async () => {
    const root = makeRoot();
    write(root, 'src/ledger.ts', 'export function total(a: number): number {\n  return a;\n}\n');
    write(
      root,
      'src/ledger.test.ts',
      "import { total } from './ledger';\n\ntest('total', () => {\n  expect(total(1)).toBe(1);\n});\n",
    );

    const ctx = await runThroughTests(root);
    const edges = testsEdges(ctx);

    expect(edges.some((edge) => edge.includes('-> Function:total'))).toBe(true);
    expect(edges.some((edge) => edge.includes('-> File:ledger.ts'))).toBe(true);
    expect(edges.every((edge) => edge.startsWith('File:ledger.test.ts ->'))).toBe(true);
  });

  it('links a Python test that imports a module to the functions that module declares', async () => {
    const root = makeRoot();
    write(root, 'src/ledger.py', 'def total(a):\n    return a\n\n\ndef helper(a):\n    return a\n');
    write(root, 'tests/__init__.py', '');
    write(
      root,
      'tests/test_ledger.py',
      'from ledger import total\n\n\ndef test_total():\n    assert total(1) == 1\n',
    );

    const ctx = await runThroughTests(root);
    const edges = testsEdges(ctx);

    expect(edges.some((edge) => edge.includes('-> Function:total'))).toBe(true);
    expect(edges.some((edge) => edge.includes('-> Function:helper'))).toBe(true);
    expect(edges.every((edge) => edge.startsWith('File:test_ledger.py ->'))).toBe(true);
  });

  it('matches a Python test by the test_ name convention when it imports nothing', async () => {
    const root = makeRoot();
    write(root, 'src/calculator.py', 'def add(a, b):\n    return a + b\n');
    write(root, 'tests/test_calculator.py', 'def test_add():\n    assert 1 + 1 == 2\n');

    const ctx = await runThroughTests(root);
    const edges = testsEdges(ctx);

    expect(edges.some((edge) => edge.includes('-> Function:add'))).toBe(true);
  });

  it('matches a Java test by the Test suffix convention and a Go test by the _test suffix', async () => {
    const root = makeRoot();
    write(
      root,
      'src/main/java/Calculator.java',
      'public class Calculator {\n  int add(int a, int b) {\n    return a + b;\n  }\n}\n',
    );
    write(root, 'src/test/java/CalculatorTest.java', 'public class CalculatorTest {\n}\n');
    write(root, 'pkg/math.go', 'package pkg\n\nfunc Add(a int, b int) int {\n  return a + b\n}\n');
    write(root, 'pkg/math_test.go', 'package pkg\n\nfunc TestAdd(t *testing.T) {\n}\n');

    const ctx = await runThroughTests(root);
    const edges = testsEdges(ctx);

    expect(edges.some((edge) => edge.startsWith('File:CalculatorTest.java ->'))).toBe(true);
    expect(edges.some((edge) => edge.startsWith('File:math_test.go ->'))).toBe(true);
  });

  it('anchors a file without a File node on its first node, and links its imports', async () => {
    const root = makeRoot();
    const ctx = contextFor('fixture', root);
    const builder = new GraphBuilder(new InMemoryGraphStore());
    const testNode = builder.addNode(
      ctx.graph!,
      'Function',
      'test_total',
      { name: 'test_total', filePath: join(root, 'tests', 'test_ledger.py') },
      'test_total',
    );
    const sourceNode = builder.addNode(
      ctx.graph!,
      'Function',
      'total',
      { name: 'total', filePath: join(root, 'src', 'ledger.py') },
      'total',
    );
    builder.addEdge(ctx.graph!, testNode.id, sourceNode.id, EDGE_IMPORTS, ctx.projectId);
    // A self-import names the test file itself and must not become a TESTS edge.
    builder.addEdge(ctx.graph!, testNode.id, testNode.id, EDGE_IMPORTS, ctx.projectId);

    const result = await new TestsPhase().execute(ctx);
    expect(result.status).toBe('success');
    const edges = testsEdges(ctx);
    expect(edges).toContain('Function:test_total -> Function:total');
    expect(edges.some((edge) => edge.endsWith('Function:test_total'))).toBe(false);
  });

  it('does not duplicate a TESTS edge a graph already holds', async () => {
    const root = makeRoot();
    const ctx = contextFor('fixture', root);
    const builder = new GraphBuilder(new InMemoryGraphStore());
    const testNode = builder.addNode(
      ctx.graph!,
      'Function',
      'test_total',
      { name: 'test_total', filePath: join(root, 'tests', 'test_ledger.py') },
      'test_total',
    );
    const sourceNode = builder.addNode(
      ctx.graph!,
      'Function',
      'total',
      { name: 'total', filePath: join(root, 'src', 'ledger.py') },
      'total',
    );
    builder.addEdge(ctx.graph!, testNode.id, sourceNode.id, EDGE_IMPORTS, ctx.projectId);
    builder.addEdge(ctx.graph!, testNode.id, sourceNode.id, EDGE_TESTS, ctx.projectId);

    const result = await new TestsPhase().execute(ctx);
    expect(result.output).toEqual({ testsFound: 0 });
    expect([...ctx.graph!.edges.values()].filter((edge) => edge.type === EDGE_TESTS)).toHaveLength(
      1,
    );
  });

  it('keeps the substring convention in both directions', async () => {
    const run = async (
      testPath: string,
      sourcePath: string,
    ): Promise<{ edges: string[]; files: string[] }> => {
      const root = makeRoot();
      write(root, testPath, '// a test with no imports\n');
      write(root, sourcePath, 'export const value = 1;\n');
      const ctx = await runThroughTests(root);
      return {
        edges: testsEdges(ctx),
        files: [...ctx.graph!.nodes.values()]
          .filter((node) => node.label === 'File')
          .map((node) => `File:${node.name}`),
      };
    };

    const sourceContainsTest = await run('src/util.test.ts', 'src/myutil.ts');
    expect(sourceContainsTest.files).toContain('File:myutil.ts');
    expect(sourceContainsTest.edges).toContain('File:util.test.ts -> File:myutil.ts');

    const testContainsSource = await run('src/myutil.test.ts', 'src/util.ts');
    expect(testContainsSource.files).toContain('File:util.ts');
    expect(testContainsSource.edges).toContain('File:myutil.test.ts -> File:util.ts');
  });

  it('does not write a TESTS edge from a test file to another test file', async () => {
    const root = makeRoot();
    write(root, 'src/ledger.ts', 'export function total(a: number): number {\n  return a;\n}\n');
    write(root, 'src/ledger.test.ts', "import { total } from './ledger';\n");
    write(root, 'src/helper.test.ts', "import { total } from './ledger';\n");

    const ctx = await runThroughTests(root);
    const edges = testsEdges(ctx);

    expect(edges.some((edge) => edge.includes('ledger.test.ts ->'))).toBe(true);
    expect(
      edges.some((edge) => edge.startsWith('File:ledger.test.ts -> File:helper.test.ts')),
    ).toBe(false);
  });
});
