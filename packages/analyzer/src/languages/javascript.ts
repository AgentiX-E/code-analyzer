// @code-analyzer/analyzer — JavaScript Tree-sitter Provider

import { CAPTURE_TAGS } from '@code-analyzer/shared';

import { collectCLikeTaint } from './base-c-like.js';
import { FUNCTION_SCOPED_CONSTANTS } from './constant-fold.js';
import { MEMBER_CALLEE_CONTAINERS } from './container-calls.js';
import { JSDOC_MARKERS } from './doc-comment-markers.js';
import { lineOf } from './line-index.js';
import { childrenOf, namedChildrenOf } from './syntax-children.js';
import { C_FAMILY_CALL_NODE_TYPES, TreeSitterBaseProvider } from './tree-sitter-base.js';

import type { ConstantDialect } from './constant-fold.js';
import type { ContainerDialect } from './container-calls.js';
import type { ParsedImport } from './provider.js';
import type { TaintCollections } from './taint-scan.js';
import type { TreeSitterLanguage, TreeSitterSyntaxNode } from './tree-sitter-base.js';
import type { UnifiedCapture } from '@code-analyzer/shared';

const jsExtensions = ['.js', '.jsx', '.mjs', '.cjs'];
const jsGlobs = ['**/*.js', '**/*.jsx', '**/*.mjs', '**/*.cjs'];

export class JavaScriptProvider extends TreeSitterBaseProvider {
  /**
   * **This language's exports are `export_statement` nodes**, which is the one syntax `exportedNamesByCursor` reads.
   * The base default answers `null` so that a modifier-export language is not told its file exports nothing; this
   * provider is the one the collector was written for, so it keeps the single-pass speed.
   */
  override exportedNames(source: string): Set<string> | null {
    return this.exportStatementNames(source);
  }
  readonly language = 'javascript';
  readonly displayName = 'JavaScript';
  readonly extensions = jsExtensions;
  readonly globs = jsGlobs;
  readonly importSemantics = 'named' as const;

  /** The same two node types TypeScript has: this grammar is the same grammar with fewer annotations. */
  protected override callNodeTypes(): ReadonlySet<string> {
    return C_FAMILY_CALL_NODE_TYPES;
  }

  /**
   * **JSDoc is `/**`, and a `//` line is a note rather than documentation.**
   *
   * The grammar spells both `comment`, so the node type cannot tell them apart — and this provider has asserted since
   * before the collection pass existed that `// plain comment` above a function produces no docstring. **Attaching it
   * would make the note the function's prose in the embedding index**, which is a worse answer than no answer for every
   * question that searches by description.
   */
  protected override docCommentMarkers(): readonly string[] {
    return JSDOC_MARKERS;
  }

  protected override loadGrammar(): TreeSitterLanguage | null {
    // tree-sitter-javascript is a direct dependency of the analyzer, so this
    // require never throws in the bundled runtime.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('tree-sitter-javascript') as TreeSitterLanguage;
  }

  /**
   * Record a def for each parameter of a function, which is what makes a parameter a binding.
   *
   * `attachArgumentBindings` resolves a call's arguments against the function's bindings, so without this a parameter
   * passed to a callee is recorded as `-1` and the taint the interprocedural wave carries - "parameter 0 of this
   * function" - can never be matched to the sink that receives it.
   */
  private emitParameterDefs(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const list = namedChildrenOf(node).find((c) => c.type === 'formal_parameters');
    if (!list) return;
    for (const [parameterIndex, parameter] of namedChildrenOf(list).entries()) {
      const name =
        parameter.type === 'identifier'
          ? parameter
          : namedChildrenOf(parameter).find((c) => c.type === 'identifier');
      if (!name) continue;
      captures.push({
        tag: CAPTURE_TAGS.VARIABLE_DEF,
        text: name.text,
        startLine: name.startPosition.row + 1,
        endLine: name.endPosition.row + 1,
        startByte: name.startIndex,
        endByte: name.endIndex,
        name: name.text,
        // **The position, which is the only handle a call site has on a parameter**: the caller passes argument 1 and
        // the callee's argument 1 is whatever it declared second.
        properties: { filePath: this.filePath, parameterIndex: String(parameterIndex) },
      });
    }
  }

  /** Every identifier under `node`, in document order, without descending again where the walk will arrive. */
  private namesIn(node: TreeSitterSyntaxNode): TreeSitterSyntaxNode[] {
    const out: TreeSitterSyntaxNode[] = [];
    const visit = (current: TreeSitterSyntaxNode): void => {
      if (current.type === 'identifier') {
        out.push(current);
        return;
      }
      for (const child of namedChildrenOf(current)) visit(child);
    };
    visit(node);
    return out;
  }

  /**
   * The name a member assignment defines, or `null` when it defines one this walk cannot spell.
   *
   * `app.use` and `Foo.prototype.bar` both end in a `property_identifier`, and the object to their left is a receiver
   * rather than a namespace, so the last segment is the whole name. **A computed member is refused on purpose**:
   * `handlers[name] = function () {}` defines a function whose name is a value, and a name this walk guessed would be
   * a symbol in the graph that the source never has.
   */
  private assignedName(left: TreeSitterSyntaxNode): string | null {
    if (left.type === 'identifier') return left.text;
    if (left.type !== 'member_expression') return null;
    const last = namedChildrenOf(left).at(-1);
    if (!last) return null;
    return last.type === 'property_identifier' || last.type === 'identifier' ? last.text : null;
  }

  /** The constructor whose prototype a member assignment extends — `BaseComponent` in `BaseComponent.prototype.m`. */
  private prototypeOwnerOf(left: TreeSitterSyntaxNode): string | undefined {
    if (left.type !== 'member_expression') return undefined;
    const target = namedChildrenOf(left)[0];
    if (target === undefined || target.type !== 'member_expression') return undefined;
    const property = namedChildrenOf(target)[1];
    if (property === undefined || property.text !== 'prototype') return undefined;
    const owner = namedChildrenOf(target)[0];
    return owner === undefined || owner.type !== 'identifier' ? undefined : owner.text;
  }

  protected override walkAndCapture(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const nodeType = node.type;

    if (
      nodeType === 'function_declaration' ||
      nodeType === 'function_expression' ||
      nodeType === 'arrow_function' ||
      nodeType === 'method_definition'
    ) {
      this.emitParameterDefs(node, captures);
    }

    if (nodeType === 'function_declaration') {
      const nameNode = this.findNamedChild(node, 'identifier');
      const isAsync = node.text.includes('async');
      if (nameNode) {
        captures.push({
          tag: CAPTURE_TAGS.FUNCTION_DEF,
          text: nameNode.text,
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          properties: { async: String(isAsync), filePath: this.filePath },
        });
      }
    } else if (nodeType === 'arrow_function') {
      const parent = node.parent;
      if (parent?.type === 'variable_declarator') {
        const nameNode = this.findNamedChild(parent, 'identifier');
        if (nameNode) {
          captures.push({
            tag: CAPTURE_TAGS.FUNCTION_DEF,
            text: nameNode.text,
            startLine: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            startByte: nameNode.startIndex,
            endByte: nameNode.endIndex,
            name: nameNode.text,
            properties: {
              arrow: 'true',
              async: String(node.text.includes('async')),
              filePath: this.filePath,
            },
          });
        }
      }
    } else if (nodeType === 'class_declaration') {
      const nameNode = this.findNamedChild(node, 'identifier');
      if (nameNode) {
        const baseClasses = this.extractExtends(node);
        captures.push({
          tag: CAPTURE_TAGS.CLASS_DEF,
          text: `class ${nameNode.text}`,
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          properties: { baseClasses, filePath: this.filePath },
        });
      }
    } else if (nodeType === 'method_definition') {
      const nameNode = this.findNamedChild(node, 'property_identifier');
      if (nameNode) {
        // **Only a class declaration names a container here.** A class expression's simple name is local to one
        // file, and recording it as a declared container gave two files' `ThrowErr.render` methods the same
        // qualified name - Preact's tests declare that class expression twice and the dump phase refused the graph.
        // A declaration's methods are filed under it by containment anyway; an expression's methods are not.
        const container = this.findContainerNode(node);
        let containerName: string | undefined;
        if (container?.type === 'class_declaration') {
          const cn = this.findNamedChild(container, 'identifier');
          if (cn) containerName = cn.text;
        }

        const tag =
          nameNode.text === 'constructor' ? CAPTURE_TAGS.CONSTRUCTOR_DEF : CAPTURE_TAGS.METHOD_DEF;
        captures.push({
          tag,
          text: nameNode.text,
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          containerName,
          properties: { filePath: this.filePath },
        });
      }
    } else if (nodeType === 'assignment_expression') {
      // **A function assigned to a member is a definition, and this walk could not see one.**
      //
      // `app.use = function use(fn) {...}` is how express's `lib/application.js` spends 661 lines - every method of an
      // application is a member assignment - and before this branch that file contributed no function node at all, so
      // a question about where an express application mounts middleware returned nothing from the file that defines
      // it. The acceptance case on four real checkouts reported the file as absent from the context, which is what an
      // unindexed file looks like from the outside.
      //
      // **No container is recorded.** The container would be the object on the left - `app`, `req`, `res` - and
      // making one a type would invent a node per receiver variable in the repository, which is a worse error than an
      // unqualified name. The assignment itself is kept in `assignedTo`, so the place a function is attached to is
      // recorded without a claim that the receiver is a class.
      const [left, right] = namedChildrenOf(node);
      if (
        left &&
        right &&
        (right.type === 'function_expression' || right.type === 'arrow_function')
      ) {
        const assigned = this.assignedName(left);
        if (assigned) {
          // **`X.prototype.m = function () {…}` is a method of `X`, stated the same way TypeScript states it.**
          // Preact's `BaseComponent.prototype.setState = function …` and `forceUpdate` are public methods of the
          // exported `Component`, and before this the JavaScript provider named two module-scope functions nothing
          // connected to the constructor - so the dead-code pass reported both as unreachable on a real library.
          // Only a constructor has a `prototype`, so only that spelling names a container; `app.use = …` stays a
          // plain member assignment because `app` is a variable.
          const owner = this.prototypeOwnerOf(left);
          captures.push({
            tag: CAPTURE_TAGS.FUNCTION_DEF,
            text: left.text,
            startLine: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            startByte: left.startIndex,
            endByte: left.endIndex,
            name: assigned,
            // **The membership fact, not the naming one.** `containerName` renames a declaration's qualified name to
            // `<owner>.<member>` and two test files' local `ThrowErr.prototype.render = function …` then share one
            // name; `enclosingClass` is what the reachability pass reads, and a file-scoped qualified name is unique.
            properties: {
              filePath: this.filePath,
              assignedTo: left.text,
              async: String(right.text.trimStart().startsWith('async')),
              ...(owner === undefined ? {} : { enclosingClass: owner }),
            },
          });
        }
      }
    } else if (nodeType === 'lexical_declaration') {
      for (const child of namedChildrenOf(node)) {
        if (child.type === 'variable_declarator') {
          const nameNode = this.findNamedChild(child, 'identifier');
          const valueChild = child.namedChild(1);
          if (nameNode && valueChild?.type !== 'arrow_function') {
            const isConst = node.text.startsWith('const');
            const tag = isConst ? CAPTURE_TAGS.CONSTANT_DEF : CAPTURE_TAGS.VARIABLE_DEF;
            captures.push({
              tag,
              text: nameNode.text,
              startLine: node.startPosition.row + 1,
              endLine: node.endPosition.row + 1,
              startByte: nameNode.startIndex,
              endByte: nameNode.endIndex,
              name: nameNode.text,
              properties: { filePath: this.filePath },
            });
          }
        }
      }
    } else if (nodeType === 'call_expression') {
      // Arguments are reads of whatever they name, and that read is what carries taint into the call. `db.query(id)`
      // reads `id`, on the same line as the call — which is where the sink is recorded, so a def-to-use edge and a
      // sink land on statements the propagator can join.
      //
      // Only bare identifiers are captured. `db.query`'s own `db` and `query` are identifiers too and will be
      // captured as well; they name no binding, so the facts builder drops them, and dropping is visible where a
      // guess would not be.
      // The identifier is not a direct child of the call: `db.query(id)` has a `member_expression` and an
      // `arguments` node, and the arguments are one level further down. My first version looked only at the direct
      // children and captured nothing, which the end-to-end test reported as `uses` still being empty.
      for (const child of namedChildrenOf(node)) {
        if (child.type !== 'arguments') continue;
        // **Each argument carries its position**, because a callee's summary is a statement about an argument
        // position: `f(a + b, c)` passes two arguments while reading three names, and `undefined` is what a call site
        // that recorded no position leaves the analysis with.
        for (const [argIndex, argument] of namedChildrenOf(child).entries()) {
          if (argument.type !== 'identifier') continue;
          captures.push({
            tag: CAPTURE_TAGS.VARIABLE_ACCESS,
            text: argument.text,
            startLine: argument.startPosition.row + 1,
            endLine: argument.endPosition.row + 1,
            startByte: argument.startIndex,
            endByte: argument.endIndex,
            name: argument.text,
            properties: { filePath: this.filePath, argIndex: String(argIndex) },
          });
        }
      }
    } else if (nodeType === 'return_statement') {
      // **The only place a value leaves a function.** Nothing recorded a return, so no name could be seen leaving a
      // function and the callee half of every inter-procedural question was empty by construction.
      const value = namedChildrenOf(node)[0];
      if (value) this.captureReturnAccesses(node, this.namesIn(value), captures);
    } else if (nodeType === 'comment') {
      if (node.text.startsWith('/**')) {
        captures.push({
          tag: CAPTURE_TAGS.DOCSTRING,
          text: node.text,
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: node.startIndex,
          endByte: node.endIndex,
          name: node.text,
          properties: { filePath: this.filePath },
        });
      }
    } else if (nodeType === 'import_statement') {
      let sourcePath = '';
      for (const child of childrenOf(node)) {
        if (child.type === 'string') {
          sourcePath = child.text.slice(1, -1);
          break;
        }
      }
      captures.push({
        tag: CAPTURE_TAGS.IMPORT,
        text: sourcePath,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        startByte: node.startIndex,
        endByte: node.endIndex,
        name: sourcePath,
        properties: { filePath: this.filePath },
      });
    }

    // JSX component detection
    if (nodeType === 'arrow_function' || nodeType === 'function_declaration') {
      const hasJSX =
        node.text.includes('<') && (node.text.includes('/>') || node.text.includes('</'));
      const nameNode =
        node.type === 'function_declaration'
          ? this.findNamedChild(node, 'identifier')
          : node.parent?.type === 'variable_declarator'
            ? this.findNamedChild(node.parent, 'identifier')
            : null;

      if (nameNode && hasJSX && nameNode.text[0] === nameNode.text[0]?.toUpperCase()) {
        captures.push({
          tag: CAPTURE_TAGS.COMPONENT_PROPS,
          text: nameNode.text,
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          properties: { isComponent: 'true', filePath: this.filePath },
        });
      }
    }

    // Also capture call expressions (AST-based call sites)
    if (this.isCallNodeType(nodeType)) {
      this.emitCallCapture(node, captures);
    }

    for (const child of childrenOf(node)) {
      this.walkAndCapture(child, captures);
    }
  }

  protected override walkForImports(node: TreeSitterSyntaxNode, imports: ParsedImport[]): void {
    if (node.type === 'import_statement') {
      let sourcePath = '';
      let importType: 'named' | 'default' | 'namespace' = 'named';
      const names: string[] = [];

      for (const child of childrenOf(node)) {
        if (child.type === 'string') {
          sourcePath = child.text.slice(1, -1);
        }
        if (child.type === 'import_clause') {
          for (let j = 0; j < child.childCount; j++) {
            const sub = child.child(j);
            if (sub.type === 'namespace_import') {
              importType = 'namespace';
              const id = this.findDeepChild(sub, 'identifier');
              if (id) names.push(id.text);
            } else if (sub.type === 'named_imports') {
              importType = 'named';
              for (let k = 0; k < sub.childCount; k++) {
                const spec = sub.child(k);
                if (spec.type === 'import_specifier') {
                  const id =
                    this.findDeepChild(spec, 'identifier') ||
                    this.findDeepChild(spec, 'property_identifier');
                  if (id) names.push(id.text);
                }
              }
            } else {
              // The only remaining import_clause child type is `identifier`
              // (default import); namespace and named imports are handled above.
              importType = 'default';
              names.push(sub.text);
            }
          }
        }
      }

      if (sourcePath && names.length > 0) {
        imports.push({
          source: sourcePath,
          names,
          type: importType,
          lineNumber: node.startPosition.row + 1,
        });
      }
      return;
    }

    // `export * from "x"` and `export { a as b } from "x"`, which publish another module's names rather than binding
    // them here. Read for the same reason the TypeScript provider reads it: a barrel is how a JavaScript library
    // publishes its front door, and a name reached through one declares nothing in the file that re-exports it.
    //
    // **The subtree is still walked**, unlike the import arm's: an exported declaration can hold a `require("./x")`,
    // and closing the walk over the statement to read its header would lose that import.
    if (node.type === 'export_statement') this.extractReexport(node, imports);

    // require() calls
    if (node.type === 'call_expression') {
      for (let i = 0; i < node.childCount; i++) {
        if (node.child(i).type === 'identifier' && node.child(i).text === 'require') {
          for (let j = 0; j < node.childCount; j++) {
            const arg = node.child(j);
            if (arg.type === 'arguments') {
              const strNode = this.findDeepChild(arg, 'string');
              if (strNode) {
                const path = strNode.text.slice(1, -1);
                const parent = node.parent;
                const names: string[] = [];
                if (parent?.type === 'variable_declarator') {
                  const id = this.findNamedChild(parent, 'identifier');
                  if (id) names.push(id.text);
                }
                imports.push({
                  source: path,
                  names: names.length > 0 ? names : [path],
                  type: 'default',
                  lineNumber: node.startPosition.row + 1,
                });
              }
            }
          }
        }
      }
    }

    for (const child of childrenOf(node)) {
      this.walkForImports(child, imports);
    }
  }

  /**
   * The names an `export … from` publishes: `*` for the star form, and the exported name paired with the local one it
   * renames.
   *
   * **A clause with no `from` is not a re-export**, and a `export * as ns from "x"` publishes one value - the module
   * object - rather than the module's names, so neither is recorded here. The rules are the TypeScript provider's,
   * stated once for both grammars because both are the same grammar's ESM subset.
   */
  private extractReexport(node: TreeSitterSyntaxNode, imports: ParsedImport[]): void {
    let sourcePath = '';
    let star = false;
    const published: Array<{ readonly name: string; readonly local: string }> = [];

    for (let index = 0; index < node.childCount; index++) {
      const child = node.child(index);
      if (child === null) continue;
      if (child.type === 'string') {
        sourcePath = child.text.slice(1, -1);
        continue;
      }
      if (child.type === '*') {
        star = true;
        continue;
      }
      if (child.type !== 'export_clause') continue;
      for (const specifier of childrenOf(child)) {
        if (specifier.type !== 'export_specifier') continue;
        const [local, alias] = namedChildrenOf(specifier);
        if (local === undefined) continue;
        published.push({ name: alias?.text ?? local.text, local: local.text });
      }
    }

    if (sourcePath.length === 0) return;
    const lineNumber = node.startPosition.row + 1;
    if (star) {
      imports.push({ source: sourcePath, names: ['*'], type: 'reexport', lineNumber });
      return;
    }
    for (const entry of published) {
      imports.push({
        source: sourcePath,
        names: [entry.name],
        type: 'reexport',
        alias: entry.local,
        lineNumber,
      });
    }
  }

  protected override checkExported(node: TreeSitterSyntaxNode, symbolName: string): boolean {
    if (node.type === 'export_statement') {
      for (const child of childrenOf(node)) {
        if (child.type === 'export_clause') {
          for (let j = 0; j < child.childCount; j++) {
            const spec = child.child(j);
            if (spec.type === 'export_specifier') {
              const id = this.findNamedChild(spec, 'identifier');
              if (id?.text === symbolName) return true;
            }
          }
        }
        if (child.type === 'function_declaration' || child.type === 'class_declaration') {
          const id = this.findNamedChild(child, 'identifier');
          if (id?.text === symbolName) return true;
        }
      }
      return false;
    }

    for (const child of childrenOf(node)) {
      if (this.checkExported(child, symbolName)) return true;
    }
    return false;
  }

  // Fallbacks
  public override fallbackParse(source: string, filePath: string): UnifiedCapture[] {
    const captures: UnifiedCapture[] = [];
    const funcRegex = /(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+(\w+)/g;
    let m: RegExpExecArray | null;
    while ((m = funcRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.FUNCTION_DEF,
        text: m[1]!,
        startLine: this.lineOff(source, m.index),
        endLine: this.lineOff(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { filePath },
      });
    }
    const arrRegex = /(?:const|let|var)\s+(\w{1,128})\s*=\s*(?:async\s+)?\([^)]{0,512}\)\s*=>/g;
    while ((m = arrRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.FUNCTION_DEF,
        text: m[1]!,
        startLine: this.lineOff(source, m.index),
        endLine: this.lineOff(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { arrow: 'true', filePath },
      });
    }
    const clRegex = /(?:export\s+(?:default\s+)?)?class\s+(\w+)/g;
    while ((m = clRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.CLASS_DEF,
        text: `class ${m[1]!}`,
        startLine: this.lineOff(source, m.index),
        endLine: this.lineOff(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { filePath },
      });
    }
    const vrRegex = /(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=(?![^=]*=>)/g;
    while ((m = vrRegex.exec(source)) !== null) {
      captures.push({
        tag: m[0].includes('const') ? CAPTURE_TAGS.CONSTANT_DEF : CAPTURE_TAGS.VARIABLE_DEF,
        text: m[1]!,
        startLine: this.lineOff(source, m.index),
        endLine: this.lineOff(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { filePath },
      });
    }
    const imps = this.fallbackExtractImports(source);
    for (const imp of imps) {
      captures.push({
        tag: CAPTURE_TAGS.IMPORT,
        text: imp.source,
        startLine: imp.lineNumber,
        endLine: imp.lineNumber,
        startByte: 0,
        endByte: 0,
        name: imp.source,
        properties: { names: imp.names.join(','), importType: imp.type, filePath },
      });
    }
    return captures.sort((a, b) => a.startLine - b.startLine || a.startByte - b.startByte);
  }

  public override fallbackExtractImports(source: string): ParsedImport[] {
    const imports: ParsedImport[] = [];
    const regex =
      /import\s+(?:(\*)\s+as\s+(\w{1,128})|(\{[^{}]*\})|(\w{1,128}))\s+from\s+['"]([^'"\n]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(source)) !== null) {
      const p = m[5]!,
        l = this.lineOff(source, m.index);
      if (m[2]) imports.push({ source: p, names: [m[2]], type: 'namespace', lineNumber: l });
      else if (m[3]) {
        const nm: string[] = [];
        const nr = /(\w+)/g;
        let n: RegExpExecArray | null;
        while ((n = nr.exec(m[3]))) nm.push(n[1]!);
        imports.push({ source: p, names: nm, type: 'named', lineNumber: l });
      } else {
        // The regex alternation always captures exactly one of groups 2 (namespace),
        // 3 (named), or 4 (default); the remaining case is the default import.
        imports.push({ source: p, names: [m[4]!], type: 'default', lineNumber: l });
      }
    }
    // require()
    const rqRx =
      /(?:const|let|var)\s+(?:(\{[^{}]*\})|(\w{1,128}))\s*=\s*require[\s(]*['"]([^'"\n]+)['"]\s*\)/g;
    while ((m = rqRx.exec(source)) !== null) {
      const p = m[3]!,
        l = this.lineOff(source, m.index);
      if (m[1]) {
        const nm: string[] = [];
        const nr = /(\w+)/g;
        let n: RegExpExecArray | null;
        while ((n = nr.exec(m[1]))) nm.push(n[1]!);
        imports.push({ source: p, names: nm, type: 'named', lineNumber: l });
      } else {
        // The regex alternation always captures exactly one of groups 1 (destructured
        // named) or 2 (default); the remaining case is the default require binding.
        imports.push({ source: p, names: [m[2]!], type: 'default', lineNumber: l });
      }
    }
    return imports;
  }

  public override fallbackIsExported(source: string, symbolName: string): boolean {
    const s = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(
      `module\\.exports\\s*=\\s*${s}\\b|exports\\.${s}\\s*=|export\\s*\\{[^}]*\\b${s}\\b[^}]*\\}|export\\s+default\\s+(?:function|class)\\s+${s}\\b|export\\s+(?:const|let|var|function|class)\\s+${s}\\b`,
    ).test(source);
  }

  // Helpers
  private extractExtends(node: TreeSitterSyntaxNode): string {
    // tree-sitter-javascript parses `extends B` as class_heritage → identifier
    // (there is no extends_clause node), so find the identifier directly.
    for (const heritage of childrenOf(node)) {
      if (heritage.type === 'class_heritage') {
        const id = this.findDeepChild(heritage, 'identifier');
        if (id) return id.text;
      }
    }
    return '';
  }

  private findNamedChild(node: TreeSitterSyntaxNode, type: string): TreeSitterSyntaxNode | null {
    for (const child of namedChildrenOf(node)) {
      if (child.type === type) return child;
    }
    return null;
  }

  private findDeepChild(node: TreeSitterSyntaxNode, type: string): TreeSitterSyntaxNode | null {
    if (node.type === type) return node;
    for (let i = 0; i < node.namedChildCount; i++) {
      const r = this.findDeepChild(node.namedChild(i), type);
      if (r) return r;
    }
    return null;
  }

  private lineOff(source: string, offset: number): number {
    return lineOf(source, offset);
  }

  /**
   * Taint, in one pass over the tree.
   *
   * **The three questions name the same two node shapes**, so the file is traversed once instead of three
   * times - see `collectCLikeTaint`. The collector is the shared one; only the node names are this language's.
   */
  /**
   * The grammar's names for a declaration, an assignment and a condition.
   *
   * **This is what makes reachability cheap and language-wide**: the walk that reads it is shared, and a dialect is the
   * only thing a grammar has to supply. This grammar shares the C-family vocabulary.
   */
  protected override constantDialect(): ConstantDialect {
    // **`var` and `let` are spelled differently and only one of them is a block scope**, so this grammar answers no
    // scope regions at all: see `FUNCTION_SCOPED_CONSTANTS`. Everything else about the vocabulary is shared.
    return FUNCTION_SCOPED_CONSTANTS;
  }

  protected override containerDialect(): ContainerDialect {
    return MEMBER_CALLEE_CONTAINERS;
  }

  protected override collectTaint(root: TreeSitterSyntaxNode): TaintCollections {
    return collectCLikeTaint(root);
  }
}
