// @code-analyzer/analyzer — an override of a method its base declares outside the checkout.
//
// **`pallets/flask@3.0.3` writes `class Request(RequestBase)` and overrides `_load_form_data`, whose body calls
// `super()._load_form_data()`.** `RequestBase` is imported from `werkzeug.wrappers`, which the flask checkout does
// not contain, so `baseMemberOf` reaches nothing and the `super` call produced no edge at all — and the dead-code
// report called the override dead although werkzeug's own `Request` calls `self._load_form_data()` on every form
// access. The class's own declaration and the `super` call together state the override; the resolver records it so
// the reachability pass can keep the method alive through its class instead of guessing from a name.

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
const WRAPPERS = '/proj/wrappers.py';
const BASE = '/proj/base.py';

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
    language: 'python',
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

function superCall(targetName: string, sourceLine: number, sourceFile: string): ReferenceSite {
  return {
    sourceFile,
    sourceLine,
    sourceColumn: 8,
    targetName,
    referenceKind: 'call',
    receiver: 'super()',
  };
}

function parsedFile(
  filePath: string,
  symbols: SymbolDefinition[],
  references: ReferenceSite[],
): ParsedFile {
  return {
    filePath,
    language: 'python',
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

describe('an override of a method declared outside the checkout', () => {
  it('records the override when the base class is not in the graph', async () => {
    // `class Request(RequestBase): def _load_form_data(self): super()._load_form_data()` with `RequestBase`
    // imported from another package.
    const graph = graphOf(
      [
        node(1, 'Class', 'Request', WRAPPERS, 18, 136),
        node(2, 'Method', '_load_form_data', WRAPPERS, 114, 127),
      ],
      [WRAPPERS],
    );
    const files = [
      parsedFile(
        WRAPPERS,
        [
          symbol('Class', 'Request', 18, 136, WRAPPERS, { baseClasses: 'RequestBase' }),
          symbol('Method', '_load_form_data', 114, 127, WRAPPERS, {}, 'Request'),
        ],
        [superCall('_load_form_data', 115, WRAPPERS)],
      ),
    ];

    await new ScopeResolutionPhase().execute(ctxOf(graph, files));

    // The method node carries the fact the reachability pass reads: its `super` call reached a base member the
    // checkout does not declare, so the base's own code is what can dispatch to it.
    expect(graph.nodes.get(2)?.properties['externalBaseOverride']).toBe('true');
  });

  it('records nothing when the base class is in the graph and declares the member', async () => {
    const graph = graphOf(
      [
        node(1, 'Class', 'Child', WRAPPERS, 1, 30),
        node(2, 'Method', 'run', WRAPPERS, 5, 12),
        node(3, 'Class', 'Base', BASE, 1, 30),
        node(4, 'Method', 'run', BASE, 5, 12),
      ],
      [WRAPPERS, BASE],
    );
    const files = [
      parsedFile(
        WRAPPERS,
        [
          symbol('Class', 'Child', 1, 30, WRAPPERS, { baseClasses: 'Base' }),
          symbol('Method', 'run', 5, 12, WRAPPERS, {}, 'Child'),
        ],
        [superCall('run', 6, WRAPPERS)],
      ),
      parsedFile(
        BASE,
        [symbol('Class', 'Base', 1, 30, BASE), symbol('Method', 'run', 5, 12, BASE, {}, 'Base')],
        [],
      ),
    ];

    await new ScopeResolutionPhase().execute(ctxOf(graph, files));

    // The resolver follows `super` to the base's declaration and emits an edge; an in-graph override is already
    // joined to its base's slot by the inheritance chain, and marking it would keep a dead override alive.
    expect(graph.nodes.get(2)?.properties['externalBaseOverride']).toBeUndefined();
  });
});
