// Whether a symbol can ever run, and the two surfaces that keep one alive.
//
// **The feature a competitor ships and this product did not** — and the reason the first draft of it was wrong. The
// draft asked "does this function have an incoming `CALLS` edge", which is the question every cheap dead-code tool
// asks, and on `pallets/flask@3.0.3` it answers **979 of 1 109 functions** — a report in which nine tenths of a
// published library is dead. The defect is not a threshold. **A function called only by a function that is itself
// dead is dead**, and an edge-count cannot see that; and **a method nothing in the repository calls is the normal
// state of a library's public API**, which an edge-count cannot see either.
//
// So the question is asked the way a linker asks it: from roots, over use edges, transitively.
//
// **Two surfaces, because two different things keep code alive.**
//
//   * the **executed surface** — what a run can reach: entry points, routes a framework dispatches, tests a runner
//     collects. A symbol reachable from here runs when the program runs.
//   * the **published surface** — what another repository can reach through this package's public names. `Flask.run`
//     has no caller anywhere in flask's own sources and is not dead; it is the API. The same is true of
//     `zod`'s exported schemas and of every Spring controller a `@RestController` annotation registers.
//
// **A symbol is dead only when both surfaces miss it**, and the report says which surface kept each survivor alive,
// because "not called here" and "not reachable at all" are different statements and only the second is a finding.
//
// **What this deliberately does not model**, stated so the report can be read for what it is: a call through
// reflection or a string-keyed dispatcher, a symbol reached only through a configuration file, and a symbol reached
// only by code outside the analysed root. Those are the escapes that make a dead-code report a *lead* rather than a
// verdict, which is why every finding carries the rule that produced it and why `ignoreNames` exists.

import {
  EDGE_ACCESSES,
  EDGE_CALLS,
  EDGE_EXTENDS,
  EDGE_HANDLES,
  EDGE_HANDLES_ROUTE,
  EDGE_HAS_METHOD,
  EDGE_IMPLEMENTS,
  EDGE_INSTANTIATES,
  EDGE_METHOD_IMPLEMENTS,
  EDGE_METHOD_OVERRIDES,
  EDGE_USES_TYPE,
  isDeclarationLabel,
} from '@code-analyzer/shared';

import type { GraphNode, KnowledgeGraph, NodeLabel } from '@code-analyzer/shared';

/** Why a node is a root. Printed in the report so a reader can disagree with the rule rather than with the finding. */
export type RootKind = 'entry' | 'route' | 'test' | 'published' | 'declared';

export interface ReachRoot {
  readonly nodeId: number;
  readonly kind: RootKind;
  readonly because: string;
}

/** How a symbol stays alive, or that it does not. */
export type Liveness = 'entry' | 'called' | 'published' | 'dead';

export interface DeadSymbol {
  readonly nodeId: number;
  readonly name: string;
  readonly qualifiedName: string;
  readonly filePath: string;
  readonly label: NodeLabel;
  readonly startLine: number | null;
  /** The rule that made it a finding, in a sentence a reader can check. */
  readonly because: string;
}

export interface ReachabilityOptions {
  /** Names a runtime calls with no call site in the repository. Added to the built-in list, never instead of it. */
  readonly entryNames?: readonly string[];
  /** Files whose contents are executed rather than imported. Added to the built-in list. */
  readonly entryFiles?: readonly RegExp[];
  /** Qualified names or globs that are roots whatever the graph says. */
  readonly entryPoints?: readonly string[];
  /** Names that are never reported, for the escapes this analysis does not model. */
  readonly ignoreNames?: readonly string[];
  /** Report symbols in test files too. A test helper nothing calls is dead like anything else, so this is on. */
  readonly includeTests?: boolean;
  /**
   * The directory the analysis was rooted at, when the paths in the graph are absolute. Defaults to
   * `graph.rootPath`.
   *
   * **A rule about a repository's layout must not read the machine's.** Every rule below that matches a path —
   * `benchmarks/`, `tests/`, `bin/`, `__tests__/` — is a statement about a directory **inside** the checkout, and an
   * absolute path carries directories that have nothing to do with it. Measured: the same graph reported 0 findings on
   * `colinhacks/zod` locally and **164** on a CI runner, because the runner unpacks the checkout under
   * `.../benchmarks/corpora/zod-3.23.8/`, which made every package in it unpublished and every exported symbol dead.
   */
  readonly rootPath?: string;
}

export interface ReachabilityReport {
  readonly roots: ReachRoot[];
  /** Function-like and class nodes the question was asked about. */
  readonly considered: number;
  readonly reachableFromEntry: number;
  readonly reachableFromPublished: number;
  /** **Zero here means the graph cannot answer the question**, and every list below is empty because of that. */
  readonly callEdges: number;
  readonly dead: DeadSymbol[];
  /** Not executed inside this repository, but part of a surface something outside it can reach. */
  readonly published: DeadSymbol[];
  readonly ignored: number;
}

/** Edges along which "this can run" implies "the target can run". */
const REACHING_EDGES: ReadonlySet<string> = new Set([
  EDGE_CALLS,
  // **A name mentioned is a name depended on.** A function passed as a callback, stored in a dispatch table or
  // registered with a signal is invoked by something this graph cannot see, so the mention is the only evidence there
  // is — and without it the detector reports the product's own `callback=...` idiom as 38 dead functions on flask.
  EDGE_ACCESSES,
  EDGE_INSTANTIATES,
  EDGE_HANDLES,
  EDGE_HANDLES_ROUTE,
  EDGE_HAS_METHOD,
  EDGE_EXTENDS,
  EDGE_IMPLEMENTS,
  // **A type a live declaration names is a type the code cannot be read without.** The edge exists because a name in
  // a type position is a dependency - `abstract class Class` in `colinhacks/zod@3.23.8` is named once, inside
  // `<T extends typeof Class>` - and a reader that stops at calls and accesses reports it as dead.
  EDGE_USES_TYPE,
  EDGE_METHOD_IMPLEMENTS,
  EDGE_METHOD_OVERRIDES,
]);

/**
 * An edge whose two ends are invoked interchangeably.
 *
 * **An override is reached when the call goes through the base type**, and a base implementation is reached when a
 * caller holds the subclass — so the pass reads these edges in both directions. Without that, every override in a
 * repository whose calls resolve to the interface looks dead, which is the second-largest false-positive class a
 * dead-code tool has.
 */
const BIDIRECTIONAL_EDGES: ReadonlySet<string> = new Set([
  EDGE_METHOD_OVERRIDES,
  EDGE_METHOD_IMPLEMENTS,
]);

/** Names a runtime invokes without a call site. */
const ENTRY_NAMES: ReadonlySet<string> = new Set([
  'main',
  '__main__',
  'activate',
  'deactivate',
  'bootstrap',
  'setup',
  'teardown',
]);

/** Files that are executed rather than imported. */
const ENTRY_FILES: readonly RegExp[] = [
  /(^|\/)(bin|scripts?)\/[^/]+$/,
  // **A file under `benchmarks/` is a program, not a library.** `zod` ships `src/benchmarks/realworld.ts`, which builds
  // a schema and times it: its helpers are called from its own top level and nowhere else, which is what every script
  // looks like. Four of the last four findings on `colinhacks/zod@3.23.8` were exactly this file.
  /(^|\/)(benchmarks?|perf)\/[^/]+$/,
  /(^|\/)(manage|setup|conftest|noxfile|fabfile|wsgi|asgi)\.py$/,
  /(^|\/)[^/]*\.config\.[cm]?[jt]s$/,
];

/** A file that carries a package's public names: `__init__.py`, or a JavaScript/TypeScript entry module. */
const PACKAGE_ENTRY_FILE = /(^|\/)__init__\.py$|(^|\/)index\.[cm]?[jt]sx?$/;

/**
 * Directories a repository ships *with* a package rather than *as* one.
 *
 * **`tests/__init__.py` is a package in the Python sense and not part of what anyone imports from the repository**, and
 * a rule that published it would keep every test helper alive. The list is a statement about what a repository's front
 * door is, and it is short on purpose.
 */
const NOT_PUBLISHED: ReadonlySet<string> = new Set([
  'test',
  'tests',
  'testing',
  '__tests__',
  'example',
  'examples',
  'sample',
  'samples',
  'docs',
  'doc',
  'scripts',
  'tools',
  'benchmarks',
  'fixtures',
  'vendor',
]);

const CALLABLE_LABELS: ReadonlySet<string> = new Set(['Function', 'Method', 'Constructor']);

function isCallable(label: NodeLabel): boolean {
  return CALLABLE_LABELS.has(String(label));
}

/** A name another repository can reach by asking for it: no leading underscore, in either language's convention. */
function isPublicName(name: string): boolean {
  return name.length > 0 && !name.startsWith('_');
}

/** The path segments of a file, in the coordinates the graph was built in. */
function segments(filePath: string): string[] {
  return filePath.split(/[\\/]/).filter((part) => part.length > 0);
}

/**
 * A path as the repository sees it: the analysis root removed.
 *
 * **Every layout rule in this file is about a directory inside the checkout**, so the machine's directories have to go
 * before any of them reads the path. A path that does not start with the root is returned unchanged, because a caller
 * may well hand a graph whose paths are already relative — which is what the pipeline produces — and a rule that
 * insisted on stripping something would then be wrong about every file.
 */
/**
 * A path with `/` as its only separator.
 *
 * **The rules below are written against one separator** — an `index.ts` after a `/`, a `tests/` component — and a
 * checkout on Windows spells the same path with a backslash. Normalising here is what makes the rule about the
 * repository rather than about the platform, and it costs nothing: the normalised path is what the rule *reads*, and
 * the path a reader is given stays exactly as the graph recorded it.
 */
function separatorless(filePath: string): string {
  return filePath.split('\\').join('/');
}

function withoutRoot(root: string, filePath: string): string {
  if (root.length === 0) return separatorless(filePath);
  const prefix = /[\\/]$/.test(root) ? root : `${root}/`;
  if (filePath.startsWith(prefix)) return separatorless(filePath.slice(prefix.length));
  // A Windows root and a POSIX path, or the other way round: compare with both separators before giving up.
  const alternate = prefix
    .replace(/[\\/]$/, '')
    .split('/')
    .join('\\')
    .concat('\\');
  if (filePath.startsWith(alternate)) return separatorless(filePath.slice(alternate.length));
  return separatorless(filePath);
}

/**
 * The directories this repository publishes as packages.
 *
 * **A package is a directory with an entry module**, and whether it is published is decided by what is *above* it, not
 * by what is beside it. The first version of this rule asked whether the entry's grandparent was one of `src`, `lib`,
 * `source`, `packages` — which is true of `src/flask/__init__.py` and false of `src/index.ts`, where the package *is*
 * `src`. The measured consequence: on `colinhacks/zod@3.23.8` the published surface came back **empty**, so all 191
 * symbols the package exports were reported as dead — a report that says the library has no API. A layout rule that
 * only holds when the checkout happens to be named like the package is not a rule, it is a coincidence.
 *
 * So the test is the one that survives a different layout: a directory that holds an entry module publishes, unless it
 * or any directory above it is one of the places a repository keeps things that are not the package — `tests`,
 * `examples`, `docs`, `benchmarks`. `src/`, `lib/`, `app/` and `flask/` all pass; `tests/fixtures/` does not.
 */
export function publishedRoots(graph: KnowledgeGraph, rootPath = ''): ReadonlySet<string> {
  // **Every file the graph mentions, not only the `File` nodes.** A graph without them is an index built without the
  // structure phase, and reading "no `File` nodes" as "nothing is published" turns every public name in the repository
  // into a dead-code finding — the loudest possible way to be wrong.
  const files = new Set<string>();
  for (const node of graph.nodes.values()) {
    if (node.filePath !== null) files.add(withoutRoot(rootPath, node.filePath));
  }
  const published = new Set<string>();
  for (const file of files) {
    if (!PACKAGE_ENTRY_FILE.test(file)) continue;
    const ancestors = segments(file).slice(0, -1);
    // **A root-level entry file names no package.** `segments('/index.ts')` is one part, so there is no directory to
    // publish and the filesystem root is not a package name.
    if (ancestors.length === 0) continue;
    // **Every ancestor, and the directory itself.** `examples/tutorial/flaskr/__init__.py` is a tutorial's package and
    // publishing it would make every name in it public API, which is how the tutorial's own helpers survived the first
    // measurement as "published" while nothing imported them.
    if (ancestors.some((part) => NOT_PUBLISHED.has(part))) continue;
    published.add(ancestors[ancestors.length - 1] as string);
  }
  return published;
}

function inPublishedTree(filePath: string, published: ReadonlySet<string>): boolean {
  if (published.size === 0) return false;
  const parts = segments(filePath);
  return parts.some((part) => published.has(part));
}

/**
 * A Java source file in the standard Maven/Gradle layout (`src/main/java/…`).
 *
 * **Java has no entry module to publish from.** `__init__.py` and `index.ts` say where a package's names leave the
 * repository; a jar publishes the public classes under its source root, and every build tool agrees on where that
 * root is. Without this rule `publishedRoots` returned no package for `JodaOrg/joda-time@v2.13.0`, so its public API
 * was not a surface at all and the report carried 93 findings on a published library — including `LimitChronology`
 * and its public members. The test directory (`src/test/java`) does not match, so tests stay tests.
 */
const JAVA_PUBLISHED_SOURCE = /(^|\/)src\/main\/java\//;

function inJavaPublishedTree(path: string): boolean {
  return JAVA_PUBLISHED_SOURCE.test(path);
}

/**
 * A Kotlin source file in a published source set (`src/main/kotlin/…` or a multiplatform set such as
 * `src/commonMain/kotlin/…`, `src/jvmMain/kotlin/…`).
 *
 * **Kotlin libraries are published from a source set, and Kotlin Multiplatform's public API lives in `commonMain`.**
 * `square/okio@3.19.0` keeps all 41 of its shared files in `okio/src/commonMain/kotlin`, which no entry file names,
 * so without this rule the published surface was empty and **377 members of the library's API were reported dead**.
 * Test source sets (`commonTest`, `jvmTest`) do not match.
 */
const KOTLIN_PUBLISHED_SOURCE = /(^|\/)src\/(main|[A-Za-z0-9]+Main)\/kotlin\//;

function inKotlinPublishedTree(path: string): boolean {
  return KOTLIN_PUBLISHED_SOURCE.test(path);
}

/**
 * A Groovy source file in the standard Maven/Gradle layout (`src/main/groovy/…`).
 *
 * **Groovy publishes from a source root like Java does, and has no entry module to name its public API.** Apache
 * Groovy's `subprojects/groovy-ginq/src/main/groovy` is a published library source set; without this rule the
 * published surface was empty and every class and method of the module was reported dead. The test source root
 * (`src/test/groovy`) does not match, so tests stay tests.
 */
const GROOVY_PUBLISHED_SOURCE = /(^|\/)src\/main\/groovy\//;

function inGroovyPublishedTree(path: string): boolean {
  return GROOVY_PUBLISHED_SOURCE.test(path);
}

/**
 * A Swift source file in a Swift Package Manager target (`Sources/<Target>/…`).
 *
 * **Swift libraries publish from their target, not from an entry module.** SPM puts a target's sources under
 * `Sources/<Target>`, and `CryptoSwift`'s 113 files there are its API; without this rule the published surface was
 * empty and its public classes and methods were reported dead. The test target (`Tests/<Target>/…`) does not match.
 */
const SWIFT_PUBLISHED_SOURCE = /(^|\/)Sources\/[^/]+\//;

function inSwiftPublishedTree(path: string): boolean {
  return SWIFT_PUBLISHED_SOURCE.test(path);
}

/**
 * A Kotlin Multiplatform source set that is not the whole module (`src/commonMain/kotlin/…`, not `src/main/kotlin/…`).
 *
 * **A shared source set is not a closed world.** `commonMain` compiles into every target, so an `internal` declaration
 * written there is visible to and called from the module's platform source sets (`jvmMain`, `nativeMain`, …). When the
 * measured tree is one source set - as `square/okio@3.19.0`'s `okio/src/commonMain/kotlin` is - an internal helper
 * nothing inside it calls may still be called from a sibling source set: `commonInternalGet`, `commonEqualsConstantTime`,
 * `decodeHexIgnoreWhitespace` and the three `reverseBytes` overloads all are. Calling them dead on that package alone
 * reported six live helpers dead. `src/main/kotlin` is the complete module for a JVM library like
 * `JetBrains/Exposed@0.50.1`, so internal names there remain answerable.
 */
const KOTLIN_MULTIPLATFORM_SOURCE = /(^|\/)src\/(?!main\/)[A-Za-z0-9]+Main\/kotlin\//;

function isKotlinModuleVisible(path: string, node: GraphNode): boolean {
  if (node.properties['visibility'] !== 'internal') return false;
  if (!KOTLIN_MULTIPLATFORM_SOURCE.test(path)) return false;
  return /\.kts?$/.test(path) || /kotlin/i.test(String(node.language ?? ''));
}

/** A member a consumer outside the repository can call, in the language's own notion of visibility. */
function isPublishedMember(owner: GraphNode, member: GraphNode): boolean {
  const language = String(member.language ?? '');
  if (/^(java|kotlin|groovy)$/i.test(language)) {
    // **An `expect` declaration is the multiplatform contract itself.** `expect open class ByteString` writes
    // `internal fun internalGet(pos: Int): Byte` with no body; platform source sets implement it and the shared set
    // does not call it - a contract member is not dead because its own source set is silent about it.
    if (member.properties['expect'] === 'true') return true;
    // **Module-internal members of one multiplatform source set are visible to the rest of the module** - see
    // `KOTLIN_MULTIPLATFORM_SOURCE`.
    if (
      /^kotlin$/i.test(language) &&
      isKotlinModuleVisible(separatorless(String(member.filePath ?? '')), member)
    ) {
      return true;
    }
    // **A `public` modifier is the export bit**, which the Java provider now records from the `public` keyword itself
    // (before §427 every Java node carried `exported=false` — see `provider.ts`'s `exportedNames` contract).
    if (member.properties['exported'] === 'true') return true;
    // **`protected` is reachable by any subclass**, which may live in another repository, so it is part of the API.
    // Kotlin's provider records the visibility keyword as a property because its captures carry no full signature.
    if (
      member.properties['visibility'] === 'protected' ||
      /\bprotected\b/.test(String(member.signature ?? ''))
    ) {
      return true;
    }
    // **An interface member is implicitly public** unless it says `private` (Java 9) or `internal` (Kotlin); an
    // interface whose methods were not published would report its whole contract dead.
    return (
      owner.label === 'Interface' &&
      member.properties['visibility'] !== 'private' &&
      member.properties['visibility'] !== 'internal' &&
      !/\bprivate\b/.test(String(member.signature ?? ''))
    );
  }
  if (/^swift$/i.test(language)) {
    // **Swift has the keyword, and it lives on the declaration.** A `public` or `open` member is the API; an
    // internal helper of a published type is not, so the name is not a substitute for the modifier.
    if (member.properties['exported'] === 'true') return true;
    // **A protocol requirement is public by construction** unless the requirement says otherwise.
    return owner.label === 'Interface' && member.properties['visibility'] !== 'private';
  }
  return isPublicName(member.name);
}

/**
 * Whether the manifest of the language says this name is exported.
 *
 * **Python has no export keyword and the field is `false` on every Python node**, which is why the convention carries
 * the answer there: a name without a leading underscore in a published package is reachable by import. TypeScript does
 * have the keyword, and `properties.exported` is where the parser records it.
 */
function declaresExport(node: GraphNode): boolean {
  if (node.properties['exported'] === 'true') return true;
  return node.language !== null && /python/i.test(String(node.language)) && isPublicName(node.name);
}

/** A symbol the graph files under a class, and the class it is filed under. */
interface MemberHome {
  readonly classId: number;
  readonly className: string;
  readonly memberName: string;
}

interface Members {
  /** Class node id → the members the graph files under it. */
  readonly byClass: Map<number, number[]>;
  /** Member node id → the class it belongs to. */
  readonly classOf: Map<number, MemberHome>;
}

function membersOf(graph: KnowledgeGraph): Members {
  const byClass = new Map<number, number[]>();
  const classOf = new Map<number, MemberHome>();
  const add = (owner: GraphNode, member: GraphNode): void => {
    const known = byClass.get(owner.id);
    if (known === undefined) byClass.set(owner.id, [member.id]);
    else known.push(member.id);
    classOf.set(member.id, {
      classId: owner.id,
      className: owner.name,
      memberName: member.name,
    });
  };

  // **Not `MEMBER_OF`.** That edge names a community, not a container — the graph uses it to file every node under
  // the community it was partitioned into — so reading it as "this method belongs to this class" would hang every
  // method of a repository off the first `Community` node and make the published-member rule meaningless.
  //
  // **The container the parsers record is `enclosingClass`, a simple name**, so it is resolved against the classes in
  // the member's own file first and against the unique class of that name second: a repository may declare two
  // classes called `Builder` in two files, and a method in one of them belongs to the one beside it.
  //
  // **A JavaScript constructor is often a `function`, not a `class`.** `X.prototype.m = function …` is the same
  // declaration in both languages, and Preact's exported `Component` is a function whose `setState` and
  // `forceUpdate` were reported dead because only `Class` nodes were candidates. The spelling that produces
  // `enclosingClass` is a `prototype`, which only a constructor has, so admitting functions here cannot claim a
  // member for an object-literal or receiver name.
  const ownersByName = new Map<string, GraphNode[]>();
  for (const node of graph.nodes.values()) {
    // **Interfaces and enums own members too.** A `Java` interface's implicit methods and an enum's `values()` /
    // `valueOf()` / instance methods are filed under their type; a candidate list that held only classes and
    // function constructors left them parentless when the graph carried `enclosingClass` and no `HAS_METHOD` edge.
    if (
      node.label !== 'Class' &&
      node.label !== 'Struct' &&
      node.label !== 'Function' &&
      node.label !== 'Interface' &&
      node.label !== 'Enum'
    )
      continue;
    const known = ownersByName.get(node.name);
    if (known === undefined) ownersByName.set(node.name, [node]);
    else known.push(node);
  }

  for (const node of graph.nodes.values()) {
    const container = node.properties['enclosingClass'];
    if (typeof container !== 'string') continue;
    const candidates = ownersByName.get(container) ?? [];
    const sameFile = candidates.filter((candidate) => candidate.filePath === node.filePath);
    // **A real type declaration is the owner of the members an `extension` adds.** `extension CS.BigUInt` is a
    // separate `Class` node named `BigUInt` in another file, and reading it as the owner gave every member of the
    // extension a container with no published surface: the struct's own `HAS_METHOD` edges reach nothing the
    // extension declared, and the reverse link made an extension node the type's proxy. The type that holds the name
    // wins wherever it is declared; an extension remains the container only when the module declares no such type
    // (an extension of `String` or `Collection`).
    const isExtension = (candidate: GraphNode): boolean =>
      candidate.properties['isExtension'] === 'true';
    const sameFileReal = sameFile.filter((candidate) => !isExtension(candidate));
    const allReal = candidates.filter((candidate) => !isExtension(candidate));
    let owner: GraphNode | undefined;
    if (sameFileReal.length > 0) {
      owner =
        sameFileReal.find((candidate) => candidate.label === 'Class') ??
        (sameFileReal.length === 1 ? sameFileReal[0] : undefined);
    }
    if (owner === undefined && allReal.length === 1) owner = allReal[0];
    // **A cross-file answer is only taken when there is exactly one candidate**, as before: two classes of the same
    // name in two files and no import to break the tie is a coin toss, not a resolution. Within the member's own
    // file a `Class` still wins a tie with a sibling `Function`, and a lone function constructor answers the
    // `X.prototype.m = function …` form Preact and TypeScript both write.
    if (owner === undefined) {
      const pool = sameFile.length > 0 ? sameFile : candidates.length === 1 ? candidates : [];
      // **A real type declaration owns its members before an `extension` that spells the same name.**
      // `extension Lock { func withLock() }` is a separate node named `Lock`; when both sit in one file the first
      // `Class` in node order used to win, so a member's owner could be the extension node — which has no published
      // surface — instead of the type that declares it.
      owner =
        pool.find((candidate) => candidate.label === 'Class' && !isExtension(candidate)) ??
        pool.find((candidate) => candidate.label === 'Class') ??
        (pool.length === 1 ? pool[0] : undefined);
    }
    if (owner !== undefined) add(owner, node);
  }

  // **`HAS_METHOD` is the other half of the same fact, and it is the half TypeScript uses.**
  //
  // The Python provider writes `enclosingClass` on a method; the TypeScript provider does not, and writes
  // `Cluster --HAS_METHOD--> quit` instead. Reading only the property left every TypeScript method parentless, so the
  // "a published class publishes its public members" rule had nothing to publish: measured on
  // `redis/ioredis@5.4.2`, 51 of 51 findings were methods of `Redis`, `Cluster`, `Pipeline` and `Commander` — four
  // classes the package exports by name.
  for (const edge of graph.edges.values()) {
    if (String(edge.type) !== EDGE_HAS_METHOD) continue;
    const owner = graph.nodes.get(edge.sourceId);
    const member = graph.nodes.get(edge.targetId);
    if (
      owner === undefined ||
      member === undefined ||
      (owner.label !== 'Class' &&
        owner.label !== 'Struct' &&
        owner.label !== 'Interface' &&
        owner.label !== 'Enum' &&
        owner.label !== 'Function')
    )
      continue;
    if (classOf.has(member.id)) continue;
    add(owner, member);
  }
  return { byClass, classOf };
}

/** A name the interpreter invokes: `__init__`, `__call__`, `__enter__`. */
function isDunder(name: string): boolean {
  return name.length > 4 && name.startsWith('__') && name.endsWith('__');
}

/**
 * The methods the Groovy runtime invokes by name: `methodMissing`, `propertyMissing` and their static `$`-prefixed
 * forms. **They exist to be called when no call site exists** — `Null.groovy` in Apache Groovy's `groovy-ginq`
 * defines them to swallow `null` dereferences — so a reachability pass that asks for a caller reports the language's
 * own extension points dead. The name is the whole identity; the other methods a Groovy object inherits are not.
 */
const GROOVY_RUNTIME_HOOKS = new Set([
  'methodMissing',
  'propertyMissing',
  '$static_methodMissing',
  '$static_propertyMissing',
]);

function isGroovyRuntimeHook(node: GraphNode): boolean {
  return /^groovy$/i.test(String(node.language ?? '')) && GROOVY_RUNTIME_HOOKS.has(node.name);
}

/**
 * Whether a Swift member is `private` or `fileprivate` — a call can reach it but its owner cannot run it.
 *
 * **The visibility is the member's own.** An internal method of a type is written for the module; a private one
 * is written for the type's own call sites, so an owner edge reaching it hid every dead private method in the
 * package. `Blowfish.reset` is the measured case.
 */
function isSwiftPrivateMember(member: GraphNode): boolean {
  const visibility = String(member.properties['visibility'] ?? '');
  return visibility === 'private' || visibility === 'fileprivate';
}

/**
 * Swift members the language itself invokes when their owner runs.
 *
 * `deinit` is called when the instance is destroyed and `subscript` by index syntax; neither has a call site the
 * graph can see. A method that is not one of these runs only because some call site names it — the `HAS_METHOD`
 * edge from a type to its own body is not a call, and reading it as one kept every internal helper of a used type
 * alive (`UInt128.swift`'s operators on `krzyzanowskim/CryptoSwift@1.8.4` read live while no expression called them).
 */
function isSwiftImplicitlyRunMember(member: GraphNode): boolean {
  return member.name === 'deinit' || member.name === 'subscript';
}

/**
 * A Swift member kept alive by the `HAS_METHOD` edge into it.
 *
 * **A Swift member of a type that conforms to a protocol outside this checkout is called by code the graph does not
 * contain.** `struct SecureBytes: Collection` runs `index(after:)` and `formIndex(after:)` when a generic algorithm
 * walks it, and `extension BatchedCollectionIndex: Comparable` runs its `==` and `<` when values are compared; no
 * local call site names them, and SwiftLint agrees they are not dead. A type that declares only in-module
 * conformances has no such caller, so the rule reads the conformance list the declaration wrote.
 */
const SWIFT_EXTERNAL_PROTOCOL_WITNESSES: Readonly<Record<string, ReadonlySet<string>>> = {
  Collection: new Set([
    'startIndex',
    'endIndex',
    'index',
    'formIndex',
    'subscript',
    'makeIterator',
    'count',
    'withContiguousStorageIfAvailable',
  ]),
  Sequence: new Set(['makeIterator', 'underestimatedCount', 'withContiguousStorageIfAvailable']),
  IteratorProtocol: new Set(['next']),
  Comparable: new Set(['==', '!=', '<', '<=', '>', '>=']),
  Equatable: new Set(['==', '!=']),
  Hashable: new Set(['==', 'hash']),
  TextOutputStream: new Set(['write']),
  TextOutputStreamable: new Set(['write']),
  ExpressibleByArrayLiteral: new Set(['init']),
  ExpressibleByIntegerLiteral: new Set(['init']),
  ExpressibleByStringLiteral: new Set(['init']),
  ExpressibleByBooleanLiteral: new Set(['init']),
  ExpressibleByDictionaryLiteral: new Set(['init']),
  ExpressibleByNilLiteral: new Set(['init']),
  OptionSet: new Set(['init', 'rawValue']),
  RawRepresentable: new Set(['init', 'rawValue']),
  CaseIterable: new Set(['allCases']),
  CustomStringConvertible: new Set(['description']),
  CustomDebugStringConvertible: new Set(['debugDescription']),
  Strideable: new Set(['distance', 'advanced']),
  AdditiveArithmetic: new Set(['+', '-', 'zero']),
};

/** Protocol names each Swift type in the checkout declares, including those an `extension` writes. */
function swiftConformances(graph: KnowledgeGraph): Map<string, Set<string>> {
  const byType = new Map<string, Set<string>>();
  for (const node of graph.nodes.values()) {
    if (!/^swift$/i.test(String(node.language))) continue;
    const declared = node.properties['baseClasses'] as string | undefined;
    if (typeof declared !== 'string' || declared.length === 0) continue;
    const known = byType.get(node.name) ?? new Set<string>();
    for (const name of declared.split(',')) {
      const trimmed = name.trim();
      if (trimmed.length > 0) known.add(trimmed);
    }
    byType.set(node.name, known);
  }
  return byType;
}

/** A Swift member the language or an external protocol invokes when its owner runs. */
function isSwiftImplicitlyRun(
  owner: GraphNode,
  member: GraphNode,
  conformances: ReadonlyMap<string, Set<string>>,
): boolean {
  if (isSwiftImplicitlyRunMember(member)) return true;
  const declared = conformances.get(owner.name);
  if (declared === undefined) return false;
  for (const protocol of declared) {
    const witnesses = SWIFT_EXTERNAL_PROTOCOL_WITNESSES[protocol];
    if (witnesses !== undefined && witnesses.has(member.name)) return true;
  }
  return false;
}

/**
 * A Swift type-body member is not run by the type being reached: see {@link isSwiftImplicitlyRunMember}.
 *
 * Every other member runs because a call site reaches it, so its `HAS_METHOD` edge does not carry liveness — the
 * owner edge from a published type kept every internal member alive and made the report miss 19 of SwiftLint's 29
 * claims on `krzyzanowskim/CryptoSwift@1.8.4`.
 */
function isSwiftImplementationMember(graph: KnowledgeGraph, nodeId: number): boolean {
  const member = graph.nodes.get(nodeId);
  if (member === undefined || !/^swift$/i.test(String(member.language))) return false;
  return !isSwiftImplicitlyRunMember(member);
}

/**
 * The slots virtual dispatch can reach: members that share a name and live in classes joined by inheritance.
 *
 * A group is returned only when it holds more than one member, and **only inside one connected hierarchy** — a
 * union-find over `EXTENDS`/`IMPLEMENTS` is what defines "connected", so two unrelated classes that both declare `get`
 * stay two slots. Joining them by name alone would be the "anything called `get` is alive" rule that keeps recall at
 * zero while looking conservative.
 */
function virtualSlots(graph: KnowledgeGraph, members: Members): number[][] {
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    const next = parent.get(id);
    if (next === undefined || next === id) return id;
    const root = find(next);
    parent.set(id, root);
    return root;
  };
  const union = (left: number, right: number): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent.set(leftRoot, rightRoot);
  };

  for (const edge of graph.edges.values()) {
    const type = String(edge.type);
    if (type !== EDGE_EXTENDS && type !== EDGE_IMPLEMENTS) continue;
    union(edge.sourceId, edge.targetId);
  }

  const buckets = new Map<string, number[]>();
  // **The member's own name comes from the record `membersOf` wrote, not from a second lookup.** The map it would look
  // the node up in is the same one the record was built from, so the lookup could only ever fail on a graph that is
  // mutated while it is being read — a branch that can be written and never taken is a branch a test cannot honest-up.
  for (const [memberId, home] of members.classOf) {
    const key = `${String(find(home.classId))}::${home.memberName}`;
    const known = buckets.get(key);
    if (known === undefined) buckets.set(key, [memberId]);
    else known.push(memberId);
  }
  return [...buckets.values()].filter((group) => group.length > 1);
}

/**
 * Declarations that spend one name in one container, joined as one binding.
 *
 * **A declaration can be written more than once under one name, and the source means one name by it.**
 * `werkzeug/_internal.py` declares `_dt_as_utc` three times — two `@t.overload` stubs and the implementation — and a
 * `@status.setter` shares its name with the getter above it. Each is a separate node, because a store, an index and an
 * "open this symbol" link identify a node by one string and two declarations cannot share one; **but they are one
 * binding**, so a name that reaches any of them reaches all of them.
 *
 * **The join is by the name a declaration had before the graph made it unique.** A repeated declaration carries the
 * line it starts at, spelled `…@157`, and stripping it recovers the name the source actually wrote. Two declarations of
 * one name in *different* containers do not join: their qualified names differ before the suffix, which is the whole
 * reason the container is part of the name.
 */
function bindingSlots(graph: KnowledgeGraph): number[][] {
  const buckets = new Map<string, number[]>();
  for (const node of graph.nodes.values()) {
    if (!isDeclarationLabel(node.label)) continue;
    const base = node.qualifiedName.replace(/@\d+$/, '');
    const known = buckets.get(base);
    if (known === undefined) buckets.set(base, [node.id]);
    else known.push(node.id);
  }
  return [...buckets.values()].filter((group) => group.length > 1);
}

/** A file whose contents are code. A `Function` node inside a `README.md` is a code block, not a symbol. */
const CODE_FILE =
  /\.(py|pyi|[cm]?[jt]sx?|java|kt|kts|groovy|swift|scala|sc|go|rs|rb|php|c|h|cc|cpp|hpp|cs|dart|lua|sh|bash|zsh|sql|vue|svelte|ex|exs|erl|clj|fs|fsx|vb|m|mm|r|jl|pl|pm|tcl|vhd|v|sv)$/i;

function isCodeFile(filePath: string): boolean {
  // **A stub declares, it does not implement.** `.pyi` files describe the types of code that lives elsewhere, so their
  // methods have no callers by construction — on `pallets/werkzeug@3.0.3` the stubs alone put 25 declarations into the
  // dead list, which is the language working as designed.
  if (filePath.endsWith('.pyi')) return false;
  return CODE_FILE.test(filePath);
}

function isTestFile(filePath: string): boolean {
  return (
    /(^|\/)(__tests__|[Tt]ests?)\//.test(filePath) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(filePath)
  );
}

/**
 * A test file whose tests have no names of their own.
 *
 * **`pytest` collects `test_login`, and Jasmine collects a callback.** In Python the test is a symbol, so rooting the
 * symbols named like tests leaves the helpers beside them answerable — which is the one directory where dead helpers
 * actually accumulate. In JavaScript and TypeScript the test is `it('...', () => { ... })`: an anonymous arrow
 * function, filed under whatever the parser names an unnamed function, so there is no symbol to root and the whole
 * file came back dead. Measured on `colinhacks/zod@3.23.8`, 16 of the 80 findings were helpers in `__tests__` that
 * their own test body calls.
 *
 * So in those two languages **the file is the test**, and every symbol in it is reachable from the runner. The cost is
 * stated rather than hidden: a genuinely unused helper inside a test file is not reported here.
 */
function isAnonymousTestFile(filePath: string): boolean {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(filePath) || /(^|\/)__tests__\//.test(filePath);
}

/** A node the question is asked about, together with the path a reader would open to check the answer. */
interface Subject {
  readonly node: GraphNode;
  /** The path as the graph records it — what the report prints and what a reader opens. */
  readonly filePath: string;
  /** The same path with the analysis root removed — what every layout rule below reads. */
  readonly path: string;
}

/**
 * Whether a symbol can run, and if it can, from which surface.
 *
 * Pure in `graph` and `options`: nothing here reads the filesystem, the clock or the environment, so two runs over the
 * same graph produce the same report and a test can build the graph it wants to ask about.
 */
export function computeReachability(
  graph: KnowledgeGraph,
  options: ReachabilityOptions = {},
): ReachabilityReport {
  const adjacency = new Map<number, number[]>();
  const link = (from: number, to: number): void => {
    const known = adjacency.get(from);
    if (known === undefined) adjacency.set(from, [to]);
    else known.push(to);
  };
  let callEdges = 0;
  for (const edge of graph.edges.values()) {
    const type = String(edge.type);
    if (type === EDGE_CALLS) callEdges++;
    if (!REACHING_EDGES.has(type)) continue;
    // **A Swift private member is not run by its type being used.** The owner edge is how a live class reaches
    // its members, which is right for the methods an instance answers - but a `private` or `fileprivate` method
    // is implementation, invoked only by a call site. Reading the owner edge as liveness made
    // `Blowfish.swift`'s uncalled `private func reset()` live on `krzyzanowskim/CryptoSwift@1.8.4` while the
    // Swift compiler oracle and SwiftLint both name it dead - the one decidable dead function in that package.
    // The exception is Swift alone: the other languages' committed corpora were measured with the owner edge
    // reaching every member, and a rule that moved them belongs to its own measurement.
    if (type === EDGE_HAS_METHOD && isSwiftImplementationMember(graph, edge.targetId)) continue;
    link(edge.sourceId, edge.targetId);
    if (BIDIRECTIONAL_EDGES.has(type)) link(edge.targetId, edge.sourceId);
  }

  // **A reachable symbol makes its file reachable, and a reachable file runs its module-level statements.** A file is
  // imported as a unit, so the mention of a name in its top level — `_app_option = click.Option(callback=_set_app)` —
  // is a statement that executes whenever anything the file defines is reached. Without this link the edge from a
  // module-level mention points at a `File` node nothing ever reaches, and the function it keeps alive reads as dead.
  for (const node of graph.nodes.values()) {
    if (node.filePath === null) continue;
    const fileId = graph.fileIndex.get(node.filePath);
    if (fileId !== undefined && fileId !== node.id) link(node.id, fileId);
  }

  // **Where the repository starts, for the rules that read a path.** A graph built by the pipeline carries it; a caller
  // that assembled one by hand can say so, and a caller that says nothing gets the paths it passed, read as they are.
  const rootPath = options.rootPath ?? graph.rootPath ?? '';

  // **The symbols the question is asked about, paired with the path they can be opened at.** The pair is built once
  // here rather than recovered with `String(node.filePath ?? '')` in each of the four loops that read it: a node
  // without a file cannot be a finding a reader can open, so it is refused at the door and every loop below reads a
  // string.
  const considered: Subject[] = [];
  for (const node of graph.nodes.values()) {
    // **An enum is a type a consumer imports, so it is asked about like a class.** Excluding it meant a public
    // `enum` was never a published root, and its members had no owner in this pass.
    if (
      !isCallable(node.label) &&
      node.label !== 'Class' &&
      node.label !== 'Struct' &&
      node.label !== 'Interface' &&
      node.label !== 'Enum'
    )
      continue;
    const filePath = node.filePath;
    if (filePath === null) continue;
    // **A local declaration is not a symbol another file or a caller by name can reach, so "nothing calls it" is not
    // a finding.** Kotlin local functions (`fun parseTable` inside `fetchAllTables`) and members of anonymous objects
    // are code the enclosing body runs; asking the dead-code question about them reported three of
    // `JetBrains/Exposed@0.50.1`'s findings about the language itself.
    if (node.properties['local'] === 'true') continue;
    // **A closure literal is an expression, not a declaration.** The Groovy walker names one
    // `closure_<line>` so its body's calls have an owner, and that invented name has no call site by
    // construction — spock-core's `GroovyUtil.groovy` reported its `input.findAll { ... }` closure and
    // an `if` block as the module's only two dead functions. Anonymous closures are neither called by
    // name nor removable on their own; the dead-code question is asked about named declarations.
    if (node.properties['isClosure'] === 'true') continue;
    // **A heading in a README is not a symbol.** The markdown phase files code blocks and headings as nodes, and a
    // report that carries `src/flask/sansio/README.md: Sansio` as dead code is a report a reader stops trusting.
    if (!isCodeFile(filePath)) continue;
    // **A Swift `extension` is not a declaration of a new type.** It adds members to a type declared elsewhere and
    // has no name a caller could name it by; asking whether anything "calls" `extension AES` reports every
    // extension in a Swift package dead. Its members still reach the real type through `enclosingClass`, which is
    // the owner `membersOf` resolves them to.
    if (node.properties['isExtension'] === 'true') continue;
    considered.push({ node, filePath, path: withoutRoot(rootPath, filePath) });
  }

  // **The guard that makes the rest honest.** Without a single use edge every symbol is "unreachable" and the report
  // is not a finding but a missing prerequisite, dressed as one. **It counts every edge this pass follows, not only
  // `CALLS`**: a graph of routes and registrations can answer the question without a call in it, and a guard that
  // insisted on calls would refuse to answer a question it could.
  if (adjacency.size === 0) {
    return {
      roots: [],
      considered: considered.length,
      reachableFromEntry: 0,
      reachableFromPublished: 0,
      callEdges: 0,
      dead: [],
      published: [],
      ignored: 0,
    };
  }

  const members = membersOf(graph);

  // **A Swift member a caller reaches keeps the type that declares it alive.** Naming `StdioOutputStream.stdout` or
  // calling `lock.withReaderLock()` is a use of the declaration *and* of the type it belongs to - a program cannot
  // run one without the other - and the graph's own edges run the other way (a type runs its members through
  // `HAS_METHOD`). Without this link a member reached from a public method was live while its internal struct was
  // reported dead, which is the shape `swift-log`'s `StdioOutputStream` and `FlushMode` had. **Swift only**: the
  // other six languages' reports are calibrated against committed corpora that this measurement did not re-read, and
  // a reverse link moves published types into the entry-reachable set there (`Api` in the Java surface fixture leaves
  // `report.published`), a classification change that belongs to its own measurement rather than to this one.
  for (const [memberId, home] of members.classOf) {
    const member = graph.nodes.get(memberId);
    if (String(member?.language).toLowerCase() !== 'swift') continue;
    link(memberId, home.classId);
  }

  // **A Swift type runs the members its extensions add.** Swift spreads a type's methods over many files, each an
  // `extension` node of its own, and the graph's `HAS_METHOD` edges run from that extension node rather than from
  // the type it augments. With the type itself as the member's owner, the public surface reaches a public member by
  // the published-member rule, but an internal member the extension adds is reached by the type's own body only
  // through this edge - and a `private`/`fileprivate` member still is not reached at all. Swift only: the graph
  // already carries this adjacency for the other languages.
  const conformances = swiftConformances(graph);
  for (const [classId, memberIds] of members.byClass) {
    const owner = graph.nodes.get(classId);
    if (owner === undefined || String(owner.language).toLowerCase() !== 'swift') continue;
    for (const memberId of memberIds) {
      const member = graph.nodes.get(memberId);
      if (member === undefined || !isCallable(member.label)) continue;
      if (isSwiftPrivateMember(member)) continue;
      if (!isSwiftImplicitlyRun(owner, member, conformances)) continue;
      link(classId, memberId);
    }
  }

  // **Virtual dispatch, derived from the hierarchy the graph already has.**
  //
  // `scaffold.py` calls `self._check_setup_finished(f_name)`; `App` and `Blueprint` override it, and the base is what
  // the call resolves to. `METHOD_OVERRIDES` exists for exactly this and **the graph contained zero of them on
  // `pallets/flask@3.0.3`** — measured, not assumed — so the overrides read as dead. A reader who trusts the report
  // would delete two methods the framework calls on every request.
  //
  // The relation is available without those edges: `EXTENDS` links the classes (42 of them on flask), `enclosingClass`
  // says which class declares each member, and a method name is **one slot across a connected hierarchy**. So members
  // that share a name and sit in classes joined by inheritance are linked both ways, and the same breadth-first walk
  // that carries liveness from a base to its overrides needed no new code path.
  //
  // **Only within a connected hierarchy.** Two unrelated classes that both declare `get` are two slots, and joining
  // them would be the "everything with this name is alive" rule that destroys recall.
  for (const group of virtualSlots(graph, members)) {
    for (const memberId of group) {
      for (const otherId of group) if (otherId !== memberId) link(memberId, otherId);
    }
  }

  // **An override of a method its base declares outside this checkout.**
  //
  // `super().m()` written inside `m` is proof the class overrides a base member; when the base lives outside the
  // checkout — flask's `Request` extending werkzeug's `Request` — the graph has no class node to join the override
  // to, so the resolver marks the method and **the class is what keeps it alive**: an instance of the class runs the
  // base library's code, which dispatches to the override. A class nothing reaches and nothing publishes keeps its
  // override dead, so the link is from the class rather than a root on the method.
  for (const [memberId, home] of members.classOf) {
    const member = graph.nodes.get(memberId);
    if (
      member?.properties['externalBaseOverride'] !== 'true' &&
      member?.properties['override'] !== 'true'
    ) {
      continue;
    }
    link(home.classId, memberId);
  }

  // **One name, one binding.** See `bindingSlots`: an overload set and a property's getter and setter are written as
  // several declarations and mean one callable, so a name that reaches one reaches the others.
  for (const group of bindingSlots(graph)) {
    for (const memberId of group) {
      for (const otherId of group) if (otherId !== memberId) link(memberId, otherId);
    }
  }

  const published = publishedRoots(graph, rootPath);
  const isPublishedPath = (path: string): boolean =>
    inPublishedTree(path, published) ||
    inJavaPublishedTree(path) ||
    inKotlinPublishedTree(path) ||
    inGroovyPublishedTree(path) ||
    inSwiftPublishedTree(path);
  const entryNames = new Set([...ENTRY_NAMES, ...(options.entryNames ?? [])]);
  const entryFiles = [...ENTRY_FILES, ...(options.entryFiles ?? [])];
  const declared = new Set(options.entryPoints ?? []);
  const ignoreNames = new Set(options.ignoreNames ?? []);

  const roots: ReachRoot[] = [];
  const entrySeeds: number[] = [];
  const publishedSeeds: number[] = [];

  for (const { node, path } of considered) {
    const isTest = isTestFile(path);
    if (isTest && options.includeTests === false) continue;

    if (declared.has(node.qualifiedName) || declared.has(node.name)) {
      roots.push({
        nodeId: node.id,
        kind: 'declared',
        because: 'named as an entry point by the caller',
      });
      entrySeeds.push(node.id);
      continue;
    }
    // **A test is collected by the runner; a helper beside it is not.** Rooting every symbol in a test file keeps the
    // one directory where dead helpers actually accumulate completely silent. **Where the tests are anonymous the file
    // is the test**, and there is no symbol left to be silent about — see `isAnonymousTestFile`.
    if (
      isTest &&
      (node.label === 'Test' || /^test/i.test(node.name) || isAnonymousTestFile(path))
    ) {
      roots.push({
        nodeId: node.id,
        kind: 'test',
        because: isAnonymousTestFile(path)
          ? 'the runner collects this file, and its tests are anonymous callbacks'
          : 'a test runner collects it, so nothing calls it',
      });
      entrySeeds.push(node.id);
      continue;
    }
    // **A dunder is invoked by the interpreter, not by a call site.** `__init__`, `__call__`, `__getattr__`,
    // `__enter__` and their siblings are all reached by syntax, so a repository that never writes their names is a
    // repository that is working correctly — and a detector that reports them is reporting the language.
    if (isDunder(node.name)) {
      roots.push({
        nodeId: node.id,
        kind: 'entry',
        because: 'the interpreter invokes it by syntax',
      });
      entrySeeds.push(node.id);
      continue;
    }
    if (isGroovyRuntimeHook(node)) {
      roots.push({
        nodeId: node.id,
        kind: 'entry',
        because: 'the Groovy runtime invokes it by name',
      });
      entrySeeds.push(node.id);
      continue;
    }
    // **A decorated definition is invoked by whatever the decorator does.** `@app.route` registers a view,
    // `@pytest.fixture` registers a provider, `@Test` registers a case: the invocation is the decorator's, and there is
    // no call site to find. Treating these as dead was the largest false-positive class in the first measurement.
    if (typeof node.properties['decoratorNames'] === 'string') {
      roots.push({
        nodeId: node.id,
        kind: 'entry',
        because: `a decorator registers it: @${String(node.properties['decoratorNames'])}`,
      });
      entrySeeds.push(node.id);
      continue;
    }
    if (isCallable(node.label) && entryNames.has(node.name) && !members.classOf.has(node.id)) {
      roots.push({ nodeId: node.id, kind: 'entry', because: `the runtime calls \`${node.name}\`` });
      entrySeeds.push(node.id);
      continue;
    }
    if (entryFiles.some((pattern) => pattern.test(path))) {
      roots.push({
        nodeId: node.id,
        kind: 'entry',
        because: `${path} is executed rather than imported`,
      });
      entrySeeds.push(node.id);
      continue;
    }
    // **A public name in a published package is reachable from outside it**, whatever kind of symbol it is. The first
    // draft applied this to classes only, and the measurement said so immediately: `flask.abort`, `flask.send_file` and
    // `flask.render_template_string` came back as dead code, which is the library's front door being reported as
    // rubble.
    // **A method is published through its class, not on its own.** If every public method were seeded directly, the
    // finding's evidence would read "exported from a published package" for a language that has no export keyword,
    // and the class that actually makes the API — `Order` — would never be named.
    // **An `Interface` is a public name too.** TypeScript erases it, so it cannot be called — but `ZodTypeDef` and
    // `RefinementCtx` are what a consumer of `zod` writes in its own source, and reporting them as dead is reporting
    // the type system. They were 54 of the 80 findings on `colinhacks/zod@3.23.8`.
    if (
      isPublishedPath(path) &&
      declaresExport(node) &&
      (node.label === 'Class' ||
        node.label === 'Struct' ||
        node.label === 'Interface' ||
        node.label === 'Enum' ||
        isCallable(node.label)) &&
      !members.classOf.has(node.id)
    ) {
      roots.push({
        nodeId: node.id,
        kind: 'published',
        because: 'it is exported from a published package',
      });
      publishedSeeds.push(node.id);
    }
    // **An `expect` declaration or a module-internal name in one multiplatform source set is a contract, not an
    // unpublished implementation.** The expectation is implemented by platform source sets and the internal name is
    // consumed by them; both are reachable from outside the single source set being analysed even when no line in it
    // names them.
    if (
      isPublishedPath(path) &&
      (node.properties['expect'] === 'true' || isKotlinModuleVisible(path, node)) &&
      (node.label === 'Class' ||
        node.label === 'Struct' ||
        node.label === 'Interface' ||
        node.label === 'Enum' ||
        isCallable(node.label)) &&
      !members.classOf.has(node.id)
    ) {
      roots.push({
        nodeId: node.id,
        kind: 'published',
        because:
          node.properties['expect'] === 'true'
            ? 'it is an expect declaration the platform source sets implement'
            : 'it is module-internal in a multiplatform source set',
      });
      publishedSeeds.push(node.id);
    }
  }

  for (const node of graph.nodes.values()) {
    if (node.label !== 'Route') continue;
    roots.push({
      nodeId: node.id,
      kind: 'route',
      because: `a framework dispatches \`${node.name}\``,
    });
    entrySeeds.push(node.id);
  }

  // **A class in a published package publishes its public members**, which is the rule an edge-count cannot express
  // and the reason `Flask.run` is not a finding. A private member is not published by being next to a public one, and
  // **the class does not have to be public itself**: `flask.ctx._AppCtxGlobals` is private and every `g.get(...)` in
  // every Flask application calls one of its methods, so a rule keyed on the class's visibility reports the most used
  // object in the framework as dead.
  for (const node of graph.nodes.values()) {
    if (!members.byClass.has(node.id)) continue;
    // **A class with no file is in no package**, so it publishes nothing. The check is here rather than inside
    // `inPublishedTree` because a caller can hand this pass a graph whose nodes were indexed before the structure
    // phase ran, and the answer for such a node is a decision, not a string coercion.
    if (node.filePath === null) continue;
    if (!isPublishedPath(withoutRoot(rootPath, node.filePath))) continue;
    for (const memberId of members.byClass.get(node.id) ?? []) {
      const member = graph.nodes.get(memberId);
      if (member === undefined || !isPublishedMember(node, member)) continue;
      roots.push({
        nodeId: memberId,
        kind: 'published',
        because: `it is a public member of the published class \`${node.name}\``,
      });
      publishedSeeds.push(memberId);
    }
  }

  const fromEntry = breadthFirst(entrySeeds, adjacency);
  const fromPublished = breadthFirst(publishedSeeds, adjacency);
  // **The root each node traces back to**, so a finding can name the thing that keeps it alive instead of the
  // category it fell into. "Reachable from a published name" is a rule; "kept alive by `Flask`, exported from a
  // published package" is something a reader can go and check.
  const rootOf = new Map<number, ReachRoot>();
  for (const root of roots) if (!rootOf.has(root.nodeId)) rootOf.set(root.nodeId, root);

  const dead: DeadSymbol[] = [];
  const publishedOnly: DeadSymbol[] = [];
  let ignored = 0;

  for (const { node, filePath, path } of considered) {
    if (fromEntry.has(node.id)) continue;
    if (ignoreNames.has(node.name)) {
      ignored++;
      continue;
    }
    const finding: DeadSymbol = {
      nodeId: node.id,
      name: node.name,
      qualifiedName: node.qualifiedName,
      filePath,
      label: node.label,
      startLine: node.startLine,
      because: '',
    };
    if (fromPublished.has(node.id)) {
      publishedOnly.push({
        ...finding,
        because:
          rootOf.get(node.id) === undefined
            ? isPublishedPath(path)
              ? 'reachable from a published name, so only code outside this repository can call it'
              : 'reachable from a published name'
            : `kept alive because ${String(rootOf.get(node.id)?.because)}`,
      });
      continue;
    }
    const owner = members.classOf.get(node.id);
    dead.push({
      ...finding,
      because:
        owner === undefined
          ? 'no path from an entry point, a test, a route or a published name'
          : `no path from an entry point, a test, a route or a published name, and it is not a public member of \`${owner.className}\``,
    });
  }

  const order = (a: DeadSymbol, b: DeadSymbol): number =>
    a.filePath.localeCompare(b.filePath) || (a.startLine ?? 0) - (b.startLine ?? 0);
  dead.sort(order);
  publishedOnly.sort(order);

  return {
    roots,
    considered: considered.length,
    reachableFromEntry: fromEntry.size,
    reachableFromPublished: fromPublished.size,
    callEdges,
    dead,
    published: publishedOnly,
    ignored,
  };
}

/** Every node reachable from `seeds` along the use edges, seeds included. */
function breadthFirst(
  seeds: readonly number[],
  adjacency: ReadonlyMap<number, number[]>,
): Set<number> {
  // **The same node can be a root for two reasons** — a class that is both exported and named as an entry point — and
  // the set is what makes the walk pay for it once. `new Set` says that in the type system; a hand-written
  // `if (seen.has(seed)) continue` says it in a branch no test can reach, because the seed list is built one arm at a
  // time and each arm leaves.
  const seen = new Set<number>(seeds);
  const queue = [...seen];
  // **An index, not `shift()`**: a queue drained from the front of an array is quadratic, and this pass runs over
  // every node of a twenty-thousand-node graph on the indexing path.
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor] as number;
    for (const next of adjacency.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}
