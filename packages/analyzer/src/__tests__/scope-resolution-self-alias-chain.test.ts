// @code-analyzer/analyzer — `const self = this` is a stated alias, and a nested function keeps it.
//
// **The call graph lost a scored edge where a `self` alias crosses a nested `function`.** In
// `redis/ioredis@5.4.2`, `Cluster.resolveSrv` writes `const self = this` and a nested `function tryFirstOne`
// calls `self.dnsLookup()`. The independent TS-checker oracle scores that as an internal call to the private
// `Cluster.dnsLookup`. The provider already records the alias as a local typed `Cluster` (an explicit fact, the
// same class `this` names) — but the resolver treated `self` as an own-scope receiver word, and in a rebound
// `function` the enclosing class is (correctly) unavailable. Its own-scope branch then asked only for a parameter
// annotation and never consulted the `locals` map, so the stated alias was discarded and no edge was written.
//
// The fix reads the declared local in that one case: an own-scope word with no enclosing class and no parameter
// may still have been bound explicitly by the source. `this` cannot be a declarator name, `super` is never a local,
// and a `self` with no recorded type still answers nothing — so the rule adds a fact the source stated and guesses
// nothing. These cases drive the real `ScopeResolutionPhase` over a hand-built graph, as R-192–R-195 do.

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
const F = '/proj/cluster.ts';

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

function checkout(opts: { selfLocal?: string; receiver: string; selfInNestedFn: boolean }): {
  graph: KnowledgeGraph;
  files: ParsedFile[];
  dnsId: number;
  callerId: number;
} {
  const dnsId = 4;
  const callerId = opts.selfInNestedFn ? 3 : 2;
  const nodes: GraphNode[] = [
    node(1, 'Class', 'Cluster', F, 1, 60),
    node(2, 'Method', 'resolveSrv', F, 5, 20),
    node(3, 'Function', 'tryFirstOne', F, 8, 15),
    node(dnsId, 'Method', 'dnsLookup', F, 30, 35),
  ];
  const graph = graphOf(nodes, [F]);
  const resolveSrvProps: Record<string, unknown> =
    opts.selfLocal === undefined ? {} : { localTypes: JSON.stringify({ self: opts.selfLocal }) };
  const symbols: SymbolDefinition[] = [
    symbol('Class', 'Cluster', 1, 60, F),
    symbol('Method', 'resolveSrv', 5, 20, F, resolveSrvProps, 'Cluster'),
    symbol('Function', 'tryFirstOne', 8, 15, F, {}, 'resolveSrv'),
    symbol('Method', 'dnsLookup', 30, 35, F, {}, 'Cluster'),
  ];
  // The call sits inside tryFirstOne (line 12 lies in 8..15), a `function` that rebinds `this`.
  const files = [parsedFile(F, symbols, [reference('dnsLookup', 12, F, opts.receiver)])];
  return { graph, files, dnsId, callerId };
}

describe('ScopeResolution — a stated `self = this` alias survives a nested function', () => {
  it('resolves self.dnsLookup() through the declared local in a rebound function', async () => {
    const { graph, files, dnsId, callerId } = checkout({
      selfLocal: 'Cluster',
      receiver: 'self',
      selfInNestedFn: true,
    });
    await new ScopeResolutionPhase().execute(ctxOf(graph, files));
    expect(callEdges(graph)).toEqual([
      { sourceId: callerId, targetId: dnsId, resolution: 'receiverType' },
    ]);
  });

  it('claims nothing when the alias has no recorded type (no guess)', async () => {
    const { graph, files } = checkout({ receiver: 'self', selfInNestedFn: true });
    await new ScopeResolutionPhase().execute(ctxOf(graph, files));
    expect(callEdges(graph)).toEqual([]);
  });

  it('claims nothing for `this` in a rebound function even beside a `self` local', async () => {
    // `this` cannot be a declarator name; a `self` local must not be borrowed for it.
    const { graph, files } = checkout({
      selfLocal: 'Cluster',
      receiver: 'this',
      selfInNestedFn: true,
    });
    await new ScopeResolutionPhase().execute(ctxOf(graph, files));
    expect(callEdges(graph)).toEqual([]);
  });
});
