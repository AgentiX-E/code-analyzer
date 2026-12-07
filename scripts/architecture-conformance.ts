// @code-analyzer — the architecture model is checked against a committed expectation, not against a memory
//
// **The lesson borrowed from TokenWise's conformance corpus** (source-audited in R-223): a projection whose only test is
// a unit assertion about a fixture in the same file can change shape without anyone noticing, because the fixture
// changes with it. A *versioned* expectation committed beside a *corpus* makes the change visible: the same input must
// produce the same model, and a run that produces a different one fails and prints the first field that moved.
//
// **Why the corpus is JSON with a small node shape.** `GraphNode` carries eighteen fields and the projector reads five of
// them; writing eighteen per node would make the corpus unreadable and would pin fields the projection does not use.
// `materialise` fills the rest with fixed values - a fixture builder, not a second implementation of the projection,
// which stays in `packages/mcp/src/tools/architecture-view.ts` and is imported here rather than copied.
//
// **Usage**
//
//     pnpm arch:conformance            # check the committed expectation
//     pnpm arch:conformance -- --write # regenerate it, deliberately, and review the diff

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { GraphEdge, GraphNode, NodeLabel, RelationshipType } from '@code-analyzer/shared';

import {
  projectArchitecture,
  validateArchitectureModel,
  type ArchitectureIssue,
  type ArchitectureModel,
} from '../packages/mcp/src/tools/architecture-view.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = resolve(HERE, '../conformance/architecture/corpus.json');
const EXPECTED = resolve(HERE, '../conformance/architecture/expected.v1.json');

/** The five fields the projector reads, plus the id the edges refer to. */
interface CorpusNode {
  readonly id: number;
  readonly label: string;
  readonly name: string;
  readonly qualifiedName: string;
  readonly filePath: string | null;
  readonly startLine?: number | null;
}

interface CorpusEdge {
  readonly id: number;
  readonly sourceId: number;
  readonly targetId: number;
  readonly type: string;
  readonly line?: number | null;
}

export interface ArchitectureCorpus {
  readonly version: number;
  readonly rootPath: string;
  readonly packageDepth?: number;
  readonly nodes: readonly CorpusNode[];
  readonly edges: readonly CorpusEdge[];
}

export interface ArchitectureExpectation {
  readonly version: number;
  readonly corpus: number;
  readonly model: ArchitectureModel;
  readonly issues: readonly ArchitectureIssue[];
}

const STAMP = '2026-01-01T00:00:00.000Z';

/** A corpus node as the projector sees it. The fields the projection does not read are fixed rather than varied. */
function materialiseNode(node: CorpusNode): GraphNode {
  return {
    id: node.id,
    projectId: 'conformance',
    label: node.label as NodeLabel,
    name: node.name,
    qualifiedName: node.qualifiedName,
    filePath: node.filePath,
    startLine: node.startLine ?? null,
    endLine: null,
    language: 'typescript',
    properties: {},
    signature: null,
    docstring: null,
    complexity: null,
    isExported: true,
    fingerprint: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
}

function materialiseEdge(edge: CorpusEdge): GraphEdge {
  return {
    id: edge.id,
    projectId: 'conformance',
    sourceId: edge.sourceId,
    targetId: edge.targetId,
    type: edge.type as RelationshipType,
    properties: typeof edge.line === 'number' ? { lineNumber: edge.line } : {},
    weight: 1,
    createdAt: STAMP,
  };
}

export function materialise(corpus: ArchitectureCorpus): {
  nodes: GraphNode[];
  edges: GraphEdge[];
} {
  return {
    nodes: corpus.nodes.map(materialiseNode),
    edges: corpus.edges.map(materialiseEdge),
  };
}

/** The model and the validator's verdict for a corpus, which is the whole expectation. */
export function expectFor(corpus: ArchitectureCorpus): ArchitectureExpectation {
  const { nodes, edges } = materialise(corpus);
  const model = projectArchitecture(nodes, edges, {
    rootPath: corpus.rootPath,
    packageDepth: corpus.packageDepth,
  });
  return {
    version: corpus.version,
    corpus: corpus.nodes.length,
    model,
    issues: validateArchitectureModel(model),
  };
}

/**
 * **Where two expectations differ, as paths, because "not equal" is not a report.**
 *
 * The first field that moved is the only one a reviewer needs: a model that changed in `elements[3].parent` is a
 * containment bug, and a model that changed in `relationships[0].kind` is an edge-labelling one, and the difference
 * between those two sentences is a diff a person can act on.
 */
export function differences(
  expected: unknown,
  actual: unknown,
  path = '$',
  found: string[] = [],
): string[] {
  if (found.length >= 8) return found;
  if (expected === actual) return found;
  if (
    expected === null ||
    actual === null ||
    typeof expected !== 'object' ||
    typeof actual !== 'object'
  ) {
    found.push(`${path}: ${JSON.stringify(expected)} → ${JSON.stringify(actual)}`);
    return found;
  }
  if (Array.isArray(expected) !== Array.isArray(actual)) {
    found.push(`${path}: array-ness changed`);
    return found;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) {
      found.push(`${path}.length: ${expected.length} → ${actual.length}`);
    }
    const shared = Math.min(expected.length, actual.length);
    for (let at = 0; at < shared; at += 1)
      differences(expected[at], actual[at], `${path}[${at}]`, found);
    return found;
  }
  const left = expected as Record<string, unknown>;
  const right = actual as Record<string, unknown>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (!(key in left)) {
      found.push(`${path}.${key}: absent → ${JSON.stringify(right[key])}`);
      continue;
    }
    if (!(key in right)) {
      found.push(`${path}.${key}: ${JSON.stringify(left[key])} → absent`);
      continue;
    }
    differences(left[key], right[key], `${path}.${key}`, found);
    if (found.length >= 8) return found;
  }
  return found;
}

/** The check as a function, so a test asserts the verdict rather than the exit code of a subprocess. */
export function checkConformance(
  corpus: ArchitectureCorpus,
  expected: ArchitectureExpectation,
): string[] {
  return differences(expected, expectFor(corpus));
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function main(): void {
  const corpus = readJson<ArchitectureCorpus>(CORPUS);
  const actual = expectFor(corpus);

  if (process.argv.includes('--write')) {
    writeFileSync(EXPECTED, `${JSON.stringify(actual, null, 2)}\n`);
    console.log(`ARCH-CONFORMANCE wrote ${EXPECTED}`);
    return;
  }

  const expected = readJson<ArchitectureExpectation>(EXPECTED);
  const problems = checkConformance(corpus, expected);
  if (problems.length > 0) {
    console.error('ARCH-CONFORMANCE drifted:');
    for (const problem of problems) console.error(`  ${problem}`);
    console.error(
      'ARCH-CONFORMANCE a drift is a change to the projector, the validator or the corpus. If the change is intended, ' +
        'run `pnpm arch:conformance -- --write`, review the diff and bump the expectation version.',
    );
    process.exit(1);
  }
  console.log(
    `ARCH-CONFORMANCE ok · ${String(corpus.nodes.length)} nodes · ${String(actual.model.elements.length)} elements · ` +
      `${String(actual.model.relationships.length)} relationships · ${String(actual.issues.length)} issues · v${String(expected.version)}`,
  );
}

// **Run only as a command.** A test imports this file for `checkConformance` and must not delete or rewrite a committed
// expectation because it happened to import the module.
const invokedDirectly =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) main();
