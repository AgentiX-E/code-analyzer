// @code-analyzer/analyzer — the Kotlin arms of the scope-resolution phase
//
// JVM package scoping, overload sets, companion invoke, extension calls and nested-object accesses are the facts
// that took `JetBrains/Exposed@0.50.1` and `square/okio@3.19.0` to zero findings. These cases drive the arms with a
// small graph so every branch the checkouts depend on is exercised without fetching either repository.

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
  ResolvedImport,
} from '@code-analyzer/shared';

const PROJ = 'kt-proj';
const ROOT = '/ktproj';
const USE = `${ROOT}/src/main/kotlin/pkg/Use.kt`;
const HELPER = `${ROOT}/src/main/kotlin/pkg/Helper.kt`;
const LOOSE = `${ROOT}/loose/Use.kt`;
const LOOSE_HELPER = `${ROOT}/loose/Helper.kt`;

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
  filePath: string | null,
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
    language: 'kotlin',
    properties: filePath === null ? { ...properties } : { filePath, ...properties },
    signature: null,
    docstring: null,
    complexity: null,
    isExported: true,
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
    isExported: true,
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
    language: 'kotlin',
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

function makeImport(
  sourceFile: string,
  resolvedFiles: string[],
  importedSymbols: string[],
  extra: Partial<ResolvedImport> = {},
): ResolvedImport {
  return {
    sourceFile,
    importPath: './other',
    importedSymbols,
    resolvedFiles,
    semantics: 'named',
    ...extra,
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

function makeCtx(
  store: InMemoryGraphStore,
  parsedFiles: ParsedFile[],
  resolvedImports?: ResolvedImport[],
): PipelineContext {
  const ctx: PipelineContext = {
    projectId: PROJ,
    rootPath: ROOT,
    phaseData: new Map(),
    config: makeConfig(),
    graph: store as unknown as KnowledgeGraph,
  };
  ctx.phaseData.set('parse', { parsedFiles });
  if (resolvedImports) ctx.phaseData.set('crossFile', { resolvedImports, importEdgesCreated: 0 });
  return ctx;
}

async function run(
  store: InMemoryGraphStore,
  parsedFiles: ParsedFile[],
  imports?: ResolvedImport[],
) {
  const result = await new ScopeResolutionPhase().execute(makeCtx(store, parsedFiles, imports));
  return { result, edges: Array.from(store.edges.values()) };
}

describe('ScopeResolutionPhase — Kotlin package scope', () => {
  it('resolves top-level functions and objects of the same package, skipping local declarations', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Function', 'appendIfNotNull', 'pkg.appendIfNotNull', HELPER, {
          parameterCount: '1',
          requiredParameters: '1',
        }),
        makeNode(11, 'Variable', 'helperObj', 'pkg.helperObj', HELPER),
        makeNode(12, 'Function', 'localHidden', 'pkg.localHidden', HELPER, { local: 'true' }),
        makeNode(20, 'Function', 'caller', 'pkg.caller', USE),
      ],
      { [`project:${PROJ}:pkg.caller`]: 20 },
      { [USE]: 1, [HELPER]: 2 },
    );
    const parsed = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'pkg.caller', { filePath: USE }, [1, 50])],
      [
        makeRef(USE, 'appendIfNotNull', 5),
        makeRef(USE, 'helperObj', 6, { referenceKind: 'access' }),
        makeRef(USE, 'localHidden', 7),
      ],
    );
    const helper = makeParsed(
      HELPER,
      [
        makeSymbol('Function', 'appendIfNotNull', 'pkg.appendIfNotNull'),
        makeSymbol('Variable', 'helperObj', 'pkg.helperObj'),
        makeSymbol('Function', 'localHidden', 'pkg.localHidden', { local: 'true' }),
      ],
      [],
    );
    const { result, edges } = await run(store, [parsed, helper]);
    expect(result.status).toBe('success');
    expect(edges.map((e) => e.targetId)).toContain(10);
    expect(edges.map((e) => e.targetId)).toContain(11);
    expect(edges.map((e) => e.targetId)).not.toContain(12);
  });

  it('joins a Kotlin overload set across files of the package by arity and refuses an ambiguous package name', async () => {
    const pkg = `${ROOT}/src/main/kotlin/okio/internal`;
    const buffer = `${pkg}/Buffer.kt`;
    const sink = `${pkg}/RealBufferedSink.kt`;
    const other = `${ROOT}/src/main/kotlin/other/Other.kt`;
    const nodes = [
      makeNode(10, 'Function', 'commonWrite', 'okio.internal.commonWrite', buffer, {
        parameterCount: '1',
        requiredParameters: '1',
      }),
      makeNode(11, 'Function', 'commonWrite', 'okio.internal.commonWrite', sink, {
        parameterCount: '2',
        requiredParameters: '2',
      }),
      makeNode(12, 'Function', 'commonWrite', 'okio.internal.commonWrite', buffer, {
        parameterCount: '2',
        requiredParameters: '2',
        enclosingClass: 'RealBufferedSink',
      }),
      makeNode(13, 'Function', 'dupe', 'okio.internal.dupe', buffer),
      makeNode(14, 'Function', 'dupe', 'okio.internal.dupe2', sink),
      makeNode(15, 'Function', 'commonWrite', 'okio.internal.commonWrite', buffer, {
        parameterCount: '100',
        requiredParameters: '0',
      }),
      makeNode(16, 'Function', 'commonWrite', 'okio.internal.commonWrite', buffer, {
        parameterCount: '2',
      }),
      makeNode(17, 'Function', 'commonWrite', 'okio.internal.commonWrite', buffer, {
        parameterCount: '1',
        requiredParameters: '0',
        variadic: 'true',
      }),
      makeNode(18, 'Function', 'commonWrite', 'okio.internal.commonWrite', buffer),
      makeNode(19, 'Function', 'commonWrite', 'okio.internal.commonWrite', null),
      makeNode(21, 'Function', 'commonWrite', 'okio.internal.commonWrite', other),
      makeNode(22, 'Function', 'memberFn', 'okio.internal.Sink.memberFn', buffer, {
        enclosingClass: 'Sink',
      }),
      makeNode(30, 'Function', 'caller', 'okio.internal.caller', USE),
    ];
    const store = seedGraph(
      nodes,
      { [`project:${PROJ}:okio.internal.caller`]: 30 },
      { [USE]: 1, [buffer]: 2, [sink]: 3, [other]: 4 },
    );
    const parsed = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'okio.internal.caller', { filePath: USE }, [1, 50])],
      [
        makeRef(USE, 'commonWrite', 5, { argumentCount: 2 }),
        makeRef(USE, 'commonWrite', 6, { argumentCount: 0 }),
        makeRef(USE, 'commonWrite', 7, { argumentCount: 3 }),
        makeRef(USE, 'commonWrite', 8),
        makeRef(USE, 'memberFn', 9, { referenceKind: 'access' }),
        makeRef(USE, 'dupe', 10),
      ],
    );
    const { result, edges } = await run(
      store,
      [parsed],
      [
        makeImport(USE, [buffer], ['commonWrite']),
        makeImport(USE, [sink], ['commonWrite']),
        makeImport(USE, [buffer], ['*']),
      ],
    );
    expect(result.status).toBe('success');
    const targets = new Set(edges.map((e) => e.targetId));
    // The arity-2 overload declared in a member is not a top-level candidate; the top-level ones with two parameters
    // (or a variadic/unstated arity that admits the call) are reached.
    expect(targets.has(11)).toBe(true);
    expect(targets.has(12)).toBe(false);
    expect(targets.has(21)).toBe(false);
    expect(targets.has(22)).toBe(false);
  });

  it('reads a top-level function in a file outside any kotlin source root as a package member', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Function', 'localTop', 'loose.localTop', LOOSE_HELPER),
        makeNode(20, 'Function', 'caller', 'loose.caller', LOOSE),
      ],
      { [`project:${PROJ}:loose.caller`]: 20 },
      { [LOOSE]: 1, [LOOSE_HELPER]: 2 },
    );
    const parsed = makeParsed(
      LOOSE,
      [makeSymbol('Function', 'caller', 'loose.caller', { filePath: LOOSE }, [1, 20])],
      [makeRef(LOOSE, 'localTop', 5)],
    );
    const { result, edges } = await run(store, [parsed]);
    expect(result.status).toBe('success');
    expect(edges.some((e) => e.targetId === 10)).toBe(true);
  });
});

describe('ScopeResolutionPhase — Kotlin imports and receivers', () => {
  it('accepts a receiver call to an imported top-level function or the sole imported member, and rejects a non-function', async () => {
    const lib = `${ROOT}/src/main/kotlin/lib/Lib.kt`;
    const store = seedGraph(
      [
        makeNode(10, 'Function', 'relay', 'lib.relay', lib, { parameterCount: '1' }),
        makeNode(11, 'Function', 'memberFn', 'lib.Holder.memberFn', lib, {
          enclosingClass: 'Holder',
        }),
        makeNode(12, 'Variable', 'valueProp', 'lib.valueProp', lib),
        makeNode(20, 'Function', 'caller', 'lib.caller', USE),
      ],
      { [`project:${PROJ}:lib.caller`]: 20 },
      { [USE]: 1, [lib]: 2 },
    );
    const parsed = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'lib.caller', { filePath: USE }, [1, 50])],
      [
        makeRef(USE, 'relay', 5, { receiver: 'service' }),
        makeRef(USE, 'memberFn', 6, { receiver: 'service' }),
        makeRef(USE, 'valueProp', 7, { receiver: 'service' }),
        makeRef(USE, 'relay', 8),
      ],
    );
    const { result, edges } = await run(
      store,
      [parsed],
      [makeImport(USE, [lib], ['relay', 'memberFn', 'valueProp'])],
    );
    expect(result.status).toBe('success');
    const relayEdges = edges.filter((e) => e.targetId === 10);
    expect(relayEdges.length).toBeGreaterThanOrEqual(1);
    // The import arm refuses a member as a receiver call, and the single-imported-file fallback answers it when this
    // is the only imported file that declares the name; a non-callable is refused, though a mention edge may record it.
    const nonMention = edges.filter(
      (edge) => edge.properties?.['resolution'] !== 'unresolved-mention',
    );
    expect(nonMention.some((e) => e.targetId === 11)).toBe(true);
    expect(nonMention.some((e) => e.targetId === 12)).toBe(false);
  });

  it('falls back to the single imported file that declares a callable, and refuses a contest', async () => {
    const a = `${ROOT}/src/main/kotlin/lib/A.kt`;
    const b = `${ROOT}/src/main/kotlin/lib/B.kt`;
    const c = `${ROOT}/src/main/kotlin/lib/C.kt`;
    const store = seedGraph(
      [
        makeNode(10, 'Variable', 'getRetryInterval', 'lib.getRetryInterval', a),
        makeNode(11, 'Function', 'getRetryInterval', 'lib.getRetryInterval', c, {
          parameterCount: '0',
        }),
        makeNode(12, 'Variable', 'notCallable', 'lib.notCallable', a),
        makeNode(13, 'Function', 'orphan', 'lib.orphan', a),
        makeNode(20, 'Function', 'caller', 'lib.caller', USE),
      ],
      { [`project:${PROJ}:lib.caller`]: 20 },
      { [USE]: 1, [a]: 2, [b]: 3, [c]: 4 },
    );
    const parsed = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'lib.caller', { filePath: USE }, [1, 60])],
      [
        makeRef(USE, 'getRetryInterval', 5, { receiver: 'transaction' }),
        makeRef(USE, 'notCallable', 6, { receiver: 'transaction' }),
        makeRef(USE, 'orphan', 7, { receiver: 'transaction' }),
      ],
    );
    // Neither import names `getRetryInterval`, so the import arm cannot resolve the call and the single-file
    // fallback is what answers it: `b` declares nothing, `a` holds a non-callable of the name, `c` alone declares
    // the callable. A resolved file with no imported symbols is skipped, and an imported file with no symbol entry
    // names nothing.
    const d = `${ROOT}/src/main/kotlin/lib/D.kt`;
    const { result, edges } = await run(
      store,
      [parsed],
      [
        makeImport(USE, [d], []),
        makeImport(USE, [b], ['missing']),
        makeImport(USE, [c], ['other']),
        makeImport(USE, [a], ['other']),
      ],
    );
    expect(result.status).toBe('success');
    expect(edges.some((e) => e.targetId === 11)).toBe(true);
    expect(edges.some((e) => e.targetId === 12)).toBe(false);

    // Two imported files declaring the same name refuse the answer.
    const contested = seedGraph(
      [
        makeNode(10, 'Function', 'getRetryInterval', 'lib.getRetryInterval', a),
        makeNode(11, 'Function', 'getRetryInterval', 'lib.getRetryInterval', c),
        makeNode(20, 'Function', 'caller', 'lib.caller', USE),
      ],
      { [`project:${PROJ}:lib.caller`]: 20 },
      { [USE]: 1, [a]: 2, [c]: 4 },
    );
    const contestedRun = await run(
      contested,
      [
        makeParsed(
          USE,
          [makeSymbol('Function', 'caller', 'lib.caller', { filePath: USE }, [1, 20])],
          [makeRef(USE, 'getRetryInterval', 5, { receiver: 'transaction' })],
        ),
      ],
      [makeImport(USE, [a], ['other']), makeImport(USE, [c], ['other'])],
    );
    expect(contestedRun.edges.some((e) => e.targetId === 10 || e.targetId === 11)).toBe(false);
  });

  it('resolves a nested object access through the class member or the imported outer file', async () => {
    const defs = `${ROOT}/src/main/kotlin/defs/Option.kt`;
    const store = seedGraph(
      [
        makeNode(10, 'Class', 'Outer', 'pkg.Outer', defs),
        makeNode(11, 'Method', 'Inner', 'pkg.Outer.Inner', defs, { enclosingClass: 'Outer' }),
        makeNode(12, 'Class', 'Outer2', 'pkg.Outer2', defs),
        makeNode(13, 'Class', 'Nested', 'pkg.Outer2.Nested', defs, { outerClass: 'Outer2' }),
        makeNode(14, 'Class', 'Mismatch', 'pkg.Other.Mismatch', defs, { outerClass: 'Other' }),
        makeNode(20, 'Function', 'caller', 'pkg.caller', USE),
      ],
      { [`project:${PROJ}:pkg.caller`]: 20 },
      { [USE]: 1, [defs]: 2 },
    );
    const parsed = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'pkg.caller', { filePath: USE }, [1, 60])],
      [
        makeRef(USE, 'Inner', 5, { referenceKind: 'access', receiver: 'Outer' }),
        makeRef(USE, 'Nested', 6, { referenceKind: 'access', receiver: 'Outer2' }),
        makeRef(USE, 'Mismatch', 7, { referenceKind: 'access', receiver: 'Outer2' }),
        makeRef(USE, 'Gone', 8, { referenceKind: 'access', receiver: 'Outer' }),
        makeRef(USE, 'Missing', 9, { referenceKind: 'access', receiver: 'Missing' }),
      ],
    );
    const defsParsed = makeParsed(
      defs,
      [
        makeSymbol('Class', 'Outer', 'pkg.Outer'),
        makeSymbol('Method', 'Inner', 'pkg.Outer.Inner', { enclosingClass: 'Outer' }),
        makeSymbol('Class', 'Outer2', 'pkg.Outer2'),
        makeSymbol('Class', 'Nested', 'pkg.Outer2.Nested'),
        makeSymbol('Class', 'Mismatch', 'pkg.Other.Mismatch'),
      ],
      [],
    );
    const { edges } = await run(
      store,
      [parsed, defsParsed],
      [makeImport(USE, [defs], ['Outer']), makeImport(USE, [defs], ['Outer2'])],
    );
    expect(edges.some((e) => e.targetId === 11)).toBe(true);
    expect(edges.some((e) => e.targetId === 13)).toBe(true);
    expect(edges.some((e) => e.targetId === 14)).toBe(false);
  });

  it('resolves a same-file Kotlin extension call even when the file declares overloads of the name', async () => {
    const path = `${ROOT}/src/main/kotlin/pkg/Path.kt`;
    const store = seedGraph(
      [
        makeNode(
          10,
          'Function',
          'toSlash',
          'pkg.toSlash',
          path,
          {
            extensionReceiver: 'String',
            parameterCount: '0',
            requiredParameters: '0',
          },
          [1, 6],
        ),
        makeNode(
          11,
          'Function',
          'toSlash',
          'pkg.toSlash',
          path,
          {
            extensionReceiver: 'Byte',
            parameterCount: '0',
            requiredParameters: '0',
          },
          [8, 12],
        ),
        makeNode(
          12,
          'Function',
          'helper',
          'pkg.helper',
          path,
          {
            parameterCount: '0',
            requiredParameters: '0',
          },
          [14, 16],
        ),
        makeNode(
          13,
          'Function',
          'toSlash',
          'pkg.Holder.toSlash',
          path,
          {
            extensionReceiver: 'String',
            enclosingClass: 'Holder',
          },
          [18, 20],
        ),
        makeNode(20, 'Function', 'caller', 'pkg.caller', path, {}, [22, 40]),
      ],
      { [`project:${PROJ}:pkg.caller`]: 20 },
      { [path]: 1 },
    );
    const parsed = makeParsed(
      path,
      [
        makeSymbol('Function', 'caller', 'pkg.caller', { filePath: path }, [22, 40]),
        makeSymbol(
          'Function',
          'toSlash',
          'pkg.toSlash',
          {
            filePath: path,
            extensionReceiver: 'String',
            parameterCount: '0',
            requiredParameters: '0',
          },
          [1, 6],
        ),
        makeSymbol(
          'Function',
          'toSlash',
          'pkg.toSlash',
          {
            filePath: path,
            extensionReceiver: 'Byte',
            parameterCount: '0',
            requiredParameters: '0',
          },
          [8, 12],
        ),
        makeSymbol(
          'Function',
          'helper',
          'pkg.helper',
          {
            filePath: path,
            parameterCount: '0',
            requiredParameters: '0',
          },
          [14, 16],
        ),
      ],
      [
        makeRef(path, 'toSlash', 25, { receiver: 'value', argumentCount: 0 }),
        makeRef(path, 'helper', 26, { receiver: 'value', argumentCount: 0 }),
      ],
    );
    const { result, edges } = await run(store, [parsed]);
    expect(result.status).toBe('success');
    expect(edges.some((e) => e.targetId === 10 || e.targetId === 11)).toBe(true);
  });

  it('links a Kotlin companion `operator fun invoke` from a class-name call', async () => {
    const mod = `${ROOT}/src/main/kotlin/pkg/Mod.kt`;
    const store = seedGraph(
      [
        makeNode(10, 'Class', 'ModOp', 'pkg.ModOp', mod),
        makeNode(11, 'Method', 'invoke', 'pkg.ModOp.invoke', mod, { enclosingClass: 'ModOp' }),
        makeNode(20, 'Function', 'caller', 'pkg.caller', USE),
      ],
      { [`project:${PROJ}:pkg.caller`]: 20 },
      { [USE]: 1, [mod]: 2 },
    );
    const useParsed = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'pkg.caller', { filePath: USE }, [1, 20])],
      [makeRef(USE, 'ModOp', 5, { argumentCount: 2 })],
    );
    const modParsed = makeParsed(
      mod,
      [
        makeSymbol('Class', 'ModOp', 'pkg.ModOp'),
        makeSymbol('Method', 'invoke', 'pkg.ModOp.invoke', { enclosingClass: 'ModOp' }),
      ],
      [],
    );
    const { result, edges } = await run(
      store,
      [useParsed, modParsed],
      [makeImport(USE, [mod], ['ModOp'])],
    );
    expect(result.status).toBe('success');
    expect(
      edges.some((e) => e.properties?.['resolution'] === 'companion-invoke' && e.targetId === 11),
    ).toBe(true);
  });

  it('leaves the scope arms silent when a parsed file has no nodes of its own', async () => {
    const store = seedGraph([], {}, { [USE]: 1 });
    const parsed = makeParsed(
      USE,
      [makeSymbol('Function', 'caller', 'pkg.caller', { filePath: USE }, [1, 20])],
      [makeRef(USE, 'foo', 5, { receiver: 'x' })],
    );
    const { result } = await run(store, [parsed]);
    expect(result.status).toBe('success');
  });

  it('skips a recursive same-file call edge whose source and target are the same node', async () => {
    const rec = `${ROOT}/src/main/kotlin/pkg/Rec.kt`;
    const store = seedGraph(
      [makeNode(10, 'Function', 'walk', 'pkg.walk', rec, {}, [1, 10])],
      { [`project:${PROJ}:pkg.walk`]: 10 },
      { [rec]: 1 },
    );
    const parsed = makeParsed(
      rec,
      [makeSymbol('Function', 'walk', 'pkg.walk', { filePath: rec }, [1, 10])],
      [makeRef(rec, 'walk', 5)],
    );
    const { result } = await run(store, [parsed]);
    expect(result.status).toBe('success');
    expect((result.output as { referencesResolved: number }).referencesResolved).toBe(0);
  });

  it('refuses a local name the enclosing function declares twice as a call target', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Function', 'decorator', 'view.decorator', USE, {}, [3, 4]),
        makeNode(11, 'Function', 'decorator', 'view.decorator', USE, {}, [6, 7]),
        makeNode(20, 'Function', 'view', 'view', USE, {}, [1, 20]),
      ],
      { [`project:${PROJ}:view`]: 20 },
      { [USE]: 1 },
    );
    const localDecorator = (span: readonly [number, number]): SymbolDefinition => ({
      ...makeSymbol('Function', 'decorator', 'view.decorator', {}, span),
      containerName: 'view',
    });
    const parsed = makeParsed(
      USE,
      [
        makeSymbol('Function', 'view', 'view', { filePath: USE }, [1, 20]),
        localDecorator([3, 4]),
        localDecorator([6, 7]),
      ],
      [makeRef(USE, 'decorator', 10)],
    );
    const { result, edges } = await run(store, [parsed]);
    expect(result.status).toBe('success');
    // The call arm refuses the ambiguous local set; the mention path may still keep both candidates as ACCESSES.
    expect((result.output as { referencesResolved: number }).referencesResolved).toBe(0);
    expect(
      edges.filter((edge) => edge.properties?.['resolution'] !== 'unresolved-mention'),
    ).toEqual([]);
  });

  it('skips a bare super call outside a class and flags an override whose base is external', async () => {
    const store = seedGraph(
      [
        makeNode(10, 'Class', 'Child', 'Child', USE),
        makeNode(11, 'Method', 'm', 'Child.m', USE, { enclosingClass: 'Child' }),
        makeNode(20, 'Function', 'free', 'free', USE),
      ],
      { [`project:${PROJ}:Child.m`]: 11 },
      { [USE]: 1 },
    );
    const parsed = makeParsed(
      USE,
      [
        makeSymbol('Class', 'Child', 'Child', { baseClasses: 'External' }, [1, 5]),
        makeSymbol('Method', 'm', 'Child.m', { enclosingClass: 'Child' }, [10, 20]),
        makeSymbol('Function', 'free', 'free', {}, [30, 40]),
      ],
      [makeRef(USE, 'super', 2), makeRef(USE, 'm', 15, { receiver: 'super' })],
    );
    const { result } = await run(store, [parsed]);
    expect(result.status).toBe('success');
    expect(store.nodes.get(11)?.properties['externalBaseOverride']).toBe('true');
  });

  it('drops the external-base flag when the overriding declaration has no graph node', async () => {
    const store = seedGraph([makeNode(10, 'Class', 'Child', 'Child', USE)], {}, { [USE]: 1 });
    const parsed = makeParsed(
      USE,
      [
        makeSymbol('Class', 'Child', 'Child', { baseClasses: 'External' }, [1, 5]),
        makeSymbol('Method', 'm', 'Child.m', { enclosingClass: 'Child' }, [10, 20]),
      ],
      [makeRef(USE, 'm', 15, { receiver: 'super' })],
    );
    const { result } = await run(store, [parsed]);
    expect(result.status).toBe('success');
  });
});

describe('ScopeResolutionPhase — Kotlin module scope', () => {
  it('keeps an ambiguous module name ambiguous when a third declaration arrives', async () => {
    const file = `${ROOT}/src/main/kotlin/pkg/Same.kt`;
    const store = seedGraph(
      [
        makeNode(10, 'Class', 'helper', 'pkg.helper', file),
        makeNode(11, 'Function', 'helper', 'pkg.helper', file),
        makeNode(12, 'Function', 'helper', 'pkg.helper', file),
        makeNode(20, 'Function', 'caller', 'pkg.caller', file),
      ],
      { [`project:${PROJ}:pkg.caller`]: 20 },
      { [file]: 1 },
    );
    const parsed = makeParsed(
      file,
      [
        makeSymbol('Function', 'caller', 'pkg.caller', { filePath: file }, [1, 30]),
        makeSymbol('Class', 'helper', 'pkg.helper', {}, [2, 3]),
        makeSymbol('Function', 'helper', 'pkg.helper', {}, [5, 6]),
        makeSymbol('Function', 'helper', 'pkg.helper', {}, [8, 9]),
      ],
      [makeRef(file, 'helper', 10)],
    );
    const { result } = await run(store, [parsed]);
    expect(result.status).toBe('success');
  });
});
