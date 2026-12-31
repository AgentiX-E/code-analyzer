// @code-analyzer/analyzer — Pipeline Phase: ScopeResolution, measured against a parser that is not ours.
//
// **Every case below encodes a defect that was found by comparing the graph with CPython's own parser**
// (`scripts/callgraph-oracle.py`), not by reading the code. The numbers in the comments are the measurements that
// made each one a bug rather than a preference, and they are reproducible with
// `npx tsx scripts/callgraph-quality.ts`.

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { describe, it, expect, afterAll } from 'vitest';

import { resolveImportPath } from '../pipeline/phase-helpers.js';
import { ScopeResolutionPhase } from '../pipeline/phases/scope-resolution.js';

import type {
  CodeAnalyzerConfig,
  GraphNode,
  KnowledgeGraph,
  NodeLabel,
  ParsedFile,
  PipelineContext,
  ReferenceSite,
  ResolvedImport,
  SymbolDefinition,
} from '@code-analyzer/shared';

const PROJ = 'test-proj';
const ROOT = '/proj';
const FILE_A = '/proj/a.py';
const FILE_B = '/proj/b.py';
const FILE_C = '/proj/c.py';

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
  file: string = FILE_A,
): SymbolDefinition {
  return {
    name,
    kind,
    qualifiedName: `${file}:${name}`,
    startLine,
    endLine,
    isExported: true,
    properties: {},
  };
}

function reference(
  targetName: string,
  sourceLine: number,
  receiver?: string,
  sourceFile: string = FILE_A,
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
  language: ParsedFile['language'] = 'python',
): ParsedFile {
  return {
    filePath,
    language,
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

function ctxOf(
  store: InMemoryGraphStore,
  graph: KnowledgeGraph,
  files: ParsedFile[],
  imports: ResolvedImport[] = [],
): PipelineContext {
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
  if (imports.length > 0)
    ctx.phaseData.set('crossFile', { resolvedImports: imports, importEdgesCreated: 0 });
  void store;
  return ctx;
}

/** A graph holding exactly these nodes, filed under a project and a file index. */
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

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('ScopeResolution — a call resolves in the scope the language gives it', () => {
  it('files a class body member apart from a module-level function', async () => {
    // 1 `class Service` (lines 1-20) holds `run` (3-8); `main` (22-30) is module level.
    const graph = graphOf(
      [
        node(1, 'Class', 'Service', FILE_A, 1, 20),
        node(2, 'Function', 'run', FILE_A, 3, 8),
        node(3, 'Function', 'main', FILE_A, 22, 30),
        node(4, 'Function', 'boot', FILE_A, 22, 30),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [symbol('Class', 'Service', 1, 20), symbol('Function', 'main', 22, 30)],
        [reference('boot', 25, 'self')],
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    // `self.boot()` reaches the member; a bare `boot()` would not, because Python has no implicit `self`.
    expect(callEdges(graph).map((edge) => edge.targetId)).toEqual([4]);
  });

  it('refuses a bare call that would need a member of a class in the same file', async () => {
    // **Measured before this rule: 49 of 83 wrong same-file edges on `pallets/flask` were bare calls resolved to a
    // method of a class in the same file**, which is a `NameError` in the program being described.
    const graph = graphOf(
      [
        node(1, 'Class', 'Service', FILE_A, 1, 20),
        node(2, 'Function', 'run', FILE_A, 3, 8),
        node(3, 'Function', 'main', FILE_A, 22, 30),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [symbol('Class', 'Service', 1, 20), symbol('Function', 'main', 22, 30)],
        [reference('run', 25)],
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph)).toEqual([]);
  });

  it('lets a bare call reach a member where the language supplies the receiver implicitly', async () => {
    // The same graph, the same reference, a language with implicit `this` - so the same edge is right.
    const graph = graphOf(
      [
        node(1, 'Class', 'Service', FILE_A, 1, 20),
        node(2, 'Function', 'run', FILE_A, 3, 8),
        node(3, 'Function', 'main', FILE_A, 22, 30),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [symbol('Class', 'Service', 1, 20), symbol('Function', 'main', 22, 30)],
        [reference('run', 25)],
        'typescript',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph).map((edge) => edge.targetId)).toEqual([2]);
  });

  it('finds a nested type whose constructor is declared under the same name', async () => {
    // **Java writes `class Inner { Inner(int a) {} }`, so the type and its constructor are two declarations of one
    // name in one file** - and the name index read that as two answers and refused the name. Measured on
    // `apache/commons-lang@3.14.0`, **163 of the 537 missed edges were a same-file construction of a class that
    // declares a constructor**, which is every class with state. A constructor is reached through its type, so the
    // type is the name and the constructor is its body.
    const graph = graphOf(
      [
        node(1, 'Class', 'Outer', FILE_A, 1, 20),
        node(2, 'Class', 'Inner', FILE_A, 3, 6),
        node(3, 'Constructor', 'Inner', FILE_A, 4, 5),
        node(4, 'Method', 'run', FILE_A, 8, 14),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [
          symbol('Class', 'Outer', 1, 20),
          symbol('Class', 'Inner', 3, 6),
          symbol('Constructor', 'Inner', 4, 5),
          symbol('Method', 'run', 8, 14),
        ],
        [reference('Inner', 10)],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    // **The class node, not the constructor's**: a construction names the type, and the type is what the edge reaches.
    expect(callEdges(graph).map((edge) => edge.targetId)).toEqual([2]);
  });

  it('answers a mention of a class with a same-named constructor with the class', async () => {
    // **The constructor yields the simple name to its type in the file index too.** The call arm above resolved a
    // construction of `Inner` because it reads the type separately; a *mention* - `Inner.INSTANCE`, `Inner x;` - reads
    // the file index through `mentionOf`, and the index had filed the class beside its own constructor as two answers
    // and refused the name. Measured on `apache/commons-lang@3.17.0`, six private rule classes that the public
    // formatter names this way were reported dead, and on `google/gson@2.15.0` the two abstract classes it constructs
    // through anonymous subclasses were too: the type reference was written and named nothing.
    const graph = graphOf(
      [
        node(1, 'Class', 'Outer', FILE_A, 1, 20),
        node(2, 'Class', 'Inner', FILE_A, 3, 10),
        node(3, 'Constructor', 'Inner', FILE_A, 4, 6),
        node(4, 'Method', 'run', FILE_A, 12, 18),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [
          symbol('Class', 'Outer', 1, 20),
          symbol('Class', 'Inner', 3, 10),
          symbol('Constructor', 'Inner', 4, 6),
          symbol('Method', 'run', 12, 18),
        ],
        [{ ...reference('Inner', 15), referenceKind: 'access' }],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    const targets = [...graph.edges.values()]
      .filter((edge) => edge.type === 'ACCESSES' && edge.sourceId === 4)
      .map((edge) => edge.targetId);
    expect(targets).toEqual([2]);
  });

  it('lets the type take the name back when the constructor is seen first', async () => {
    // The node order follows the parse, and a body may file its constructor before its class. The type is still the
    // one declaration that owns the name: a field written `Inner value;` depends on the class, not on its body.
    const graph = graphOf(
      [
        node(1, 'Class', 'Outer', FILE_A, 1, 20),
        node(2, 'Constructor', 'Inner', FILE_A, 4, 6),
        node(3, 'Class', 'Inner', FILE_A, 3, 10),
        node(4, 'Method', 'run', FILE_A, 12, 18),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [
          symbol('Class', 'Outer', 1, 20),
          symbol('Constructor', 'Inner', 4, 6),
          symbol('Class', 'Inner', 3, 10),
          symbol('Method', 'run', 12, 18),
        ],
        [{ ...reference('Inner', 15), referenceKind: 'type' }],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    const targets = [...graph.edges.values()]
      .filter((edge) => edge.type === 'USES_TYPE' && edge.sourceId === 4)
      .map((edge) => edge.targetId);
    expect(targets).toEqual([3]);
  });

  it('still refuses a mention when two declarations share a name and neither is a constructor', async () => {
    // **The rule widens to a constructor, not to any duplicate.** Two nested types with one name stay two answers, and
    // a mention of that name still names neither.
    const graph = graphOf(
      [
        node(1, 'Class', 'Outer', FILE_A, 1, 20),
        node(2, 'Class', 'Inner', FILE_A, 3, 6),
        node(3, 'Function', 'Inner', FILE_A, 8, 10),
        node(4, 'Method', 'run', FILE_A, 12, 18),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [
          symbol('Class', 'Outer', 1, 20),
          symbol('Class', 'Inner', 3, 6),
          symbol('Function', 'Inner', 8, 10),
          symbol('Method', 'run', 12, 18),
        ],
        [{ ...reference('Inner', 15), referenceKind: 'access' }],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    const edges = [...graph.edges.values()].filter(
      (edge) => edge.type === 'ACCESSES' && edge.sourceId === 4,
    );
    expect(edges).toEqual([]);
  });

  it('constructs a class whose name is shared with type-only interfaces', async () => {
    // **redis/ioredis@5.4.2 declares `class Redis` (lib/Redis.ts:64) and two `interface Redis` (862, 907) in one
    // file; `class Cluster` and two `interface Cluster` do the same in lib/cluster/index.ts.** TypeScript permits
    // the collision because an interface occupies the type namespace and a class the value namespace - and a
    // construction `new Redis()` can only name the value. The module index filed all three under one name and
    // `keepLast` marked it ambiguous, so `Redis.ts|createClient -> Redis` and `duplicate -> Redis` and
    // `cluster/index.ts|duplicate -> Cluster` were scored misses in the callgraph-ts oracle. A type-only
    // declaration is not a second answer to a value-position question: it cannot be called or constructed.
    const graph = graphOf(
      [
        node(1, 'Class', 'Redis', FILE_A, 1, 20),
        node(2, 'Interface', 'Redis', FILE_A, 22, 24),
        node(3, 'Interface', 'Redis', FILE_A, 26, 28),
        node(4, 'Method', 'createClient', FILE_A, 30, 35),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [
          symbol('Class', 'Redis', 1, 20),
          symbol('Interface', 'Redis', 22, 24),
          symbol('Interface', 'Redis', 26, 28),
          symbol('Method', 'createClient', 30, 35),
        ],
        [reference('Redis', 33)],
        'typescript',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    // The class is the only runtime value, so the construction reaches it - not an interface, not nothing.
    expect(callEdges(graph).map((edge) => edge.targetId)).toEqual([1]);
  });

  it('refuses a declaration nested in a function, which belongs to that function alone', async () => {
    // **Measured: 40 of the 43 remaining wrong same-file edges were a bare call from one function to a nested
    // declaration in a different function.** `def test_x(): class MyException(Exception)` is not module level.
    const graph = graphOf(
      [
        node(1, 'Function', 'outer', FILE_A, 1, 20),
        node(2, 'Class', 'Inner', FILE_A, 3, 8),
        node(3, 'Function', 'other', FILE_A, 22, 30),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [symbol('Function', 'outer', 1, 20), symbol('Function', 'other', 22, 30)],
        [reference('Inner', 25)],
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph)).toEqual([]);
  });

  it('does not read two declarations with the same line range as one inside the other', async () => {
    // **A one-line arrow function and the function that holds it share a range**, and "contains or equals" made every
    // declaration look nested inside whatever it was compared with - which filed whole files into the local scope.
    const graph = graphOf(
      [
        node(1, 'Function', 'first', FILE_A, 5, 5),
        node(2, 'Function', 'second', FILE_A, 5, 5),
        node(3, 'Function', 'caller', FILE_A, 40, 50),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(FILE_A, [symbol('Function', 'caller', 40, 50)], [reference('second', 45)]),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph).map((edge) => edge.targetId)).toEqual([2]);
  });
});

describe('ScopeResolution — the owner of a call is the innermost function that contains it', () => {
  it('attributes a call in a nested function to the nested function', async () => {
    // **Measured: 40 of 94 wrong `CALLS` edges on `pallets/flask` named an owner that does not contain the call.**
    // The phase took the first containing symbol in declaration order, which is the outer one whenever they nest.
    const graph = graphOf(
      [
        node(1, 'Function', 'decorator', FILE_A, 1, 30),
        node(2, 'Function', 'wrapper', FILE_A, 5, 12),
        node(3, 'Function', 'helper', FILE_A, 40, 50),
      ],
      [FILE_A],
    );
    const files = [
      parsedFile(
        FILE_A,
        [symbol('Function', 'decorator', 1, 30), symbol('Function', 'wrapper', 5, 12)],
        [reference('helper', 8)],
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph).map((edge) => edge.sourceId)).toEqual([2]);
  });
});

describe('ScopeResolution — an import reaches the file that declares the name', () => {
  it('follows one re-export, which is how a package front door is built', async () => {
    // **`from flask import redirect` names `flask/__init__.py`, which does not define `redirect`.** Measured: every
    // public name of every re-exporting package resolved to nothing, which lost `url_for` and `redirect` at ten call
    // sites in the tutorial example and nothing else.
    const graph = graphOf(
      [
        node(1, 'Function', 'redirect', FILE_C, 1, 10),
        node(2, 'Function', 'caller', FILE_A, 1, 10),
      ],
      [FILE_A, FILE_B, FILE_C],
    );
    const files = [
      parsedFile(FILE_A, [symbol('Function', 'caller', 1, 10)], [reference('redirect', 5)]),
      parsedFile(FILE_B, [], []),
      parsedFile(FILE_C, [], []),
    ];
    const imports: ResolvedImport[] = [
      {
        sourceFile: FILE_A,
        importPath: 'pkg',
        importedSymbols: ['redirect'],
        resolvedFiles: [FILE_B],
        semantics: 'named',
      },
      {
        sourceFile: FILE_B,
        importPath: '.helpers',
        importedSymbols: ['redirect'],
        resolvedFiles: [FILE_C],
        semantics: 'named',
      },
    ];
    await new ScopeResolutionPhase().execute(
      ctxOf(new InMemoryGraphStore(), graph, files, imports),
    );

    expect(callEdges(graph)).toEqual([{ sourceId: 2, targetId: 1, resolution: 'import' }]);
  });

  it('stops at one hop, so a chain of re-exports is not followed twice', async () => {
    // The second hop would need a module graph rather than a file graph, and following it here would let one
    // mis-resolved import pull in an unrelated file.
    const graph = graphOf(
      [
        node(1, 'Function', 'redirect', FILE_C, 1, 10),
        node(2, 'Function', 'caller', FILE_A, 1, 10),
      ],
      [FILE_A, FILE_B, FILE_C],
    );
    const files = [
      parsedFile(FILE_A, [symbol('Function', 'caller', 1, 10)], [reference('redirect', 5)]),
      parsedFile(FILE_B, [], []),
      parsedFile(FILE_C, [], []),
    ];
    const imports: ResolvedImport[] = [
      {
        sourceFile: FILE_A,
        importPath: 'pkg',
        importedSymbols: ['redirect'],
        resolvedFiles: [FILE_B],
        semantics: 'named',
      },
    ];
    await new ScopeResolutionPhase().execute(
      ctxOf(new InMemoryGraphStore(), graph, files, imports),
    );

    expect(callEdges(graph)).toEqual([]);
  });
});

describe('resolveImportPath — a checkout of a library holds the library', () => {
  it('resolves a bare package name against a src layout', () => {
    // **Measured on `pallets/flask` 3.0.3: every import from an example or a test into the library resolved to zero
    // files**, because the resolver looked for `<root>/flask/__init__.py` and the package is under `src/`.
    const root = mkdtempSync(join(tmpdir(), 'ca-src-layout-'));
    dirs.push(root);
    mkdirSync(join(root, 'src', 'pkg'), { recursive: true });
    writeFileSync(join(root, 'src', 'pkg', '__init__.py'), '');
    mkdirSync(join(root, 'examples'), { recursive: true });
    const importer = join(root, 'examples', 'demo.py');
    writeFileSync(importer, 'from pkg import thing\n');

    expect(resolveImportPath('pkg', importer, root)).toBe(join(root, 'src', 'pkg', '__init__.py'));
    expect(resolveImportPath('pkg.helpers', importer, root)).toBeNull();
  });

  it('keeps a relative import anchored where it was written', () => {
    const root = mkdtempSync(join(tmpdir(), 'ca-relative-'));
    dirs.push(root);
    mkdirSync(join(root, 'pkg'), { recursive: true });
    writeFileSync(join(root, 'pkg', '__init__.py'), '');
    writeFileSync(join(root, 'pkg', 'helpers.py'), '');
    const importer = join(root, 'pkg', 'caller.py');
    writeFileSync(importer, 'from . import helpers\n');

    expect(resolveImportPath('.helpers', importer, root)).toBe(join(root, 'pkg', 'helpers.py'));
  });
});

/**
 * **A Java name is answered by its own package, and the graph had no such rule.**
 *
 * The language's order is the enclosing type, then a single-type import, then the package it is written in. The
 * product had the first two and a whole-graph fallback that refuses a name two files declare - and one of the two
 * files is often the package's own. Measured on `apache/commons-lang@3.14.0`: `Streams.java` calls
 * `Functions.asPredicate(…)`, the checkout declares `lang3.Functions` and `lang3.function.Functions`, and the call
 * resolved to nothing at all; `SerializationUtils` raises `new SerializationException(…)` from its own package in the
 * same way, three times.
 */
describe('ScopeResolution — a name the package declares', () => {
  const PKG = '/proj/pkg';
  const UTILS = `${PKG}/SerializationUtils.java`;
  const EXCEPTION = `${PKG}/SerializationException.java`;
  const STREAMS = `${PKG}/Streams.java`;
  const FUNCTIONS = `${PKG}/Functions.java`;
  const OTHER_FUNCTIONS = `/proj/other/Functions.java`;

  it('answers a type the file`s own package declares, with no import between them', async () => {
    const graph = graphOf(
      [
        node(1, 'Class', 'SerializationUtils', UTILS, 1, 40),
        node(2, 'Method', 'clone', UTILS, 3, 20),
        node(3, 'Class', 'SerializationException', EXCEPTION, 1, 10),
      ],
      [UTILS, EXCEPTION],
    );
    const files = [
      parsedFile(
        UTILS,
        [
          symbol('Class', 'SerializationUtils', 1, 40, UTILS),
          symbol('Method', 'clone', 3, 20, UTILS),
        ],
        [reference('SerializationException', 12, undefined, UTILS)],
        'java',
      ),
      parsedFile(
        EXCEPTION,
        [symbol('Class', 'SerializationException', 1, 10, EXCEPTION)],
        [],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph)).toEqual([{ sourceId: 2, targetId: 3, resolution: 'package' }]);
  });

  it('refuses the same shape in a language that has no packages', async () => {
    // **The rule is Java's, and a TypeScript file that reaches a sibling module without importing it reaches
    // nothing.** The same graph, the same two files, one language apart - and no edge.
    const graph = graphOf(
      [
        node(1, 'Class', 'SerializationUtils', UTILS, 1, 40),
        node(2, 'Method', 'clone', UTILS, 3, 20),
        node(3, 'Class', 'SerializationException', EXCEPTION, 1, 10),
      ],
      [UTILS, EXCEPTION],
    );
    const files = [
      parsedFile(
        UTILS,
        [symbol('Class', 'SerializationUtils', 1, 40), symbol('Method', 'clone', 3, 20)],
        [reference('SerializationException', 12, undefined, UTILS)],
        'typescript',
      ),
      parsedFile(
        EXCEPTION,
        [symbol('Class', 'SerializationException', 1, 10, EXCEPTION)],
        [],
        'typescript',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph)).toEqual([]);
  });

  it('answers a member of a class the package declares, when the whole graph names two', async () => {
    // `Functions.asPredicate(predicate)` inside `Streams`: the receiver is a class, and the class name alone is
    // ambiguous in a checkout that declares two `Functions` in two packages. The file's own directory is the evidence
    // that decides it, and it is the language's rule rather than a guess.
    const graph = graphOf(
      [
        node(1, 'Class', 'Streams', STREAMS, 1, 40),
        node(2, 'Method', 'allMatch', STREAMS, 3, 20),
        node(3, 'Class', 'Functions', FUNCTIONS, 1, 60),
        node(4, 'Method', 'asPredicate', FUNCTIONS, 5, 9),
        node(5, 'Class', 'Functions', OTHER_FUNCTIONS, 1, 60),
        node(6, 'Method', 'asPredicate', OTHER_FUNCTIONS, 5, 9),
      ],
      [STREAMS, FUNCTIONS, OTHER_FUNCTIONS],
    );
    const files = [
      parsedFile(
        STREAMS,
        [symbol('Class', 'Streams', 1, 40, STREAMS), symbol('Method', 'allMatch', 3, 20, STREAMS)],
        [reference('asPredicate', 15, 'Functions', STREAMS)],
        'java',
      ),
      parsedFile(
        FUNCTIONS,
        [
          symbol('Class', 'Functions', 1, 60, FUNCTIONS),
          { ...symbol('Method', 'asPredicate', 5, 9, FUNCTIONS), containerName: 'Functions' },
        ],
        [],
        'java',
      ),
      parsedFile(
        OTHER_FUNCTIONS,
        [
          symbol('Class', 'Functions', 1, 60, OTHER_FUNCTIONS),
          { ...symbol('Method', 'asPredicate', 5, 9, OTHER_FUNCTIONS), containerName: 'Functions' },
        ],
        [],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph)).toEqual([{ sourceId: 2, targetId: 4, resolution: 'static' }]);
  });
});

describe('ScopeResolution — a name imported as a class is not a module', () => {
  const USER = '/proj/lang/ObjectUtils.java';
  const STREAMS = '/proj/lang/stream/Streams.java';

  it('does not answer a call on what a class-name factory returned out of that class`s file', async () => {
    // **`Streams.of(values).filter(p)` is a call on the `Stream` that `of` returned.** The receiver is rooted at a name
    // the file imports, and the module arm answered `filter` from that name's file - where `apache/commons-lang`'s
    // `lang3.stream.Streams` really does declare `forEach`, `map`, `filter` and `collect`. Measured: **nine wrong
    // claims on that corpus**, every one of them a method of the JDK's `Stream`.
    const graph = graphOf(
      [
        node(1, 'Class', 'ObjectUtils', USER, 1, 40),
        node(2, 'Method', 'firstNonNull', USER, 3, 20),
        node(3, 'Class', 'Streams', STREAMS, 1, 30),
        node(4, 'Method', 'forEach', STREAMS, 5, 9),
      ],
      [USER, STREAMS],
    );
    const files = [
      parsedFile(
        USER,
        [
          symbol('Class', 'ObjectUtils', 1, 40, USER),
          symbol('Method', 'firstNonNull', 3, 20, USER),
        ],
        [reference('forEach', 12, 'Streams.of(values)', USER)],
        'java',
      ),
      parsedFile(
        STREAMS,
        [
          symbol('Class', 'Streams', 1, 30, STREAMS),
          { ...symbol('Method', 'forEach', 5, 9, STREAMS), containerName: 'Streams' },
        ],
        [],
        'java',
      ),
    ];
    const imports: ResolvedImport[] = [
      {
        sourceFile: USER,
        importPath: 'pkg.Streams',
        importedSymbols: ['Streams'],
        resolvedFiles: [STREAMS],
        semantics: 'named',
      },
    ];
    await new ScopeResolutionPhase().execute(
      ctxOf(new InMemoryGraphStore(), graph, files, imports),
    );

    expect(callEdges(graph)).toEqual([]);
  });

  it('still answers a call on the class itself', async () => {
    // The same file, the same name, one receiver apart: `Streams.forEach(…)` names a member of the class, which is
    // what the `static` arm is for - and the guard changes which arm answers, not whether the edge exists.
    const graph = graphOf(
      [
        node(1, 'Class', 'ObjectUtils', USER, 1, 40),
        node(2, 'Method', 'firstNonNull', USER, 3, 20),
        node(3, 'Class', 'Streams', STREAMS, 1, 30),
        node(4, 'Method', 'forEach', STREAMS, 5, 9),
      ],
      [USER, STREAMS],
    );
    const files = [
      parsedFile(
        USER,
        [
          symbol('Class', 'ObjectUtils', 1, 40, USER),
          symbol('Method', 'firstNonNull', 3, 20, USER),
        ],
        [reference('forEach', 12, 'Streams', USER)],
        'java',
      ),
      parsedFile(
        STREAMS,
        [
          symbol('Class', 'Streams', 1, 30, STREAMS),
          { ...symbol('Method', 'forEach', 5, 9, STREAMS), containerName: 'Streams' },
        ],
        [],
        'java',
      ),
    ];
    const imports: ResolvedImport[] = [
      {
        sourceFile: USER,
        importPath: 'pkg.Streams',
        importedSymbols: ['Streams'],
        resolvedFiles: [STREAMS],
        semantics: 'named',
      },
    ];
    await new ScopeResolutionPhase().execute(
      ctxOf(new InMemoryGraphStore(), graph, files, imports),
    );

    expect(callEdges(graph)).toEqual([{ sourceId: 2, targetId: 4, resolution: 'static' }]);
  });
});

describe('ScopeResolution — a class name inherits what its base declares', () => {
  const BASE = '/proj/pkg/Base.java';
  const SUB = '/proj/pkg/Sub.java';

  it('answers a member the named class only inherits', async () => {
    // **`Sub.inherited()` runs `Base.inherited`, and the static arm stopped at the class the name resolves to.**
    // Java inherits a static member like any other, and a class-name receiver is the one shape where the name is
    // unambiguous - so the class's own declaration and its base chain are one question, asked once. Found by the
    // member-reference measurement: `MultiBackgroundInitializer::getTaskCount` and `::isInitialized` are two of the
    // 37 member references `javac` attributes to `BackgroundInitializer` and nothing claimed.
    const graph = graphOf(
      [
        node(1, 'Class', 'Sub', SUB, 1, 20),
        node(2, 'Method', 'run', SUB, 3, 20),
        node(3, 'Class', 'Base', BASE, 1, 30),
        node(4, 'Method', 'inherited', BASE, 5, 9),
      ],
      [SUB, BASE],
    );
    const files = [
      parsedFile(
        SUB,
        [
          { ...symbol('Class', 'Sub', 1, 20, SUB), properties: { baseClasses: 'Base' } },
          symbol('Method', 'run', 3, 20, SUB),
        ],
        [reference('inherited', 10, 'Sub', SUB)],
        'java',
      ),
      parsedFile(
        BASE,
        [
          symbol('Class', 'Base', 1, 30, BASE),
          { ...symbol('Method', 'inherited', 5, 9, BASE), containerName: 'Base' },
        ],
        [],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph)).toEqual([{ sourceId: 2, targetId: 4, resolution: 'static' }]);
  });

  it('prefers the class`s own declaration to its base`s', async () => {
    // The override is what runs, which is the same sentence the `inherited` arm states - read here because the walk
    // is breadth first and the class is the first thing on it.
    const graph = graphOf(
      [
        node(1, 'Class', 'Sub', SUB, 1, 20),
        node(2, 'Method', 'run', SUB, 3, 20),
        node(3, 'Method', 'inherited', SUB, 5, 9),
        node(4, 'Class', 'Base', BASE, 1, 30),
        node(5, 'Method', 'inherited', BASE, 5, 9),
      ],
      [SUB, BASE],
    );
    const files = [
      parsedFile(
        SUB,
        [
          { ...symbol('Class', 'Sub', 1, 20, SUB), properties: { baseClasses: 'Base' } },
          symbol('Method', 'run', 3, 20, SUB),
          { ...symbol('Method', 'inherited', 5, 9, SUB), containerName: 'Sub' },
        ],
        [reference('inherited', 10, 'Sub', SUB)],
        'java',
      ),
      parsedFile(
        BASE,
        [
          symbol('Class', 'Base', 1, 30, BASE),
          { ...symbol('Method', 'inherited', 5, 9, BASE), containerName: 'Base' },
        ],
        [],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));

    expect(callEdges(graph).map((edge) => edge.targetId)).toEqual([3]);
  });
});

// **A name the file declares is not a declaration the call runs.** `CompositeFormat.reformat` writes
// `format(parseObject(input))`: the file declares `format` with three parameters and `parseObject` with two, and both
// calls pass one - so both run methods of `java.text.Format`, which the checkout does not hold. Answering by name
// claimed two edges that run elsewhere.
describe('ScopeResolution — a name is answered by its signature', () => {
  const JAVA = '/proj/CompositeFormat.java';

  /** The file, with each method stating how many arguments it takes. */
  const filesOf = (): ParsedFile[] => [
    parsedFile(
      JAVA,
      [
        symbol('Class', 'CompositeFormat', 1, 10, JAVA),
        {
          ...symbol('Method', 'format', 3, 5, JAVA),
          containerName: 'CompositeFormat',
          properties: { parameterCount: '3', requiredParameters: '3' },
        },
        {
          ...symbol('Method', 'parseObject', 6, 9, JAVA),
          containerName: 'CompositeFormat',
          properties: { parameterCount: '2', requiredParameters: '2' },
        },
      ],
      [reference('format', 12, undefined, JAVA)],
      'java',
    ),
  ];

  it('refuses a call whose argument count no declaration in the file takes', async () => {
    const graph = graphOf(
      [
        node(1, 'Class', 'CompositeFormat', JAVA, 1, 10),
        node(2, 'Method', 'format', JAVA, 3, 5),
        node(3, 'Method', 'parseObject', JAVA, 6, 9),
        node(4, 'Method', 'reformat', JAVA, 11, 14),
      ],
      [JAVA],
    );
    const files = filesOf();
    files[0]!.references[0] = { ...reference('format', 12, undefined, JAVA), argumentCount: 1 };
    files[0]!.symbols.push({
      ...symbol('Method', 'reformat', 11, 14, JAVA),
      containerName: 'CompositeFormat',
    });
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));
    expect(callEdges(graph)).toEqual([]);
  });

  it('answers the same name when the call passes the arguments it declares', async () => {
    const graph = graphOf(
      [
        node(1, 'Class', 'CompositeFormat', JAVA, 1, 10),
        node(2, 'Method', 'format', JAVA, 3, 5),
        node(3, 'Method', 'parseObject', JAVA, 6, 9),
        node(4, 'Method', 'reformat', JAVA, 11, 14),
      ],
      [JAVA],
    );
    const files = filesOf();
    files[0]!.references[0] = { ...reference('format', 12, undefined, JAVA), argumentCount: 3 };
    files[0]!.symbols.push({
      ...symbol('Method', 'reformat', 11, 14, JAVA),
      containerName: 'CompositeFormat',
    });
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));
    expect(callEdges(graph)).toEqual([{ sourceId: 4, targetId: 2, resolution: 'sameFile' }]);
  });
});

// **`interface A extends B` makes every member of `B` a member of `A`.** `IOStream` extends
// `IOBaseStream<T, IOStream<T>, …>` and every one of its methods calls the base's `unwrap()`; the walk read `extends`
// on classes only, so 42 of the pairs javac expected on `apache/commons-io` were unanswered.
describe('ScopeResolution — an interface inherits what it extends', () => {
  const BASE = '/proj/IOBaseStream.java';
  const STREAM = '/proj/IOStream.java';

  it('answers a bare call with the declaration the extended interface holds', async () => {
    // **Two files, because one file would let the same-file arm answer the name.** The declaration lives in the
    // interface this one extends, which is a base rather than a neighbour.
    const graph = graphOf(
      [
        node(1, 'Interface', 'IOBaseStream', BASE, 1, 5),
        node(2, 'Method', 'unwrap', BASE, 2, 4),
        node(3, 'Interface', 'IOStream', STREAM, 6, 12),
        node(4, 'Method', 'run', STREAM, 7, 11),
      ],
      [BASE, STREAM],
    );
    const files = [
      parsedFile(
        BASE,
        [
          { ...symbol('Interface', 'IOBaseStream', 1, 5, BASE), properties: {} },
          { ...symbol('Method', 'unwrap', 2, 4, BASE), containerName: 'IOBaseStream' },
        ],
        [],
        'java',
      ),
      parsedFile(
        STREAM,
        [
          {
            ...symbol('Interface', 'IOStream', 6, 12, STREAM),
            properties: { baseClasses: 'IOBaseStream' },
          },
          { ...symbol('Method', 'run', 7, 11, STREAM), containerName: 'IOStream' },
        ],
        [{ ...reference('unwrap', 9, undefined, STREAM), argumentCount: 0 }],
        'java',
      ),
    ];
    await new ScopeResolutionPhase().execute(ctxOf(new InMemoryGraphStore(), graph, files));
    expect(callEdges(graph)).toEqual([{ sourceId: 4, targetId: 2, resolution: 'inherited' }]);
  });
});
