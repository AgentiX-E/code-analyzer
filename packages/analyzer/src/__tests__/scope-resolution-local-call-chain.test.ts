// @code-analyzer/analyzer — a local bound to `this.method()` carries that method's return type.
//
// **The call graph lost a scored family of edges at the boundary between a local and a field.** In
// `redis/ioredis@5.4.2`, `DataHandler.returnReply` writes `const item = this.shiftCommand(reply)` and then
// `item.command.resolve(reply)`. The independent TS-checker oracle scores `item` as `CommandItem`
// (`shiftCommand(): CommandItem | null`), `CommandItem.command` as `Respondable`, and the call as
// `Respondable.resolve`. Three sibling calls already resolve — `fillSubCommand`/`fillUnsubCommand` take a
// parameter typed `Respondable` and reach `types.ts|resolve` — so the callee is provably unambiguous. The two
// `item.command` calls were the only misses: the TypeScript provider recorded no local type for a name bound to
// `this.method()`, so the receiver walk stopped at `item` before it could take the `command` hop.
//
// The fix teaches the provider to record `const item = this.shiftCommand()` as the same `@calls:` binding it
// already writes for `const stringType = ZodString.create`, and the resolver reads the declared return type of
// that method. Only a method declared in the file with an explicit return type is recorded — a bare call, an
// external method and an untyped one are refused rather than guessed.
//
// These cases drive the real `ScopeResolutionPhase` over a hand-built graph, the same instrument R-192/R-193 used.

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
const HANDLER = '/proj/DataHandler.ts';
const TYPES = '/proj/types.ts';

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
  receiver?: string,
): ReferenceSite {
  return {
    sourceFile,
    sourceLine,
    sourceColumn: 0,
    targetName,
    referenceKind: 'call',
    ...(receiver === undefined ? {} : { receiver }),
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

/**
 * `class DataHandler { shiftCommand(): CommandItem; returnReply(){ const item = this.shiftCommand(); item.command.resolve(); } }`
 * with `CommandItem.command: Respondable` and `Respondable.resolve()` declared in a second file.
 */
function chainCheckout(shiftReturnsType: boolean): {
  graph: KnowledgeGraph;
  files: ParsedFile[];
  resolveId: number;
  returnReplyId: number;
} {
  const resolveId = 10;
  const returnReplyId = 2;
  const graph = graphOf(
    [
      node(1, 'Class', 'DataHandler', HANDLER, 1, 40),
      node(2, 'Method', 'returnReply', HANDLER, 10, 14),
      node(3, 'Method', 'shiftCommand', HANDLER, 20, 24),
      node(4, 'Interface', 'CommandItem', TYPES, 1, 6),
      node(5, 'Interface', 'Respondable', TYPES, 8, 14),
      node(resolveId, 'Method', 'resolve', TYPES, 10, 12),
    ],
    [HANDLER, TYPES],
  );
  const handlerSymbols = [
    symbol('Class', 'DataHandler', 1, 40, HANDLER),
    symbol('Method', 'returnReply', 10, 14, HANDLER, {}, 'DataHandler'),
    symbol(
      'Method',
      'shiftCommand',
      20,
      24,
      HANDLER,
      shiftReturnsType ? { returnType: ': CommandItem' } : {},
      'DataHandler',
    ),
  ];
  // `const item = this.shiftCommand()` is recorded by the provider as a local typed by the method's return.
  if (shiftReturnsType) {
    handlerSymbols[1] = symbol(
      'Method',
      'returnReply',
      10,
      14,
      HANDLER,
      {
        localTypes: '{"item":"@calls:DataHandler.shiftCommand"}',
      },
      'DataHandler',
    );
  }
  const files = [
    parsedFile(HANDLER, handlerSymbols, [
      // receiver chain `item.command` → `resolve`; `this.shiftCommand` binding is a local, not a call edge here.
      reference('resolve', 12, HANDLER, 'item.command'),
    ]),
    parsedFile(
      TYPES,
      [
        symbol('Interface', 'CommandItem', 1, 6, TYPES, {
          fieldTypes: '{"command":"Respondable"}',
        }),
        symbol('Interface', 'Respondable', 8, 14, TYPES),
        symbol('Method', 'resolve', 10, 12, TYPES, {}, 'Respondable'),
      ],
      [],
    ),
  ];
  return { graph, files, resolveId, returnReplyId };
}

describe('ScopeResolution — a local bound to this.method() carries the method return type', () => {
  it('resolves item.command.resolve through a this.method()-typed local', async () => {
    // The real ioredis shape: `item` is `CommandItem` because `shiftCommand` declares it returns `CommandItem`;
    // `CommandItem.command` is `Respondable`; so `item.command.resolve()` reaches the unambiguous `resolve` method
    // already claimed by three parameter-typed siblings. The receiver walk must take both hops.
    const { graph, files, resolveId, returnReplyId } = chainCheckout(true);
    await new ScopeResolutionPhase().execute(ctxOf(graph, files));

    expect(callEdges(graph)).toEqual([
      { sourceId: returnReplyId, targetId: resolveId, resolution: 'receiverType' },
    ]);
  });

  it('claims nothing when the method declares no return type', async () => {
    // Precision guard: a `const item = this.shiftCommand()` whose method has no declared return type gives the
    // resolver nothing to walk. It must not guess a class from the call name or from a field elsewhere in the file.
    const { graph, files } = chainCheckout(false);
    await new ScopeResolutionPhase().execute(ctxOf(graph, files));

    expect(callEdges(graph)).toEqual([]);
  });
});
