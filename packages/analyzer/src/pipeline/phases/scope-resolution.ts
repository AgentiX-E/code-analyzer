// @code-analyzer/analyzer — Pipeline Phase: ScopeResolution

import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import {
  PhaseLogger,
  createNoopPhaseLogger,
  isDeclarationLabel,
  EDGE_ACCESSES,
  EDGE_CALLS,
  EDGE_EXTENDS,
  EDGE_IMPLEMENTS,
  EDGE_USES_TYPE,
} from '@code-analyzer/shared';

import { GraphBuilder } from '../../graph/graph-builder.js';
import { buildCallSites } from '../../resolution/call-sites.js';
import {
  admitsArguments,
  baseConstructorClassOf,
  baseMemberOf,
  buildFileTypes,
  classInPackageOf,
  classMemberOf,
  declaredTypeNameOf,
  classNamed,
  containerOf,
  createClassIndex,
  fileArityOf,
  mergeClassIndex,
  outerClassesOf,
  ownerKeyOf,
  receiverTypeOf,
} from '../../resolution/receiver-types.js';

import type { AritySet } from '../../resolution/receiver-types.js';
import type { ExecutablePhase, PhaseExecutionResult } from '../phase-helpers.js';
import type {
  PipelinePhaseId,
  PipelineContext,
  ParsedFile,
  ResolvedImport,
  NodeLabel,
  GraphNode,
  SymbolDefinition,
} from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// Phase 7: scopeResolution — Resolve scopes and references
// ---------------------------------------------------------------------------

/** A declaration a simple name can point at. */
interface Resolved {
  readonly nodeId: number;
  readonly label: NodeLabel;
}

/**
 * Record a declaration under a simple name, **and refuse to guess once a second one appears**.
 *
 * The index keeps the first declaration and then replaces it with `ambiguous` on the second — a name declared twice
 * in one file (`get` in two classes, `value` in two branches) has no static answer, and picking the first is how a
 * call graph acquires edges nobody can defend.
 *
 * **A member index is where that reasoning holds**, because it mixes every class in the file: `get` declared on two
 * unrelated classes is two answers, and the class chain - not this map - is what decides which one a `self.get()` runs.
 */
function keepUnique(
  index: Map<string, Resolved | 'ambiguous'>,
  name: string,
  resolved: Resolved,
): void {
  if (index.has(name)) {
    index.set(name, 'ambiguous');
    return;
  }
  index.set(name, resolved);
}

/**
 * A label that lives only in the type namespace: it has no runtime value a call can construct.
 *
 * **TypeScript permits a class and interfaces to share a name** because they occupy different namespaces - `class
 * Redis` is a value, the `interface Redis` declarations only augment its type. `redis/ioredis@5.4.2` declares exactly
 * that in `lib/Redis.ts` (class at 64, interfaces at 862 and 907), and the same in `lib/cluster/index.ts` for
 * `Cluster`. A construction `new Redis()` can only name the value, so an interface is not a second answer to a
 * value-position question.
 */
function isTypeOnlyLabel(kind: NodeLabel): boolean {
  return kind === 'Interface' || kind === 'TypeAlias';
}

/**
 * Record a module-level declaration under a name, **and let the last one of one kind win**.
 *
 * **A call writes a name, not a signature.** `flask/cli.py` declares `def locate_app(...)` three times - two
 * `@t.overload` stubs and the implementation - and the file's scope refused the name because it had three
 * declarations, so the two calls in `load_app` resolved to nothing at all. Python and JavaScript agree on what such a
 * name means: the last declaration in the scope is the one that runs, which is why an `@overload` block ends with the
 * body it describes.
 *
 * **Two kinds under one name are still two answers.** A `class` and a `def` that share a spelling are different
 * things to call, and a name that is both is a name this resolver has nothing to say about - the same refusal, for
 * the same reason, that `keepUnique` applies to everything. **A type-only declaration is the one exception:** an
 * interface or type alias is erased at runtime and cannot be called or constructed, so when it shares a name with a
 * runtime value the runtime value is the only answer a call can have. This mirror-symmetric rule does not depend on
 * declaration order: the class wins whether the interfaces were filed before or after it.
 */
function keepLast(
  index: Map<string, Resolved | 'ambiguous'>,
  name: string,
  resolved: Resolved,
): void {
  const known = index.get(name);
  // **An ambiguity already reached is not undone by a later declaration.** The third declaration of a name that is
  // both a class and a function says nothing about the first two.
  if (known === 'ambiguous') return;
  if (known !== undefined && known.label !== resolved.label) {
    // A type-only name is not a competing answer to a value-position lookup. Whichever arrives last, the runtime
    // declaration supersedes it; two runtime kinds (e.g. a class and a function) remain genuinely ambiguous.
    if (isTypeOnlyLabel(known.label) && !isTypeOnlyLabel(resolved.label)) {
      index.set(name, resolved);
      return;
    }
    if (!isTypeOnlyLabel(known.label) && isTypeOnlyLabel(resolved.label)) {
      return;
    }
    index.set(name, 'ambiguous');
    return;
  }
  index.set(name, resolved);
}

/** The declaration a lookup found, or `undefined` when it is absent or ambiguous. */
function resolvable(entry: Resolved | 'ambiguous' | undefined): Resolved | undefined {
  return entry === undefined || entry === 'ambiguous' ? undefined : entry;
}

/** A file's own declarations, separated by the scope that holds them. */
interface FileScope {
  /** module-level `def`, `class`, `interface`, … - what an unqualified name may reach */
  readonly module: Map<string, Resolved | 'ambiguous'>;
  /** methods, constructors and nested types - what `self.`/`this.` may reach */
  readonly member: Map<string, Resolved | 'ambiguous'>;
  /**
   * Names a *function* declares inside itself, keyed `${enclosing declaration}::${name}`.
   *
   * **A nested function used to have no scope of its own to be found in.** Its name was the file's, so a mention of
   * it — `object.__setattr__(self, "_get_current_object", _get_current_object)` — resolved against the module, which
   * was right by accident. Once a declaration is filed under the declaration that contains it, a nested function
   * belongs to the function and to nothing else, and a resolver with only two scopes answers "not found" for a name
   * that is one line above the mention. Measured on `pallets/werkzeug@3.0.3`: `LocalProxy._get_current_object` and
   * `_dt_as_utc` came back as dead code the moment the names stopped colliding.
   */
  readonly local: Map<string, Resolved[]>;
  /**
   * Which declaration holds which, as `child → parent`.
   *
   * **A name is visible to the closures written inside the function that declares it, not only to its own body.**
   * `const readyHandler = () => {…}` inside a method is called from an arrow function three lines further in, and a
   * lookup that asks only the innermost scope finds nothing — the innermost scope is the arrow's. Walking out one
   * holder at a time is what a reader does, and it is the whole of Python's LEGB rule minus the two scopes this phase
   * already indexes.
   */
  readonly owner: Map<number, number>;
  /**
   * Every name a function binds inside itself, whatever kind the binding is, keyed `${enclosing declaration}::${name}`.
   *
   * **`local` holds the bindings a call can *reach*, and this holds the ones that decide what a *receiver* is.** A
   * call on `Registry.put(…)` reaches the class `Registry`, and a `const Registry = { put: … }` four lines into a
   * function is a value of the same name: the receiver's kind is what the resolution turns on, and a set that only
   * kept callable bindings could not see the shadow that makes the receiver a value.
   */
  readonly bound: Set<string>;
  /**
   * Every name the module itself binds to something a call cannot reach - `const debug = Debug("redis")`.
   *
   * **The same fact `bound` records for a function body, asked one scope out.** `redis/ioredis` writes
   * `const debug = Debug("redis")` at the top of `Redis.ts` and `cluster/index.ts`, and both files' classes inherit a
   * `debug` member from `RedisCommander`. A bare `debug(…)` inside a method is the module's binding, and the class
   * chain was answering it with the inherited member - **thirteen wrong claims on that corpus**, every one of them an
   * edge from a call to a declaration the call cannot reach.
   */
  readonly values: Set<string>;
}

/**
 * The scope that holds a declaration: the module, a class body, or a function body.
 *
 * **`SymbolDefinition.containerName` would say so and is empty for every Python method** - the provider emits
 * `def __getattr__` as a plain `Function` with no container, and the node inherits the omission. Line ranges are the
 * fact that is actually there, and nesting is what they say: a declaration whose span sits inside another
 * declaration's span belongs to it.
 *
 * **The third answer is the one that mattered most.** A name declared inside a *function* is a closure variable of
 * that function - `def test_x(): class MyException(Exception): …` is not a module-level `MyException`, and neither is
 * `def stream_with_context(g): def generator(): …`. Measured on `pallets/flask`, 40 of the 43 remaining wrong
 * same-file edges were a bare call from one function to a nested declaration inside a different function, and the
 * graph had filed every one of them as module scope.
 */
function declarationScope(
  holders: ReadonlyMap<number, ScopedDeclaration>,
  declaration: ScopedDeclaration,
): 'module' | 'member' | 'local' {
  const holder = holders.get(declaration.id);
  if (holder === undefined) return 'module';
  return isTypeLabel(holder.label) ? 'member' : 'local';
}

/** Whether a declaration is a type, which is the difference between a member scope and a local one. */
function isTypeLabel(kind: NodeLabel): boolean {
  return kind === 'Class' || kind === 'Struct' || kind === 'Interface' || kind === 'Enum';
}

/**
 * The narrowest declaration whose span strictly contains each node of one file, computed once for the file.
 *
 * **Once, because asking per node is quadratic and a file can hold a hundred thousand nodes.** The first version ran
 * the containment test for every declaration against every other declaration: correct, and 87 seconds on
 * `redis/ioredis@5.4.2` once every declaration had a node of its own. The file's declarations sorted by start line
 * ascending — and by end line descending, so a container always precedes what it holds — turn the same question into a
 * walk with a stack.
 *
 * **Strictly wider, because a file's symbols are not disjoint.** A one-line arrow function and the function that holds
 * it can share a line range, and reading "contains" as "contains or equals" makes every declaration look nested inside
 * whichever one it was compared with — which filed whole files into the local scope.
 */
function holdersOf(nodes: readonly ScopedDeclaration[]): Map<number, ScopedDeclaration> {
  const holders = new Map<number, ScopedDeclaration>();
  // **Only a declaration can hold a declaration.** The file node spans every line of the file and carries a
  // `filePath`, so counting it as a container makes every symbol in the file local - which is what the first version of
  // this question did, and the reason its own test found nothing at all.
  const order = nodes
    .filter(isContainer)
    .sort((left, right) => left.startLine - right.startLine || right.endLine - left.endLine);
  const stack: RangedDeclaration[] = [];
  for (const node of order) {
    while (stack.length > 0) {
      const top = stack[stack.length - 1] as RangedDeclaration;
      const contains =
        top.startLine <= node.startLine &&
        top.endLine >= node.endLine &&
        (top.startLine < node.startLine || top.endLine > node.endLine);
      if (contains) break;
      stack.pop();
    }
    if (stack.length > 0) holders.set(node.id, stack[stack.length - 1] as RangedDeclaration);
    stack.push(node);
  }
  return holders;
}

/** The facts about nesting that a line range can answer. */
interface ScopedDeclaration {
  readonly id: number;
  readonly label: NodeLabel;
  readonly startLine: number | null;
  readonly endLine: number | null;
}

/** A declaration that has a span, so containment compares two numbers instead of four nullable ones. */
interface RangedDeclaration extends ScopedDeclaration {
  readonly startLine: number;
  readonly endLine: number;
}

/** Whether a declaration can lexically hold another, and has the span needed to say so. */
function isContainer(node: ScopedDeclaration): node is RangedDeclaration {
  return CONTAINER_KINDS.has(node.label) && node.startLine !== null && node.endLine !== null;
}

/** Symbol kinds that can lexically hold another declaration. */
const CONTAINER_KINDS: ReadonlySet<NodeLabel> = new Set<NodeLabel>([
  'Function',
  'Method',
  'Constructor',
  'Class',
  'Struct',
  'Interface',
  'Enum',
]);

/** Symbol kinds a call may name. */
const RESOLVABLE_KINDS: ReadonlySet<NodeLabel> = new Set<NodeLabel>([
  'Function',
  'Method',
  'Class',
  'Struct',
  'Constructor',
  'Interface',
  'Enum',
  'TypeAlias',
  'Trait',
]);

/**
 * Does an unqualified call in this language reach a member of the enclosing class?
 *
 * **Python is the one that says no.** Inside a method, `helper()` looks in the module and then in the builtins;
 * reaching another method of the same class requires `self.helper()`, so a bare name that matches a member is a
 * coincidence and an edge built from it describes a `NameError`. Every other language in the supported set - Java,
 * Kotlin, Groovy, TypeScript, JavaScript, Swift, ArkTS - supplies the receiver implicitly, which is what makes this a
 * property of the language rather than a rule of thumb.
 */
function hasImplicitThis(language: string | undefined): boolean {
  return language !== 'python';
}

/**
 * The languages whose simple names resolve through a package, which is a directory and nothing else.
 *
 * **Java's rule, and the JVM languages that inherited it.** `java.util.Foo` is `java/util/Foo`; Kotlin and Groovy
 * compile to the same model. TypeScript, Python and the rest resolve a name through an import or a module path, and a
 * sibling file there is reachable only if something names it - so this set is the whole of the evidence for the step.
 */
const PACKAGE_SCOPED: ReadonlySet<string> = new Set(['java', 'kotlin', 'groovy']);

/**
 * Is this call's receiver the object the call is written in — or is there no receiver at all?
 *
 * **`self`, `this`, `cls` and `super` are the four spellings a language gives the enclosing object**, and a call on
 * one of them resolves in the enclosing scope. Any other receiver is another object whose type is not in the
 * statement, so its method is not this file's to claim.
 *
 * **The vocabulary belongs to the language, and one word of it does not travel.** `cls` is Python's spelling of the
 * class a `@classmethod` runs on; in Java it is an ordinary parameter name, and `ClassUtils.getAbbreviatedName` writes
 * `cls.getName()` where `cls` is a `Class<?>`. Read as the enclosing object, that call answered `ClassUtils.getName`
 * - the class's own helper, which is not what runs - and **four calls on `apache/commons-lang` were claimed wrongly
 * for it**. A word is own-scope only in the language that gives it that meaning.
 */
function isOwnScopeCall(receiver: string | undefined, language: string): boolean {
  if (receiver === undefined) return true;
  if (!OWN_SCOPE_RECEIVERS.has(receiver)) return false;
  const languages = OWN_SCOPE_RECEIVER_LANGUAGES.get(receiver);
  return languages === undefined || languages.has(language);
}

const OWN_SCOPE_RECEIVERS: ReadonlySet<string> = new Set(['self', 'this', 'cls', 'super', '$this']);

/** The languages that give a receiver word its meaning, for the words that are not universal. */
const OWN_SCOPE_RECEIVER_LANGUAGES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['cls', new Set(['python'])],
]);

/**
 * The identifier a receiver starts with: `cli` in `cli.command`, `app` in `app.cli.command`.
 *
 * **A receiver is a path, and only its first hop can name a module.** `a.b.m()` asks for a member of `b`, which is a
 * member of `a` — so the name the import bound is the root and never the last segment. A receiver whose root is not an
 * identifier (`get_app().run()`) names no module at all, and `undefined` says so rather than returning the segment
 * after the parenthesis.
 */
function identifierRootOf(receiver: string): string | undefined {
  const root = /^[A-Za-z_$][\w$]*/.exec(receiver)?.[0];
  return root === undefined || root.length === 0 ? undefined : root;
}

/**
 * Does a declaration nested inside another keep the enclosing receiver, or bind its own?
 *
 * **A `function` expression in JavaScript rebinds `this`**, so `const onSpawn = function () { this.bump() }` written
 * inside `class Plain` is not a call on `Plain` — the caller decides, and the call site does not say. An arrow
 * function is the opposite by definition, which is why the syntax exists. In every other language this product reads,
 * the receiver is an ordinary name that a nested function closes over — Python's `self`, Kotlin's and Swift's implicit
 * `this` in a lambda, Java's `this` in a lambda — so nothing stops the walk.
 *
 * A declaration whose syntax is unknown (no `arrow` property a provider recorded) is treated as rebinding, because
 * continuing past it would be a claim the reader cannot check.
 */
function keepsItsThis(
  language: string | undefined,
  symbol: { readonly properties?: Record<string, unknown> },
): boolean {
  if (language !== 'typescript' && language !== 'javascript' && language !== 'arkts') return true;
  return symbol.properties?.['arrow'] === 'true';
}

/**
 * Whether a receiver is the base class - `super` in TypeScript and Java, `super()` in Python.
 *
 * **`super()` is a call and `receiverOf` keeps it whole**, so the text arrives with its argument list; `super(Foo,
 * self)` is the two-argument form and is the same keyword. A method named `superb` is not a `super` call, which is why
 * the pattern ends where the identifier does.
 */
function isSuperReceiver(receiver: string): boolean {
  return /^super(\(.*\))?$/.test(receiver);
}

/** The same question for a receiver that may be absent, which the same-file arm asks before it can look. */
function isSuperCall(receiver: string | undefined): boolean {
  return receiver !== undefined && isSuperReceiver(receiver);
}

/**
 * The file a name bound by an import refers to, when that name is a module.
 *
 * **`import cli` binds `cli` to `cli.py`; `from . import cli` binds it to the submodule `cli` of the package the
 * import names.** Both are read from the resolution the import already has, and neither is a guess: a file is either a
 * module of that name, or a package that could contain one. A name bound to anything else - a class, a function, an
 * instance - is not a namespace, and answering `undefined` is how this stays a rule instead of a lookup.
 */
function moduleFileOf(resolvedFile: string, name: string): string | undefined {
  const base = basename(resolvedFile);
  const stem = base.slice(0, base.lastIndexOf('.') === -1 ? base.length : base.lastIndexOf('.'));
  if (stem === name) return resolvedFile;
  if (stem !== '__init__') return undefined;
  const packageDirectory = dirname(resolvedFile);
  for (const candidate of [
    join(packageDirectory, `${name}.py`),
    join(packageDirectory, name, '__init__.py'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export class ScopeResolutionPhase implements ExecutablePhase {
  readonly id: PipelinePhaseId = 'scopeResolution';
  readonly dependencies: PipelinePhaseId[] = ['parse'];
  readonly description = 'Resolve scope trees and symbol references';
  readonly parallelizable = true;
  private logger: PhaseLogger = createNoopPhaseLogger();

  async execute(ctx: PipelineContext): Promise<PhaseExecutionResult> {
    try {
      const parseData = ctx.phaseData.get('parse') as { parsedFiles: ParsedFile[] } | undefined;

      if (!parseData || !parseData.parsedFiles || !ctx.graph) {
        // The same shape as the success path, so a consumer can tell "no call sites" from "the phase did not run".
        return {
          phaseId: this.id,
          status: 'success',
          output: {
            referencesResolved: 0,
            unresolvedMentions: 0,
            callSiteCount: 0,
            callsByArm: {},
          },
        };
      }

      // Read crossFile phase data for import resolution
      const crossFileData = ctx.phaseData.get('crossFile') as
        { resolvedImports: ResolvedImport[]; importEdgesCreated: number } | undefined;

      const builder = new GraphBuilder(null);
      let referencesResolved = 0;
      /** Call sites that resolved to nothing and were recorded as mentions instead, so the count is auditable. */
      let unresolvedMentions = 0;
      /**
       * Which arm produced each `CALLS` edge.
       *
       * **The three arms do not have the same precision, and before this the graph could not tell them apart.** An
       * edge that follows an explicit import is evidence; an edge into a name declared once in the file is an
       * inference; an edge into a name declared once in the whole graph is a guess. Writing which one it was onto the
       * edge is what lets the precision be measured per arm instead of in aggregate, where a good arm hides a bad one.
       */
      const callsByArm: Record<string, number> = {
        import: 0,
        sameFile: 0,
        inherited: 0,
        super: 0,
        receiverType: 0,
      };

      // Build a file-level import resolution map: sourceFile -> targetFile -> importedSymbols
      const importMap = new Map<string, Map<string, Set<string>>>();
      /**
       * The names a file publishes on another file's behalf, per file: `export * from "./x"` records `* -> *`, and
       * `export { parse as go } from "./x"` records `go -> parse`.
       *
       * **Kept out of `importMap` on purpose.** A barrel binds nothing: a bare call written in `index.ts` cannot reach
       * a name that `index.ts` merely re-exports, so filing the re-export as an import would resolve that call to a
       * declaration the file has no path to. Only a *consumer* of the barrel reaches those names, and it reaches them
       * through this map.
       */
      const reexportMap = new Map<string, Array<{ target: string; names: Map<string, string> }>>();
      /** The module each namespace alias is bound to: `import * as z from "../index"` records `z -> src/index.ts`. */
      const namespaceModules = new Map<string, Map<string, string>>();
      /**
       * Every name a file imports, **whether or not the module it names was found**.
       *
       * **A binding is a binding even when the target is outside the checkout.** `Redis.sendCommand` writes
       * `exists(command.name)`, and `exists` is imported from `@ioredis/commands` - a package that is not in the
       * corpus, so no import edge exists and nothing can say where the call goes. What *can* be said is that the file
       * bound the name, which is exactly what makes the bare call not a member of the enclosing class. Sixteen claims
       * on that corpus were this shape: `debug` and `exists`, both imported, both answered by a class chain.
       */
      const importedNames = new Map<string, Set<string>>();
      /**
       * The module each imported name was bound to, found or not — **the statement of where the name comes from.**
       *
       * **A name is imported from somewhere, and that is evidence about the class it means.** `Tailer.java` writes
       * `import java.io.ByteArrayOutputStream;`, and the checkout declares a different `ByteArrayOutputStream` two
       * packages away; a lookup that fell back to the only class carrying the name answered with the wrong one. The
       * resolver reads this to check that the class it found lives where the import says, and refuses it otherwise.
       */
      const importedFrom = new Map<string, Map<string, string>>();
      if (crossFileData?.resolvedImports) {
        for (const imp of crossFileData.resolvedImports) {
          let from = importedFrom.get(imp.sourceFile);
          if (from === undefined) {
            from = new Map();
            importedFrom.set(imp.sourceFile, from);
          }
          for (const sym of imp.importedSymbols) {
            if (!from.has(sym)) from.set(sym, imp.importPath);
          }
          let names = importedNames.get(imp.sourceFile);
          if (names === undefined) {
            names = new Set();
            importedNames.set(imp.sourceFile, names);
          }
          for (const sym of imp.importedSymbols) names.add(sym);
          for (const resolvedFile of imp.resolvedFiles) {
            if (imp.reexport === true) {
              let entries = reexportMap.get(imp.sourceFile);
              if (entries === undefined) {
                entries = [];
                reexportMap.set(imp.sourceFile, entries);
              }
              let entry = entries.find((candidate) => candidate.target === resolvedFile);
              if (entry === undefined) {
                entry = { target: resolvedFile, names: new Map<string, string>() };
                entries.push(entry);
              }
              for (const sym of imp.importedSymbols) {
                // The published name maps to the name the target declares; without an alias they are the same name.
                entry.names.set(sym, sym === '*' ? '*' : (imp.alias ?? sym));
              }
              continue;
            }
            let fileMap = importMap.get(imp.sourceFile);
            if (!fileMap) {
              fileMap = new Map();
              importMap.set(imp.sourceFile, fileMap);
            }
            let symbols = fileMap.get(resolvedFile);
            if (!symbols) {
              symbols = new Set();
              fileMap.set(resolvedFile, symbols);
            }
            for (const sym of imp.importedSymbols) {
              symbols.add(sym);
            }
            // **A namespace alias names the module it is bound to**, and only the import record knows which one:
            // `import * as z from "../index"` stores `z`, not a list of the members `z` will be asked for.
            if (imp.semantics === 'namespace' && imp.importedSymbols.length === 1) {
              const alias = imp.importedSymbols[0];
              if (alias !== undefined && alias !== '*') {
                let aliases = namespaceModules.get(imp.sourceFile);
                if (aliases === undefined) {
                  aliases = new Map();
                  namespaceModules.set(imp.sourceFile, aliases);
                }
                if (!aliases.has(alias)) aliases.set(alias, resolvedFile);
              }
            }
          }
        }
      }

      // Build an index of all known symbols across files
      // qualifiedName -> GraphNode, plus name+file -> GraphNode for precise matching
      const qnameIndex = new Map<string, { nodeId: number; label: NodeLabel }>();
      // file+name -> GraphNode for cross-file resolution
      const fileSymbolIndex = new Map<string, Map<string, { nodeId: number; label: NodeLabel }>>();
      /**
       * Kotlin top-level extension functions, by file and name.
       *
       * **An extension function is called with the receiver syntax of a method but declared at module level.** The
       * file-scope index refuses a name declared twice, and `toSlash` is written twice in `Path.kt` - once for
       * `String`, once for `Byte` - so every call `Path.DIRECTORY_SEPARATOR.toSlash()` and `byte.toSlash()` resolved
       * to nothing and both declarations were reported dead. A receiver call whose name matches a top-level
       * extension in the same file can only be that extension, so this index keeps them apart from the ambiguity
       * rule that governs bare names.
       */
      const kotlinExtensions = new Map<string, Map<string, Resolved[]>>();
      /**
       * The node each declaration became, keyed by the one identity a name cannot give: `file::line::name::kind`.
       *
       * **A qualified name is a name, and a name is shared.** `Response.status` names a getter and a setter; a module
       * that declares `locate_app` three times has three; and in werkzeug the setter's name was also the name of a
       * *parameter* of `Response.__init__`, so `qnameIndex` — first-wins — resolved the caller of `self._clean_status(…)`
       * to that parameter. The edge was written, it just left from a declaration that cannot call anything, and the
       * callee was reported as dead code. **A caller is a declaration, so it is looked up as one.
       */
      const declarationNodes = new Map<string, number>();
      /**
       * Simple name → the declaration, per file, which is the scope a call actually resolves in.
       *
       * **The per-file index and not a global one**, because a simple name is only evidence inside the file that
       * writes it; the cross-file question is answered by imports and by class chains, which are facts rather than
       * coincidences.
       */
      const fileScopes = new Map<string, FileScope>();
      /**
       * Names a file declares more than once — `get` in two classes, `value` in two branches.
       *
       * **A mention of an ambiguous name is not evidence about either declaration**, for the same reason the call arm
       * refuses it: an edge to whichever one the index happened to see first is an edge nobody can defend. Without this
       * set the mention fallback would have re-introduced exactly that defect, and a test written for the call arm
       * caught it — the mention path pointed at `A.get` because `A` was declared first.
       */
      const ambiguousNames = new Map<string, Set<string>>();

      for (const [, node] of ctx.graph.nodes) {
        if (
          node.label === 'Function' ||
          node.label === 'Class' ||
          node.label === 'Struct' ||
          node.label === 'Method' ||
          node.label === 'Interface' ||
          node.label === 'Enum' ||
          node.label === 'TypeAlias' ||
          node.label === 'Constructor' ||
          node.label === 'Trait'
        ) {
          // Store by qualified name (precise)
          qnameIndex.set(node.qualifiedName, { nodeId: node.id, label: node.label });

          if (isDeclarationLabel(node.label) && typeof node.properties?.filePath === 'string') {
            declarationNodes.set(
              `${String(node.properties.filePath)}::${String(node.startLine)}::${node.name}::${String(node.label)}`,
              node.id,
            );
          }

          // Store in per-file index for cross-file resolution
          // **An `extension` is not a declaration of a name.** `class BatchedCollectionIndex` and
          // `extension BatchedCollectionIndex: Comparable` both produce a node named `BatchedCollectionIndex`; filing
          // the extension beside the type marked the name ambiguous and refused every mention of it, so a struct the
          // module's own `typealias` names read dead while nothing was wrong with it. The extension adds members to
          // the declaration; it is not a second answer to the name.
          if (node.properties?.filePath && node.properties?.['isExtension'] !== 'true') {
            const filePath = String(node.properties.filePath);
            let fileMap = fileSymbolIndex.get(filePath);
            if (!fileMap) {
              fileMap = new Map();
              fileSymbolIndex.set(filePath, fileMap);
            }
            // Store by simple name (in context of this file)
            //
            // **A class and its constructor are one name rather than two declarations that disagree.** Java writes
            // `private static class TwoDigitMonthField { TwoDigitMonthField() {} }` in every nested class that
            // declares its own constructor, and filing both under the simple name marked the type ambiguous: every
            // mention of `TwoDigitMonthField` answered nothing, so parsePattern naming it on the line it selects the
            // rule produced no edge and six private rule classes of `apache/commons-lang@3.17.0` were reported dead
            // while the public `format` reaches each of them. `google/gson@2.15.0` reported two abstract classes
            // dead for the same reason: `BoundField` and `LinkedTreeMapIterator` are named in type position by the
            // anonymous subclass that constructs them, and that type reference resolved through this same index
            // and answered nothing. The local-scope map below states the rule - a constructor is reached through its
            // type, never through a name of its own - and the file index is the same fact one scope out: a
            // constructor yields the name to the type, and where it is seen first the type takes the name back
            // rather than becoming ambiguous with it.
            if (node.name) {
              const existing = fileMap.get(node.name);
              const constructorOfType =
                node.label === 'Constructor' &&
                existing !== undefined &&
                isTypeLabel(existing.label);
              const typeOfConstructor =
                isTypeLabel(node.label) &&
                existing !== undefined &&
                existing.label === 'Constructor';
              if (existing === undefined) {
                fileMap.set(node.name, { nodeId: node.id, label: node.label });
              } else if (typeOfConstructor) {
                fileMap.set(node.name, { nodeId: node.id, label: node.label });
              } else if (!constructorOfType) {
                const known = ambiguousNames.get(filePath);
                if (known === undefined) ambiguousNames.set(filePath, new Set([node.name]));
                else known.add(node.name);
              }
            }
            // Also store by qualifiedName for full path matching
            fileMap.set(node.qualifiedName, { nodeId: node.id, label: node.label });
            // **A split declaration: several overloads, each called through the same receiver syntax.** The index
            // above keeps only the first name and marks the rest ambiguous; this one keeps every top-level extension
            // so receiver-call resolution can observe all of them.
            if (
              node.label === 'Function' &&
              node.properties['extensionReceiver'] !== undefined &&
              node.properties['enclosingClass'] === undefined
            ) {
              let extensions = kotlinExtensions.get(filePath);
              if (extensions === undefined) {
                extensions = new Map();
                kotlinExtensions.set(filePath, extensions);
              }
              const list = extensions.get(node.name);
              if (list === undefined)
                extensions.set(node.name, [{ nodeId: node.id, label: node.label }]);
              else list.push({ nodeId: node.id, label: node.label });
            }
          }
        }
      }

      /**
       * The declaration a module's published name names, **following the chain of re-exports rather than one hop**.
       *
       * **A barrel is how a library publishes its front door, and the front door is not where the name is written.**
       * `colinhacks/zod` declares `parse` in `src/types.ts`, re-exports it from `src/external.ts`, and re-exports that
       * from `src/index.ts`; every test in the checkout imports `* as z from "../index"` and calls `z.parse(…)`. The
       * resolver walked one hop, found a file that declares nothing, and stopped - which on that corpus was twelve call
       * pairs the checker expects and this graph never claimed. A hop count is not a fact about the program; the
       * chain is, so the chain is walked to its end.
       *
       * **Three rules, and the first two are the same rule the rest of this file applies.** A file's own declaration
       * wins over anything it re-exports, because a local name shadows a published one. A name two different files
       * publish is refused, because a name with two answers has none. And a chain that revisits a file stops there,
       * because two modules that re-export each other describe a cycle and not a declaration.
       */
      const exportedFrom = (
        file: string,
        name: string,
        seen: ReadonlySet<string>,
      ): { nodeId: number; label: NodeLabel } | undefined => {
        if (seen.has(file)) return undefined;
        const visited = new Set(seen).add(file);
        const declared = fileSymbolIndex.get(file)?.get(name);
        if (declared !== undefined) return declared;
        let found: { nodeId: number; label: NodeLabel } | undefined;
        for (const entry of reexportMap.get(file) ?? []) {
          const published = entry.names.get(name) ?? entry.names.get('*');
          if (published === undefined) continue;
          const candidate = exportedFrom(
            entry.target,
            published === '*' ? name : published,
            visited,
          );
          if (candidate === undefined) continue;
          // **Two files publishing one name is not a preference to break**, it is a name the reader cannot resolve.
          if (found !== undefined && found.nodeId !== candidate.nodeId) return undefined;
          found = candidate;
        }
        return found;
      };

      /**
       * The same question for a language that has no export statement, asked one hop deep.
       *
       * **A Python package publishes by importing.** `flask/__init__.py` names `redirect` by writing
       * `from .helpers import redirect`, and nothing in that file says "export" - so the only evidence available is
       * the import itself. **Kept out of `exportedFrom` deliberately**: an import is far weaker evidence than a
       * re-export, because a file may import a name for its own use and publish nothing, and folding the two together
       * made every module a lookup table for everything it imported. Measured: the namespace arm, which reads a
       * receiver's module, claimed 294 edges on `pallets/flask` of which **5** were right, and precision fell to
       * 60.9 % - the proxy belongs to the named-import arm, where the caller has already said the name came from that
       * file under that name.
       */
      const importedOneHopFrom = (
        file: string,
        name: string,
      ): { nodeId: number; label: NodeLabel } | undefined => {
        for (const [sourceFile, names] of importMap.get(file) ?? []) {
          if (!names.has(name)) continue;
          const candidate = fileSymbolIndex.get(sourceFile)?.get(name);
          if (candidate !== undefined) return candidate;
        }
        return undefined;
      };

      /**
       * A file's own declarations, **split by the scope that holds them**.
       *
       * **`SymbolDefinition.containerName` is the difference between a function and a method, and the graph node does
       * not carry it.** A bare call `f()` and a call `self.f()` therefore resolved against one undifferentiated bag of
       * names, and in Python those two answer differently: `self.f()` may reach a method, and `f()` may not - Python
       * has no implicit `self`, so an unqualified name inside a method looks in the module and then in the builtins,
       * never in the class. Measured on `pallets/flask`, 49 of the 83 wrong same-file edges were bare calls resolved
       * to a method of a class in the same file, which is a `NameError` in the program being described. Most other
       * languages do have implicit `this`, which is why the split is kept as data and applied per language rather
       * than assumed.
       */
      const nodesByFile = new Map<string, GraphNode[]>();
      for (const [, node] of ctx.graph.nodes) {
        const filePath = node.properties?.filePath;
        if (filePath === undefined) continue;
        const bucket = nodesByFile.get(String(filePath));
        if (bucket) bucket.push(node);
        else nodesByFile.set(String(filePath), [node]);
      }
      for (const [filePath, nodes] of nodesByFile) {
        const scope: FileScope = {
          module: new Map(),
          member: new Map(),
          local: new Map(),
          owner: new Map(),
          bound: new Set(),
          values: new Set(),
        };
        fileScopes.set(filePath, scope);
        const holders = holdersOf(nodes);
        /**
         * The innermost container a declaration is written inside, for declarations that are not containers.
         *
         * **`holdersOf` answers for declarations that can hold one**, which a variable cannot: it would have no
         * children and its span is a single line. But a variable inside a function is exactly the binding that decides
         * whether `Registry.put(…)` names a class or an object, so its holder is the question that has to be answered
         * - and the answer is the same containment the stack above uses, read from the outside in.
         */
        const containers: RangedDeclaration[] = [];
        for (const node of nodes) {
          if (isContainer(node)) containers.push(node);
        }
        containers.sort(
          (left, right) => left.startLine - right.startLine || right.endLine - left.endLine,
        );
        const innermostContainerOf = (declaration: ScopedDeclaration): number | undefined => {
          if (declaration.startLine === null || declaration.endLine === null) return undefined;
          let found: RangedDeclaration | undefined;
          for (const candidate of containers) {
            if (candidate.startLine > declaration.startLine) break;
            if (candidate.endLine < declaration.endLine) continue;
            if (
              candidate.startLine < declaration.startLine ||
              candidate.endLine > declaration.endLine
            ) {
              found = candidate;
            }
          }
          return found?.id;
        };
        for (const node of nodes) {
          if (typeof node.name !== 'string' || node.name.length === 0) continue;
          const where = declarationScope(holders, node);
          const holder = holders.get(node.id);
          // **A binding that is not a callable still shadows one.** Recorded before the kind is tested, because the
          // question this answers - "is this receiver a value here?" - is asked about names a call cannot reach.
          if (!RESOLVABLE_KINDS.has(node.label)) {
            const enclosing = innermostContainerOf(node);
            // **A module-level value binding is a binding all the same.** `const debug = Debug("redis")` shadows the
            // `debug` member an inherited class chain would otherwise answer, and it does so for every bare call in
            // the file - which is the same statement `bound` makes about a function body, asked one scope out.
            if (enclosing === undefined) scope.values.add(node.name);
            else scope.bound.add(`${String(enclosing)}::${node.name}`);
            continue;
          }
          if (where === 'local') {
            // **A declaration inside a function is that function's**, and the kinds that can be *reached by a name* are
            // the kinds a call can name: a nested `def`, a nested `class`, a nested `TypeAlias`. A local variable is
            // refused, because filing one here would let a mention in one function resolve to a variable in another.
            //
            // **The class case is the one that was missing, and a test suite is where it lives.**
            // `def test_custom_config_class(): class Flask(flask.Flask): …; app = Flask(__name__)` declares a subclass
            // inside a test and instantiates it — a call to a declaration two lines above it, which resolved to the
            // *imported* `Flask` in `flask/app.py` and made the local class look unused.
            const owner = holder;
            if (owner !== undefined) {
              scope.owner.set(node.id, owner.id);
              // **A constructor is reached through its type, never through a name of its own**, and filing it here
              // made the type and its body two candidate answers for one name - which `local.length > 1` reads as
              // no answer at all. Java writes `class Inner { Inner(int a) {} }` in every class that has state, so
              // this is the shape of the language rather than an edge case; the class entry below is what a call to
              // `Inner(…)` names.
              if (node.label === 'Constructor') continue;
              // **Every declaration of the name, not the first one.** `LocalProxy.__init__` defines
              // `_get_current_object` four times, once per branch, and `object.__setattr__(self, "…",
              // _get_current_object)` names whichever branch ran — so the mention is evidence for all four and for
              // none of them in particular. Keeping the first would have left three of them reported as dead code,
              // which is exactly what the measurement said before this line existed.
              const key = `${String(owner.id)}::${node.name}`;
              const known = scope.local.get(key);
              if (known === undefined)
                scope.local.set(key, [{ nodeId: node.id, label: node.label }]);
              else known.push({ nodeId: node.id, label: node.label });
            }
            continue;
          }
          // **The same rule one scope out: a constructor does not compete with its own class for the name.**
          // `keepUnique` refuses a name two declarations claim, which is the right reading of a file that declares
          // two functions called `run` and the wrong reading of `class Inner` beside `Inner(int a)`. Measured on
          // `apache/commons-lang@3.14.0`: **163 of the 537 missed edges are a same-file construction of a class that
          // declares a constructor**, every one of them resolving to nothing because the type answered `ambiguous`.
          if (node.label === 'Constructor') continue;
          const entry = { nodeId: node.id, label: node.label };
          if (where === 'member') {
            keepUnique(scope.member, node.name, entry);
          } else {
            keepLast(scope.module, node.name, entry);
          }
        }
      }

      /**
       * What each file says about the types its declarations have, and the classes the graph knows between them.
       *
       * **The one fact a call site writes and the resolver could not read.** `this.index.buildIndex()` names a method
       * of whatever class `index` was declared to be, and until the annotation is read the receiver is a string that
       * matches no declaration: the same-file arm refuses it because it is not the enclosing object, and the
       * global-name arm refuses it because `buildIndex` is declared once and the name says nothing about the receiver.
       * Measured in iteration 42, the two rules that tried to bridge that gap without the type added 55 and 12 edges
       * and **not one correct one**.
       *
       * **Built once, from the symbols the parse phase already produced**, because a type is declared in the file
       * that defines it and used in the file that names it - `this.index` in one file, `class Index` in another.
       */
      const nodeIdOf = (symbol: SymbolDefinition): number | undefined =>
        qnameIndex.get(`project:${ctx.projectId}:${symbol.qualifiedName}`)?.nodeId;

      const classIndex = createClassIndex();
      for (const parsedFile of parseData.parsedFiles) {
        const facts = buildFileTypes(
          parsedFile.symbols.map((symbol) => ({
            name: symbol.name,
            kind: symbol.kind,
            containerName: symbol.containerName,
            properties: symbol.properties ?? {},
            nodeId: nodeIdOf(symbol),
            startLine: symbol.startLine,
          })),
        );
        mergeClassIndex(classIndex, facts, parsedFile.filePath);
      }

      /**
       * What each file's declarations of a name admit, for the arms that ask the file rather than a class.
       *
       * **The same-file arm resolves a name without asking which class declares it**, so the arity it has to check is
       * the file's: `CompositeFormat.reformat` writes `format(parseObject(input))` and the file declares `format` with
       * three parameters, so neither of the two calls can be running that declaration - and both were claimed by it.
       * Merged per file, the check can only refuse a claim nothing in the file could be running.
       */
      const arityByFile = new Map<string, Map<string, AritySet>>();
      for (const parsedFile of parseData.parsedFiles) {
        arityByFile.set(
          parsedFile.filePath,
          fileArityOf(
            parsedFile.symbols.map((symbol) => ({
              name: symbol.name,
              kind: symbol.kind,
              properties: symbol.properties ?? {},
            })),
          ),
        );
      }

      /**
       * **A Swift module is a target directory, not a folder of files.** `Sources/<Target>/…` is one module, and a
       * file in `Sources/CryptoSwift/BlockMode/` names a type declared in `Sources/CryptoSwift/` with no import at
       * all. `classInPackageOf` asks for the same directory, which is right for Java's flat packages and wrong
       * for Swift's nested target folders, so this index answers the module question: every type the target
       * declares, refused when two declarations share the name.
       */
      const swiftModuleOf = (file: string): string | undefined => {
        const normalized = file.replace(/\\/g, '/');
        for (const root of ['/Sources/', '/Tests/']) {
          const at = normalized.indexOf(root);
          if (at < 0) continue;
          const rest = normalized.slice(at + root.length);
          const target = rest.split('/')[0] ?? '';
          if (target.length === 0) return undefined;
          return normalized.slice(0, at + root.length + target.length);
        }
        return undefined;
      };
      const swiftTypeIndex = new Map<string, Map<string, Resolved | 'ambiguous'>>();
      const swiftTypeOf = (name: string, file: string): Resolved | undefined => {
        const module = swiftModuleOf(file);
        if (module === undefined) return undefined;
        let index = swiftTypeIndex.get(module);
        if (index === undefined) {
          index = new Map();
          for (const node of ctx.graph!.nodes.values()) {
            const nodeFile = node.properties?.['filePath'];
            if (typeof nodeFile !== 'string' || !nodeFile.endsWith('.swift')) continue;
            if (swiftModuleOf(nodeFile) !== module) continue;
            // **An extension and a nested type are not module-level type declarations.** `extension Lock` is the
            // same type its file already declares under that name, and a nested `Outer.Inner` is named through its
            // outer type; admitting either into the target namespace either shadows the declaration or makes every
            // lookup of the name ambiguous.
            if (node.properties?.['isExtension'] === 'true') continue;
            if (node.properties?.['enclosingClass'] !== undefined) continue;
            if (
              node.label !== 'Class' &&
              node.label !== 'Interface' &&
              node.label !== 'Enum' &&
              node.label !== 'Struct'
            )
              continue;
            const existing = index.get(node.name);
            if (existing === undefined)
              index.set(node.name, { nodeId: node.id, label: node.label });
            else if (existing !== 'ambiguous' && existing.nodeId !== node.id)
              index.set(node.name, 'ambiguous');
          }
          swiftTypeIndex.set(module, index);
        }
        const found = index.get(name);
        return found === undefined || found === 'ambiguous' ? undefined : found;
      };
      /** Module → enclosing type name (empty for top level) → member type name → declaration. */
      const swiftTypeTrees = new Map<string, Map<string, Map<string, Resolved | 'ambiguous'>>>();
      /** File → the spans of its type declarations, for the lexical scope a Swift name is written in. */
      const swiftTypeSpans = new Map<
        string,
        { name: string; startLine: number; endLine: number }[]
      >();

      /**
       * The type a Swift name denotes through the nesting the module declares.
       *
       * **A nested type is named through its outer type and resolved in the scope it is written in.**
       * `ASN1.Node`, `CS.BigUInt` and `DER.Error` are paths into a module type; `DecodingError` and `Error` are
       * looked up in the enclosing type's members first (`recipe`: an `extension ASN1` body sees `IDENTIFIERS`).
       * The module-level type map above refuses a nested type by design, so every mention of one answered nothing:
       * `BatchedCollectionIndex` and `ASN1.Node` were reported dead on `krzyzanowskim/CryptoSwift@1.8.4` while the
       * module's own code named them in type positions and in `case` patterns.
       */
      const swiftTypeTreeOf = (
        module: string,
      ): Map<string, Map<string, Resolved | 'ambiguous'>> => {
        const known = swiftTypeTrees.get(module);
        if (known !== undefined) return known;
        const tree = new Map<string, Map<string, Resolved | 'ambiguous'>>();
        for (const node of ctx.graph!.nodes.values()) {
          if (
            node.label !== 'Class' &&
            node.label !== 'Struct' &&
            node.label !== 'Enum' &&
            node.label !== 'Interface'
          )
            continue;
          const nodeFile = node.properties?.['filePath'];
          if (typeof nodeFile !== 'string' || !nodeFile.endsWith('.swift')) continue;
          if (swiftModuleOf(nodeFile) !== module) continue;
          if (node.properties?.['isExtension'] === 'true') continue;
          const enclosing = node.properties?.['enclosingClass'];
          const parent = typeof enclosing === 'string' && enclosing.length > 0 ? enclosing : '';
          let bucket = tree.get(parent);
          if (bucket === undefined) {
            bucket = new Map();
            tree.set(parent, bucket);
          }
          const existing = bucket.get(node.name);
          if (existing === undefined) bucket.set(node.name, { nodeId: node.id, label: node.label });
          else if (existing !== 'ambiguous' && existing.nodeId !== node.id)
            bucket.set(node.name, 'ambiguous');
        }
        swiftTypeTrees.set(module, tree);
        return tree;
      };
      /** The type scopes a Swift line sits inside, innermost first. Extensions name the type they augment. */
      const swiftTypeSpansOf = (
        file: string,
      ): { name: string; startLine: number; endLine: number }[] => {
        const known = swiftTypeSpans.get(file);
        if (known !== undefined) return known;
        const spans: { name: string; startLine: number; endLine: number }[] = [];
        for (const node of ctx.graph!.nodes.values()) {
          if (
            node.label !== 'Class' &&
            node.label !== 'Struct' &&
            node.label !== 'Enum' &&
            node.label !== 'Interface'
          )
            continue;
          if (node.properties?.['filePath'] !== file) continue;
          if (typeof node.startLine !== 'number' || typeof node.endLine !== 'number') continue;
          spans.push({ name: node.name, startLine: node.startLine, endLine: node.endLine });
        }
        swiftTypeSpans.set(file, spans);
        return spans;
      };
      const swiftTypeOfPath = (
        path: string,
        file: string,
        sourceLine?: number,
      ): Resolved | undefined => {
        const module = swiftModuleOf(file);
        if (module === undefined) return undefined;
        const tree = swiftTypeTreeOf(module);
        const lookup = (parent: string, name: string): Resolved | undefined => {
          const found = tree.get(parent)?.get(name);
          return found === undefined || found === 'ambiguous' ? undefined : found;
        };
        const parts = path.split('.').filter((part) => part.length > 0);
        if (parts.length === 0) return undefined;
        if (parts.length > 1) {
          let current = lookup('', parts[0] as string);
          if (current === undefined) return undefined;
          for (let index = 1; index < parts.length; index++) {
            const node = ctx.graph!.nodes.get(current.nodeId);
            if (node === undefined) return undefined;
            current = lookup(node.name, parts[index] as string);
            if (current === undefined) return undefined;
          }
          return current;
        }
        if (sourceLine !== undefined) {
          const enclosing = swiftTypeSpansOf(file)
            .filter((span) => span.startLine <= sourceLine && span.endLine >= sourceLine)
            .sort(
              (left, right) =>
                right.startLine - left.startLine ||
                left.endLine - left.startLine - (right.endLine - right.startLine),
            );
          for (const span of enclosing) {
            const found = lookup(span.name, parts[0] as string);
            if (found !== undefined) return found;
          }
        }
        return lookup('', parts[0] as string);
      };

      /** The Swift type scopes a line sits inside, innermost first, as the extension target names they spell. */
      const swiftEnclosingTypeNamesAt = (file: string, sourceLine: number): string[] => {
        return swiftTypeSpansOf(file)
          .filter((span) => span.startLine <= sourceLine && span.endLine >= sourceLine)
          .sort(
            (left, right) =>
              right.startLine - left.startLine ||
              left.endLine - left.startLine - (right.endLine - right.startLine),
          )
          .map((span) => span.name);
      };
      /**
       * The initializers a Swift type declares in the module.
       *
       * **A construction names the type, and its body is the initializer.** `CS.BigUInt(text, radix:)`,
       * `UInt32(bytes:)`, `UInt16(bytes:fromIndex:)` and `Self((high, low))` are calls whose callee is a type; the
       * initializers are `Constructor` declarations of their own, and without an arm for them no call edge reached a
       * body and a `private init` used by the module read dead on `krzyzanowskim/CryptoSwift@1.8.4`.
       */
      const swiftConstructorsOf = (typeName: string, file: string): Resolved[] => {
        const module = swiftModuleOf(file);
        if (module === undefined) return [];
        const constructors: Resolved[] = [];
        for (const node of ctx.graph!.nodes.values()) {
          if (node.label !== 'Constructor') continue;
          if (node.properties?.['enclosingClass'] !== typeName) continue;
          const nodeFile = node.properties?.['filePath'];
          if (typeof nodeFile !== 'string' || !nodeFile.endsWith('.swift')) continue;
          if (swiftModuleOf(nodeFile) !== module) continue;
          constructors.push({ nodeId: node.id, label: node.label });
        }
        return constructors;
      };

      /**
       * A Swift top-level declaration in the target module a file is written in.
       *
       * **Swift has no imports inside a module.** Every file under `Sources/<Target>/` shares one namespace, so
       * `Lock.swift`'s `internal final class Lock` and `Logging.swift`'s `private let lock: Lock` name the same
       * declaration with no import between them. The type map above answers a type position; a call or a mention
       * needs the top-level functions and values too, and the lookup refuses a name two declarations hold — the
       * same ambiguity rule every other scope in this resolver applies.
       */
      const swiftModuleIndex = new Map<string, Map<string, Resolved | 'ambiguous'>>();
      const swiftModuleSymbolOf = (name: string, file: string): Resolved | undefined => {
        const module = swiftModuleOf(file);
        if (module === undefined) return undefined;
        let index = swiftModuleIndex.get(module);
        if (index === undefined) {
          index = new Map();
          for (const node of ctx.graph!.nodes.values()) {
            const nodeFile = node.properties?.['filePath'];
            if (typeof nodeFile !== 'string' || !nodeFile.endsWith('.swift')) continue;
            if (swiftModuleOf(nodeFile) !== module) continue;
            if (node.properties?.['enclosingClass'] !== undefined) continue;
            if (node.properties?.['isExtension'] === 'true') continue;
            if (node.properties?.['local'] === 'true') continue;
            if (
              node.label !== 'Function' &&
              node.label !== 'Class' &&
              node.label !== 'Struct' &&
              node.label !== 'Enum' &&
              node.label !== 'Interface' &&
              node.label !== 'TypeAlias' &&
              node.label !== 'Variable'
            ) {
              continue;
            }
            const existing = index.get(node.name);
            if (existing === undefined) {
              index.set(node.name, { nodeId: node.id, label: node.label });
            } else if (existing !== 'ambiguous' && existing.nodeId !== node.id) {
              index.set(node.name, 'ambiguous');
            }
          }
          swiftModuleIndex.set(module, index);
        }
        const found = index.get(name);
        return found === undefined || found === 'ambiguous' ? undefined : found;
      };

      /**
       * Every top-level function a Swift target declares under one name.
       *
       * **Overloads are one name and several declarations.** `rotateLeft(_:by:)` has a width per integer type and
       * `reversed(_:)` two; `swiftModuleSymbolOf` refuses a name two declarations hold, so every call site resolved
       * to nothing and a reader that repeats the name was reported dead on `krzyzanowskim/CryptoSwift@1.8.4` although
       * MD5, AES, SHA3 and Checksum call it. A call that writes no receiver names one of the overloads and the graph
       * can state all of them, the same way Kotlin's package overloads are joined. A type or a variable under the
       * same name is a different name and the answer is empty.
       */
      const swiftModuleFunctionsOf = (name: string, file: string): Resolved[] => {
        const module = swiftModuleOf(file);
        if (module === undefined) return [];
        const functions: Resolved[] = [];
        for (const node of ctx.graph!.nodes.values()) {
          if (node.name !== name) continue;
          const nodeFile = node.properties?.['filePath'];
          if (typeof nodeFile !== 'string' || !nodeFile.endsWith('.swift')) continue;
          if (swiftModuleOf(nodeFile) !== module) continue;
          if (node.properties?.['enclosingClass'] !== undefined) continue;
          if (node.properties?.['isExtension'] === 'true') continue;
          if (node.properties?.['local'] === 'true') continue;
          if (node.label === 'Function') {
            functions.push({ nodeId: node.id, label: node.label });
            continue;
          }
          if (
            node.label === 'Class' ||
            node.label === 'Struct' ||
            node.label === 'Enum' ||
            node.label === 'Interface' ||
            node.label === 'TypeAlias' ||
            node.label === 'Variable'
          ) {
            return [];
          }
        }
        return functions;
      };

      /**
       * The extension method a Swift member call names when the receiver's type is not known.
       *
       * **`accumulated.batched(by:)` and `chunk.toUInt64Array()` are calls on values no annotation types**: a local
       * inferred from another call, or `self` in a field's initializer. The declarations live in an
       * `extension Collection` or `extension FixedWidthInteger` - an extension of a type this module does not
       * declare - which every value the standard library makes conform to the protocol can call. A name exactly one
       * such method carries is the declaration the call reaches; a name several carry is refused.
       */
      const swiftExtensionMethodOf = (name: string, file: string): Resolved | undefined => {
        const module = swiftModuleOf(file);
        if (module === undefined) return undefined;
        const externalTargets = new Set<string>();
        for (const node of ctx.graph!.nodes.values()) {
          const nodeFile = node.properties?.['filePath'];
          if (typeof nodeFile !== 'string' || !nodeFile.endsWith('.swift')) continue;
          if (swiftModuleOf(nodeFile) !== module) continue;
          if (node.label === 'Class' && node.properties?.['isExtension'] === 'true') {
            externalTargets.add(node.name);
          }
        }
        const candidates: Resolved[] = [];
        for (const node of ctx.graph!.nodes.values()) {
          if (node.label !== 'Method' || node.name !== name) continue;
          const nodeFile = node.properties?.['filePath'];
          if (typeof nodeFile !== 'string' || !nodeFile.endsWith('.swift')) continue;
          if (swiftModuleOf(nodeFile) !== module) continue;
          const owner = node.properties?.['enclosingClass'];
          if (typeof owner !== 'string') continue;
          // **An extension of a type this module declares is not this arm's question.** `extension CS.BigUInt`
          // names a type the module has, whose members are found by receiver type; only an extension of a type
          // the module does not declare stands for a protocol a value of unknown type may conform to.
          if (!externalTargets.has(owner)) continue;
          if (swiftTypeOf(owner, file) !== undefined) continue;
          candidates.push({ nodeId: node.id, label: node.label });
        }
        return candidates.length === 1 ? candidates[0] : undefined;
      };

      /**
       * A Kotlin top-level declaration in the package directory a file is written in.
       *
       * **Kotlin's package scope holds top-level functions and objects, not only classes.** `classInPackageOf` answers
       * the class half, which is what the JVM reads in a type position; a bare call `appendIfNotNull(...)` in
       * `Sequence.kt` names a top-level extension function declared in `Schema.kt` in the same directory, and
       * `NoForUpdateOption` is an object a sibling file references by name - neither is a class, and neither resolved.
       * Measured on `JetBrains/Exposed@0.50.1`, the top-level helpers and internal provider objects were reported dead
       * in a package whose own files use them. The index is per directory and refuses a name two files declare.
       */
      const kotlinPackageIndex = new Map<string, Map<string, Resolved | 'ambiguous'>>();
      const kotlinTopLevelSymbolOf = (name: string, sourceFile: string): Resolved | undefined => {
        const directory = dirname(sourceFile);
        let index = kotlinPackageIndex.get(directory);
        if (index === undefined) {
          index = new Map();
          // **The phase refused to run without a graph at entry**, and the index is built inside this closure.
          for (const node of ctx.graph!.nodes.values()) {
            const file = node.properties?.['filePath'];
            if (typeof file !== 'string' || !file.endsWith('.kt')) continue;
            if (dirname(file) !== directory) continue;
            if (node.properties?.['enclosingClass'] !== undefined) continue;
            if (node.properties?.['local'] === 'true') continue;
            if (
              node.label !== 'Function' &&
              node.label !== 'Class' &&
              node.label !== 'Interface' &&
              node.label !== 'Enum' &&
              node.label !== 'Variable'
            ) {
              continue;
            }
            const existing = index.get(node.name);
            if (existing === undefined) {
              index.set(node.name, { nodeId: node.id, label: node.label });
            } else if (existing !== 'ambiguous' && existing.nodeId !== node.id) {
              index.set(node.name, 'ambiguous');
            }
          }
          kotlinPackageIndex.set(directory, index);
        }
        const found = index.get(name);
        return found === undefined || found === 'ambiguous' ? undefined : found;
      };

      /**
       * The top-level Kotlin overloads of a name in one package.
       *
       * **Kotlin's package scope merges every file of a package into one namespace**, so `import okio.internal.commonWrite`
       * imports every `commonWrite` declared in any file of `okio.internal` - and the single-file import resolver kept only
       * the first file it found (`Buffer.kt`), which made every overload in `RealBufferedSink.kt` and `ByteString.kt`
       * look uncalled. Measured on `square/okio@3.19.0`: **71 internal helpers reported dead in a library detekt
       * declines to flag.** The candidates are filtered by the call's arity when both counts are known.
       */
      const kotlinOverloadsInPackage = (
        name: string,
        file: string,
        argumentCount: number | undefined,
      ): Resolved[] => {
        const normalized = file.replace(/\\/g, '/');
        const marker = '/kotlin/';
        const markerAt = normalized.lastIndexOf(marker);
        if (markerAt < 0) return [];
        const packageDir = normalized.slice(0, normalized.lastIndexOf('/'));
        const tail = packageDir.slice(markerAt + marker.length);
        const results: Resolved[] = [];
        for (const node of ctx.graph!.nodes.values()) {
          if (node.label !== 'Function' || node.name !== name) continue;
          if (node.properties['enclosingClass'] !== undefined) continue;
          const filePath = node.properties['filePath'];
          if (typeof filePath !== 'string') continue;
          const path = filePath.replace(/\\/g, '/');
          if (!path.slice(0, path.lastIndexOf('/')).endsWith(`${marker}${tail}`)) continue;
          if (argumentCount !== undefined) {
            const total = Number(node.properties['parameterCount']);
            const required = Number(
              node.properties['requiredParameters'] ?? node.properties['parameterCount'],
            );
            const variadic = node.properties['variadic'] === 'true';
            if (Number.isFinite(total) && Number.isFinite(required)) {
              if (argumentCount < required) continue;
              if (!variadic && argumentCount > total) continue;
            }
          }
          results.push({ nodeId: node.id, label: node.label });
        }
        return results;
      };

      /**
       * The file a name comes from when a module publishes a name it does not declare.
       *
       * **`from werkzeug.wrappers import Request` imports a package, and a package declares nothing.** The class is in
       * `wrappers/request.py`, and the import says so only indirectly - `wrappers/__init__.py` re-exports it. Looked up
       * globally, `Request` is declared twice in that checkout, once in `sansio/` and once in `wrappers/`, so the
       * answer was "ambiguous" and **twelve** `Request.from_values(...)` calls in `tests/test_formparser.py` resolved
       * to nothing.
       *
       * **Walked to the end, like every other published name in this resolver.** A barrel may re-export from another
       * barrel; the walk stops at the file that declares the class, refuses a name two files both provide, and stops
       * at a cycle - the same three exits the module's export chain has had since iteration 54.
       */
      const declaringFileMemo = new Map<string, string>();
      const declaringFileOf = (
        file: string,
        name: string,
        seen: Set<string>,
      ): string | undefined => {
        const key = `${file}\u0000${name}`;
        const cached = declaringFileMemo.get(key);
        if (cached !== undefined) return cached;
        if (seen.has(key)) return undefined;
        seen.add(key);
        let answer: string | undefined;
        if (classIndex.files.get(file)?.classes.has(name) === true) {
          answer = file;
        } else {
          const candidates = new Set<string>();
          for (const [target, names] of importMap.get(file) ?? []) {
            if (!names.has(name)) continue;
            const found = declaringFileOf(target, name, seen);
            if (found !== undefined) candidates.add(found);
          }
          answer = candidates.size === 1 ? [...candidates][0] : undefined;
        }
        // **A miss is not memoised.** It is what a cycle looks like from inside, and caching it would make the answer
        // depend on which file happened to be asked first.
        if (answer !== undefined) declaringFileMemo.set(key, answer);
        return answer;
      };
      const publishedMemo = new Map<string, ReadonlyMap<string, string>>();
      const publishedNamesOf = (file: string): ReadonlyMap<string, string> => {
        const known = publishedMemo.get(file);
        if (known !== undefined) return known;
        const published = new Map<string, string>();
        const contested = new Set<string>();
        for (const [target, names] of importMap.get(file) ?? []) {
          for (const name of names) {
            // **A wildcard import binds names this cannot enumerate**, and the two rules below still apply to it: the
            // files it names are imported, and the class is unique or it is not answered.
            if (name === '*') continue;
            const declared = declaringFileOf(target, name, new Set());
            if (declared === undefined) continue;
            const previous = published.get(name);
            if (previous !== undefined && previous !== declared) contested.add(name);
            published.set(name, declared);
          }
        }
        for (const name of contested) published.delete(name);
        publishedMemo.set(file, published);
        return published;
      };

      for (const parsedFile of parseData.parsedFiles) {
        const fileNodeId = ctx.graph.fileIndex.get(parsedFile.filePath);
        if (!fileNodeId) continue;

        // Resolve imports for this file
        const fileImports = importMap.get(parsedFile.filePath);
        // **The files this one imports, which is the evidence a class name is resolved by.** `Flask` extends `App`,
        // and a checkout that vendors an example declaring another `App` makes the simple name ambiguous - the import
        // is what says which one the file means.
        const importedFiles = new Set(fileImports?.keys() ?? []);
        const origin = {
          file: parsedFile.filePath,
          imported: importedFiles,
          published: publishedNamesOf(parsedFile.filePath),
          // **The names the file binds to an import, and where each one came from**, so a class name cannot be
          // answered by a same-named class the file never imported.
          bound: importedFrom.get(parsedFile.filePath) ?? new Map<string, string>(),
          // **The package, where the language has one.** `java`, `kotlin` and `groovy` resolve a simple type name
          // through the directory it is written in - before any file it does not name - and no other language this
          // product reads does. The flag travels with the lookup rather than being read in the resolver, because the
          // rule belongs to the language and a TypeScript lookup must not inherit it.
          packageScope: PACKAGE_SCOPED.has(parsedFile.language),
        };
        /**
         * The names this file binds to something imported, found or not.
         *
         * **A binding the resolver cannot follow still shadows what it cannot see.** `exists(command.name)` in
         * `redis/ioredis`'s `Redis.sendCommand` names a function of `@ioredis/commands`, a package the corpus does not
         * contain - so nothing resolves the call and the graph can only say it goes somewhere outside. What it must
         * not say is that it calls `RedisCommander.exists`, which is a member of an interface on the same name.
         */
        const importedNamesHere = importedNames.get(parsedFile.filePath);
        const fileScope = fileScopes.get(parsedFile.filePath);
        /**
         * Whether the file binds this name to something a call cannot reach - an import, or a module-level value.
         *
         * **A binding shadows a member, and the two are the same question.** A language with implicit `this` reads
         * `m()` as `this.m()` only when nothing else binds `m`; the file's own imports and its own module-level values
         * are what do bind it.
         */
        const bindsBareName = (name: string): boolean =>
          importedNamesHere?.has(name) === true || fileScope?.values.has(name) === true;

        /**
         * The callables of this file, **narrowest first**.
         *
         * **A call site belongs to the innermost function that contains it**, and the phase used to take the first
         * containing symbol in declaration order, which is the outermost one whenever functions nest. The measured
         * consequence: 40 of the 94 wrong `CALLS` edges on `pallets/flask` were attributed to a function that does not
         * contain the call at all - `def decorator(...)` inside `def view(...)` put every one of the inner body's
         * calls on the outer symbol, and Python's own parser says the owner is the inner one.
         *
         * Sorting once per file rather than filtering per reference keeps the cost where it was: the scan is over
         * symbols, and the innermost containing symbol is the first hit in a narrowness order.
         */
        const callables = parsedFile.symbols
          .filter(
            (symbol) =>
              // **A constructor is a callable, and its body is where the object is wired together.** Leaving it out
              // gave every call written in one no caller at all: `this.initPromise()` in ioredis's `Command` was
              // resolved and then dropped for want of an owner, so `initPromise` looked unreachable while being called
              // from the line above. Python spells it `def __init__`, which is a `Function` and was never affected.
              (symbol.kind === 'Function' ||
                symbol.kind === 'Method' ||
                symbol.kind === 'Constructor') &&
              typeof symbol.qualifiedName === 'string' &&
              symbol.qualifiedName.length > 0,
          )
          .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));

        /**
         * The class a `this`/`self` written at `line` refers to, **walked out through the scopes that keep it**.
         *
         * A method body is the easy case and was the only one answered: the innermost containing declaration is the
         * method itself and its container is the class. `redis/ioredis@5.4.2` writes the other case four times in one
         * method - `const readyHandler = () => { this.setStatus("ready"); … }` inside `Cluster.connect` - and the
         * innermost containing declaration there is the *arrow*, whose container is `connect`.
         *
         * That shape used to be answered by the file-level member index, which is why nothing noticed; that index is
         * gone for own-scope receivers, because it also answered `this.begin()` with an unrelated class' `begin`. The
         * question it was answering by accident is this one, and the answer is the scope chain: **the nearest
         * enclosing class, reached only across the declarations that preserve the receiver.** An arrow function in a
         * language where `this` is a keyword preserves it; a `function` expression rebinds it, so the walk stops there
         * and answers nothing. In Python `self` is an ordinary closed-over name, so a nested `def` preserves it and the
         * walk continues.
         */
        const enclosingClassOf = (line: number): string | undefined => {
          for (const symbol of callables) {
            if (symbol.startLine > line || symbol.endLine < line) continue;
            const container = containerOf(symbol);
            if (container === undefined) return undefined;
            if (classIndex.classes.has(container)) return container;
            if (!keepsItsThis(parsedFile.language, symbol)) return undefined;
          }
          // **A property initializer is written inside the type even when no method encloses it.** Swift's
          // `internal lazy var expandedKey = self.expandKey(...)` is a declaration at class scope, so `callables`
          // holds nothing at that line and the own-scope arm could not find the type the `self` stands for. The
          // lexically enclosing type declarations answer it for every line of the body.
          if (parsedFile.language === 'swift') {
            return swiftEnclosingTypeNamesAt(parsedFile.filePath, line)[0];
          }
          return undefined;
        };

        /**
         * The node a declaration became, found by identity rather than by name.
         *
         * **The fallback stays**, because a declaration whose node was created by another phase — a tool, a route —
         * has no line to key on, and a name is better than nothing for those.
         */
        const declarationNodeOf = (symbol: SymbolDefinition): number | undefined => {
          const exact = declarationNodes.get(
            `${parsedFile.filePath}::${String(symbol.startLine)}::${symbol.name}::${String(symbol.kind)}`,
          );
          if (exact !== undefined) return exact;
          return ctx.graph?.qnameIndex.get(`project:${ctx.projectId}:${symbol.qualifiedName}`);
        };

        type Reference = (typeof parsedFile.references)[number];

        /**
         * The node of the innermost function a line is written in — the scope a local name belongs to.
         *
         * **`callables` is narrowest first**, so the first containing symbol is the innermost one; taking the first in
         * declaration order instead would answer with the outer function whenever functions nest.
         */
        const enclosingCallableNodeOf = (sourceLine: number): number | undefined => {
          const writer = callables.find(
            (symbol) => symbol.startLine <= sourceLine && symbol.endLine >= sourceLine,
          );
          return writer === undefined ? undefined : declarationNodeOf(writer);
        };

        /**
         * Every local declaration of `name` the function around `sourceLine` holds.
         *
         * **More than one is not a resolution**, it is a set of candidates: `LocalProxy.__init__` declares
         * `_get_current_object` four times, once per branch, and a call to it is evidence for all four and for none of
         * them in particular. The call arm refuses the set and the mention path keeps all of it, which is the same
         * split the ambiguous-name rule makes.
         */
        const localTargetsOf = (name: string, sourceLine: number): Resolved[] => {
          const scope = fileScopes.get(parsedFile.filePath);
          if (scope === undefined) return [];
          // **Outward, one holder at a time.** The innermost function is where a name is looked for first, and a
          // closure is exactly the construct that reads a binding from a function it is written inside.
          let current = enclosingCallableNodeOf(sourceLine);
          while (current !== undefined) {
            const found = scope.local.get(`${String(current)}::${name}`);
            if (found !== undefined && found.length > 0) return found;
            current = scope.owner.get(current);
          }
          return [];
        };

        /**
         * Whether a name written as a receiver is a *value* where the call is written, because a scope binds it.
         *
         * **The one question that keeps a class name from being read as a class.** `Registry.put(…)` reaches the static
         * member of the class `Registry`; `const Registry = { put: … }; Registry.put(…)` inside a function reaches an
         * object. Both are spelled the same, and only the bindings around the call say which one is on the line - which
         * is why this walks outward through every holder rather than asking the file.
         */
        const shadowsLocally = (name: string, sourceLine: number): boolean => {
          const scope = fileScopes.get(parsedFile.filePath);
          if (scope === undefined) return false;
          let current = enclosingCallableNodeOf(sourceLine);
          while (current !== undefined) {
            if (scope.bound.has(`${String(current)}::${name}`)) return true;
            current = scope.owner.get(current);
          }
          return false;
        };

        /**
         * The symbol a bare mention of `name` refers to: the same file, then a file this one imports, then one
         * re-export hop.
         *
         * **Two producers now share it, and they must not drift.** The access arm uses it to turn
         * `callback=_set_app` into evidence; the call arm uses it as the last resort for a call it could not resolve
         * at all (`lambda x: x._get_cache_value(...)`, where `x` has no type). A second implementation of the same
         * three hops is a second answer to the same question, and the one written later is always the one that is
         * wrong.
         */
        const mentionOf = (name: string, sourceLine: number): Resolved[] => {
          // **A Swift type name resolves through the module's nesting and the scope it is written in.** A nested type
          // such as `CS.BigUInt` or `DER.Error` is a path into an outer type; a simple name such as `IDENTIFIERS` or
          // `DecodingError` is looked up in the enclosing type's members first and then at module level. A qualified
          // path the module does not declare names something outside it (`Swift.Error`), and is refused rather than
          // answering a local `Error` of the same last segment.
          if (parsedFile.language === 'swift') {
            const swiftType = swiftTypeOfPath(name, parsedFile.filePath, sourceLine);
            if (swiftType !== undefined) return [swiftType];
            if (name.includes('.')) return [];
            const locals = localTargetsOf(name, sourceLine);
            if (locals.length > 0) return locals;
            const moduleSymbol = swiftModuleSymbolOf(name, parsedFile.filePath);
            if (moduleSymbol !== undefined) return [moduleSymbol];
            // **A name written in one file that no receiver typed still names a declaration in that file.** A
            // closure body's `$0.replaceUnderlying(…)` and a local `stream.write(…)` written before the local's
            // type is stated name members the file declares; the module lookup answers top-level declarations only,
            // so the mention found nothing and both methods read dead on `apple/swift-log@1.6.3`. The same-file
            // index keeps the first of two declarations under one name, so an ambiguous name answers nothing here
            // as it does everywhere else.
            if (ambiguousNames.get(parsedFile.filePath)?.has(name) === true) return [];
            const sameFile = fileSymbolIndex.get(parsedFile.filePath)?.get(name);
            return sameFile === undefined ? [] : [sameFile];
          }
          // **A mention written as `self._get_file_stream` names `_get_file_stream`.** The Python provider files an
          // attribute use with its full dotted text — `stream_factory=self._get_file_stream` arrived here as
          // `self._get_file_stream` — and an index keyed by declaration name can only answer for the last segment.
          // The call arm has always split the same way (`callee.text.split('.').pop()`); this is the access arm
          // catching up, and it was worth two of werkzeug's eight remaining findings.
          const resolved = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
          // **The scope the mention is written in comes first**, and it is the one place where a repeated name is not
          // an ambiguous name: four `def _get_current_object` in one function are four candidates of one local binding,
          // and the mention reaches all of them.
          const local = localTargetsOf(resolved, sourceLine);
          if (local.length > 0) return local;
          if (ambiguousNames.get(parsedFile.filePath)?.has(resolved) === true) return [];
          let target = fileSymbolIndex.get(parsedFile.filePath)?.get(resolved);
          if (target === undefined && fileImports) {
            for (const [importedFile, importedSymbols] of fileImports) {
              const wildcard = parsedFile.language === 'kotlin' && importedSymbols.has('*');
              if (!importedSymbols.has(resolved) && !wildcard) continue;
              // **The whole chain, not one hop**: `from flask import redirect` names a package file that imports the
              // definition rather than making it, and a barrel may sit two or three files deep. The import proxy is
              // the Python spelling of the same fact and stays one hop, for the reason stated on it.
              target =
                exportedFrom(importedFile, resolved, new Set<string>()) ??
                importedOneHopFrom(importedFile, resolved);
              // **A Kotlin wildcard import names the package's top-level declarations only**, so a wildcard match
              // refuses a member that happens to share the name - `.*` imports no class's methods.
              if (wildcard && target !== undefined) {
                const node = ctx.graph?.nodes.get(target.nodeId);
                if (node !== undefined && node.properties['enclosingClass'] !== undefined) {
                  target = undefined;
                }
              }
              if (target !== undefined) break;
            }
          }
          // **And the package the mention is written in.** `StringConverter.INSTANCE` in `ConverterManager` names a
          // class of the same Java package, which is never imported, so the two lookups above returned nothing and
          // the static access produced no edge at all: on `JodaOrg/joda-time@v2.13.0` ten package-private converter
          // classes and `ISOYearOfEraDateTimeField` were reported dead although the public converter manager uses
          // every one of them. A class name is the one thing a package lookup can answer, and it answers it where
          // the call arm's `packageScope` already does.
          if (target === undefined && PACKAGE_SCOPED.has(parsedFile.language)) {
            target = classInPackageOf(classIndex, parsedFile.filePath, resolved)?.declared;
            // **Kotlin's package also holds top-level functions and objects**, which are not classes and were
            // therefore outside the lookup above: an internal marker object or companion reference is a plain name
            // access, and a top-level helper passed as a function reference names a function.
            if (target === undefined && parsedFile.language === 'kotlin') {
              target = kotlinTopLevelSymbolOf(resolved, parsedFile.filePath);
            }
          }
          return target === undefined ? [] : [target];
        };

        /**
         * The node a reference is written in: its innermost callable, else its class, else its file.
         *
         * **A module-level mention belongs to the file, because the file is what runs.** `_app_option =
         * click.Option(..., callback=_set_app)` at flask's module scope is a statement executed on import, and it is
         * the only place `_set_app` is ever named — attributing it to "no owner" loses the edge and the function it
         * keeps alive. **A mention inside a class body belongs to the class**, because a class body is executed when
         * the class is created: `_get_cache_value = property(...)` at class scope names a function that runs on
         * attribute access, and attributing it to the file loses the second half of werkzeug's descriptor definitions.
         */
        const mentionSourceOf = (ref: Reference): number | undefined => {
          // **The phase refused to run without a graph at entry**, so inside this closure the graph is a fact.
          const graph = ctx.graph!;
          const owner = callables.find(
            (symbol) => symbol.startLine <= ref.sourceLine && symbol.endLine >= ref.sourceLine,
          );
          if (owner !== undefined) {
            return declarationNodeOf(owner);
          }
          // **The innermost enclosing type, not the first one the file lists.** A call written in a nested
          // enum's computed property belongs to that enum: `ASN1.Node`'s `description` calls `ASN1.printNode`,
          // and attributing the call to the outer `ASN1` put the edge on a node nothing reaches while the
          // nested type that ran it stayed dead. The type that starts latest among those containing the line is
          // the closest owner.
          let enclosingClass: (typeof parsedFile.symbols)[number] | undefined;
          for (const symbol of parsedFile.symbols) {
            if (
              symbol.kind !== 'Class' &&
              symbol.kind !== 'Struct' &&
              symbol.kind !== 'Interface' &&
              symbol.kind !== 'Enum' &&
              symbol.kind !== 'Trait'
            ) {
              continue;
            }
            if (symbol.startLine > ref.sourceLine || symbol.endLine < ref.sourceLine) continue;
            if (enclosingClass === undefined || symbol.startLine >= enclosingClass.startLine) {
              enclosingClass = symbol;
            }
          }
          return enclosingClass === undefined
            ? graph.fileIndex.get(parsedFile.filePath)
            : graph.qnameIndex.get(`project:${ctx.projectId}:${enclosingClass.qualifiedName}`);
        };

        // Process references — try to resolve CALLS edges
        /**
         * The declarations enclosing a call at `line`, **innermost first, as the owner keys a type lookup uses.**
         *
         * `callables` is sorted narrowest first, so the order this produces is the order a scope is read in: a local
         * of the method before a field of its class, and a lambda's binding before either if one ever files it.
         */
        const ownersOf = (line: number): string[] => {
          const owners = callables
            .filter((symbol) => symbol.startLine <= line && symbol.endLine >= line)
            .map(
              (symbol) =>
                `${ownerKeyOf(containerOf(symbol), symbol.name)}\u0000${String(symbol.startLine)}`,
            );
          // **A Swift property accessor or initializer is code the type runs with no callable around it.** A setter's
          // body (`public var handler: any LogHandler { set { self._storage.copy() } }`) has no enclosing function,
          // so the owner chain was empty and `self` resolved to nothing. The enclosing type is the scope that keeps
          // `self` there, innermost first.
          if (owners.length === 0 && parsedFile.language === 'swift') {
            return swiftEnclosingTypeNamesAt(parsedFile.filePath, line);
          }
          return owners;
        };

        /**
         * The types a call's arguments hold, or `undefined` when it passes no name or a name whose type nobody states.
         *
         * **The call states which names it passes and the declarations state what they hold.** `accept(dir, attributes)`
         * is a call whose two arguments are both written parameters of the method around it, so both types are facts
         * already in the graph - and the pair of them is what separates `accept(File, String)` from
         * `accept(Path, BasicFileAttributes)`. A position that is not a name, or a name with no annotation, is
         * `undefined` and is compared by nothing, which is the same "unknown is not a refusal" the count follows.
         */
        const argumentTypesOf = (ref: Reference): (string | undefined)[] | undefined => {
          if (ref.argumentNames === undefined) return undefined;
          const lookup = {
            index: classIndex,
            origin,
            owners: ownersOf(ref.sourceLine),
          };
          return ref.argumentNames.map((name) =>
            name.length === 0 ? undefined : declaredTypeNameOf(lookup, name),
          );
        };

        for (const ref of parsedFile.references) {
          if (ref.referenceKind === 'call') {
            const argumentTypes = argumentTypesOf(ref);
            let target: { nodeId: number; label: NodeLabel } | undefined;
            let extraCallTargets: { nodeId: number; label: NodeLabel }[] = [];
            let arm:
              | 'import'
              | 'sameFile'
              | 'static'
              | 'inherited'
              | 'enclosing'
              | 'super'
              | 'receiverType'
              | 'extension'
              | 'namespace'
              | 'package'
              | 'globalUnique'
              | 'construction' = 'import';

            // **A bare `super(...)` is a call to the base class constructor, not to a name.**
            //
            // TypeScript captures a constructor delegation as a bare call whose target name is the keyword `super`;
            // no declaration is named `super`, so every arm below answers nothing and the call is lost. The checker
            // resolves it to the constructor of the nearest ancestor that *declares* one, and the graph names a
            // construction after its class - so the edge reaches that base's class node, arm `super`.
            //
            // **The constructor-chain walk is what makes this precise.** `SentinelConnector` and `StandaloneConnector`
            // on `redis/ioredis@5.4.2` extend `AbstractConnector`, which declares a constructor, and both
            // `super(options.disconnectTimeout)` sites are scored. `Pipeline`, `Redis` and `Cluster` extend
            // `Commander`, which declares none, and four others extend external bases - seven `silent` sites that an
            // unconditional direct-base rule would have made seven wrong edges. Resolving only to a base that actually
            // declares a constructor is the same answer the checker gives, and it cannot manufacture a finding.
            if (!target && ref.targetName === 'super' && ref.receiver === undefined) {
              const ownerClass = enclosingClassOf(ref.sourceLine);
              if (ownerClass !== undefined) {
                const base = baseConstructorClassOf(classIndex, ownerClass, origin);
                if (base !== undefined) {
                  target = base.declared;
                  arm = 'super';
                }
              }
            }

            // **First, try cross-file resolution via imports - and only for a call that writes no receiver.**
            //
            // `x.Command(…)` names a member of `x`; that `Command` is also imported somewhere in the file says nothing
            // about this call. `redis/ioredis@5.4.2` writes `new this.Command(…)` in `Script.execute`, where
            // `this.Command` is an instance property holding a subclass - and the import of the *base* class answered
            // it, pointing the edge at a declaration the call never reaches.
            // **Kotlin imports an extension function as a top-level name and calls it on a receiver.** `import
            // org.jetbrains.exposed.exceptions.throwUnsupportedException` binds a function whose first parameter is
            // the receiver, so `transaction.throwUnsupportedException(…)` is a call to the imported declaration and
            // not a method of `transaction`'s class - and the guard below refused it for having a receiver, leaving
            // the internal helper dead in `JetBrains/Exposed@0.50.1`. A Kotlin import with a receiver is accepted
            // only for a top-level function, and a wildcard only for a top-level declaration.
            const kotlinImports = parsedFile.language === 'kotlin';
            if (fileImports && (ref.receiver === undefined || kotlinImports)) {
              for (const [resolvedFile, importedSymbols] of fileImports) {
                const matched = importedSymbols.has(ref.targetName) || importedSymbols.has('*');
                if (!matched) continue;
                // **The whole chain, because a package file is where a public name is declared and a barrel may be
                // several files long.** `from flask import redirect` names `flask/__init__.py`, which does not
                // define `redirect` - it imports it from `flask/helpers.py`; `z.parse(…)` in `colinhacks/zod`
                // names `src/index.ts`, which re-exports `src/external.ts`, which re-exports `src/types.ts` where
                // `parse` is written. Stopping at one hop lost every public name of every library that publishes a
                // front door: measured on `pallets/flask`, `url_for` and `redirect` at ten call sites, and on
                // `colinhacks/zod` twelve pairs behind `index.ts`.
                let candidate =
                  exportedFrom(resolvedFile, ref.targetName, new Set<string>()) ??
                  importedOneHopFrom(resolvedFile, ref.targetName);
                if (candidate !== undefined && kotlinImports) {
                  const node = ctx.graph?.nodes.get(candidate.nodeId);
                  if (ref.receiver !== undefined) {
                    if (
                      node === undefined ||
                      node.label !== 'Function' ||
                      node.properties['enclosingClass'] !== undefined
                    ) {
                      candidate = undefined;
                    }
                  } else if (
                    importedSymbols.has('*') &&
                    !importedSymbols.has(ref.targetName) &&
                    node !== undefined &&
                    node.properties['enclosingClass'] !== undefined
                  ) {
                    candidate = undefined;
                  }
                }
                if (candidate !== undefined) {
                  target = candidate;
                  arm = 'import';
                  break;
                }
              }
            }

            // **Then a name that is bound to a module, because `alias.member()` is how both languages spell "the member
            // lives in that module".** The import arm above asks whether the *called* name was imported; `from . import
            // cli` imports `cli`, and the call `cli.load_dotenv()` names a member of the file the import bound `cli` to.
            // Measured on `pallets/flask` 3.0.3, that shape is `cli.AppGroup()`, `cli.load_dotenv()` and
            // `cli.show_server_banner(...)` in the framework's own entry points.
            //
            // **Two shapes, and both are read from the import rather than assumed.** `import cli` and `from x import
            // cli` where `cli` is a module bind the name to a file whose module name *is* `cli`; `from . import cli`
            // inside a package binds it to a **submodule of the package the import resolved to**, so the file is
            // `<package>/cli.py`. A binding named `cli` that points at a file which is not a module called `cli` and is
            // not a package is a variable, an instance or a class - and calling a member of that is the receiver's-type
            // arm's question, not this one.
            //
            // **And the alias has to still be the module where the call is written.** `tests/test_cli.py` imports
            // `cli` and then opens two tests with `def cli(): …` and `@cli.command()`: the decorator names a local
            // function, and answering it with `flask/cli.py`'s `command` is an edge from a call to a declaration that
            // call cannot reach. Measured: 4 of the 9 edges this arm claimed on `pallets/flask` were exactly that,
            // and the guard is the same question the static arm asks - is this name bound between here and the
            // module - asked of a name bound to a *function*, which is why `shadowsLocally` alone did not catch it.
            const namespace =
              ref.receiver === undefined ? undefined : identifierRootOf(ref.receiver);
            if (
              !target &&
              namespace !== undefined &&
              fileImports &&
              // **And the name has to be a module, not a class.** An import binds a name and the name may be a type:
              // `Streams.of(values).filter(…)` is a call on what `of` returned, and `Streams` in `apache/commons-lang`
              // is a class the file imports - so answering `filter` out of that class's file claimed `Streams.forEach`,
              // `Streams.map` and seven more, **none of which is what runs**. A namespace alias stands for a module and
              // names no class, which is the other half of the same test.
              classNamed(classIndex, namespace, origin) === undefined &&
              // **The alias has to still be the module where the call is written.** `tests/test_cli.py` imports
              // `cli` and then opens two tests with `def cli(): …` and `@cli.command()`; the decorator names that
              // local function, and answering it with `flask/cli.py`'s `command` is an edge from a call to a
              // declaration the call cannot reach. Measured, 4 of the 9 edges this arm claimed on `pallets/flask`
              // were exactly that - so the guard is asked here too, and asked of a *function* binding, which is why
              // `shadowsLocally` alone did not catch them: a `def` is a callable, not a value.
              localTargetsOf(namespace, ref.sourceLine).length === 0 &&
              !shadowsLocally(namespace, ref.sourceLine)
            ) {
              // **The alias answers first, because the import is what says which module it names.** `import * as z
              // from "../index"` binds `z` to a file, and `z.parse(…)` asks that file - or the chain of barrels it
              // re-exports from - for `parse`. The module-name reading below is the other spelling of the same
              // question and cannot answer for an alias that is not named after its module, which in TypeScript is
              // every alias there is.
              const bound = namespaceModules.get(parsedFile.filePath)?.get(namespace);
              if (bound !== undefined) {
                target = exportedFrom(bound, ref.targetName, new Set<string>());
              }
              for (const [resolvedFile, importedSymbols] of fileImports) {
                if (target !== undefined) break;
                if (!importedSymbols.has(namespace)) continue;
                const moduleFile = moduleFileOf(resolvedFile, namespace);
                if (moduleFile === undefined) continue;
                target = exportedFrom(moduleFile, ref.targetName, new Set<string>());
              }
              // **A member of a module is not an imported name, and the arm that made this edge says so.** The label
              // was `import` only because that is the default the variable starts at - which meant the gate's
              // `import` precision was an average of two rules, and the rule added here had nowhere to be measured.
              if (target !== undefined) arm = 'namespace';
            }

            // **Then the file itself, which is where a lexical scope starts.** The pass used to skip every same-file
            // call on the grounds that it was "handled elsewhere", and nothing else produced a `CALLS` edge - so
            // `self.validate()` inside a class produced no edge to the `validate` declared forty lines above it, and
            // **16 % of a real repository's functions had any caller at all** (measured on `pallets/flask` 3.0.3:
            // 182 of 1 109). A call resolves to a declaration in its own file when that name is declared **once**
            // there; a name declared twice is ambiguous and stays unresolved, because a wrong edge is worse than a
            // missing one and the reachability pass downstream would inherit it.
            //
            // **And only when the receiver, if there is one, is the object itself.** Measured without this rule, 18 %
            // of the same-file edges on flask pointed at a name as common as `get`, `load` or `close` - because
            // `request.args.get(key)` and `self.get(key)` were indistinguishable. A bare call, or a call on
            // `self`/`this`/`cls`/`super`, is the case where the enclosing scope is the answer.
            //
            // **Two relaxations were tried and both were refused by measurement, not by taste.** Allowing any receiver
            // at all added 55 same-file edges on flask of which **0** were right (precision 94.7 % -> 81.1 %, recall
            // unmoved); allowing a receiver *rooted* in the enclosing object - `this.index.buildIndex()` - added 12 on
            // werkzeug of which **0** were right (95.8 % -> 94.7 %). The calls those relaxations were meant to recover
            // are the `this.field.method()` shape, and recovering them needs the field's **type** - which is the arm
            // below, and not a change to this condition.
            //
            // **A `super` receiver is not own-scope for this arm**, even though the keyword names the enclosing object:
            // the declaration a `super` call reaches is the base's, and the arm below is the one that walks there. Left
            // here it would answer with the override the keyword exists to skip.
            let receiverClass: string | undefined;
            if (
              !target &&
              isOwnScopeCall(ref.receiver, parsedFile.language) &&
              !isSuperCall(ref.receiver)
            ) {
              const scope = fileScopes.get(parsedFile.filePath);
              // A receiver of `self`/`cls`/`this` reaches a member; a bare call reaches the module scope, and a member
              // only where the language gives it implicit `this`.
              //
              // **A name the enclosing function declares is reached before either**, because a local binding shadows
              // everything outside it. `def view(): def decorator(): …; return decorator(…)` is the shape every Python
              // decorator in the fixture set is written in, and without this the call resolved to nothing at all — so
              // the only caller an inner function has was invisible and the function read as dead.
              const local =
                ref.receiver === undefined ? localTargetsOf(ref.targetName, ref.sourceLine) : [];
              // **The file's member index is not consulted for a receiver that names the object itself.**
              //
              // It maps a name to every member declaration in the file, whoever declares it, so `this.begin()` inside
              // `Outsider` answers `Unrelated.begin` - the same file, the same name, no relation. That is the
              // coincidence the deleted global-name arm was made of, one file smaller. The question `this.m()` asks is
              // "does the class this call sits in, or a base it declares, declare `m`", and the arm below asks exactly
              // that of exactly the class chain. What is left here is the module scope a bare call reaches, which is a
              // different question and belongs to this arm.
              const member =
                ref.receiver === undefined && !bindsBareName(ref.targetName)
                  ? resolvable(scope?.member.get(ref.targetName))
                  : undefined;
              const module = resolvable(scope?.module.get(ref.targetName));
              target =
                // A local name with more than one declaration is a set of candidates rather than an answer; the
                // mention path below keeps all of them as `ACCESSES` edges, which is the honest form of the fact.
                local.length > 1
                  ? undefined
                  : local.length === 1
                    ? local[0]!
                    : ref.receiver === undefined && !hasImplicitThis(parsedFile.language)
                      ? module
                      : (member ?? module);
              // **A name the file declares is not a signature, and the file's declarations decide whether it fits.**
              // `format(x)` in `CompositeFormat` names the base class's one-parameter method while the file declares
              // two three-parameter ones; `parseObject(input)` names a one-parameter `java.text.Format` method while the
              // file declares a two-parameter one. Both were claimed, and both run elsewhere.
              if (
                target !== undefined &&
                !admitsArguments(
                  arityByFile.get(parsedFile.filePath)?.get(ref.targetName),
                  ref.argumentCount,
                )
              ) {
                target = undefined;
              }
              if (target) arm = 'sameFile';
            }

            // **A Kotlin extension call resolves to the top-level function of that name in the same file.**
            //
            // `Path.kt` writes `private fun String.toSlash()` and `private fun Byte.toSlash()`, and calls them on a
            // `String` constant, a local `Byte` from `readByte()` and a call result (`get(limit).toSlash()`). The
            // same-file arm above accepts only bare calls and own-scope receivers, and the receiver-type arm needs a
            // type nothing wrote down, so every call answered nothing and both declarations read dead. An extension
            // function is called with receiver syntax but declared at module scope, so the receiver is the syntax and
            // the name in the same file is the binding; overloads are joined by the existing Kotlin overload pass.
            if (
              !target &&
              parsedFile.language === 'kotlin' &&
              ref.receiver !== undefined &&
              admitsArguments(
                arityByFile.get(parsedFile.filePath)?.get(ref.targetName),
                ref.argumentCount,
              )
            ) {
              const extension = kotlinExtensions.get(parsedFile.filePath)?.get(ref.targetName)?.[0];
              if (extension !== undefined) {
                target = extension;
                arm = 'sameFile';
              }
            }

            // **Then a receiver that names a class, which is a static call.**
            //
            // `ParseStatus.mergeObjectSync(…)` is how `colinhacks/zod` moves a parsed pair from the async half to the
            // sync one, and the name `mergeObjectSync` is declared once in that file — the call was still unresolved,
            // because the arm above accepts a receiver only when it *is* the enclosing object and a class name is not
            // `this`. Two names sit next to each other in `lib/Command.ts` of `redis/ioredis` that make the same point:
            // `utils.convertMapToArray(…)` is a namespace, `Command.setArgumentTransformer(…)` is an object.
            //
            // **The receiver has to *be* a class, and that is the whole evidence.** A rule keyed on the member name
            // would answer `alias.put(…)` with `Registry.put` — the same name on a receiver that is a value — so the
            // binding is read first: any scope between the call and the module that binds the receiver's name makes
            // the receiver a value, and this arm answers nothing.
            if (
              !target &&
              ref.receiver !== undefined &&
              !isOwnScopeCall(ref.receiver, parsedFile.language) &&
              !shadowsLocally(ref.receiver, ref.sourceLine)
            ) {
              // **A Swift type named through its namespace is the type at the end of the path.**
              // `CS.BigUInt.charsPerWord(forRadix:)` writes the namespace `CS` and the type `BigUInt`; a lookup
              // keyed by the whole path found no class and no member, and the fileprivate static helper read dead
              // while three call sites name it. A qualifier in front of a type is a namespace, not a package.
              const staticReceiver =
                parsedFile.language === 'swift'
                  ? ref.receiver.slice(ref.receiver.lastIndexOf('.') + 1)
                  : ref.receiver;
              const member =
                classMemberOf(
                  classIndex,
                  staticReceiver,
                  ref.targetName,
                  origin,
                  ref.argumentCount,
                ) ??
                // **A class name inherits what its base declares, and this arm stopped at the class itself.** Java
                // inherits a static member like any other, and a class-name receiver is the one shape where the name
                // is unambiguous - so "does the class declare it" and "does a base" are one question asked once.
                // Found by measuring member references: `MultiBackgroundInitializer::getTaskCount` runs
                // `BackgroundInitializer.getTaskCount`, and the static arm answered nothing for it.
                baseMemberOf(
                  classIndex,
                  staticReceiver,
                  ref.targetName,
                  origin,
                  ref.argumentCount,
                  argumentTypes,
                );
              if (member !== undefined) {
                target = member;
                arm = 'static';
                receiverClass = staticReceiver;
              }
            }

            // **Then the class the call is written inside, and the bases it declares.**
            //
            // A member a class does not declare may still be a member of the class, because a base declares it:
            // `Flask.__init__` calls `self.add_url_rule(...)` and `add_url_rule` is declared on `App` in
            // `flask/sansio/app.py`. The same-file arm cannot see it - the declaration is in another file - and the
            // global-name arm was the crude version of this rule, resolving a name declared once anywhere in the graph
            // for any receiver that happened to be own-scope. This arm asks the only question that has an answer: does
            // the class this call sits in, or a base it declares, declare this member?
            //
            // **Two shapes, and the difference is the keyword.** `self.m()` starts at the class and walks up, so an
            // override is what runs and the nearest declaration wins. `super().m()` / `super.m()` starts at the base,
            // because that is what the keyword means - starting at the class would point the edge at the override the
            // call exists to skip.
            //
            // **A bare call is own-scope only where the language gives a method implicit `this`**, which is the same
            // condition the same-file arm applies: `m()` inside a Java or Kotlin method is `this.m()`, and inside a
            // Python method it is the module's `m`.
            let inheritedFrom: string | undefined;
            /** The class that lexically contains the one the call is written in, when that is where it resolved. */
            let enclosingClass: string | undefined;
            if (!target) {
              const sup = ref.receiver !== undefined && isSuperReceiver(ref.receiver);
              // **A bare call is own-scope only where the language gives a method implicit `this`, and only where
              // nothing the file imports binds the name.** `exists(command.name)` in `redis/ioredis`'s
              // `Redis.sendCommand` is a package's function; the file imports it, and the class-chain arm was answering
              // it with `RedisCommander.exists` - a member of an interface, from a call that runs something else. An
              // import is a binding, and a binding shadows the class's member exactly as a local does.
              const ownScope =
                ref.receiver === undefined
                  ? hasImplicitThis(parsedFile.language) && !bindsBareName(ref.targetName)
                  : isOwnScopeCall(ref.receiver, parsedFile.language);
              if (sup || ownScope) {
                const ownerClass = enclosingClassOf(ref.sourceLine);
                if (ownerClass !== undefined) {
                  // **`self.m()` searches the whole class chain, not only the class it is written in.** A mixin's
                  // method called from a subclass — `self._get_cache_value(...)` inside werkzeug's
                  // `ResponseCacheControl(_CacheControl)` — is a call to a declaration the enclosing class does not
                  // make, and the own-scope arm stopped at `classMemberOf` and returned nothing. That is the same
                  // statement `super()` makes, one link further up, so it is the same walk: the base chain is the
                  // receiver's scope whenever the receiver *is* the enclosing object.
                  const member = sup
                    ? baseMemberOf(
                        classIndex,
                        ownerClass,
                        ref.targetName,
                        origin,
                        ref.argumentCount,
                        argumentTypes,
                      )
                    : (classMemberOf(
                        classIndex,
                        ownerClass,
                        ref.targetName,
                        origin,
                        ref.argumentCount,
                        argumentTypes,
                      ) ??
                      baseMemberOf(
                        classIndex,
                        ownerClass,
                        ref.targetName,
                        origin,
                        ref.argumentCount,
                        argumentTypes,
                      ));
                  if (member !== undefined) {
                    target = member;
                    arm = sup ? 'super' : 'inherited';
                    inheritedFrom = ownerClass;
                  } else if (sup) {
                    // **An override whose base is declared outside the checkout.**
                    //
                    // `super().m()` written inside `m` is the source's own proof that this class's `m` overrides a
                    // base's. When the base is in the graph the edge above reaches it and the inheritance chain
                    // joins the override to its slot; when it is not - flask's `Request` extends werkzeug's
                    // `Request`, an imported package this checkout does not contain - the call resolves to nothing
                    // and the dead-code pass reported `_load_form_data` dead although werkzeug calls
                    // `self._load_form_data()` on every form access. The class's own method records the fact so the
                    // reachability pass keeps it alive through the class rather than by guessing from a name.
                    const override = callables.find(
                      (symbol) =>
                        symbol.startLine <= ref.sourceLine && symbol.endLine >= ref.sourceLine,
                    );
                    const bases = classIndex.files.get(parsedFile.filePath)?.bases.get(ownerClass);
                    const external = (bases ?? []).some(
                      (base) => classNamed(classIndex, base, origin) === undefined,
                    );
                    if (override !== undefined && override.name === ref.targetName && external) {
                      const overrideId = declarationNodeOf(override);
                      const overrideNode =
                        overrideId === undefined ? undefined : ctx.graph?.nodes.get(overrideId);
                      if (overrideNode !== undefined) {
                        overrideNode.properties['externalBaseOverride'] = 'true';
                      }
                    }
                  } else {
                    // **And a name the class does not declare may be a member of a class that *contains* it.** Java
                    // resolves a simple name in the nearest enclosing type before it looks further out, so
                    // `Builder.setDirectory`'s `toPath(directory, null)` names `DeferredFileOutputStream`'s private
                    // static method and `StrategyParser.letterPattern`'s `getStrategy(c, width, calendar)` names
                    // `FastDateParser`'s. Neither is a base of the class the call sits in, so the base walk above has
                    // no way to reach them and the call answered nothing: four pairs `javac` expects on
                    // `apache/commons-io` and `apache/commons-lang`, all of them this one shape.
                    //
                    // **Asked one outward step at a time, and never for `super`.** `super` is the base of the object
                    // the keyword names, and an enclosing class is not that object.
                    for (const enclosing of outerClassesOf(classIndex, ownerClass, origin)) {
                      const found =
                        classMemberOf(
                          classIndex,
                          enclosing,
                          ref.targetName,
                          origin,
                          ref.argumentCount,
                          argumentTypes,
                        ) ??
                        baseMemberOf(
                          classIndex,
                          enclosing,
                          ref.targetName,
                          origin,
                          ref.argumentCount,
                          argumentTypes,
                        );
                      if (found === undefined) continue;
                      target = found;
                      arm = 'enclosing';
                      enclosingClass = enclosing;
                      break;
                    }
                  }
                }
              }
            }

            // **Then the receiver's type, which is the only rule that can say what `this.index.buildIndex()` calls.**
            //
            // **The two arms around this one are name-based** - the same-file arm asks the file, the global-name arm
            // asks the whole graph - and both are asking the wrong question about a call written on a field. `this.index.buildIndex()` names `buildIndex`, which the
            // file may declare once - on the class `index` happens to be an instance of - and without reading the
            // annotation there is nothing to prefer it over `request.args.get(key)`'s `get`. That is what the thirty
            // minutes spent widening the same-file rule in iteration 42 was actually measuring: **55 added edges on
            // flask, 0 correct; 12 on werkzeug, 0 correct**, because the discriminator was never the receiver's
            // spelling. It is the receiver's type, and the type is written on the field the receiver names.
            //
            // **Placed before the global-name arm, because it is stronger evidence than that one and weaker than the
            // two above it**: an import says where a name comes from, a file scope says it is the only declaration
            // there, and a receiver's class says which class's member this is. When this arm answers, the arm recorded
            // on the edge is this one, so the precision of the rule is measured rather than averaged away.
            if (!target && ref.receiver !== undefined) {
              // **The facts are optional and the rule is what handles that**, rather than a guard here: a file the
              // parse phase reported but that contributed no declarations has no type facts, and a rule that is only
              // ever handed a value is a rule whose "no facts" path nobody ever exercises.
              //
              // **The owners are a chain, and the chain is passed rather than a name.** A local is visible to the
              // functions it is nested in - `const _this = this` in `connect`, used inside a callback in `connect` -
              // so the question "what is this name here" is asked of every enclosing function, innermost first.
              //
              // **And each entry names a declaration rather than a spelling.** A class that overloads a method declares
              // it several times, and the parameters of one are not the parameters of another: `Failable.accept` takes
              // a `consumer` of ten different types across eleven declarations. The line is what a call site inside one
              // of them can state, and the walk reads it before it falls back to the name.
              const owners = ownersOf(ref.sourceLine);
              const receiverType = receiverTypeOf(
                { index: classIndex, origin, owners },
                ref.receiver,
              );
              if (receiverType !== undefined) {
                // **A type name is read where it was written.** When the walk crossed into another file, the name it
                // ended on belongs to that file's scope - `builder()` declares `Builder`, and the nested `Builder` of
                // the class that declares `builder` is the answer, not the one the whole checkout is ambiguous about.
                const memberScope =
                  receiverType.declaredIn === undefined || receiverType.declaredIn === origin.file
                    ? origin
                    : { ...origin, file: receiverType.declaredIn };
                const member = classMemberOf(
                  classIndex,
                  receiverType.className,
                  ref.targetName,
                  memberScope,
                  ref.argumentCount,
                  argumentTypes,
                );
                if (member !== undefined) {
                  target = member;
                  arm = 'receiverType';
                  receiverClass = receiverType.className;
                }
              }
            }

            // **A Swift call on a receiver of unknown type names a module extension of an external type.**
            //
            // `accumulated.batched(by:)` runs on a field whose initializer is a call, `chunk.toUInt64Array()` on
            // the element of a `batched` result and `value.bytes()` on any `FixedWidthInteger`: the declarations
            // are `extension Collection` and `extension FixedWidthInteger`, the receiver's type is never written
            // down, so the receiver-type arm had nothing to read and every helper only called this way read dead
            // on `krzyzanowskim/CryptoSwift@1.8.4`. A unique name among the module's extensions of external types
            // is the declaration such a call can reach.
            if (!target && parsedFile.language === 'swift' && ref.receiver !== undefined) {
              const extension = swiftExtensionMethodOf(ref.targetName, parsedFile.filePath);
              if (extension !== undefined) {
                target = extension;
                arm = 'extension';
              }
            }

            // **Then the package the call is written in, which is the language's own last step.**
            //
            // A Java simple type name is resolved in the enclosing type, then a single-type import, then the package
            // the file belongs to - and a package is a directory. The arms above cover the first two and the last
            // one only through a whole-graph fallback that *refuses* a name two files declare, which in a real
            // checkout is exactly the case: `apache/commons-lang` declares `lang3.Functions` and
            // `lang3.function.Functions`, and `Streams.java`'s five `Functions.asPredicate(…)` calls resolved to
            // nothing. A construction is the same question with the name in the head position: `new
            // SerializationException(…)` from `SerializationUtils` is a class three files away in its own package,
            // and 54 such sites on that corpus were unanswered.
            //
            // **Asked only of a call that writes no receiver**, because that is the shape a construction has and the
            // shape a class name cannot have: `Foo.bar()` is the static arm's question, and `foo()` is own scope.
            if (!target && ref.receiver === undefined && PACKAGE_SCOPED.has(parsedFile.language)) {
              const declared = classInPackageOf(classIndex, parsedFile.filePath, ref.targetName);
              if (declared !== undefined) {
                target = declared.declared;
                arm = 'package';
              } else if (parsedFile.language === 'kotlin') {
                // **A bare call in Kotlin's package scope names top-level functions as well as classes.** The class
                // lookup above answers `SerializationException(…)`; `appendIfNotNull(...)` in a sibling file names a
                // function and was answered by nothing.
                const topLevel = kotlinTopLevelSymbolOf(ref.targetName, parsedFile.filePath);
                if (topLevel !== undefined && topLevel.label === 'Function') {
                  target = topLevel;
                  arm = 'package';
                }
              }
            }

            // **A Swift construction names a type, and the type's initializers are the bodies that run.**
            //
            // `CS.BigUInt(text, radix:)`, `UInt32(bytes:)`, `UInt16(bytes:fromIndex:)` and `Self((high, low))` are
            // calls written on a type rather than on a function; the initializers are declarations of their own. The
            // module arm below answers a type node and the same-file arm asks for a member name, so nothing reached
            // an initializer that is not public and not named at a call site: `UInt16`/`UInt32`/`UInt64`'s byte
            // initializers and `Division.swift`'s `private init` called as `Self(…)` were reported dead on
            // `krzyzanowskim/CryptoSwift@1.8.4`. `Self` is the enclosing type, and every initializer in the module is
            // joined as one construction target, the same way the module's overloads are joined.
            // **A bare construction in the same file resolves to its type first.** `UInt16(bytes:)` inside
            // `UInt16+Extension.swift` is answered by the same-file arm with the type node (or its extension), so the
            // construction arm below would never run for it; the same-file answer is the type, not the initializer.
            // Treating a type answer as the starting point of the construction keeps those calls running the `init`
            // declarations without losing the type node when no initializer is written.
            const swiftTypeAnswer =
              target !== undefined &&
              (() => {
                const node = ctx.graph.nodes.get(target.nodeId);
                return (
                  node?.label === 'Class' ||
                  node?.label === 'Struct' ||
                  node?.label === 'Enum' ||
                  node?.label === 'Interface'
                );
              })();
            if (
              (!target || swiftTypeAnswer) &&
              parsedFile.language === 'swift' &&
              (ref.targetName === 'Self' || /^[A-Z]/.test(ref.targetName))
            ) {
              let typeName: string | undefined;
              if (ref.targetName === 'Self') {
                typeName = swiftEnclosingTypeNamesAt(parsedFile.filePath, ref.sourceLine)[0];
              }
              if (typeName === undefined) {
                const fullPath =
                  ref.receiver === undefined ? ref.targetName : `${ref.receiver}.${ref.targetName}`;
                const declaredType = swiftTypeOfPath(fullPath, parsedFile.filePath, ref.sourceLine);
                if (declaredType !== undefined) {
                  typeName = ctx.graph.nodes.get(declaredType.nodeId)?.name;
                }
              }
              if (typeName === undefined) typeName = ref.targetName;
              const constructors = swiftConstructorsOf(typeName, parsedFile.filePath).filter(
                (constructor) => {
                  // **The call's labels must fit the initializer's signature.** Swift selects by label as well as
                  // arity: `UInt16(truncatingIfNeeded:)` and `UInt16(bytes:)` both pass one argument, and a rule
                  // that joined every `init` of the type kept an unused `init(bytes:)` alive from a standard-library
                  // call. A trailing defaulted parameter may be omitted; any other parameter may not.
                  if (ref.argumentLabels === undefined) return true;
                  const raw = ctx.graph!.nodes.get(constructor.nodeId)?.properties?.[
                    'parameterLabels'
                  ];
                  if (typeof raw !== 'string') return true;
                  let labels: unknown;
                  try {
                    labels = JSON.parse(raw);
                  } catch {
                    return true;
                  }
                  if (!Array.isArray(labels)) return true;
                  const declaredLabels = labels as unknown[];
                  for (let index = 0; index < ref.argumentLabels.length; index++) {
                    const declared = declaredLabels[index];
                    if (typeof declared !== 'string') return false;
                    const optional = declared.endsWith('?');
                    const label = optional ? declared.slice(0, -1) : declared;
                    if (label !== ref.argumentLabels[index]) return false;
                  }
                  for (
                    let index = ref.argumentLabels.length;
                    index < declaredLabels.length;
                    index++
                  ) {
                    const declared = declaredLabels[index];
                    if (typeof declared !== 'string' || !declared.endsWith('?')) return false;
                  }
                  return true;
                },
              );
              if (constructors.length > 0) {
                target = constructors[0];
                extraCallTargets = constructors.slice(1);
                arm = 'construction';
              }
            }

            // **A Swift call names a declaration of the same target with no import.** The type map answers a
            // type position; a bare call `ReadWriteLock()` or `StdioOutputStream(file:flushMode:)` names a type
            // declared in a sibling folder of the module, and the same-file arm cannot see across files. A name
            // several top-level functions hold is an overload set rather than an unanswered name: the call names
            // one of them and the edges state all of them.
            if (!target && parsedFile.language === 'swift' && ref.receiver === undefined) {
              target = swiftModuleSymbolOf(ref.targetName, parsedFile.filePath);
              if (target === undefined) {
                target = swiftModuleFunctionsOf(ref.targetName, parsedFile.filePath)[0];
              }
              if (target !== undefined) arm = 'package';
            }

            // **The global-name arm is gone, and its measurement is why.** It resolved an own-scope call to a name
            // declared once in the whole graph, in another file, and it existed because nothing else could reach a
            // method inherited from a base class - which is what the `inherited` arm above now does with evidence
            // rather than by coincidence. What was left for it was a name declared once anywhere that no class chain
            // reaches: measured across four corpora it claimed 4 edges on the two Python checkouts of which **1** was
            // right, and 16 on the two TypeScript checkouts of which **0** were. An arm whose claims are wrong is a
            // precision sink, and removing it is the cheapest precision ever bought.
            // **A Kotlin call on a receiver whose type is inferred still names a declaration its file imported.**
            // `val transaction = …; transaction.getRetryInterval()` and the implicit receiver `S :
            // BaseBatchInsertStatement` in `Queries.kt`'s local extension both have a receiver no declaration types -
            // a local from a call's return, or a generic bound - so the receiver-type arms answered nothing. What the
            // file did do is import the declaration's package or class file, and when exactly one imported file
            // declares a callable under that name it is the only thing the call can be reaching. A name two imported
            // files declare is refused, like every other ambiguity rule in this resolver.
            if (!target && parsedFile.language === 'kotlin' && fileImports) {
              let unique: Resolved | undefined;
              let contested = false;
              for (const [resolvedFile, importedSymbols] of fileImports) {
                if (importedSymbols.size === 0) continue;
                const candidate = fileSymbolIndex.get(resolvedFile)?.get(ref.targetName);
                if (candidate === undefined) continue;
                // **`fileSymbolIndex` is built from these nodes**, so a candidate's nodeId always names one.
                const node = ctx.graph.nodes.get(candidate.nodeId)!;
                if (node.label !== 'Function' && node.label !== 'Class') continue;
                if (unique !== undefined && unique.nodeId !== candidate.nodeId) {
                  contested = true;
                  break;
                }
                unique = candidate;
              }
              if (!contested && unique !== undefined) {
                target = unique;
                arm = 'import';
              }
            }

            if (target) {
              // The innermost callable containing this reference, which is the first hit in narrowness order.
              const owner = callables.find(
                (symbol) => symbol.startLine <= ref.sourceLine && symbol.endLine >= ref.sourceLine,
              );
              if (owner) {
                const sourceNode = declarationNodeOf(owner);
                if (sourceNode !== undefined && sourceNode !== target.nodeId) {
                  try {
                    const edge = builder.addEdge(
                      ctx.graph,
                      sourceNode,
                      target.nodeId,
                      EDGE_CALLS,
                      ctx.projectId,
                    );
                    // Written on the edge so a consumer - and a precision measurement - can tell an import
                    // resolution from an inference. `receiver` is kept beside it because the arm that follows an
                    // import does not require the receiver to be the enclosing object, and the ones that do are the
                    // ones where a foreign receiver would be a defect.
                    //
                    // **`sourceLine` is here because a call site's identity is `(caller, callee, line)`.** Without the
                    // line, two edges for one call site and one function calling one callee from two statements have
                    // the same shape in the graph - which is how a provider that emitted every call twice survived a
                    // suite of graph assertions. A line is also what an impact answer prints next to a caller.
                    edge.properties = {
                      ...edge.properties,
                      resolution: arm,
                      sourceLine: ref.sourceLine,
                      ...(ref.receiver === undefined ? {} : { receiver: ref.receiver }),
                      // **The class the receiver was read to be**, when a type answered the call. It is the evidence
                      // for the edge, and the difference between `this.index.buildIndex()` (a `Index`) and
                      // `request.args.get(key)` (nothing) is exactly what a review of this edge needs to see.
                      ...(receiverClass === undefined ? {} : { receiverClass }),
                      // **The class whose inheritance chain answered**, when a base's member did. `inherited` and
                      // `super` both reach a declaration the enclosing class does not make, and which class the walk
                      // started from is the whole of the evidence.
                      ...(inheritedFrom === undefined ? {} : { inheritedFrom }),
                      // **The class that lexically contains the caller**, when the name was found in it. An
                      // `enclosing` edge is a call into a class the source never names at the call site, and the
                      // evidence for it is this name.
                      ...(enclosingClass === undefined ? {} : { enclosingClass }),
                    };
                    callsByArm[arm] = (callsByArm[arm] ?? 0) + 1;
                    referencesResolved++;
                    // **The other initializers a construction can run are one name, several declarations.** A Swift
                    // type declares several `init`s and a call site names the type, not one signature; every one is
                    // joined as a target of the same construction.
                    for (const extra of extraCallTargets) {
                      if (extra.nodeId === target.nodeId) continue;
                      try {
                        const extraEdge = builder.addEdge(
                          ctx.graph,
                          sourceNode,
                          extra.nodeId,
                          EDGE_CALLS,
                          ctx.projectId,
                        );
                        extraEdge.properties = {
                          ...extraEdge.properties,
                          resolution: arm,
                          sourceLine: ref.sourceLine,
                          ...(ref.receiver === undefined ? {} : { receiver: ref.receiver }),
                        };
                        referencesResolved++;
                      } catch {
                        // Edge may already exist
                      }
                    }
                    // **In Kotlin `Class(args)` invokes a companion's `operator fun invoke` when the class has no
                    // constructor of that arity.** `ModOp(this, other)` in `SQLExpressionBuilder.kt` names the
                    // companion operator of `ModOp` (whose constructor takes three arguments), and the call
                    // resolved to the class node only - leaving the operator dead in `JetBrains/Exposed@0.50.1`.
                    if (parsedFile.language === 'kotlin' && target.label === 'Class') {
                      const className = ctx.graph?.nodes.get(target.nodeId)?.name;
                      if (className !== undefined) {
                        const invokeMember = classMemberOf(
                          classIndex,
                          className,
                          'invoke',
                          origin,
                          ref.argumentCount,
                          argumentTypes,
                        );
                        if (invokeMember !== undefined && invokeMember.nodeId !== target.nodeId) {
                          try {
                            const invokeEdge = builder.addEdge(
                              ctx.graph,
                              sourceNode,
                              invokeMember.nodeId,
                              EDGE_CALLS,
                              ctx.projectId,
                            );
                            invokeEdge.properties = {
                              ...invokeEdge.properties,
                              resolution: 'companion-invoke',
                              sourceLine: ref.sourceLine,
                            };
                            referencesResolved++;
                          } catch {
                            // Edge may already exist
                          }
                        }
                      }
                    }
                    // **Every overload of a Kotlin top-level function is reachable from a call to one of them.**
                    // The import named the whole package namespace, and a single-target resolver left the other
                    // overloads in sibling files dead (`commonWrite`, `commonReadByte`, ... in `okio.internal`).
                    if (
                      parsedFile.language === 'kotlin' &&
                      target.label === 'Function' &&
                      ctx.graph?.nodes.get(target.nodeId)?.properties['enclosingClass'] ===
                        undefined
                    ) {
                      // **A top-level Kotlin function is a node a file declared**, so its `filePath` is written;
                      // the graph holds no top-level function without one, because the index that resolved the
                      // target is keyed by it.
                      const targetFile = ctx.graph?.nodes.get(target.nodeId)?.properties[
                        'filePath'
                      ] as string;
                      for (const overload of kotlinOverloadsInPackage(
                        ref.targetName,
                        targetFile,
                        ref.argumentCount,
                      )) {
                        if (overload.nodeId === target.nodeId) continue;
                        try {
                          const overloadEdge = builder.addEdge(
                            ctx.graph,
                            sourceNode,
                            overload.nodeId,
                            EDGE_CALLS,
                            ctx.projectId,
                          );
                          overloadEdge.properties = {
                            ...overloadEdge.properties,
                            resolution: 'overload',
                            sourceLine: ref.sourceLine,
                          };
                          referencesResolved++;
                        } catch {
                          // Edge may already exist
                        }
                      }
                    }
                    // **Every overload of a Swift top-level function is reachable from a call to one of them.**
                    // `rotateLeft(_:by:)` has a width per integer type and `reversed(_:)` two; the call names the
                    // overload set and the graph states every edge rather than dropping the call as ambiguous.
                    if (
                      parsedFile.language === 'swift' &&
                      target.label === 'Function' &&
                      ctx.graph?.nodes.get(target.nodeId)?.properties['enclosingClass'] ===
                        undefined
                    ) {
                      for (const overload of swiftModuleFunctionsOf(
                        ref.targetName,
                        parsedFile.filePath,
                      )) {
                        if (overload.nodeId === target.nodeId) continue;
                        try {
                          const overloadEdge = builder.addEdge(
                            ctx.graph,
                            sourceNode,
                            overload.nodeId,
                            EDGE_CALLS,
                            ctx.projectId,
                          );
                          overloadEdge.properties = {
                            ...overloadEdge.properties,
                            resolution: 'overload',
                            sourceLine: ref.sourceLine,
                          };
                          referencesResolved++;
                        } catch {
                          // Edge may already exist
                        }
                      }
                    }
                  } catch {
                    // Edge may already exist
                  }
                }
              } else {
                // **A call at module scope has no caller, and it still runs.**
                //
                // `_find_exceptions()` at the bottom of `werkzeug/exceptions.py` is followed by
                // `del _find_exceptions` — a one-shot idiom that defines a function, calls it once, and removes the
                // name. The call resolves perfectly and the edge was then dropped for want of an enclosing callable,
                // so the function read as dead. It becomes an `ACCESSES` edge from the **file** rather than a `CALLS`
                // edge from nowhere: a file is a node that runs, the call graph stays free of a caller that does not
                // exist, and reachability — the reader that asks whether anything can run this — gets the fact.
                const sourceNode = mentionSourceOf(ref);
                if (sourceNode !== undefined && sourceNode !== target.nodeId) {
                  try {
                    const edge = builder.addEdge(
                      ctx.graph,
                      sourceNode,
                      target.nodeId,
                      EDGE_ACCESSES,
                      ctx.projectId,
                    );
                    edge.properties = {
                      ...edge.properties,
                      sourceLine: ref.sourceLine,
                      resolution: 'module-level-call',
                    };
                    referencesResolved++;
                  } catch {
                    // Edge may already exist
                  }
                }
              }
            }

            // **A call nothing could resolve is still a mention of the name, and the last resort is to record it as
            // one.**
            //
            // `lambda x: x._get_cache_value(key, empty, type)` calls a method through a parameter with no annotation,
            // so no arm here can say what `x` is — and `werkzeug` wires its whole property layer that way. Dropping the
            // reference made every method it names read as dead, which the measurement then scored as a wrong claim:
            // three of werkzeug's findings were exactly this shape.
            //
            // So the site becomes an `ACCESSES` edge **and not a `CALLS` edge**: the source does depend on that name,
            // and the call graph must not be told a call goes to a specific declaration when the receiver was never
            // typed. `resolution: 'unresolved-mention'` is on the edge, so a reader of the report sees why the symbol
            // is alive and can disagree with the rule rather than with the finding.
            if (!target) {
              const sourceNode = mentionSourceOf(ref);
              if (sourceNode !== undefined) {
                const mentionedTargets = mentionOf(ref.targetName, ref.sourceLine);
                // **A Swift call through a type is a use of that type.** `DecodingError.invalidType(value:)`,
                // `Error.unsupported` and `ASN1.Scanner(data:)` name an enum case or a static member; the call
                // target is not a function declaration, so the name-based mention answered nothing and every
                // nested error enum a live `throw` names was reported dead on `krzyzanowskim/CryptoSwift@1.8.4`.
                // The receiver is the declaration the site depends on, and it resolves only when it is a type the
                // module declares in scope.
                if (parsedFile.language === 'swift' && ref.receiver !== undefined) {
                  const receiverType = swiftTypeOfPath(
                    ref.receiver,
                    parsedFile.filePath,
                    ref.sourceLine,
                  );
                  if (
                    receiverType !== undefined &&
                    !mentionedTargets.some((target) => target.nodeId === receiverType.nodeId)
                  ) {
                    mentionedTargets.push(receiverType);
                  }
                }
                for (const mentioned of mentionedTargets) {
                  if (mentioned.nodeId === sourceNode) continue;
                  builder.addEdge(
                    ctx.graph,
                    sourceNode,
                    mentioned.nodeId,
                    EDGE_ACCESSES,
                    ctx.projectId,
                  ).properties = {
                    sourceLine: ref.sourceLine,
                    resolution: 'unresolved-mention',
                  };
                  unresolvedMentions++;
                }
              }
            }
          } else if (ref.referenceKind === 'access') {
            // **A function used as a value is reachable, and nothing in the graph said so.**
            //
            // `callback=_set_app`, `handlers[name] = dispatch`, `signals.connect(on_ready)`: each of these *invokes*
            // the named function later, and none of them is a call site, so the call graph has no edge for it and a
            // detector reading only `CALLS` reports the function as dead. **On `pallets/flask@3.0.3` that was 38 of
            // the 39 findings** — every one of them a name that occurs in the file, passed rather than called.
            //
            // So a reference that is not a call becomes an `ACCESSES` edge from the callable that mentions the name to
            // the symbol it names. **It is deliberately not a `CALLS` edge**: no call happens at this site, and
            // recording one would inflate the call graph with sites the oracle would score as wrong. What it says is
            // exactly what the source says — this code depends on that symbol — and reachability is the reader that
            // asks for no more than that.
            // **A Swift member access is a use of the type it selects from.** `IDENTIFIERS.SEQUENCE.rawValue`,
            // `ScannerError.outOfBounds` and `DER.Error.invalidDERFormat` are navigation expressions, not calls, and
            // the Swift provider emitted no access reference for one before. The receiver names the type declaration
            // the site depends on (and not a same-named symbol elsewhere in the file, which a name-based mention
            // would have answered), so only the receiver type is resolved here.
            let targets =
              parsedFile.language === 'swift'
                ? ref.receiver === undefined
                  ? mentionOf(ref.targetName, ref.sourceLine)
                  : []
                : mentionOf(ref.targetName, ref.sourceLine);
            if (
              targets.length === 0 &&
              parsedFile.language === 'swift' &&
              ref.receiver !== undefined
            ) {
              const receiverType = swiftTypeOfPath(
                ref.receiver,
                parsedFile.filePath,
                ref.sourceLine,
              );
              if (receiverType !== undefined) targets = [receiverType];
            }
            // **A nested object selected through its outer class is a member, not a package name.**
            // `ForUpdateOption.NoForUpdateOption` names an internal object declared inside `ForUpdateOption` in
            // `org.jetbrains.exposed.sql.vendors`; `Query.kt` imports the outer class only, so neither the import
            // lookup nor the package-by-directory lookup could answer the member. The receiver the provider kept on
            // the access is the outer type, and the class index already holds its members.
            if (
              targets.length === 0 &&
              parsedFile.language === 'kotlin' &&
              ref.receiver !== undefined &&
              /^[A-Z][A-Za-z0-9_]*$/.test(ref.receiver)
            ) {
              const member = classMemberOf(classIndex, ref.receiver, ref.targetName, origin);
              if (member !== undefined) {
                targets = [member];
              } else if (fileImports) {
                // A nested type is not a callable member of the index, so the class map above cannot answer it; the
                // imported outer class's file still carries the qualified declaration.
                for (const [importedFile, importedSymbols] of fileImports) {
                  if (!importedSymbols.has(ref.receiver)) continue;
                  const nested = fileSymbolIndex.get(importedFile)?.get(ref.targetName);
                  if (
                    nested !== undefined &&
                    (ctx.graph?.nodes
                      .get(nested.nodeId)
                      ?.qualifiedName.endsWith(`${ref.receiver}.${ref.targetName}`) ??
                      false)
                  ) {
                    targets = [nested];
                    break;
                  }
                }
              }
            }
            if (targets.length > 0) {
              const sourceNode = mentionSourceOf(ref);
              if (sourceNode !== undefined) {
                for (const target of targets) {
                  if (target.nodeId === sourceNode) continue;
                  builder.addEdge(
                    ctx.graph,
                    sourceNode,
                    target.nodeId,
                    EDGE_ACCESSES,
                    ctx.projectId,
                  ).properties = { sourceLine: ref.sourceLine, resolution: 'mention' };
                }
              }
            }
          } else if (ref.referenceKind === 'type') {
            // **A name written in a type position is a name the code depends on, and this arm is the only reader of it.**
            //
            // `abstract class Class` in `colinhacks/zod@3.23.8` is named exactly once, in `<T extends typeof Class>`,
            // and nothing else in the checkout mentions it. The kind arrived here as `type` - the classification was
            // written and correct - and this phase had arms for `call` and `access` and none for it, so the reference
            // was dropped and a dead-code pass reading the graph reported a published library's own declaration as
            // dead.
            //
            // **`USES_TYPE` and not `ACCESSES`**: no value is read at this site and the call graph must not learn
            // that one is. What the edge says is what the source says - this declaration depends on that type - which
            // is exactly what reachability asks of an edge.
            const targets = mentionOf(ref.targetName, ref.sourceLine);
            if (targets.length > 0) {
              const sourceNode = mentionSourceOf(ref);
              if (sourceNode !== undefined) {
                for (const target of targets) {
                  if (target.nodeId === sourceNode) continue;
                  builder.addEdge(
                    ctx.graph,
                    sourceNode,
                    target.nodeId,
                    EDGE_USES_TYPE,
                    ctx.projectId,
                  ).properties = { sourceLine: ref.sourceLine, resolution: 'type-mention' };
                }
              }
            }
          }
        }

        // Process class inheritance (EXTENDS edges)
        for (const symbol of parsedFile.symbols) {
          if (
            symbol.kind === 'Class' ||
            (parsedFile.language === 'swift' &&
              (symbol.kind === 'Struct' ||
                symbol.kind === 'Enum' ||
                // **A Swift protocol inherited from another protocol is a conformance edge too.** `BlockModeWorker:
                // CipherModeWorker` names `baseClasses` in the graph, but the edge pass admitted only Class, Struct
                // and Enum, so the contracts a protocol refines had no `EXTENDS` link: the requirement node a call
                // resolved to and the witness that implements it stood in two unrelated hierarchies and every
                // `encrypt`/`decrypt` of a mode worker read dead.
                symbol.kind === 'Interface'))
          ) {
            const baseClasses = symbol.properties['baseClasses'] as string | undefined;
            if (baseClasses) {
              for (const baseClass of baseClasses
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)) {
                let target = qnameIndex.get(baseClass);
                // Try cross-file resolution for extends
                if (!target && fileImports) {
                  for (const [resolvedFile] of fileImports) {
                    const fileSymbols = fileSymbolIndex.get(resolvedFile);
                    if (fileSymbols) {
                      target = fileSymbols.get(baseClass);
                      if (target) break;
                    }
                  }
                }
                // Third fallback: same-file lookup — resolve by searching the same file's symbols
                if (!target) {
                  const sameFileNodes = fileSymbolIndex.get(parsedFile.filePath);
                  if (sameFileNodes) {
                    target = sameFileNodes.get(baseClass);
                  }
                }
                // **Fourth: the package the file is written in.** Java does not import its own package, so
                // `GregorianChronology extends BasicGJChronology` names no import and the three arms above found
                // nothing — on `JodaOrg/joda-time@v2.13.0` the package-private base classes (`BasicChronology`,
                // `BasicGJChronology`, ...) had no incoming `EXTENDS` edge from their public subclasses and were
                // reported dead, with the methods only those bases reach. The directory is the package, and
                // `classInPackageOf` is the same lookup the call arms already use under `packageScope`.
                if (!target && PACKAGE_SCOPED.has(parsedFile.language)) {
                  target = classInPackageOf(classIndex, parsedFile.filePath, baseClass)?.declared;
                }
                // **A Swift protocol or superclass in the same target needs no import.** `struct CBC: BlockMode`
                // names a protocol declared in a sibling folder of the target, and without this edge the
                // conformance relation is absent from the graph: the protocol's requirements and every conforming
                // member read dead.
                if (!target && parsedFile.language === 'swift') {
                  target = swiftTypeOf(baseClass, parsedFile.filePath);
                }
                if (target) {
                  const sourceQname = `project:${ctx.projectId}:${symbol.qualifiedName}`;
                  const sourceNodeId = ctx.graph.qnameIndex.get(sourceQname);
                  if (sourceNodeId) {
                    try {
                      builder.addEdge(
                        ctx.graph,
                        sourceNodeId,
                        target.nodeId,
                        EDGE_EXTENDS,
                        ctx.projectId,
                      );
                      referencesResolved++;
                    } catch {
                      // Edge may already exist
                    }
                  }
                }
              }
            }

            // IMPLEMENTS edges for interfaces
            const interfaces = symbol.properties['interfaces'] as string | undefined;
            if (interfaces) {
              for (const iface of interfaces
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)) {
                let target = qnameIndex.get(iface);
                if (!target && fileImports) {
                  for (const [resolvedFile] of fileImports) {
                    const fileSymbols = fileSymbolIndex.get(resolvedFile);
                    if (fileSymbols) {
                      target = fileSymbols.get(iface);
                      if (target) break;
                    }
                  }
                }
                // Third fallback: same-file lookup — resolve by searching the same file's symbols
                if (!target) {
                  const sameFileNodes = fileSymbolIndex.get(parsedFile.filePath);
                  if (sameFileNodes) {
                    target = sameFileNodes.get(iface);
                  }
                }
                // **The same package step an `extends` takes**: a Java interface in the same directory is
                // implemented without an import.
                if (!target && PACKAGE_SCOPED.has(parsedFile.language)) {
                  target = classInPackageOf(classIndex, parsedFile.filePath, iface)?.declared;
                }
                if (target) {
                  const sourceQname = `project:${ctx.projectId}:${symbol.qualifiedName}`;
                  const sourceNodeId = ctx.graph.qnameIndex.get(sourceQname);
                  if (sourceNodeId) {
                    try {
                      builder.addEdge(
                        ctx.graph,
                        sourceNodeId,
                        target.nodeId,
                        EDGE_IMPLEMENTS,
                        ctx.projectId,
                      );
                      referencesResolved++;
                    } catch {
                      // Edge may already exist
                    }
                  }
                }
              }
            }
          }
        }
      }

      // Call sites, from the same two things this phase already has in hand: the parsed files and their
      // references. The phase resolved calls inline above to build CALLS edges and then kept only a count; the
      // CFG-based taint subsystem needs the calls themselves, and this is where they become available.
      const references = parseData.parsedFiles.flatMap((file) => file.references);
      const callSites = buildCallSites(parseData.parsedFiles, references);
      let callSiteCount = 0;
      for (const sites of callSites.values()) callSiteCount += sites.length;

      ctx.phaseData.set('scopeResolution', {
        referencesResolved,
        unresolvedMentions,
        callSites,
        callSiteCount,
        callsByArm,
      });

      return {
        phaseId: this.id,
        status: 'success',
        output: { referencesResolved, unresolvedMentions, callSiteCount, callsByArm },
      };
    } catch (err) {
      this.logger.error(
        'Phase execution failed',
        err instanceof Error ? err : new Error(String(err)),
        { phaseId: this.id, filePath: ctx?.rootPath },
      );
      const message = err instanceof Error ? err.message : String(err);
      return { phaseId: this.id, status: 'failed', error: message };
    }
  }
}
