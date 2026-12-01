// @code-analyzer/analyzer — user story: an `as`-asserted value resolves its cross-file methods.
//
// Story (from `redis/ioredis@5.4.2`, `Pipeline.fillResult`): a developer writes
// `const cluster = this.redis as Cluster` and then calls `cluster.handleError(...)`. The engine must file a
// `CALLS` edge from `fillResult` to the `Cluster.handleError` declared in another file, with the `receiverType`
// arm, and it must not guess an edge when no `as` assertion was written. This drives the real
// `ScopeResolutionPhase` over a hand-built graph, the same instrument R-192/R-193/R-194 use.
//
// The provider test (`typescript-as-cast-local-type.test.ts`) proves the `as` fact is emitted; this E2E proves the
// resolver consumes it to produce the user-visible call edge.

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

const PROJ = 'as-cast-proj';
const ROOT = '/proj';
const PIPELINE = '/proj/Pipeline.ts';
const CLUSTER = '/proj/cluster/index.ts';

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

function reference(
  targetName: string,
  sourceLine: number,
  sourceFile: string,
  receiver: string,
): ReferenceSite {
  return { sourceFile, sourceLine, sourceColumn: 0, targetName, referenceKind: 'call', receiver };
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

function checkout(asCast: boolean): {
  graph: KnowledgeGraph;
  files: ParsedFile[];
  fillResultId: number;
  handleErrorId: number;
} {
  const fillResultId = 2;
  const handleErrorId = 10;
  const graph = graphOf(
    [
      node(1, 'Class', 'Pipeline', PIPELINE, 1, 40),
      node(fillResultId, 'Method', 'fillResult', PIPELINE, 10, 16),
      node(3, 'Class', 'Cluster', CLUSTER, 1, 60),
      node(handleErrorId, 'Method', 'handleError', CLUSTER, 20, 26),
    ],
    [PIPELINE, CLUSTER],
  );
  const pipelineSymbols = [
    symbol('Class', 'Pipeline', 1, 40, PIPELINE),
    symbol(
      'Method',
      'fillResult',
      10,
      16,
      PIPELINE,
      asCast ? { localTypes: '{"cluster":"Cluster"}' } : {},
      'Pipeline',
    ),
  ];
  const files = [
    parsedFile(PIPELINE, pipelineSymbols, [reference('handleError', 12, PIPELINE, 'cluster')]),
    parsedFile(
      CLUSTER,
      [
        symbol('Class', 'Cluster', 1, 60, CLUSTER),
        symbol('Method', 'handleError', 20, 26, CLUSTER, {}, 'Cluster'),
      ],
      [],
    ),
  ];
  return { graph, files, fillResultId, handleErrorId };
}

describe('ScopeResolution — an as-asserted value reaches its cross-file methods', () => {
  it('files a receiverType edge to Cluster.handleError for `const cluster = this.redis as Cluster`', async () => {
    const { graph, files, fillResultId, handleErrorId } = checkout(true);
    await new ScopeResolutionPhase().execute(ctxOf(graph, files));

    expect(callEdges(graph)).toEqual([
      { sourceId: fillResultId, targetId: handleErrorId, resolution: 'receiverType' },
    ]);
  });

  it('claims nothing without the as assertion — the receiver name alone declares no type', async () => {
    const { graph, files } = checkout(false);
    await new ScopeResolutionPhase().execute(ctxOf(graph, files));

    expect(callEdges(graph)).toEqual([]);
  });
});
