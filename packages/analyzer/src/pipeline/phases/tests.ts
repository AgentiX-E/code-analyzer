// @code-analyzer/analyzer — Pipeline Phase: Tests

import { basename, extname } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  PhaseLogger,
  createNoopPhaseLogger,
  EDGE_IMPORTS,
  EDGE_TESTS,
  isDeclarationLabel,
} from '@code-analyzer/shared';

import { GraphBuilder } from '../../graph/graph-builder.js';

import type { ExecutablePhase, PhaseExecutionResult } from '../phase-helpers.js';
import type { GraphNode, PipelinePhaseId, PipelineContext } from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// Tests helpers
// ---------------------------------------------------------------------------

const TEST_FILE_PATTERNS = [
  /\.test\.(ts|tsx|js|jsx|mjs|cjs)$/i,
  /\.spec\.(ts|tsx|js|jsx|mjs|cjs)$/i,
  /\.test\.(py)$/i,
  /_test\.(go)$/i,
  /_test\.(rs)$/i,
  /Test\.(java|kt)$/i,
  /__tests__\//,
  /tests\//,
  /test\//,
];

function isTestFile(filePath: string): boolean {
  for (const pattern of TEST_FILE_PATTERNS) {
    if (pattern.test(filePath)) return true;
  }
  return false;
}

/**
 * The source file a test file names by convention, for test files that import nothing.
 *
 * `foo.test.ts`, `test_foo.py`, `foo_test.py`, `foo_test.go`, `FooTest.java` and `foo.spec.ts` all name `foo`.
 * **The language's convention is part of the name**, and a rule that only knew the TypeScript one reported every
 * Python test in a `tests/` directory as covering nothing - the caller asks whether a symbol is covered, and
 * "nothing imports it" is not an answer.
 */
function sourceStemOf(testFilePath: string): string {
  let stem = basename(testFilePath, extname(testFilePath));
  stem = stem.replace(/\.(?:test|spec)$/i, '');
  stem = stem.replace(/^test[_-]/i, '');
  stem = stem.replace(/[_-](?:test|spec)$/i, '');
  stem = stem.replace(/(?:Tests?|Specs?)$/, '');
  return stem.toLowerCase();
}

/**
 * Every node a file holds, by path.
 *
 * **A test file covers the file it imports, not one arbitrary node of it.** The phase used to keep one node per
 * path in a `Map<path, id>`, last writer wins, so the same import became an edge to `File:utils.ts` on one graph
 * and to `Function:helper` on the next - and `tests_for`, `structure-lens` and `impact_analyzer` all read that
 * edge as "this test covers this symbol". **Every consumer resolves symbols, so the phase writes symbol edges**,
 * beside the File edge that still says which file the test imports.
 */
function targetIdsByFile(nodes: Map<number, GraphNode>): Map<string, number[]> {
  const ids = new Map<string, number[]>();
  for (const [nodeId, node] of nodes) {
    if (node.label !== 'File' && !isDeclarationLabel(node.label)) continue;
    const filePath = node.properties?.filePath;
    if (typeof filePath !== 'string' || filePath.length === 0) continue;
    const list = ids.get(filePath);
    if (list === undefined) ids.set(filePath, [nodeId]);
    else list.push(nodeId);
  }
  return ids;
}

/**
 * The node a test file speaks for: its `File` node, or the first node naming it on a graph assembled without one.
 */
function fileNodeIdByPath(
  nodes: Map<number, GraphNode>,
  targets: Map<string, number[]>,
): Map<string, number> {
  const fileNodes = new Map<string, number>();
  for (const [nodeId, node] of nodes) {
    const filePath = node.properties?.filePath;
    if (node.label === 'File' && typeof filePath === 'string' && filePath.length > 0) {
      fileNodes.set(filePath, nodeId);
    }
  }
  for (const [filePath, ids] of targets) {
    if (!fileNodes.has(filePath)) fileNodes.set(filePath, ids[0]!);
  }
  return fileNodes;
}

// ---------------------------------------------------------------------------
// Phase 14: tests — Detect test files and relationships
// ---------------------------------------------------------------------------

export class TestsPhase implements ExecutablePhase {
  readonly id: PipelinePhaseId = 'tests';
  readonly dependencies: PipelinePhaseId[] = ['scopeResolution'];
  readonly description = 'Detect test files and their code relationships';
  readonly parallelizable = true;
  private logger: PhaseLogger = createNoopPhaseLogger();

  async execute(ctx: PipelineContext): Promise<PhaseExecutionResult> {
    try {
      if (!ctx.graph) {
        return { phaseId: this.id, status: 'success', output: { testsFound: 0 } };
      }

      const builder = new GraphBuilder(null as unknown as InMemoryGraphStore);
      const graph = ctx.graph;
      const targets = targetIdsByFile(graph.nodes);
      const fileNodes = fileNodeIdByPath(graph.nodes, targets);
      let testsFound = 0;

      const written = new Set<string>();
      for (const [, edge] of graph.edges) {
        if (edge.type === EDGE_TESTS)
          written.add(`${String(edge.sourceId)}->${String(edge.targetId)}`);
      }

      const addEdge = (sourceNodeId: number, targetNodeId: number): void => {
        const key = `${String(sourceNodeId)}->${String(targetNodeId)}`;
        if (written.has(key)) return;
        builder.addEdge(graph, sourceNodeId, targetNodeId, EDGE_TESTS, ctx.projectId);
        written.add(key);
        testsFound++;
      };

      const testPaths = [...fileNodes.keys()].filter((filePath) => isTestFile(filePath));
      for (const filePath of testPaths) {
        const fileNodeId = fileNodes.get(filePath)!;

        // Find what this test file imports, from its File node: every import edge the parsers emit starts there.
        const importedFiles = new Set<string>();
        for (const [, edge] of graph.edges) {
          if (edge.sourceId !== fileNodeId || edge.type !== EDGE_IMPORTS) continue;
          const imported = graph.nodes.get(edge.targetId)?.properties?.filePath;
          if (
            typeof imported === 'string' &&
            imported.length > 0 &&
            imported !== filePath &&
            targets.has(imported)
          ) {
            importedFiles.add(imported);
          }
        }

        for (const importedFile of importedFiles) {
          for (const targetNodeId of targets.get(importedFile)!) {
            addEdge(fileNodeId, targetNodeId);
          }
        }

        // If no import-based relationships found, check by filename convention. **By stem, not by substring**:
        // `utils` tests `utils`, and neither `test_utils.py` nor `utils_test.py` used to be read as naming it.
        if (importedFiles.size === 0) {
          const testStem = sourceStemOf(filePath);
          for (const [sourcePath, sourceNodeIds] of targets) {
            if (sourcePath === filePath || isTestFile(sourcePath)) continue;
            const sourceStem = basename(sourcePath, extname(sourcePath)).toLowerCase();
            // **Either name containing the other matches**, as it always has: `util.test.ts` still reaches
            // `myutil.ts`, while `test_ledger.py` now names `ledger.py` after the prefix is stripped.
            if (
              sourceStem.length === 0 ||
              !(sourceStem.includes(testStem) || testStem.includes(sourceStem))
            ) {
              continue;
            }
            for (const targetNodeId of sourceNodeIds) addEdge(fileNodeId, targetNodeId);
            break;
          }
        }
      }

      ctx.phaseData.set('tests', { testsFound });
      return { phaseId: this.id, status: 'success', output: { testsFound } };
    } catch (err) {
      this.logger.error(
        'Phase execution failed',
        err instanceof Error ? err : new Error(String(err)),
        { phaseId: this.id, filePath: ctx?.rootPath },
      );
      const message = err instanceof Error ? err.message : String(err);
      return { phaseId: this.id, status: 'failed', error: message };
    }
  }
}
