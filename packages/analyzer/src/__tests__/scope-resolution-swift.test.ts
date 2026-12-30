// @code-analyzer/analyzer — the Swift arms of the scope-resolution phase
//
// **A Swift target is one namespace.** `Sources/Logging/Logger.swift` names a type declared in `Locks.swift` with no
// import at all, and a struct's methods are members of the struct rather than file-local bindings. These cases drive
// the arms with a small graph so every branch the Swift corpora depend on is exercised without fetching a checkout.

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { describe, it, expect } from 'vitest';

import { ScopeResolutionPhase } from '../pipeline/phases/scope-resolution.js';

import type {
  PipelineContext,
  CodeAnalyzerConfig,
  KnowledgeGraph,
  GraphNode,
  NodeLabel,
  ParsedFile,
  SymbolDefinition,
  ReferenceSite,
} from '@code-analyzer/shared';

const PROJ = 'swift-proj';
const ROOT = '/swiftpkg';
const MODULE = `${ROOT}/Sources/Logging`;
const USE = `${MODULE}/Use.swift`;
const DECL = `${MODULE}/Decl.swift`;
const TESTS = `${ROOT}/Tests/LoggingTests`;
const TEST_USE = `${TESTS}/UseTests.swift`;
const TEST_DECL = `${TESTS}/DeclTests.swift`;
const LOOSE = `${ROOT}/script.swift`;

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

function makeNode(
  id: number,
  label: NodeLabel,
  name: string,
  qualifiedName: string,
  filePath: string,
  properties: Record<string, unknown> = {},
  span: readonly [number, number] = [1, 5],
): GraphNode {
  return {
    id,
    projectId: PROJ,
    label,
    name,
    qualifiedName: `project:${PROJ}:${qualifiedName}`,
    filePath,
    startLine: span[0],
    endLine: span[1],
    language: 'swift',
    properties: { filePath, ...properties },
    signature: null,
    docstring: null,
    complexity: null,
    isExported: false,
    fingerprint: null,
    createdAt: '',
    updatedAt: '',
  };
}

function makeSymbol(
  kind: NodeLabel,
  name: string,
  qualifiedName: string,
  properties: Record<string, unknown> = {},
  span: readonly [number, number] = [1, 10],
): SymbolDefinition {
  return {
    name,
    kind,
    qualifiedName,
    startLine: span[0],
    endLine: span[1],
    isExported: false,
    properties,
  };
}

function makeRef(
  sourceFile: string,
  targetName: string,
  sourceLine: number,
  options: Partial<ReferenceSite> = {},
): ReferenceSite {
  return {
    sourceFile,
    sourceLine,
    sourceColumn: 0,
    targetName,
    referenceKind: 'call',
    ...options,
  };
}

function makeParsed(
  filePath: string,
  symbols: SymbolDefinition[],
  references: ReferenceSite[],
): ParsedFile {
  return {
    filePath,
    language: 'swift',
    symbols,
    references,
    scopeTree: {
      name: 'file',
      kind: 'Class',
      startLine: 1,
      endLine: 100,
      children: [],
      symbols: [],
    },
    ast: null,
  };
}

function seedGraph(
  nodes: GraphNode[],
  qnames: Record<string, number>,
  files: Record<string, number>,
): InMemoryGraphStore {
  const store = new InMemoryGraphStore();
  for (const node of nodes) store.nodes.set(node.id, node);
  for (const [qname, id] of Object.entries(qnames)) store.qnameIndex.set(qname, id);
  for (const [file, id] of Object.entries(files)) store.fileIndex.set(file, id);
  return store;
}

function makeCtx(store: InMemoryGraphStore, parsedFiles: ParsedFile[]): PipelineContext {
  const ctx: PipelineContext = {
    projectId: PROJ,
    rootPath: ROOT,
    phaseData: new Map(),
    config: makeConfig(),
    graph: store as unknown as KnowledgeGraph,
  };
  ctx.phaseData.set('parse', { parsedFiles });
  return ctx;
}

async function run(store: InMemoryGraphStore, parsedFiles: ParsedFile[]) {
  const result = await new ScopeResolutionPhase().execute(makeCtx(store, parsedFiles));
  return { result, edges: Array.from(store.edges.values()) };
}

describe('ScopeResolutionPhase — Swift module scope', () => {
  it('resolves a sibling file’s type, function and variable with no import', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Class', 'ReadWriteLock', 'Logging.ReadWriteLock', DECL),
        makeNode(11, 'Function', 'helper', 'Logging.helper', DECL),
        makeNode(12, 'Variable', 'sharedState', 'Logging.sharedState', DECL),
        // **A member is not a module-level name**: `enclosingClass` / `local` filters keep it out of the target
        // namespace so a call written as a bare name cannot reach it by coincidence.
        makeNode(13, 'Method', 'method', 'Logging.Holder.method', DECL, {
          enclosingClass: 'Holder',
        }),
        makeNode(14, 'Function', 'local', 'Logging.local', DECL, { local: 'true' }),
        makeNode(15, 'Class', 'Ext', 'Logging.Ext', DECL, { isExtension: 'true' }),
        makeNode(16, 'Property', 'notInIndex', 'Logging.notInIndex', DECL),
        makeNode(20, 'Method', 'caller', 'Logging.Use.caller', USE, {
          enclosingClass: 'Use',
        }),
      ],
      {
        [`project:${PROJ}:Logging.Use.caller`]: 20,
      },
      { [USE]: 1, [DECL]: 2 },
    );
    const use = makeParsed(
      USE,
      [makeSymbol('Method', 'caller', 'Logging.Use.caller', { enclosingClass: 'Use' }, [1, 50])],
      [
        makeRef(USE, 'ReadWriteLock', 5, { argumentCount: 0 }),
        makeRef(USE, 'helper', 6, { argumentCount: 0 }),
        makeRef(USE, 'sharedState', 7, { referenceKind: 'access' }),
        makeRef(USE, 'method', 8, { argumentCount: 0 }),
        makeRef(USE, 'local', 9, { argumentCount: 0 }),
        makeRef(USE, 'Ext', 10, { argumentCount: 0 }),
        makeRef(USE, 'notInIndex', 11, { referenceKind: 'access' }),
      ],
    );
    const decl = makeParsed(
      DECL,
      [
        makeSymbol('Class', 'ReadWriteLock', 'Logging.ReadWriteLock'),
        makeSymbol('Function', 'helper', 'Logging.helper'),
        makeSymbol('Variable', 'sharedState', 'Logging.sharedState'),
        makeSymbol('Method', 'method', 'Logging.Holder.method', { enclosingClass: 'Holder' }),
        makeSymbol('Function', 'local', 'Logging.local', { local: 'true' }),
        makeSymbol('Class', 'Ext', 'Logging.Ext', { isExtension: 'true' }),
        makeSymbol('Property', 'notInIndex', 'Logging.notInIndex'),
      ],
      [],
    );
    const { result, edges } = await run(store, [use, decl]);
    expect(result.status).toBe('success');
    const targets = edges.map((edge) => edge.targetId);
    expect(targets).toContain(10);
    expect(targets).toContain(11);
    expect(targets).toContain(12);
    expect(targets).not.toContain(13);
    expect(targets).not.toContain(14);
    expect(targets).not.toContain(15);
    expect(targets).not.toContain(16);
  });

  it('refuses a name two declarations of the module hold, and answers a file outside any target with nothing', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Function', 'duplicated', 'Logging.A.duplicated', DECL),
        makeNode(11, 'Function', 'duplicated', 'Logging.B.duplicated', USE),
        makeNode(12, 'Function', 'looseHelper', 'script.looseHelper', LOOSE),
        makeNode(20, 'Function', 'caller', 'Logging.caller', USE),
      ],
      { [`project:${PROJ}:Logging.caller`]: 20 },
      { [USE]: 1, [DECL]: 2, [LOOSE]: 3 },
    );
    const use = makeParsed(
      USE,
      [
        makeSymbol('Function', 'duplicated', 'Logging.B.duplicated'),
        makeSymbol('Function', 'caller', 'Logging.caller', {}, [1, 50]),
      ],
      [makeRef(USE, 'duplicated', 5, { argumentCount: 0 })],
    );
    const decl = makeParsed(
      DECL,
      [makeSymbol('Function', 'duplicated', 'Logging.A.duplicated')],
      [],
    );
    const loose = makeParsed(
      LOOSE,
      [
        makeSymbol('Function', 'looseHelper', 'script.looseHelper'),
        makeSymbol('Function', 'looseCaller', 'script.looseCaller'),
      ],
      [makeRef(LOOSE, 'looseHelper', 5, { argumentCount: 0 })],
    );
    const { edges } = await run(store, [use, decl, loose]);
    expect(edges.map((edge) => edge.targetId)).not.toContain(10);
    expect(edges.map((edge) => edge.targetId)).not.toContain(11);
    expect(edges.map((edge) => edge.targetId)).not.toContain(12);
  });

  it('reads a `.swift` file inside `Tests/<Target>/` as a module of its own', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Function', 'testHelper', 'LoggingTests.testHelper', TEST_DECL),
        makeNode(20, 'Function', 'testCaller', 'LoggingTests.testCaller', TEST_USE),
      ],
      { [`project:${PROJ}:LoggingTests.testCaller`]: 20 },
      { [TEST_USE]: 1, [TEST_DECL]: 2 },
    );
    const use = makeParsed(
      TEST_USE,
      [makeSymbol('Function', 'testCaller', 'LoggingTests.testCaller', {}, [1, 50])],
      [makeRef(TEST_USE, 'testHelper', 5, { argumentCount: 0 })],
    );
    const decl = makeParsed(
      TEST_DECL,
      [makeSymbol('Function', 'testHelper', 'LoggingTests.testHelper')],
      [],
    );
    const { edges } = await run(store, [use, decl]);
    expect(edges.map((edge) => edge.targetId)).toContain(10);
  });

  it('resolves a type mention through the module namespace, not only calls', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Enum', 'FlushMode', 'Logging.FlushMode', DECL),
        makeNode(20, 'Struct', 'Stream', 'Logging.Stream', USE),
      ],
      { [`project:${PROJ}:Logging.Stream`]: 20 },
      { [USE]: 1, [DECL]: 2 },
    );
    const use = makeParsed(
      USE,
      [makeSymbol('Struct', 'Stream', 'Logging.Stream', {}, [1, 50])],
      [makeRef(USE, 'FlushMode', 5, { referenceKind: 'type' })],
    );
    const decl = makeParsed(DECL, [makeSymbol('Enum', 'FlushMode', 'Logging.FlushMode')], []);
    const { edges } = await run(store, [use, decl]);
    expect(edges.some((edge) => edge.targetId === 10 && edge.type === 'USES_TYPE')).toBe(true);
  });
});

describe('ScopeResolutionPhase — Swift struct members', () => {
  it('files a struct’s method as a member and resolves a bare call inside the struct', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Struct', 'Counter', 'Logging.Counter', DECL),
        makeNode(11, 'Method', 'calc', 'Logging.Counter.calc', DECL, {
          enclosingClass: 'Counter',
        }),
        makeNode(12, 'Method', 'run', 'Logging.Counter.run', DECL, { enclosingClass: 'Counter' }),
      ],
      { [`project:${PROJ}:Logging.Counter.run`]: 12, [`project:${PROJ}:Logging.Counter.calc`]: 11 },
      { [DECL]: 1 },
    );
    const parsed = makeParsed(
      DECL,
      [
        makeSymbol('Struct', 'Counter', 'Logging.Counter'),
        makeSymbol('Method', 'calc', 'Logging.Counter.calc', { enclosingClass: 'Counter' }, [5, 8]),
        makeSymbol('Method', 'run', 'Logging.Counter.run', { enclosingClass: 'Counter' }, [10, 20]),
      ],
      [makeRef(DECL, 'calc', 12, { argumentCount: 0 })],
    );
    const { edges } = await run(store, [parsed]);
    expect(edges.some((edge) => edge.sourceId === 12 && edge.targetId === 11)).toBe(true);
  });
});

describe('ScopeResolutionPhase — Swift module indexes', () => {
  const OTHER = `${ROOT}/Sources/Other/Other.swift`;
  const DECL2 = `${MODULE}/Second.swift`;

  it('resolves each module-level label and refuses duplicate and out-of-target names', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Class', 'TClass', 'Logging.TClass', DECL),
        makeNode(11, 'Interface', 'TProtocol', 'Logging.TProtocol', DECL),
        makeNode(12, 'Enum', 'TEnum', 'Logging.TEnum', DECL),
        makeNode(13, 'Struct', 'TStruct', 'Logging.TStruct', DECL),
        makeNode(14, 'TypeAlias', 'TAlias', 'Logging.TAlias', DECL),
        makeNode(15, 'Variable', 'topVar', 'Logging.topVar', DECL),
        makeNode(16, 'Property', 'dropProp', 'Logging.dropProp', DECL),
        makeNode(17, 'Function', 'twin', 'Logging.twinA', DECL),
        makeNode(18, 'Function', 'twin', 'Logging.twinB', DECL),
        makeNode(19, 'Function', 'triplet', 'Logging.tripletA', DECL),
        makeNode(20, 'Function', 'triplet', 'Logging.tripletB', DECL),
        makeNode(21, 'Function', 'triplet', 'Logging.tripletC', DECL),
        makeNode(22, 'Class', 'Foreign', 'Other.Foreign', OTHER),
        makeNode(23, 'Class', 'PyType', 'Logging.PyType', `${MODULE}/PyType.py`),
        makeNode(24, 'Class', 'NoPath', 'Logging.NoPath', DECL, { filePath: 42 }),
        makeNode(25, 'Method', 'methodNode', 'Logging.TClass.methodNode', DECL, {
          enclosingClass: 'TClass',
        }),
        makeNode(26, 'Class', 'TClass', 'Logging.TClassExt', DECL, { isExtension: 'true' }),
        makeNode(27, 'Function', 'localFn', 'Logging.localFn', DECL, { local: 'true' }),
        makeNode(28, 'Function', 'caller', 'Logging.caller', USE),
      ],
      { [`project:${PROJ}:Logging.caller`]: 28 },
      { [USE]: 1, [DECL]: 2, [OTHER]: 3 },
    );
    const names = [
      'TClass',
      'TProtocol',
      'TEnum',
      'TStruct',
      'TAlias',
      'topVar',
      'dropProp',
      'twin',
      'triplet',
      'Foreign',
      'PyType',
      'NoPath',
      'methodNode',
      'localFn',
      'Absent',
    ];
    const use = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'Logging.caller', {}, [1, 100])],
      names.map((name, index) => makeRef(USE, name, 5 + index, { argumentCount: 0 })),
    );
    const decl = makeParsed(
      DECL,
      [
        makeSymbol('Class', 'TClass', 'Logging.TClass'),
        makeSymbol('Interface', 'TProtocol', 'Logging.TProtocol'),
        makeSymbol('Enum', 'TEnum', 'Logging.TEnum'),
        makeSymbol('Struct', 'TStruct', 'Logging.TStruct'),
        makeSymbol('TypeAlias', 'TAlias', 'Logging.TAlias'),
        makeSymbol('Variable', 'topVar', 'Logging.topVar'),
        makeSymbol('Property', 'dropProp', 'Logging.dropProp'),
        makeSymbol('Function', 'twin', 'Logging.twinA'),
        makeSymbol('Function', 'twin', 'Logging.twinB'),
        makeSymbol('Function', 'triplet', 'Logging.tripletA'),
        makeSymbol('Function', 'triplet', 'Logging.tripletB'),
        makeSymbol('Function', 'triplet', 'Logging.tripletC'),
        makeSymbol('Method', 'methodNode', 'Logging.TClass.methodNode', {
          enclosingClass: 'TClass',
        }),
        makeSymbol('Function', 'localFn', 'Logging.localFn', { local: 'true' }),
      ],
      [],
    );
    const { edges } = await run(store, [use, decl]);
    const targets = new Set(edges.map((edge) => edge.targetId));
    for (const id of [10, 11, 12, 13, 14, 15]) expect(targets.has(id)).toBe(true);
    for (const id of [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]) {
      expect(targets.has(id)).toBe(false);
    }
  });

  it('answers a Swift inheritance through the type map, refusing duplicates and skipping extensions', async () => {
    const store = seedGraph(
      [
        makeNode(30, 'Class', 'Base', 'Logging.Base', DECL2),
        makeNode(31, 'Struct', 'Mix', 'Logging.Mix', DECL2),
        makeNode(32, 'Enum', 'Choice', 'Logging.Choice', DECL2),
        makeNode(33, 'Interface', 'Proto', 'Logging.Proto', DECL2),
        makeNode(34, 'Class', 'TwinType', 'Logging.Twin1', DECL2),
        makeNode(35, 'Class', 'TwinType', 'Logging.Twin2', DECL2),
        makeNode(36, 'Class', 'TwinType', 'Logging.Twin3', DECL2),
        makeNode(37, 'Class', 'Shadow', 'Logging.ShadowExt', DECL2, { isExtension: 'true' }),
        makeNode(38, 'Class', 'Shadow', 'Logging.Shadow', DECL2),
        makeNode(39, 'Class', 'ForeignType', 'Other.ForeignType', OTHER),
        makeNode(40, 'Class', 'PyClass', 'Logging.PyClass', `${MODULE}/PyClass.py`),
        makeNode(41, 'Class', 'NoPath', 'Logging.NoPath', DECL2, { filePath: 42 }),
        makeNode(42, 'Class', 'Nested', 'Logging.Base.Nested', DECL2, { enclosingClass: 'Base' }),
        makeNode(43, 'Struct', 'Conformer', 'Logging.Conformer', DECL),
        makeNode(44, 'Struct', 'LooseConformer', 'LooseConformer', LOOSE),
      ],
      {
        [`project:${PROJ}:Logging.Conformer`]: 43,
        [`project:${PROJ}:LooseConformer`]: 44,
      },
      { [DECL]: 1, [DECL2]: 2, [OTHER]: 3, [LOOSE]: 4 },
    );
    const bases = [
      'Base',
      'Mix',
      'Choice',
      'Proto',
      'TwinType',
      'Absent',
      'Shadow',
      'ForeignType',
      'PyClass',
      'NoPath',
      'Nested',
    ].join(',');
    const decl = makeParsed(
      DECL,
      [
        makeSymbol('Class', 'Base', 'Logging.Base'),
        makeSymbol('Struct', 'Mix', 'Logging.Mix'),
        makeSymbol('Enum', 'Choice', 'Logging.Choice'),
        makeSymbol('Interface', 'Proto', 'Logging.Proto'),
        makeSymbol('Struct', 'Conformer', 'Logging.Conformer', { baseClasses: bases }),
      ],
      [],
    );
    const loose = makeParsed(
      LOOSE,
      [makeSymbol('Struct', 'LooseConformer', 'LooseConformer', { baseClasses: 'Base' })],
      [],
    );
    const { edges } = await run(store, [decl, loose]);
    const from = (id: number) =>
      edges.filter((edge) => edge.sourceId === id).map((e) => e.targetId);
    for (const id of [30, 31, 32, 33, 38]) {
      expect(from(43)).toContain(id);
    }
    for (const id of [34, 35, 36, 37, 39, 40, 41, 42]) {
      expect(from(43)).not.toContain(id);
    }
    expect(edges.some((edge) => edge.sourceId === 44 && edge.type === 'EXTENDS')).toBe(false);
  });
});
