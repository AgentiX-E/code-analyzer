// @code-analyzer/analyzer — a bare `super(...)` is a call to the base class constructor.
//
// **The call graph had a hole at the top of every derived class.** A TypeScript `super(...)` is captured as a bare
// call whose target name is the keyword `super`; no declaration is named `super`, so the call resolved to nothing.
// The independent TS-checker oracle (`scripts/callgraph-oracle-ts.mjs`) attributes the call to the constructor of the
// nearest base that *declares* one, and scores it as `constructor -> BaseClass`. On `redis/ioredis@5.4.2` exactly two
// sites are decidable this way (`SentinelConnector` and `StandaloneConnector`, both extending `AbstractConnector`,
// which declares a constructor). Seven other `super(...)` calls in that checkout extend a base with no constructor or
// an external one and are scored `silent` — claiming those would be wrong edges.
//
// These cases drive the real `ScopeResolutionPhase` over a hand-built graph, the same instrument R-192 used.

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { describe, it, expect } from 'vitest';

import { ScopeResolutionPhase } from '../pipeline/phases/scope-resolution.js';

import type {
  CodeAnalyzerConfig,
  GraphNode,
  KnowledgeGraph,
  NodeLabel,
  ParsedFile,
  PipelineContext,
  ReferenceSite,
  SymbolDefinition,
} from '@code-analyzer/shared';

const PROJ = 'test-proj';
const ROOT = '/proj';
const SUB = '/proj/Sub.ts';
const BASE = '/proj/Base.ts';

function makeConfig(): CodeAnalyzerConfig {
  return {
    projectId: PROJ,
    rootPath: ROOT,
    excludePatterns: [],
    includePatterns: [],
    maxFileSize: 0,
    maxFiles: 0,
    parseWorkers: 1,
    ignorePaths: [],
  };
}

function node(
  id: number,
  label: NodeLabel,
  name: string,
  filePath: string,
  startLine: number,
  endLine: number,
): GraphNode {
  return {
    id,
    projectId: PROJ,
    label,
    name,
    qualifiedName: `project:${PROJ}:${filePath}:${name}`,
    filePath,
    startLine,
    endLine,
    language: 'typescript',
    properties: { filePath },
    signature: null,
    docstring: null,
    complexity: null,
    isExported: true,
    fingerprint: null,
    createdAt: '',
    updatedAt: '',
  };
}

function symbol(
  kind: NodeLabel,
  name: string,
  startLine: number,
  endLine: number,
  file: string,
  properties: Record<string, unknown> = {},
  containerName?: string,
): SymbolDefinition {
  return {
    name,
    kind,
    qualifiedName: `${file}:${name}`,
    startLine,
    endLine,
    isExported: true,
    ...(containerName === undefined ? {} : { containerName }),
    properties,
  };
}

function reference(targetName: string, sourceLine: number, sourceFile: string): ReferenceSite {
  return {
    sourceFile,
    sourceLine,
    sourceColumn: 0,
    targetName,
    referenceKind: 'call',
  };
}

function parsedFile(
  filePath: string,
  symbols: SymbolDefinition[],
  references: ReferenceSite[],
): ParsedFile {
  return {
    filePath,
    language: 'typescript',
    symbols,
    references,
    scopeTree: {
      name: 'file',
      kind: 'Class',
      startLine: 1,
      endLine: 200,
      children: [],
      symbols: [],
    },
    ast: null,
  };
}

function ctxOf(graph: KnowledgeGraph, files: ParsedFile[]): PipelineContext {
  const ctx = {
    projectId: PROJ,
    rootPath: ROOT,
    config: makeConfig(),
    signal: new AbortController().signal,
    metadata: {},
    graph,
    phaseData: new Map<string, unknown>(),
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  } as unknown as PipelineContext;
  ctx.phaseData.set('parse', { parsedFiles: files });
  return ctx;
}

function graphOf(nodes: GraphNode[], files: string[]): KnowledgeGraph {
  const store = new InMemoryGraphStore();
  void store;
  const graph: KnowledgeGraph = {
    projectId: PROJ,
    nodes: new Map<number, GraphNode>(nodes.map((n) => [n.id, n])),
    edges: new Map(),
    fileIndex: new Map<string, number>(),
    qnameIndex: new Map<string, number>(),
  };
  files.forEach((file, index) => {
    graph.fileIndex.set(file, 1000 + index);
    graph.nodes.set(1000 + index, node(1000 + index, 'File', file, file, 1, 200));
  });
  for (const entry of nodes) graph.qnameIndex.set(entry.qualifiedName, entry.id);
  return graph;
}

function callEdges(
  graph: KnowledgeGraph,
): { sourceId: number; targetId: number; resolution: string }[] {
  return [...graph.edges.values()]
    .filter((edge) => edge.type === 'CALLS')
    .map((edge) => ({
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      resolution: (() => {
        const arm: unknown = edge.properties?.['resolution'];
        return typeof arm === 'string' ? arm : '';
      })(),
    }));
}

/** Build a two-file checkout: `class Sub extends Base { constructor(){ super(); } }`. */
function derivedCheckout(baseDeclaresConstructor: boolean): {
  graph: KnowledgeGraph;
  files: ParsedFile[];
  baseClassId: number;
  subConstructorId: number;
} {
  // node ids: 1 Sub class, 2 Sub constructor, 3 Base class, 4 Base constructor (when present)
  const baseNodes = [node(3, 'Class', 'Base', BASE, 1, 20)];
  const baseSymbols = [symbol('Class', 'Base', 1, 20, BASE)];
  if (baseDeclaresConstructor) {
    baseNodes.push(node(4, 'Constructor', 'constructor', BASE, 4, 8));
    baseSymbols.push(symbol('Constructor', 'constructor', 4, 8, BASE, {}, 'Base'));
  }
  const graph = graphOf(
    [
      node(1, 'Class', 'Sub', SUB, 1, 20),
      node(2, 'Constructor', 'constructor', SUB, 2, 6),
      ...baseNodes,
    ],
    [SUB, BASE],
  );
  const files = [
    parsedFile(
      SUB,
      [
        symbol('Class', 'Sub', 1, 20, SUB, { baseClasses: 'Base' }),
        symbol('Constructor', 'constructor', 2, 6, SUB, {}, 'Sub'),
      ],
      // `super()` is captured as a bare call named after the keyword, on the constructor's line.
      [reference('super', 4, SUB)],
    ),
    parsedFile(BASE, baseSymbols, []),
  ];
  return { graph, files, baseClassId: 3, subConstructorId: 2 };
}

describe('ScopeResolution — a bare super() reaches the base constructor', () => {
  it('calls the base class constructor when the base declares one', async () => {
    // **redis/ioredis@5.4.2: `SentinelConnector extends AbstractConnector` and `StandaloneConnector extends
    // AbstractConnector`, both writing `super(options.disconnectTimeout)` at the top of their constructor.** The
    // checker attributes the call to `AbstractConnector`'s constructor (declared at lib/connectors/AbstractConnector.ts:14),
    // and the oracle scores `constructor -> AbstractConnector` as a decidable internal pair. Before the fix the bare
    // `super` name matched no declaration, so both edges were misses.
    const { graph, files, baseClassId, subConstructorId } = derivedCheckout(true);
    await new ScopeResolutionPhase().execute(
      ctxOf(graph, files) as Parameters<ScopeResolutionPhase['execute']>[0],
    );

    // The edge reaches the **class** node, as a construction does — the checker names a constructor after its class.
    expect(callEdges(graph)).toEqual([
      { sourceId: subConstructorId, targetId: baseClassId, resolution: 'super' },
    ]);
  });

  it('walks past an intermediate base with no constructor to the ancestor that declares one', async () => {
    // `class B extends A {}` declares no constructor, and `class C extends B { constructor(){ super(); } }` still runs
    // A's constructor — the checker follows the chain, and a three-file fixture confirmed the oracle scores
    // `C|constructor -> A`. The breadth-first walk must skip B rather than stop at the direct base.
    const mid = '/proj/Mid.ts';
    const graph = graphOf(
      [
        node(1, 'Class', 'Sub', SUB, 1, 20),
        node(2, 'Constructor', 'constructor', SUB, 2, 6),
        node(3, 'Class', 'Mid', mid, 1, 10),
        node(4, 'Class', 'Base', BASE, 1, 20),
        node(5, 'Constructor', 'constructor', BASE, 4, 8),
      ],
      [SUB, mid, BASE],
    );
    const files = [
      parsedFile(
        SUB,
        [
          symbol('Class', 'Sub', 1, 20, SUB, { baseClasses: 'Mid' }),
          symbol('Constructor', 'constructor', 2, 6, SUB, {}, 'Sub'),
        ],
        [reference('super', 4, SUB)],
      ),
      parsedFile(mid, [symbol('Class', 'Mid', 1, 10, mid, { baseClasses: 'Base' })], []),
      parsedFile(
        BASE,
        [
          symbol('Class', 'Base', 1, 20, BASE),
          symbol('Constructor', 'constructor', 4, 8, BASE, {}, 'Base'),
        ],
        [],
      ),
    ];
    await new ScopeResolutionPhase().execute(
      ctxOf(graph, files) as Parameters<ScopeResolutionPhase['execute']>[0],
    );

    expect(callEdges(graph)).toEqual([{ sourceId: 2, targetId: 4, resolution: 'super' }]);
  });

  it('claims nothing when the base declares no constructor', async () => {
    // The other seven `super(...)` sites in ioredis extend a base with no explicit constructor (`Commander`) or an
    // external one (`Readable`, `EventEmitter`, `RedisError`, `AbortError`). The checker scores those `silent`, so a
    // rule that resolved `super` to the base class unconditionally would add seven wrong edges. When no base in the
    // chain declares a constructor, the call stays unresolved.
    const { graph, files } = derivedCheckout(false);
    await new ScopeResolutionPhase().execute(
      ctxOf(graph, files) as Parameters<ScopeResolutionPhase['execute']>[0],
    );

    expect(callEdges(graph)).toEqual([]);
  });
});
