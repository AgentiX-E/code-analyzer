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

  it('resolves module-level labels as one overload set and refuses members and out-of-target names', async () => {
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
    // **Two top-level functions of one name are one overload set in Swift**, because a module cannot declare the
    // same signature twice; every call states all of them. What stays refused is a member, a property, a local, an
    // extension node and a declaration in another module or language.
    for (const id of [17, 18, 19, 20, 21]) expect(targets.has(id)).toBe(true);
    for (const id of [16, 22, 23, 24, 25, 26, 27]) {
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

describe('ScopeResolutionPhase — Swift construction, type paths and property initializers', () => {
  it('selects initializers by argument labels and trailing defaults', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Class', 'UInt16', 'Logging.UInt16', DECL, { isExtension: 'true' }),
        makeNode(11, 'Constructor', 'init', 'Logging.UInt16.initBytes', DECL, {
          enclosingClass: 'UInt16',
          parameterLabels: '["bytes"]',
        }),
        makeNode(12, 'Constructor', 'init', 'Logging.UInt16.initBytesFromIndex', DECL, {
          enclosingClass: 'UInt16',
          parameterLabels: '["bytes","fromIndex?"]',
        }),
        makeNode(30, 'Function', 'caller', 'Logging.caller', USE),
      ],
      {
        [`project:${PROJ}:Logging.caller`]: 30,
        [`project:${PROJ}:Logging.UInt16.initBytes`]: 11,
        [`project:${PROJ}:Logging.UInt16.initBytesFromIndex`]: 12,
      },
      { [USE]: 1, [DECL]: 2 },
    );
    const use = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'Logging.caller', {}, [1, 50])],
      [
        makeRef(USE, 'UInt16', 5, { argumentCount: 1, argumentLabels: ['bytes'] }),
        makeRef(USE, 'UInt16', 6, {
          argumentCount: 2,
          argumentLabels: ['bytes', 'fromIndex'],
        }),
        makeRef(USE, 'UInt16', 7, {
          argumentCount: 1,
          argumentLabels: ['truncatingIfNeeded'],
        }),
      ],
    );
    const decl = makeParsed(DECL, [], []);
    const { edges } = await run(store, [use, decl]);
    const calls = edges.filter((edge) => edge.type === 'CALLS' && edge.sourceId === 30);
    const at = (line: number) =>
      calls.filter((edge) => edge.properties?.['sourceLine'] === line).map((edge) => edge.targetId);
    expect(at(5).sort()).toEqual([11, 12]);
    expect(at(6)).toEqual([12]);
    // A label no local initializer declares reaches no initializer; the same-file arm below is what a call
    // written beside the extension resolves through.
    expect(at(7)).toEqual([]);
  });

  it('resolves Self construction to the private initializer of the enclosing type', async () => {
    const store = seedGraph(
      [
        makeNode(40, 'Struct', 'V', 'Logging.V', DECL, {}, [1, 100]),
        makeNode(
          41,
          'Constructor',
          'init',
          'Logging.V.init',
          DECL,
          {
            enclosingClass: 'V',
            parameterLabels: '[""]',
          },
          [20, 30],
        ),
        makeNode(42, 'Method', 'run', 'Logging.V.run', DECL, { enclosingClass: 'V' }, [10, 50]),
      ],
      {
        [`project:${PROJ}:Logging.V`]: 40,
        [`project:${PROJ}:Logging.V.init`]: 41,
        [`project:${PROJ}:Logging.V.run`]: 42,
      },
      { [DECL]: 1 },
    );
    const decl = makeParsed(
      DECL,
      [
        makeSymbol('Struct', 'V', 'Logging.V', {}, [1, 100]),
        makeSymbol('Constructor', 'init', 'Logging.V.init', { enclosingClass: 'V' }, [20, 30]),
        makeSymbol('Method', 'run', 'Logging.V.run', { enclosingClass: 'V' }, [10, 50]),
      ],
      [
        makeRef(DECL, 'Self', 12, {
          argumentCount: 1,
          argumentLabels: [''],
        }),
      ],
    );
    const { edges } = await run(store, [decl]);
    const edge = edges.find((candidate) => candidate.targetId === 41);
    expect(edge?.sourceId).toBe(42);
    expect(edge?.properties?.['resolution']).toBe('construction');
  });

  it('resolves qualified and lexical Swift type names and refuses a foreign qualified path', async () => {
    const store = seedGraph(
      [
        makeNode(50, 'Struct', 'Outer', 'Logging.Outer', DECL, {}, [1, 100]),
        makeNode(
          51,
          'Struct',
          'Inner',
          'Logging.Outer.Inner',
          DECL,
          { enclosingClass: 'Outer' },
          [5, 10],
        ),
        makeNode(52, 'Enum', 'Error', 'Logging.Error', DECL, {}, [20, 25]),
        makeNode(53, 'Variable', 'shared', 'Logging.shared', DECL, {}, [1, 2]),
        makeNode(54, 'Enum', 'IDENTIFIERS', 'Logging.IDENTIFIERS', DECL, {}, [1, 5]),
        makeNode(60, 'Function', 'caller', 'Logging.caller', USE, {}, [1, 100]),
      ],
      {
        [`project:${PROJ}:Logging.caller`]: 60,
        [`project:${PROJ}:Logging.Outer.Inner`]: 51,
      },
      { [USE]: 1, [DECL]: 2 },
    );
    const use = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'Logging.caller', {}, [1, 100])],
      [
        makeRef(USE, 'Outer.Inner', 5, { referenceKind: 'type' }),
        makeRef(USE, 'Swift.Error', 6, { referenceKind: 'type' }),
        makeRef(USE, 'shared', 7, { referenceKind: 'access' }),
        makeRef(USE, 'SEQUENCE', 8, {
          referenceKind: 'access',
          receiver: 'IDENTIFIERS',
        }),
      ],
    );
    const decl = makeParsed(
      DECL,
      [
        makeSymbol('Struct', 'Outer', 'Logging.Outer', {}, [1, 100]),
        makeSymbol('Struct', 'Inner', 'Logging.Outer.Inner', { enclosingClass: 'Outer' }, [5, 10]),
        makeSymbol('Enum', 'Error', 'Logging.Error', {}, [20, 25]),
        makeSymbol('Variable', 'shared', 'Logging.shared', {}, [1, 2]),
        makeSymbol('Enum', 'IDENTIFIERS', 'Logging.IDENTIFIERS', {}, [1, 5]),
      ],
      [],
    );
    const { edges } = await run(store, [use, decl]);
    expect(edges.some((edge) => edge.targetId === 51 && edge.type === 'USES_TYPE')).toBe(true);
    expect(edges.some((edge) => edge.targetId === 52)).toBe(false);
    expect(edges.some((edge) => edge.targetId === 53 && edge.type === 'ACCESSES')).toBe(true);
    expect(edges.some((edge) => edge.targetId === 54 && edge.type === 'ACCESSES')).toBe(true);
  });

  it('resolves a self member call written in a property initializer through the enclosing type', async () => {
    const store = seedGraph(
      [
        makeNode(70, 'Class', 'AES', 'Logging.AES', DECL, {}, [1, 100]),
        makeNode(
          71,
          'Method',
          'expandKey',
          'Logging.AES.expandKey',
          DECL,
          {
            enclosingClass: 'AES',
          },
          [30, 50],
        ),
      ],
      {
        [`project:${PROJ}:Logging.AES`]: 70,
        [`project:${PROJ}:Logging.AES.expandKey`]: 71,
      },
      { [DECL]: 1 },
    );
    const decl = makeParsed(
      DECL,
      [
        makeSymbol('Class', 'AES', 'Logging.AES', {}, [1, 100]),
        makeSymbol(
          'Method',
          'expandKey',
          'Logging.AES.expandKey',
          { enclosingClass: 'AES' },
          [30, 50],
        ),
      ],
      [makeRef(DECL, 'expandKey', 5, { receiver: 'self', argumentCount: 0 })],
    );
    const { edges } = await run(store, [decl]);
    const edge = edges.find(
      (candidate) => candidate.targetId === 71 && candidate.type === 'ACCESSES',
    );
    expect(edge?.sourceId).toBe(70);
    expect(edge?.properties?.['resolution']).toBe('module-level-call');
  });
});

describe('ScopeResolutionPhase — Swift extension methods, type paths and constructors', () => {
  const OTHER = `${ROOT}/Sources/Other/Other.swift`;
  const EXT = `${MODULE}/Collection+Ext.swift`;
  const EXT2 = `${MODULE}/Integer+Ext.swift`;

  it('resolves a unique extension method of an external type and refuses ambiguous or local ones', async () => {
    const store = seedGraph(
      [
        makeNode(
          80,
          'Class',
          'Collection',
          'Logging.Collection',
          EXT,
          { isExtension: 'true' },
          [1, 100],
        ),
        makeNode(
          81,
          'Method',
          'batched',
          'Logging.Collection.batched',
          EXT,
          { enclosingClass: 'Collection' },
          [5, 10],
        ),
        makeNode(
          82,
          'Class',
          'FixedWidthInteger',
          'Logging.FixedWidthInteger',
          EXT2,
          { isExtension: 'true' },
          [1, 100],
        ),
        makeNode(
          83,
          'Method',
          'toUInt64Array',
          'Logging.FixedWidthInteger.toUInt64Array',
          EXT2,
          { enclosingClass: 'FixedWidthInteger' },
          [5, 10],
        ),
        makeNode(84, 'Method', 'sharedName', 'Logging.Collection.sharedName', EXT, {
          enclosingClass: 'Collection',
        }),
        makeNode(85, 'Method', 'sharedName', 'Logging.FixedWidthInteger.sharedName', EXT2, {
          enclosingClass: 'FixedWidthInteger',
        }),
        makeNode(86, 'Method', 'noOwner', 'Logging.noOwner', EXT),
        makeNode(87, 'Method', 'externalNotExtension', 'Logging.externalNotExtension', EXT, {
          enclosingClass: 'Unknown',
        }),
        makeNode(88, 'Class', 'LocalExt', 'Logging.LocalExt', DECL),
        makeNode(89, 'Method', 'memberOnly', 'Logging.LocalExt.memberOnly', EXT, {
          enclosingClass: 'LocalExt',
        }),
        makeNode(90, 'Class', 'PyExt', 'Logging.PyExt', `${MODULE}/PyStuff.py`, {
          isExtension: 'true',
        }),
        makeNode(91, 'Method', 'batched', 'Logging.PyExt.batched', `${MODULE}/PyStuff.py`),
        makeNode(92, 'Method', 'batched', 'Other.Other.batched', OTHER, {
          enclosingClass: 'Other',
        }),
        makeNode(93, 'Method', 'batched', 'Logging.batchedNoOwner', EXT, { enclosingClass: 42 }),
        makeNode(100, 'Function', 'caller', 'Logging.caller', USE, {}, [1, 100]),
      ],
      { [`project:${PROJ}:Logging.caller`]: 100 },
      { [USE]: 1, [EXT]: 2, [EXT2]: 3, [DECL]: 4, [OTHER]: 5 },
    );
    const use = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'Logging.caller', {}, [1, 100])],
      [
        makeRef(USE, 'batched', 10, { receiver: 'value', argumentCount: 1 }),
        makeRef(USE, 'toUInt64Array', 11, { receiver: 'value', argumentCount: 0 }),
        makeRef(USE, 'sharedName', 12, { receiver: 'value', argumentCount: 0 }),
        makeRef(USE, 'noOwner', 13, { receiver: 'value', argumentCount: 0 }),
        makeRef(USE, 'externalNotExtension', 14, { receiver: 'value', argumentCount: 0 }),
        makeRef(USE, 'memberOnly', 15, { receiver: 'value', argumentCount: 0 }),
      ],
    );
    const ext = makeParsed(EXT, [], []);
    const ext2 = makeParsed(EXT2, [], []);
    const decl = makeParsed(DECL, [makeSymbol('Class', 'LocalExt', 'Logging.LocalExt')], []);
    const { edges } = await run(store, [use, ext, ext2, decl]);
    const calls = edges.filter((edge) => edge.sourceId === 100 && edge.type === 'CALLS');
    const targetAt = (line: number) =>
      calls.filter((edge) => edge.properties?.['sourceLine'] === line).map((edge) => edge.targetId);
    expect(targetAt(10)).toEqual([81]);
    expect(targetAt(11)).toEqual([83]);
    expect(
      targetAt(10)[0] !== undefined &&
        calls.some(
          (e) =>
            e.properties?.['sourceLine'] === 10 && e.properties?.['resolution'] === 'extension',
        ),
    ).toBe(true);
    for (const line of [12, 13, 14, 15]) expect(targetAt(line)).toEqual([]);
  });

  it('walks Swift type-path edges, refuses duplicates and malformed initializer labels', async () => {
    const PATHS = `${MODULE}/Paths.swift`;
    const CALLS = `${MODULE}/Calls.swift`;
    const store = seedGraph(
      [
        makeNode(120, 'Class', 'Outer', 'Logging.Outer', PATHS, {}, [1, 100]),
        makeNode(
          121,
          'Struct',
          'Inner',
          'Logging.Outer.Inner',
          PATHS,
          { enclosingClass: 'Outer' },
          [1, 80],
        ),
        makeNode(
          122,
          'Class',
          'Deep',
          'Logging.Outer.Inner.Deep',
          PATHS,
          { enclosingClass: 'Inner' },
          [5, 10],
        ),
        makeNode(123, 'Class', 'Dup', 'Logging.DupA', PATHS),
        makeNode(124, 'Struct', 'Dup', 'Logging.DupB', PATHS),
        makeNode(130, 'Struct', 'TypeX', 'Logging.TypeX', PATHS, {}, [1, 100]),
        makeNode(131, 'Constructor', 'init', 'Logging.TypeX.initA', PATHS, {
          enclosingClass: 'TypeX',
          parameterLabels: '["a"]',
        }),
        makeNode(132, 'Constructor', 'init', 'Logging.TypeX.initMalformed', PATHS, {
          enclosingClass: 'TypeX',
          parameterLabels: 'not-json',
        }),
        makeNode(133, 'Constructor', 'init', 'Logging.TypeX.initObject', PATHS, {
          enclosingClass: 'TypeX',
          parameterLabels: '{"a":1}',
        }),
        makeNode(134, 'Constructor', 'init', 'Logging.TypeX.initTrailing', PATHS, {
          enclosingClass: 'TypeX',
          parameterLabels: '["a","b"]',
        }),
        makeNode(135, 'Constructor', 'init', 'Logging.TypeX.initNumber', PATHS, {
          enclosingClass: 'TypeX',
          parameterLabels: '["a",2]',
        }),
        makeNode(136, 'Constructor', 'init', 'Other.TypeX.initOtherModule', OTHER, {
          enclosingClass: 'TypeX',
          parameterLabels: '["a"]',
        }),
        makeNode(137, 'Constructor', 'init', 'Logging.TypeX.initPy', `${MODULE}/Py.py`, {
          enclosingClass: 'TypeX',
          parameterLabels: '["a"]',
        }),
        makeNode(138, 'Constructor', 'init', 'Logging.Other.init', PATHS, {
          enclosingClass: 'Other',
          parameterLabels: '["a"]',
        }),
        makeNode(140, 'Function', 'caller', 'Logging.caller', CALLS, {}, [1, 200]),
        makeNode(141, 'Function', 'scan', 'Logging.scan', PATHS, {}, [10, 60]),
      ],
      {
        [`project:${PROJ}:Logging.caller`]: 140,
        [`project:${PROJ}:Logging.scan`]: 141,
      },
      { [PATHS]: 1, [CALLS]: 2, [OTHER]: 3 },
    );
    const paths = makeParsed(
      PATHS,
      [
        makeSymbol('Class', 'Outer', 'Logging.Outer', {}, [1, 100]),
        makeSymbol('Struct', 'Inner', 'Logging.Outer.Inner', { enclosingClass: 'Outer' }, [1, 80]),
        makeSymbol(
          'Class',
          'Deep',
          'Logging.Outer.Inner.Deep',
          { enclosingClass: 'Inner' },
          [5, 10],
        ),
        makeSymbol('Class', 'Dup', 'Logging.DupA'),
        makeSymbol('Struct', 'Dup', 'Logging.DupB'),
        makeSymbol('Struct', 'TypeX', 'Logging.TypeX', {}, [1, 100]),
        makeSymbol('Function', 'scan', 'Logging.scan', {}, [10, 60]),
      ],
      [
        makeRef(PATHS, 'Deep', 20, { referenceKind: 'type' }),
        makeRef(PATHS, 'Outer.Absent', 21, { referenceKind: 'type' }),
        makeRef(PATHS, 'Absent.Inner', 22, { referenceKind: 'type' }),
        makeRef(PATHS, 'Dup', 23, { referenceKind: 'type' }),
        makeRef(PATHS, '.', 24, { referenceKind: 'type' }),
      ],
    );
    const calls = makeParsed(
      CALLS,
      [makeSymbol('Function', 'caller', 'Logging.caller', {}, [1, 200])],
      [
        makeRef(CALLS, 'TypeX', 30, { argumentCount: 1, argumentLabels: ['a'] }),
        makeRef(CALLS, 'TypeX', 31, { argumentCount: 1 }),
        makeRef(CALLS, 'TypeX', 33, { receiver: 'self', argumentCount: 1, argumentLabels: ['a'] }),
        makeRef(CALLS, 'nopeMethod', 40, { receiver: 'TypeX', argumentCount: 0 }),
        makeRef(CALLS, 'alsoMissing', 41, { receiver: 'NoSuchType', argumentCount: 0 }),
        makeRef(CALLS, 'AbsentFn', 42, { argumentCount: 0 }),
        makeRef(CALLS, 'ghost', 50, { referenceKind: 'access', receiver: 'NoSuchType' }),
        makeRef(CALLS, 'ghost2', 51, { referenceKind: 'access', receiver: 'Outer' }),
      ],
    );
    const { edges } = await run(store, [paths, calls]);
    expect(edges.some((edge) => edge.targetId === 122 && edge.type === 'USES_TYPE')).toBe(true);
    expect(edges.some((edge) => edge.targetId === 123 || edge.targetId === 124)).toBe(false);
    const construction = edges.filter(
      (edge) =>
        edge.sourceId === 140 && edge.type === 'CALLS' && edge.properties?.['sourceLine'] === 30,
    );
    expect(construction.map((edge) => edge.targetId).sort()).toEqual([131, 132, 133]);
    const allAt31 = edges.filter(
      (edge) =>
        edge.sourceId === 140 && edge.type === 'CALLS' && edge.properties?.['sourceLine'] === 31,
    );
    expect(allAt31.map((edge) => edge.targetId).sort()).toEqual([131, 132, 133, 134, 135]);
    const withReceiver = edges.filter(
      (edge) =>
        edge.sourceId === 140 && edge.type === 'CALLS' && edge.properties?.['sourceLine'] === 33,
    );
    expect(withReceiver.some((edge) => edge.properties?.['receiver'] === 'self')).toBe(true);
    expect(
      edges.some(
        (edge) =>
          edge.sourceId === 140 &&
          edge.targetId === 130 &&
          edge.type === 'ACCESSES' &&
          edge.properties?.['resolution'] === 'unresolved-mention',
      ),
    ).toBe(true);
  });

  it('resolves a mention of a local declaration through the enclosing callable', async () => {
    const LOCAL = `${MODULE}/Local.swift`;
    const store = seedGraph(
      [
        makeNode(150, 'Function', 'outer', 'Logging.outer', LOCAL, {}, [1, 50]),
        makeNode(151, 'Function', 'inner', 'Logging.inner', LOCAL, {}, [5, 8]),
      ],
      { [`project:${PROJ}:Logging.outer`]: 150, [`project:${PROJ}:Logging.inner`]: 151 },
      { [LOCAL]: 1 },
    );
    const local = makeParsed(
      LOCAL,
      [
        makeSymbol('Function', 'outer', 'Logging.outer', {}, [1, 50]),
        makeSymbol('Function', 'inner', 'Logging.inner', {}, [5, 8]),
      ],
      [makeRef(LOCAL, 'inner', 10, { referenceKind: 'access' })],
    );
    const { edges } = await run(store, [local]);
    expect(
      edges.some(
        (edge) => edge.sourceId === 150 && edge.targetId === 151 && edge.type === 'ACCESSES',
      ),
    ).toBe(true);
  });

  it('records a Swift protocol inheriting another protocol as an EXTENDS edge', async () => {
    const store = seedGraph(
      [
        makeNode(
          160,
          'Interface',
          'CipherModeWorker',
          'Logging.CipherModeWorker',
          DECL,
          {},
          [1, 30],
        ),
        makeNode(
          161,
          'Interface',
          'BlockModeWorker',
          'Logging.BlockModeWorker',
          DECL,
          { baseClasses: 'CipherModeWorker' },
          [1, 30],
        ),
      ],
      { [`project:${PROJ}:Logging.BlockModeWorker`]: 161 },
      { [DECL]: 1 },
    );
    const decl = makeParsed(
      DECL,
      [
        makeSymbol('Interface', 'CipherModeWorker', 'Logging.CipherModeWorker'),
        makeSymbol('Interface', 'BlockModeWorker', 'Logging.BlockModeWorker', {
          baseClasses: 'CipherModeWorker',
        }),
      ],
      [],
    );
    const { edges } = await run(store, [decl]);
    expect(
      edges.some(
        (edge) => edge.sourceId === 161 && edge.targetId === 160 && edge.type === 'EXTENDS',
      ),
    ).toBe(true);
  });

  it('falls back to a same-file member for an untyped mention and refuses an ambiguous name', async () => {
    const LOCAL = `${MODULE}/Mention.swift`;
    const store = seedGraph(
      [
        makeNode(170, 'Struct', 'Storage', 'Logging.Storage', LOCAL, {}, [1, 20]),
        makeNode(
          171,
          'Method',
          'copy',
          'Logging.Storage.copy',
          LOCAL,
          { enclosingClass: 'Storage' },
          [5, 15],
        ),
        makeNode(172, 'Class', 'First', 'Logging.First', LOCAL, {}, [25, 40]),
        makeNode(
          173,
          'Method',
          'write',
          'Logging.First.write',
          LOCAL,
          { enclosingClass: 'First' },
          [30, 38],
        ),
        makeNode(174, 'Class', 'Second', 'Logging.Second', LOCAL, {}, [42, 58]),
        makeNode(
          175,
          'Method',
          'write',
          'Logging.Second.write',
          LOCAL,
          { enclosingClass: 'Second' },
          [48, 56],
        ),
        makeNode(176, 'Function', 'use', 'Logging.use', LOCAL, {}, [60, 90]),
      ],
      { [`project:${PROJ}:Logging.use`]: 176 },
      { [LOCAL]: 1 },
    );
    const local = makeParsed(
      LOCAL,
      [
        makeSymbol('Struct', 'Storage', 'Logging.Storage', {}, [1, 20]),
        makeSymbol(
          'Method',
          'copy',
          'Logging.Storage.copy',
          { enclosingClass: 'Storage' },
          [5, 15],
        ),
        makeSymbol('Class', 'First', 'Logging.First', {}, [25, 40]),
        makeSymbol('Method', 'write', 'Logging.First.write', { enclosingClass: 'First' }, [30, 38]),
        makeSymbol('Class', 'Second', 'Logging.Second', {}, [42, 58]),
        makeSymbol(
          'Method',
          'write',
          'Logging.Second.write',
          { enclosingClass: 'Second' },
          [48, 56],
        ),
        makeSymbol('Function', 'use', 'Logging.use', {}, [60, 90]),
      ],
      [
        makeRef(LOCAL, 'copy', 70, { argumentCount: 0, receiver: '$0' }),
        makeRef(LOCAL, 'write', 71, { argumentCount: 0, receiver: '$0' }),
        makeRef(LOCAL, 'missing', 72, { argumentCount: 0, receiver: '$0' }),
      ],
    );
    const { edges } = await run(store, [local]);
    const mentions = edges.filter((edge) => edge.sourceId === 176 && edge.type === 'ACCESSES');
    expect(mentions.some((edge) => edge.targetId === 171)).toBe(true);
    expect(mentions.some((edge) => edge.targetId === 173 || edge.targetId === 175)).toBe(false);
    expect(mentions.some((edge) => edge.properties?.['sourceLine'] === 72)).toBe(false);
  });
});
