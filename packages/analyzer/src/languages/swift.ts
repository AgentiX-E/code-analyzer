// @code-analyzer/analyzer — Swift Tree-sitter Provider (with regex fallback)

import { CAPTURE_TAGS } from '@code-analyzer/shared';

import { lineOf } from './line-index.js';
import { childrenOf, namedChildrenOf } from './syntax-children.js';
import { TreeSitterBaseProvider } from './tree-sitter-base.js';

import type { ParsedImport } from './provider.js';
import type { TreeSitterLanguage, TreeSitterSyntaxNode } from './tree-sitter-base.js';
import type { UnifiedCapture } from '@code-analyzer/shared';

const SWIFT_EXTENSIONS = ['.swift'];
const SWIFT_GLOBS = ['**/*.swift'];

/** Expression nodes whose anonymous operator token invokes a Swift operator declaration. */
const SWIFT_OPERATOR_EXPRESSIONS = new Set([
  'additive_expression',
  'multiplicative_expression',
  'bitwise_operation',
  'comparison_expression',
  'equality_expression',
  'assignment',
  'prefix_expression',
]);

/** Operator tokens that can be declared as functions, in the order Swift writes them. */
const SWIFT_OPERATOR_TOKEN =
  /^(?:===|!==|<<=|>>=|==|!=|<=|>=|<<|>>|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|\+|-|\*|\/|%|&|\||\^|<|>|~|!)$/;

export class SwiftProvider extends TreeSitterBaseProvider {
  readonly language = 'swift';
  readonly displayName = 'Swift';
  readonly extensions = SWIFT_EXTENSIONS;
  readonly globs = SWIFT_GLOBS;
  readonly importSemantics = 'named' as const;

  /**
   * `Class` → the declared type of each stored property, and `Class.method\u0000line` → the declared type of each
   * local, both attached by {@link decorateCaptures}: a class capture is pushed before its body is walked, so its
   * fields are only known once the walk is through it.
   */
  private readonly classFieldTypes = new Map<string, Map<string, string>>();
  private readonly localTypes = new Map<string, Map<string, string>>();

  /**
   * Read through the grammar's `ERROR` spans rather than handing the file to the regex reader.
   *
   * **tree-sitter-swift mis-reads conditional compilation inside a body.** A `#if … #elseif … #else … #endif`
   * block in a function leaves the closing brace of the enclosing declaration as a top-level `ERROR`, and the base
   * class read any `ERROR` as "this file cannot be parsed" — so `swift-log`'s `Locks.swift`, which is ordinary Swift
   * with `#if canImport(WASILibc)`, went to the regular-expression reader: every call under it was lost, no
   * `visibility`, no `enclosingClass`, and the whole lock hierarchy read dead. The parser's tree is right everywhere
   * outside the span (the recovered declarations are complete), which is the case the ArkTS and Kotlin providers
   * already read through.
   */
  protected override readsThroughErrors(): boolean {
    return true;
  }

  /**
   * The keyword a `class_declaration` node was written with.
   *
   * tree-sitter-swift lumps `class`, `struct`, `enum`, `extension` and `actor` into one node type, and the previous
   * reader asked `sourceText.startsWith('struct ')` — which answered `class` for every declaration that wrote a
   * modifier first (`public struct CBC: BlockMode`, `@usableFromInline struct BatchedCollection`) and therefore
   * dropped the struct's kind and its conformance facts. The keyword is a direct anonymous child of the node.
   */
  private swiftTypeKeyword(node: TreeSitterSyntaxNode): string | undefined {
    for (const child of childrenOf(node)) {
      if (child.childCount !== 0) continue;
      if (
        child.type === 'struct' ||
        child.type === 'enum' ||
        child.type === 'extension' ||
        child.type === 'actor' ||
        child.type === 'class'
      ) {
        return child.type;
      }
    }
    return undefined;
  }

  /**
   * The type an `extension` names: `extension Array where …` writes it as a `user_type`.
   *
   * **A qualified target is the last segment, not the first.** `extension CS.BigUInt` names the struct
   * `BigUInt` inside the namespace `CS`, and taking the first `type_identifier` filed every member of
   * `extension CS.BigUInt` and `extension CS.BigInt` under one owner called `CS` - so a call on a
   * `CS.BigInt` value looked for `shiftedLeft` on `BigInt`, found nothing, and the whole family was
   * reported dead on `krzyzanowskim/CryptoSwift@1.8.4`. The target is the last identifier before the type
   * arguments, exactly as `swiftTypeNameOfNode` reads a type position.
   */
  private swiftExtensionTargetName(node: TreeSitterSyntaxNode): TreeSitterSyntaxNode | null {
    const userType = this.findNamedChild(node, 'user_type');
    if (userType !== null) {
      let named: TreeSitterSyntaxNode | null = null;
      for (const child of namedChildrenOf(userType)) {
        if (child.type === 'type_arguments') break;
        if (child.type === 'type_identifier') named = child;
      }
      if (named !== null) return named;
    }
    return this.findNamedChild(node, 'type_identifier');
  }

  /**
   * **Conditional-compilation directives are not statements, and the grammar reads them as ones.**
   *
   * `#if canImport(WASILibc) … #else … #endif` inside a class body made tree-sitter-swift close the body early:
   * `public enum LoggingSystem` ended at the first `#if DEBUG`, so its static methods became file-level declarations
   * with no `enclosingClass`, and every call on the type resolved to nothing. Masking the directive lines (same
   * length, so every line number is preserved) lets the grammar read the declarations of every branch as ordinary
   * Swift; static analysis wants all branches indexed, and both the product and the syntactic oracle then see the
   * same declarations.
   */
  protected override sanitizeSource(source: string): string {
    const sanitized = super.sanitizeSource(source);
    return sanitized.replace(
      /^[ \t]*#(?:if|elseif|else|endif|error|warning|sourceLocation)\b[^\n]*/gm,
      (line) => ' '.repeat(line.length),
    );
  }

  protected override loadGrammar(): TreeSitterLanguage | null {
    // tree-sitter-swift is a direct dependency of the analyzer, so this
    // require never throws in the bundled runtime.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('tree-sitter-swift') as TreeSitterLanguage;
  }

  protected override checkExported(node: TreeSitterSyntaxNode, symbolName: string): boolean {
    const nodeType = node.type;

    if (
      nodeType === 'class_declaration' ||
      nodeType === 'struct_declaration' ||
      nodeType === 'enum_declaration' ||
      nodeType === 'protocol_declaration' ||
      nodeType === 'function_declaration' ||
      nodeType === 'init_declaration' ||
      nodeType === 'subscript_declaration'
    ) {
      // Check for public/open access modifier
      let hasPublicModifier = false;
      for (const child of childrenOf(node)) {
        if (child.type === 'modifiers') {
          for (let j = 0; j < child.childCount; j++) {
            const modText = child.child(j).text;
            if (modText === 'public' || modText === 'open') {
              hasPublicModifier = true;
              break;
            }
          }
        }
        // Direct access_modifier children (some tree-sitter versions)
        if (child.type === 'access_modifier' || child.type === 'access_control_modifier') {
          const modText = child.text;
          if (modText === 'public' || modText === 'open') {
            hasPublicModifier = true;
          }
        }
      }

      if (hasPublicModifier) {
        const nameNode =
          this.findNamedChild(node, 'type_identifier') ??
          this.findNamedChild(node, 'identifier') ??
          this.findNamedChild(node, 'simple_identifier');
        if (nameNode && nameNode.text === symbolName) return true;
        // **An initializer's name is the keyword, which is not an identifier.** `public init(data:)` is the API of
        // the type by its own modifier; without this every initializer on `krzyzanowskim/CryptoSwift@1.8.4` was
        // internal, so its body was attributed to an unreachable `extension` node and a `fileprivate` helper only its
        // public initializers call read dead.
        if (nodeType === 'init_declaration' && symbolName === 'init') return true;
        if (nodeType === 'subscript_declaration' && symbolName === 'subscript') return true;
        // **An operator has no identifier to compare.** `public static func +(a:b:)` is part of the library's
        // API by its modifier, and requiring an identifier made every public operator internal - so after
        // operator declarations were filed, the whole `CS.BigUInt` arithmetic family read dead.
        if (nameNode === null && this.swiftOperatorName(node) === symbolName) return true;
      }
    }

    // **`public extension Foo { func bar() }` makes every member public that writes no access modifier of its
    // own.** The keyword is on the extension, not on the function, so a reader that asks the function alone
    // reports the library's own API as internal — and then as dead. An explicit `private`/`internal` member inside
    // the extension keeps its modifier, and a nested type's own members are not lifted by the outer extension.
    if (
      (nodeType === 'function_declaration' ||
        nodeType === 'property_declaration' ||
        nodeType === 'init_declaration' ||
        nodeType === 'subscript_declaration') &&
      this.swiftVisibilityOf(node) === undefined &&
      this.swiftInPublicExtension(node)
    ) {
      const nameNode = this.findNamedChild(node, 'simple_identifier');
      if (nameNode && nameNode.text === symbolName) return true;
      if (
        nameNode === null &&
        nodeType === 'function_declaration' &&
        this.swiftOperatorName(node) === symbolName
      ) {
        return true;
      }
      if (nodeType === 'init_declaration' && symbolName === 'init') return true;
      if (nodeType === 'subscript_declaration' && symbolName === 'subscript') return true;
    }

    for (const child of childrenOf(node)) {
      if (this.checkExported(child, symbolName)) return true;
    }

    return false;
  }

  protected override walkAndCapture(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const nodeType = node.type;
    const sourceText = node.text;

    // **An `ERROR` span is a hole in the tree, not structure.** The provider reads through errors (conditional
    // compilation leaves one at the closing brace of the declaration that held it), and the span itself has nothing
    // to read — entering it would file declarations the parser guessed at inside the hole.
    if (nodeType === 'ERROR') return;

    // tree-sitter-swift lumps class, struct, enum, extension and actor into class_declaration;
    // the keyword child says which one, and it is the only answer that survives a modifier.
    if (nodeType === 'class_declaration') {
      const keyword = this.swiftTypeKeyword(node);
      const nameNode =
        keyword === 'extension'
          ? this.swiftExtensionTargetName(node)
          : this.findNamedChild(node, 'type_identifier');
      if (nameNode) {
        const tag =
          keyword === 'struct'
            ? CAPTURE_TAGS.STRUCT_DEF
            : keyword === 'enum'
              ? CAPTURE_TAGS.ENUM_DEF
              : CAPTURE_TAGS.CLASS_DEF;
        // **A type declared inside another type is a member of it, not a peer.** `enum Decoder { enum DecodingError }`
        // and `extension CS { struct BigUInt }` both declare a type whose name lives under an outer type; without the
        // outer name the reader cannot tell a nested `Error` from the twenty peers of that name, and resolves
        // `DecodingError` against the module namespace instead of the scope it is written in. An `extension` is not
        // nested: it augments its target from the file's top level.
        const enclosingType =
          keyword === 'extension' ? undefined : this.swiftEnclosingTypeName(node);
        captures.push({
          tag,
          text: sourceText,
          // **The line the name is written on**, not the attribute line: a finding a reader opens has to land
          // on the declaration, and `@inlinable func f()` starts at `@inlinable`.
          startLine: nameNode.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          properties: {
            ...(keyword === 'extension' ? { isExtension: 'true' } : {}),
            ...(keyword === 'actor' ? { isActor: 'true' } : {}),
            ...(enclosingType === undefined ? {} : { enclosingClass: enclosingType }),
            filePath: this.filePath,
            ...this.swiftTypeFacts(node),
          },
        });
      }
    }

    // Function declarations — handle async/throws modifiers
    else if (nodeType === 'function_declaration') {
      const nameNode = this.swiftFunctionName(node);
      if (nameNode !== null) {
        // Detect async, throws, and modifier keywords
        const hasAsync = node.text.includes('async');
        // "rethrows" contains "throws" as a substring, so a single
        // `includes('throws')` check already covers both keywords.
        const hasThrows = node.text.includes('throws');
        const returnType = this.swiftReturnType(node);
        const ownerFacts = this.swiftOwnerFacts(node);
        const enclosing =
          typeof ownerFacts['enclosingClass'] === 'string'
            ? ownerFacts['enclosingClass']
            : undefined;
        const ownerKey =
          enclosing === undefined || enclosing.length === 0
            ? nameNode.text
            : `${enclosing}.${nameNode.text}`;
        captures.push({
          // **A member of a type is a `Method`**, the same label every other provider gives one: a live type runs
          // its methods through `HAS_METHOD`, and a top-level function stays a `Function` that a file merely
          // defines. Before this, Swift filed both as `Function`, so a live type did not reach its own methods.
          tag: enclosing === undefined ? CAPTURE_TAGS.FUNCTION_DEF : CAPTURE_TAGS.METHOD_DEF,
          text: sourceText,
          startLine: nameNode.startLine,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startByte,
          endByte: nameNode.endByte,
          name: nameNode.text,
          properties: {
            filePath: this.filePath,
            isAsync: String(hasAsync),
            hasThrows: String(hasThrows),
            ...(this.swiftIsLocalDeclaration(node) ? { local: 'true' } : {}),
            ...(returnType === undefined ? {} : { returnType }),
            ...ownerFacts,
          },
        });
        // **A parameter's declared type is what a receiver written as that parameter holds.** `func withLock(body:)`
        // hands its callers the `Lock` the call runs on, and without the parameter's type `lock.lock()` inside is a
        // call on an untyped name. The owner key is the same `Class.method` the resolver builds from a call site.
        for (const [parameterIndex, parameter] of this.swiftParameters(node).entries()) {
          if (parameter.type === undefined) continue;
          captures.push({
            tag: CAPTURE_TAGS.VARIABLE_DEF,
            text: parameter.name,
            startLine: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            startByte: node.startIndex,
            endByte: node.endIndex,
            name: parameter.name,
            properties: {
              filePath: this.filePath,
              parameterIndex: String(parameterIndex),
              parameterOwner: ownerKey,
              parameterType: parameter.type,
            },
          });
        }
      }
    }

    // **An initializer is a callable, and its body belongs to it.** `public init(_ text: CS.BigUInt, radix:)` in
    // `krzyzanowskim/CryptoSwift@1.8.4` calls a `fileprivate` static helper that no other declaration names; before
    // initializers were filed, the call had no caller to leave from, was attributed to an unreachable `extension`
    // node, and the helper read dead while three call sites named it. A `deinit` is captured for the same reason.
    else if (nodeType === 'init_declaration') {
      const initToken = childrenOf(node).find((child) => child.type === 'init');
      const startLine = (initToken?.startPosition.row ?? node.startPosition.row) + 1;
      const ownerFacts = this.swiftOwnerFacts(node);
      const parameters = this.swiftParameters(node);
      captures.push({
        tag: CAPTURE_TAGS.CONSTRUCTOR_DEF,
        text: sourceText,
        startLine,
        endLine: node.endPosition.row + 1,
        startByte: initToken?.startIndex ?? node.startIndex,
        endByte: initToken?.endIndex ?? node.endIndex,
        name: 'init',
        properties: {
          filePath: this.filePath,
          isAsync: String(node.text.includes('async')),
          hasThrows: String(node.text.includes('throws')),
          // **The labels and defaults a construction matches by.** Swift selects an initializer by its argument
          // labels, and `UInt16(truncatingIfNeeded:)` calls a standard-library initializer while the module's own
          // `init(bytes:)` is a different one; without labels a construction joined every `init` of the type.
          parameterLabels: JSON.stringify(
            parameters.map((parameter) => `${parameter.label}${parameter.hasDefault ? '?' : ''}`),
          ),
          ...ownerFacts,
        },
      });
      // A parameter's declared type is what a receiver written as that parameter holds, the same fact a method's
      // parameters carry for `receiverTypeOf`.
      const enclosing =
        typeof ownerFacts['enclosingClass'] === 'string' ? ownerFacts['enclosingClass'] : undefined;
      const ownerKey =
        enclosing === undefined || enclosing.length === 0 ? 'init' : `${enclosing}.init`;
      for (const [parameterIndex, parameter] of parameters.entries()) {
        if (parameter.type === undefined) continue;
        captures.push({
          tag: CAPTURE_TAGS.VARIABLE_DEF,
          text: parameter.name,
          startLine,
          endLine: node.endPosition.row + 1,
          startByte: node.startIndex,
          endByte: node.endIndex,
          name: parameter.name,
          properties: {
            filePath: this.filePath,
            parameterIndex: String(parameterIndex),
            parameterOwner: ownerKey,
            parameterType: parameter.type,
          },
        });
      }
    } else if (nodeType === 'subscript_declaration') {
      const ownerFacts = this.swiftOwnerFacts(node);
      captures.push({
        tag: CAPTURE_TAGS.METHOD_DEF,
        text: sourceText,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        startByte: node.startIndex,
        endByte: node.endIndex,
        name: 'subscript',
        properties: { filePath: this.filePath, ...ownerFacts },
      });
    } else if (nodeType === 'deinit_declaration') {
      const deinitToken = childrenOf(node).find((child) => child.type === 'deinit');
      captures.push({
        tag: CAPTURE_TAGS.METHOD_DEF,
        text: sourceText,
        startLine: (deinitToken?.startPosition.row ?? node.startPosition.row) + 1,
        endLine: node.endPosition.row + 1,
        startByte: deinitToken?.startIndex ?? node.startIndex,
        endByte: deinitToken?.endIndex ?? node.endIndex,
        name: 'deinit',
        properties: {
          filePath: this.filePath,
          ...this.swiftOwnerFacts(node),
        },
      });
    }

    // **A member access is a use of the declaration that selects it.** `IDENTIFIERS.SEQUENCE.rawValue`,
    // `DecodingError.invalidType` and `DER.Error.invalidDERFormat` are navigation expressions rather than calls, and
    // Swift emitted no reference for one: the types they select from were reported dead while live code named them.
    // A call's callee is skipped here because the call capture already records it.
    else if (nodeType === 'navigation_expression') {
      const isCallee =
        node.parent?.type === 'call_expression' && namedChildrenOf(node.parent)[0] === node;
      if (!isCallee) {
        const suffix = namedChildrenOf(node).find((child) => child.type === 'navigation_suffix');
        const member =
          suffix === undefined
            ? undefined
            : namedChildrenOf(suffix).find((child) => child.type === 'simple_identifier');
        if (member !== undefined && member.text.length > 0) {
          captures.push({
            tag: CAPTURE_TAGS.VARIABLE_ACCESS,
            text: node.text,
            startLine: member.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            startByte: node.startIndex,
            endByte: node.endIndex,
            name: member.text,
            properties: { filePath: this.filePath },
          });
        }
      }
    }

    // Result builder attribute (@resultBuilder)
    else if (nodeType === 'attribute') {
      if (sourceText.includes('resultBuilder')) {
        // tree-sitter-swift nests the attribute inside the declaration's modifiers,
        // so the attributed declaration is the attribute's grandparent.
        const decl = node.parent?.parent;
        if (decl && decl.type === 'class_declaration') {
          const sibName =
            this.findNamedChild(decl, 'type_identifier') ??
            this.findNamedChild(decl, 'identifier') ??
            this.findNamedChild(decl, 'simple_identifier');
          if (sibName) {
            captures.push({
              tag: CAPTURE_TAGS.FUNCTION_DEF,
              text: `@resultBuilder ${sibName.text}`,
              startLine: decl.startPosition.row + 1,
              endLine: decl.endPosition.row + 1,
              startByte: sibName.startIndex,
              endByte: sibName.endIndex,
              name: sibName.text,
              properties: { isResultBuilder: 'true', filePath: this.filePath },
            });
          }
        }
      }
    }

    // **An operator declaration is invoked by syntax, not by name.** `a == b`, `a ^ b`, `a & b`, `a >> b` and
    // `a += b` call `static func ==`, `^`, `&`, `>>` and `+=` in Swift, and a walk that reads only `call_expression`
    // never sees the call: every operator declared beside its uses in `UInt128.swift` read dead while GCM's
    // `ghash ^ self.eky0` ran it. The operator token is an anonymous child of the expression node, so the capture is
    // written as a method call on the left operand the source wrote (`ghash.^`), which the resolver reads through
    // the same receiver-type arm as any other member call.
    else if (SWIFT_OPERATOR_EXPRESSIONS.has(nodeType) || nodeType === 'infix_expression') {
      const all = namedChildrenOf(node);
      const named = new Set(all);
      const tokens: string[] = [];
      // **A custom operator is a named `custom_operator` child; a built-in one is an anonymous token.** `a != b`
      // on a type that declares `static func !=` is parsed as `infix_expression` with a `custom_operator`, while
      // `a != b` on `Int` is `equality_expression` with the token inline - both spell a call to the same function.
      const custom = all.find((child) => child.type === 'custom_operator');
      if (custom !== undefined) tokens.push(custom.text.trim());
      for (const child of childrenOf(node)) {
        if (named.has(child) || child.childCount !== 0) continue;
        const token = child.text.trim();
        if (SWIFT_OPERATOR_TOKEN.test(token)) tokens.push(token);
      }
      if (tokens.length > 0) {
        const operands = all.filter((child) => child.type !== 'custom_operator');
        const left = operands[0]?.text ?? '';
        const receiver = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(left) ? left : undefined;
        for (const token of tokens) {
          // **A plain `=` is assignment syntax and a prefix `&` is an inout argument**, not overloadable operators.
          if (token === '=' || (nodeType === 'prefix_expression' && token === '&')) continue;
          captures.push({
            tag: CAPTURE_TAGS.METHOD_CALL,
            text: receiver === undefined ? token : `${receiver}.${token}`,
            startLine: node.startPosition.row + 1,
            endLine: node.endPosition.row + 1,
            startByte: node.startIndex,
            endByte: node.endIndex,
            name: token,
            properties: {
              filePath: this.filePath,
              callType: 'method',
              operatorSyntax: 'true',
              ...(receiver === undefined ? {} : { receiver }),
            },
          });
        }
      }
    }

    // **A protocol requirement is a declaration of the contract, and the call target of every witness through it.**
    // `CipherModeWorker` requires `mutating func encrypt(block:)` and `BlockModeWorker` requires `blockSize`; the
    // provider captured the protocol and none of its requirements, so a call on a protocol-typed value resolved to
    // nothing and each witness (`ECBModeWorker.encrypt`, `CBCModeWorker.decrypt`, ...) was kept alive only because
    // the type that declares it happened to be reached. The requirement is a `Method` member of the protocol: the
    // resolver finds it in the protocol's class index, and reachability joins it to every witness through the
    // existing `EXTENDS`/`IMPLEMENTS` slot rule.
    else if (nodeType === 'protocol_function_declaration') {
      const nameNode = this.findNamedChild(node, 'simple_identifier');
      if (nameNode !== null && nameNode.text.length > 0) {
        captures.push({
          tag: CAPTURE_TAGS.METHOD_DEF,
          text: sourceText,
          startLine: nameNode.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          properties: { filePath: this.filePath, ...this.swiftOwnerFacts(node) },
        });
      }
    }

    // **A typealias is a name for a type, and a receiver typed by the alias has the aliased type's members.**
    // `private typealias FactoryBox = ReplaceOnceBox<...>` types `LoggingSystem._factory`, so `self._factory.replace`
    // named a type the class map does not hold and the whole lock path of `apple/swift-log@1.6.3` read dead. The
    // resolver already follows aliases a file declares; Swift emitted none.
    else if (nodeType === 'typealias_declaration') {
      const nameNode = this.findNamedChild(node, 'type_identifier');
      if (nameNode !== null && nameNode.text.length > 0) {
        let target: string | undefined;
        for (const child of namedChildrenOf(node)) {
          if (child === nameNode) continue;
          target = this.swiftTypeNameOfNode(child);
          if (target !== undefined) break;
        }
        captures.push({
          tag: CAPTURE_TAGS.TYPE_DEF,
          text: sourceText,
          startLine: nameNode.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          properties: {
            filePath: this.filePath,
            ...(target === undefined ? {} : { aliasOf: target }),
          },
        });
      }
    }

    // Protocol declarations
    else if (nodeType === 'protocol_declaration') {
      const nameNode = this.findNamedChild(node, 'type_identifier');
      if (nameNode) {
        captures.push({
          tag: CAPTURE_TAGS.INTERFACE_DEF,
          text: sourceText,
          startLine: nameNode.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          properties: { filePath: this.filePath, ...this.swiftTypeFacts(node) },
        });
      }
    }

    // Property declarations (variables/constants)
    else if (nodeType === 'property_declaration') {
      let isLet = false;
      let nameNode: TreeSitterSyntaxNode | null = null;
      for (const child of namedChildrenOf(node)) {
        if (child.type === 'value_binding_pattern') {
          isLet = child.text === 'let';
        }
        if (child.type === 'pattern') {
          for (let j = 0; j < child.namedChildCount; j++) {
            if (child.namedChild(j).type === 'simple_identifier') {
              nameNode = child.namedChild(j);
              break;
            }
          }
        }
      }
      if (nameNode) {
        captures.push({
          tag: isLet ? CAPTURE_TAGS.CONSTANT_DEF : CAPTURE_TAGS.VARIABLE_DEF,
          text: sourceText,
          startLine: nameNode.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: nameNode.startIndex,
          endByte: nameNode.endIndex,
          name: nameNode.text,
          properties: { filePath: this.filePath, ...this.swiftOwnerFacts(node) },
        });
        // **A stored property's type is what `self.field.method()` runs on.** Recorded against the type that owns
        // it — or against the function that declares the local — so the resolver's `receiverTypeOf` can walk into
        // the field's class; the property's own capture is pushed before its type is read, which is why the map is
        // attached in `decorateCaptures` rather than here.
        const declaredType = this.swiftPropertyTypeName(node);
        if (declaredType !== undefined) {
          const scope = this.swiftPropertyScope(node);
          if (scope?.kind === 'field')
            this.recordFieldType(scope.owner, nameNode.text, declaredType);
          else if (scope?.kind === 'local')
            this.recordLocalType(scope.key, nameNode.text, declaredType);
        }
      }
    }

    // **A type position is a dependency, and Swift's reader emitted none of them.**
    //
    // `let asn: ASN1.Node`, `let flushMode: FlushMode`, `-> Logger.MetadataProvider?`: each names a type that the
    // module's own code depends on, and the only edges a declaration had were the ones a call happened to produce.
    // A type stated in an annotation was therefore dead unless somebody called one of its members, which is the
    // declaration and the use of the type system being read as unused code. The last identifier of a `user_type` is
    // the member a path names (`ASN1.Node` names `Node`), and the type arguments are walked as their own nodes.
    else if (nodeType === 'user_type') {
      let member: TreeSitterSyntaxNode | undefined;
      const segments: string[] = [];
      for (const child of namedChildrenOf(node)) {
        if (child.type === 'type_arguments') break;
        if (child.type === 'type_identifier') {
          member = child;
          segments.push(child.text);
        }
      }
      if (member !== undefined && member.text.length > 0) {
        captures.push({
          tag: CAPTURE_TAGS.TYPE_REFERENCE,
          text: node.text,
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          startByte: node.startIndex,
          endByte: node.endIndex,
          // **A qualified type keeps the path it was written with.** `Swift.Error` and `ASN1.Node` both end in a
          // segment the module may declare, and recording only `Error` resolved the standard library's protocol
          // to the local enum of the same name. The resolver reads the qualifier to tell a namespace it declares
          // from one it does not.
          name: segments.length > 1 ? segments.join('.') : member.text,
          properties: { filePath: this.filePath },
        });
      }
    }

    // Import declarations
    else if (nodeType === 'import_declaration') {
      const nameNode =
        this.findNamedChild(node, 'identifier') ?? this.findNamedChild(node, 'type_identifier');
      const importName = nameNode ? nameNode.text : sourceText.replace(/^import\s+/, '');
      captures.push({
        tag: CAPTURE_TAGS.IMPORT,
        text: importName,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        startByte: node.startIndex,
        endByte: node.endIndex,
        name: importName,
        properties: { filePath: this.filePath },
      });
    }

    // A call site. **Swift was the second language whose `Function Calls` row was `✅` and whose walk had no arm for
    // one**: `helper(label)` and `self.draw()` are both `call_expression`, and this walk knew classes, structs, enums,
    // extensions, functions, properties and imports — every declaration, and no use.
    else if (nodeType === 'call_expression') {
      this.emitCallCapture(node, captures);
    }

    // Recurse into children
    for (const child of childrenOf(node)) {
      this.walkAndCapture(child, captures);
    }
  }

  /**
   * **A binary expression before a member call is not part of the callee.** The Swift grammar parses
   * `left + self.foo()` as one `navigation_expression` whose target is an `additive_expression` and whose suffix is
   * `.foo`, so the raw callee text is `left + self.foo`: the resolver reads the receiver as `left + self`, refuses
   * it as not own-scope, and the call reaches no declaration. The same shape appears with `-` and `*`.
   * `AES.swift` and `ASN1Encoder.swift` write it in computed properties, so every helper called after a `+` in a
   * method body read dead on `krzyzanowskim/CryptoSwift@1.8.4`. The callee is rebuilt from the navigation chain with
   * the right-hand side of any binary expression kept as its receiver, and without the chain's operator prefix the
   * receiver is once again the expression the source wrote.
   */
  protected override extractCalleeText(node: TreeSitterSyntaxNode): string | undefined {
    const callee = namedChildrenOf(node)[0];
    return callee === undefined ? undefined : this.swiftCalleeText(callee);
  }

  private swiftCalleeText(node: TreeSitterSyntaxNode): string {
    if (node.type === 'navigation_expression') {
      const target = node.childForFieldName('target');
      const suffix = node.childForFieldName('suffix');
      if (target && suffix) return `${this.swiftCalleeText(target)}${suffix.text}`;
    }
    const rhs = node.childForFieldName('rhs');
    if (rhs) return this.swiftCalleeText(rhs);
    return node.text;
  }

  protected override extractCallName(node: TreeSitterSyntaxNode): string | undefined {
    const text = this.extractCalleeText(node) ?? namedChildrenOf(node)[0]?.text;
    if (text === undefined) return undefined;
    const dot = text.lastIndexOf('.');
    return dot < 0 ? text : text.slice(dot + 1);
  }

  /**
   * **A method call is a callee written as a navigation**, and a callee that is itself a call is one too.
   *
   * `builder().build()` parses as a `call_expression` whose callee is the `navigation_expression`
   * `builder().build`, and the outer call is a method call on what `builder` returns.
   */
  protected override isMethodCall(node: TreeSitterSyntaxNode): boolean {
    const callee = namedChildrenOf(node)[0];
    return callee?.type === 'navigation_expression' || callee?.type === 'call_expression';
  }

  /**
   * The argument labels a Swift call writes, beside its count.
   *
   * **Swift selects an overload by label as much as by arity.** `UInt16(truncatingIfNeeded: x)` and
   * `UInt16(bytes: x)` both pass one argument, and only the label says the first is the standard library's
   * initializer and the second the module's own `init(bytes:)`. A call that writes no label for a parameter passes
   * an empty string in its place, and a trailing closure with no argument list records no labels at all.
   */
  protected override emitCallCapture(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const before = captures.length;
    super.emitCallCapture(node, captures);
    if (captures.length === before) return;
    const suffix = namedChildrenOf(node).find((child) => child.type === 'call_suffix');
    if (suffix === undefined) return;
    const list = namedChildrenOf(suffix).find((child) => child.type === 'value_arguments');
    if (list === undefined) return;
    const labels = namedChildrenOf(list).map((argument) =>
      (argument.childForFieldName('name')?.text ?? '').replace(/:\s*$/, ''),
    );
    const capture = captures[captures.length - 1];
    if (capture === undefined) return;
    capture.properties = { ...capture.properties, argumentLabels: JSON.stringify(labels) };
  }

  /**
   * The argument count, read from `call_suffix > value_arguments` rather than from an `arguments` field.
   *
   * **The Swift grammar writes the list one level down**, exactly as Kotlin's does: a `call_suffix` that holds a
   * `value_arguments` is a call with arguments, and a `call_suffix` holding only a trailing closure states no count
   * rather than a count of zero.
   */
  protected override argumentCountOf(node: TreeSitterSyntaxNode): number | undefined {
    const suffix = namedChildrenOf(node).find((child) => child.type === 'call_suffix');
    if (suffix === undefined) return undefined;
    const list = namedChildrenOf(suffix).find((child) => child.type === 'value_arguments');
    if (list === undefined) return undefined;
    return namedChildrenOf(list).length;
  }

  // ---- Import extraction (tree-sitter AST) ----

  /**
   * Walk the AST to find and extract Swift import statements.
   * Swift imports are parsed as `import_declaration` nodes in the tree-sitter AST.
   *
   * Syntax handled:
   *   import Foundation                     // simple module
   *   import UIKit.UIViewController          // submodule
   *   import class UIKit.UIView              // scoped class import
   *   import func Darwin.sqrt                // scoped function import
   */
  protected override walkForImports(node: TreeSitterSyntaxNode, imports: ParsedImport[]): void {
    if (node.type === 'import_declaration') {
      this.extractSwiftImport(node, imports);
      return; // Don't recurse into import children
    }

    for (const child of childrenOf(node)) {
      this.walkForImports(child, imports);
    }
  }

  /**
   * Extract import details from a Swift `import_declaration` AST node.
   * Collects identifier parts to build the module path and extracts
   * the final segment as the import name.
   */
  private extractSwiftImport(node: TreeSitterSyntaxNode, imports: ParsedImport[]): void {
    const lineNumber = node.startPosition.row + 1;

    // Collect all identifier parts (e.g. UIKit, UIViewController for import UIKit.UIViewController)
    const parts: string[] = [];
    for (const child of namedChildrenOf(node)) {
      if (
        child.type === 'type_identifier' ||
        child.type === 'identifier' ||
        child.type === 'simple_identifier'
      ) {
        parts.push(child.text);
      }
    }

    if (parts.length === 0) return;

    const sourcePath = parts.join('.');
    // tree-sitter-swift may emit the dotted path as a single type_identifier,
    // so take the last dot-segment as the import name.
    const lastName = sourcePath.split('.').pop()!;
    imports.push({ source: sourcePath, names: [lastName], type: 'named', lineNumber });
  }

  // Fallbacks
  public override fallbackParse(source: string, filePath: string): UnifiedCapture[] {
    const captures: UnifiedCapture[] = [];
    let m: RegExpExecArray | null;

    // Functions: func name(params) -> ReturnType { }
    const funcRegex = /func\s+(\w+)\s*\(/g;
    while ((m = funcRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.FUNCTION_DEF,
        text: m[1]!,
        startLine: this.ln(source, m.index),
        endLine: this.ln(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { filePath },
      });
    }

    // Classes: class Name: SuperClass { }
    const clRegex = /class\s+(\w+)\s*(?::\s*(\w+))?/g;
    while ((m = clRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.CLASS_DEF,
        text: `class ${m[1]!}`,
        startLine: this.ln(source, m.index),
        endLine: this.ln(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { baseClasses: m[2] ?? '', filePath },
      });
    }

    // Structs: struct Name: Protocol { }
    const stRegex = /struct\s+(\w+)\s*(?::\s*(\w+))?/g;
    while ((m = stRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.STRUCT_DEF,
        text: `struct ${m[1]!}`,
        startLine: this.ln(source, m.index),
        endLine: this.ln(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { baseClasses: m[2] ?? '', filePath },
      });
    }

    // Protocols (interfaces): protocol Name { }
    const protRegex = /protocol\s+(\w+)/g;
    while ((m = protRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.INTERFACE_DEF,
        text: `protocol ${m[1]!}`,
        startLine: this.ln(source, m.index),
        endLine: this.ln(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { filePath },
      });
    }

    // Enums: enum Name: Type { }
    const enumRegex = /enum\s+(\w+)/g;
    while ((m = enumRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.ENUM_DEF,
        text: `enum ${m[1]!}`,
        startLine: this.ln(source, m.index),
        endLine: this.ln(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { filePath },
      });
    }

    // Extensions: extension Type: Protocol { }
    const extRegex = /extension\s+(\w+)/g;
    while ((m = extRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.CLASS_DEF,
        text: `extension ${m[1]!}`,
        startLine: this.ln(source, m.index),
        endLine: this.ln(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { isExtension: 'true', filePath },
      });
    }

    // Variables: var/let name: Type = value
    const varRegex = /(?:var|let)[ \t]+(\w{1,128})(?:[ \t]*:[^\n=]{0,256})?[ \t]*=/g;
    while ((m = varRegex.exec(source)) !== null) {
      const tag = m[0].startsWith('let') ? CAPTURE_TAGS.CONSTANT_DEF : CAPTURE_TAGS.VARIABLE_DEF;
      captures.push({
        tag,
        text: m[1]!,
        startLine: this.ln(source, m.index),
        endLine: this.ln(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { filePath },
      });
    }

    // Imports: import Foundation
    const impRegex = /import\s+(\w+)/g;
    while ((m = impRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.IMPORT,
        text: m[1]!,
        startLine: this.ln(source, m.index),
        endLine: this.ln(source, m.index + m[0].length),
        startByte: m.index,
        endByte: m.index + m[0].length,
        name: m[1]!,
        properties: { filePath },
      });
    }

    return captures.sort((a, b) => a.startLine - b.startLine || a.startByte - b.startByte);
  }

  public override fallbackExtractImports(source: string): ParsedImport[] {
    const imports: ParsedImport[] = [];
    let m: RegExpExecArray | null;

    // import ModuleName
    // import class Module.Submodule
    const impRegex =
      /import\s+(?:class\s+|func\s+|typealias\s+|struct\s+|enum\s+|protocol\s+|let\s+|var\s+)?(\w+(?:\.\w+)*)/g;
    while ((m = impRegex.exec(source)) !== null) {
      const parts = m[1]!.split('.');
      imports.push({
        source: m[1]!,
        names: [parts[parts.length - 1]!],
        type: 'named',
        lineNumber: this.ln(source, m.index),
      });
    }

    return imports;
  }

  public override fallbackIsExported(source: string, symbolName: string): boolean {
    // Swift: public/internal modifiers; top-level declarations are internal by default
    const s = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(
      `(?:public|open)\\s+func\\s+${s}\\b|(?:public|open)\\s+class\\s+${s}\\b|(?:public|open)\\s+struct\\s+${s}\\b|(?:public|open)\\s+var\\s+${s}\\b|(?:public|open)\\s+let\\s+${s}\\b`,
    ).test(source);
  }

  // ---- Type and visibility facts ----

  /** The access modifier a Swift declaration writes: public, open, private, fileprivate or internal. */
  private swiftVisibilityOf(node: TreeSitterSyntaxNode): string | undefined {
    const modifiers = this.findNamedChild(node, 'modifiers');
    if (modifiers === null) return undefined;
    for (const child of namedChildrenOf(modifiers)) {
      if (child.type !== 'visibility_modifier') continue;
      const text = child.text.trim();
      if (text.length > 0) return text;
    }
    return undefined;
  }

  /** Whether the nearest enclosing declaration is an `extension` marked `public` or `open`. */
  private swiftInPublicExtension(node: TreeSitterSyntaxNode): boolean {
    let parent = node.parent;
    while (parent !== null) {
      if (parent.type === 'class_declaration') {
        if (this.swiftTypeKeyword(parent) !== 'extension') return false;
        const modifiers = this.findNamedChild(parent, 'modifiers');
        if (modifiers === null) return false;
        return this.swiftModifierIsPublic(modifiers);
      }
      parent = parent.parent;
    }
    return false;
  }

  /** Whether a `modifiers` node writes `public` or `open`. */
  private swiftModifierIsPublic(modifiers: TreeSitterSyntaxNode): boolean {
    for (const child of namedChildrenOf(modifiers)) {
      if (child.type !== 'visibility_modifier') continue;
      if (child.text.trim() === 'public' || child.text.trim() === 'open') return true;
    }
    return false;
  }

  /** The types a declaration conforms to or inherits from: `class CBC: BlockMode` names BlockMode. */
  private swiftInheritedNames(node: TreeSitterSyntaxNode): string | undefined {
    const names: string[] = [];
    for (const child of namedChildrenOf(node)) {
      if (child.type !== 'inheritance_specifier') continue;
      const userType = this.findNamedChild(child, 'user_type');
      const nameNode = userType === null ? null : this.findNamedChild(userType, 'type_identifier');
      if (nameNode !== null && nameNode.text.length > 0) names.push(nameNode.text);
    }
    return names.length === 0 ? undefined : names.join(',');
  }

  /** The type a declaration is written inside, or undefined for a top-level declaration. */
  private swiftEnclosingTypeName(node: TreeSitterSyntaxNode): string | undefined {
    let parent = node.parent;
    while (parent !== null) {
      // **A declaration nested in a function is local, not a member.** Stopping at the function boundary keeps a
      // `let value: Foo = …` inside a body from being filed as the enclosing class's `value` field, and a nested
      // `func helper()` from being filed as a member of the class around the function.
      if (
        parent.type === 'function_declaration' ||
        parent.type === 'init_declaration' ||
        parent.type === 'deinit_declaration'
      ) {
        return undefined;
      }
      if (parent.type === 'class_declaration' || parent.type === 'protocol_declaration') {
        if (parent.type === 'class_declaration') {
          const keyword = this.swiftTypeKeyword(parent);
          if (keyword === 'extension') {
            return this.swiftExtensionTargetName(parent)?.text;
          }
        }
        const direct = this.findNamedChild(parent, 'type_identifier');
        if (direct !== null) return direct.text;
        const userType = this.findNamedChild(parent, 'user_type');
        if (userType !== null) {
          const named = this.findNamedChild(userType, 'type_identifier');
          return named?.text;
        }
        return undefined;
      }
      parent = parent.parent;
    }
    return undefined;
  }

  /** Whether a declaration lives inside a function body or another function. */
  private swiftIsLocalDeclaration(node: TreeSitterSyntaxNode): boolean {
    let parent = node.parent;
    while (parent !== null) {
      if (parent.type === 'class_declaration') return false;
      if (
        parent.type === 'function_declaration' ||
        parent.type === 'init_declaration' ||
        parent.type === 'deinit_declaration'
      ) {
        return true;
      }
      parent = parent.parent;
    }
    return false;
  }

  /** What a Swift type declaration says about its inherited names and its visibility. */
  private swiftTypeFacts(node: TreeSitterSyntaxNode): Record<string, string> {
    return this.swiftFacts(node);
  }

  /** What a member declaration says about its enclosing type and its visibility. */
  private swiftOwnerFacts(node: TreeSitterSyntaxNode): Record<string, string> {
    const enclosingType = this.swiftEnclosingTypeName(node);
    return {
      ...(enclosingType === undefined ? {} : { enclosingClass: enclosingType }),
      ...this.swiftFacts(node),
    };
  }

  private swiftFacts(node: TreeSitterSyntaxNode): Record<string, string> {
    const inherited = this.swiftInheritedNames(node);
    const visibility = this.swiftVisibilityOf(node);
    return {
      ...(inherited === undefined ? {} : { baseClasses: inherited }),
      ...(visibility === undefined ? {} : { visibility }),
    };
  }

  // ---- Declared types of properties, locals and parameters ----

  /**
   * The simple type name a Swift type node writes, or undefined when it names no single class.
   *
   * **Only `user_type` and the optional wrappers around it name one.** `[UInt8]` is an array and `(A) -> B` is a
   * function: a receiver declared with either has no class whose members the walk could look up, so both refuse
   * rather than hand the resolver the first capitalised name inside them. A qualified name keeps its last segment:
   * `Logger.MetadataProvider?` holds a `MetadataProvider`.
   */
  private swiftTypeNameOfNode(node: TreeSitterSyntaxNode): string | undefined {
    if (node.type === 'user_type') {
      let member: TreeSitterSyntaxNode | undefined;
      for (const child of namedChildrenOf(node)) {
        if (child.type === 'type_arguments') break;
        if (child.type === 'type_identifier') member = child;
      }
      return member?.text;
    }
    if (node.type !== 'optional_type' && node.type !== 'implicitly_unwrapped_optional') {
      return undefined;
    }
    for (const child of namedChildrenOf(node)) {
      const inner = this.swiftTypeNameOfNode(child);
      if (inner !== undefined) return inner;
    }
    return undefined;
  }

  /** The declared type a `type_annotation` names, through a straight call or an initializer construction. */
  private swiftPropertyTypeName(node: TreeSitterSyntaxNode): string | undefined {
    const annotation = this.findNamedChild(node, 'type_annotation');
    if (annotation !== null) {
      for (const child of namedChildrenOf(annotation)) {
        const named = this.swiftTypeNameOfNode(child);
        if (named !== undefined) return named;
      }
      return undefined;
    }
    // `private let lock = ReadWriteLock()` states its type through the construction; a call to a lowercase global
    // function returns something the source did not write down, so the initialiser names a type only when its
    // callee starts with a capital — Swift's own spelling convention for types.
    const value = node.childForFieldName('value');
    if (value === null || value.type !== 'call_expression') return undefined;
    const callee = namedChildrenOf(value)[0];
    const text = callee?.type === 'simple_identifier' ? callee.text : undefined;
    if (text !== undefined && /^[A-Z][A-Za-z0-9_]*$/.test(text)) return text;
    return undefined;
  }

  /**
   * Where a `property_declaration` writes its name: on the enclosing type as a stored property, or inside the
   * function whose body declares it as a local. The walk stops at whichever declaration it meets first, because a
   * function nested in a type is the boundary between a field and a local.
   */
  private swiftPropertyScope(
    node: TreeSitterSyntaxNode,
  ): { kind: 'field'; owner: string } | { kind: 'local'; key: string } | undefined {
    let parent = node.parent;
    while (parent !== null) {
      if (parent.type === 'class_declaration') {
        const owner =
          this.swiftTypeKeyword(parent) === 'extension'
            ? this.swiftExtensionTargetName(parent)?.text
            : this.findNamedChild(parent, 'type_identifier')?.text;
        return owner === undefined ? undefined : { kind: 'field', owner };
      }
      if (parent.type === 'function_declaration' || parent.type === 'init_declaration') {
        const nameNode = this.findNamedChild(parent, 'simple_identifier');
        if (nameNode === null) return undefined;
        const container = this.swiftEnclosingTypeName(parent);
        const ownerKey =
          container === undefined || container.length === 0
            ? nameNode.text
            : `${container}.${nameNode.text}`;
        // **The function's name line**, the same line its capture carries as `startLine` after attributes are
        // skipped — a local filed under the attribute line would never match the method's decoration.
        return { kind: 'local', key: `${ownerKey}\u0000${nameNode.startPosition.row + 1}` };
      }
      parent = parent.parent;
    }
    return undefined;
  }

  /** File a stored property's type under its type. */
  private recordFieldType(owner: string, field: string, type: string): void {
    let fields = this.classFieldTypes.get(owner);
    if (fields === undefined) {
      fields = new Map();
      this.classFieldTypes.set(owner, fields);
    }
    const known = fields.get(field);
    if (known !== undefined && known !== type) fields.delete(field);
    else fields.set(field, type);
  }

  /** File a local's declared type under the function that declares it. */
  private recordLocalType(key: string, name: string, type: string): void {
    let locals = this.localTypes.get(key);
    if (locals === undefined) {
      locals = new Map();
      this.localTypes.set(key, locals);
    }
    const known = locals.get(name);
    if (known !== undefined && known !== type) locals.delete(name);
    else locals.set(name, type);
  }

  /** The parameters a `function_declaration` writes, with their argument labels and defaults. */
  private swiftParameters(
    node: TreeSitterSyntaxNode,
  ): { name: string; type: string | undefined; label: string; hasDefault: boolean }[] {
    const parameters: {
      name: string;
      type: string | undefined;
      label: string;
      hasDefault: boolean;
    }[] = [];
    let current:
      { name: string; type: string | undefined; label: string; hasDefault: boolean } | undefined;
    for (const child of childrenOf(node)) {
      if (child.type === 'parameter') {
        const identifiers = namedChildrenOf(child).filter((c) => c.type === 'simple_identifier');
        // `func f(_ x: Int)` writes two identifiers (the label and the name); `func f(x: Int)` writes one. The
        // internal name a call does not write is the last of them, and `_` alone declares nothing usable.
        const name = identifiers[identifiers.length - 1]?.text;
        if (name === undefined || name === '_') {
          current = undefined;
          continue;
        }
        let type: string | undefined;
        for (const part of namedChildrenOf(child)) {
          if (part.type === 'simple_identifier') continue;
          type = this.swiftTypeNameOfNode(part);
          if (type !== undefined) break;
        }
        const external = child.childForFieldName('external_name')?.text ?? name;
        current = { name, type, label: external === '_' ? '' : external, hasDefault: false };
        parameters.push(current);
        continue;
      }
      // **A default value is a sibling of the parameter it belongs to.** The grammar writes `radix: Int = 10` as
      // the `parameter` node followed by `=` and the value, so a walk that only read the parameter nodes saw no
      // `=`. A call may omit a trailing defaulted argument, and this is what tells the construction arm so.
      if (child.type === '=' && current !== undefined) current.hasDefault = true;
    }
    return parameters;
  }

  /**
   * A Swift function declaration's name and the position it is written at.
   *
   * **An operator declaration has no identifier**, and the provider skipped every one of them: `public static
   * func &<<(left:right:)` and `public static func +=(a:b:)` were never nodes, so a call written in their bodies
   * was never an edge and the internal helpers only they call read dead on `krzyzanowskim/CryptoSwift@1.8.4` -
   * `shiftedLeft`, `shiftLeft` and their right-hand twins live nowhere else. The name is the source between `func`
   * and the first `(` with any generic clause dropped, because the grammar splits some operators into a
   * `custom_operator` token plus an `ERROR` (`&<<` arrives as `&<` and a stray `<`).
   */
  private swiftFunctionName(node: TreeSitterSyntaxNode): {
    text: string;
    startLine: number;
    startByte: number;
    endByte: number;
  } | null {
    const identifier =
      this.findNamedChild(node, 'simple_identifier') ?? this.findNamedChild(node, 'identifier');
    if (identifier !== null) {
      return {
        text: identifier.text,
        startLine: identifier.startPosition.row + 1,
        startByte: identifier.startIndex,
        endByte: identifier.endIndex,
      };
    }
    const operatorName = this.swiftOperatorName(node);
    if (operatorName === undefined) return null;
    const funcToken = childrenOf(node).find((child) => child.type === 'func');
    if (funcToken === undefined) return null;
    const relative = node.text.indexOf(operatorName, funcToken.endIndex - node.startIndex);
    const startByte = node.startIndex + (relative < 0 ? 0 : relative);
    const before = node.text.slice(0, relative < 0 ? 0 : relative);
    return {
      text: operatorName,
      startLine: node.startPosition.row + 1 + (before.match(/\n/g) ?? []).length,
      startByte,
      endByte: startByte + operatorName.length,
    };
  }

  /**
   * The operator a `function_declaration` declares, or `undefined` for a named function.
   *
   * `func == <T>(…)`, `func +(a:b:)` and `func &<<(left:right:)` write no identifier: the name is the source
   * between `func` and the first `(` with the generic clause removed. The grammar tokenizes the first two as
   * anonymous tokens and splits `&<<` into a `custom_operator` plus an `ERROR`, so the source text is the one
   * reading that survives all three.
   */
  private swiftOperatorName(node: TreeSitterSyntaxNode): string | undefined {
    const funcToken = childrenOf(node).find((child) => child.type === 'func');
    if (funcToken === undefined) return undefined;
    const afterFunc = node.text.slice(funcToken.endIndex - node.startIndex);
    const paren = afterFunc.indexOf('(');
    if (paren < 0) return undefined;
    const head = afterFunc.slice(0, paren).trim();
    // **An operator may contain `<` and `>`.** Treating the first `<` as the start of a generic clause turned
    // `func &<<(lhs:rhs:)` into `&` and `func <=(…)` into an empty name; a generic clause is written after a named
    // function (`name<T>`) or after whitespace following an operator (`+ <T>`), never by the operator's own `<`.
    const name = /^[A-Za-z_$]/.test(head)
      ? head.replace(/<[\s\S]*$/, '').trim()
      : head.replace(/\s+<[\s\S]*$/, '').trim();
    return name.length === 0 ? undefined : name;
  }

  /** The type a `function_declaration` writes after its parameter list, when it writes one. */
  private swiftReturnType(node: TreeSitterSyntaxNode): string | undefined {
    for (const child of namedChildrenOf(node)) {
      if (child.type === 'simple_identifier' || child.type === 'parameter') continue;
      const named = this.swiftTypeNameOfNode(child);
      if (named !== undefined) return named;
    }
    return undefined;
  }

  /**
   * Attach the facts collected while walking: a type's field types and a function's locals and return type.
   *
   * Both are properties on the declaration the resolver already builds its class index from, so no extra symbol
   * node and no extra edge: `receiverTypeOf` reads `fieldTypes` off the class and `localTypes` off the method.
   */
  protected override decorateCaptures(captures: UnifiedCapture[]): UnifiedCapture[] {
    for (const capture of captures) {
      const name = capture.name;
      if (name === undefined) continue;
      if (
        capture.tag === CAPTURE_TAGS.CLASS_DEF ||
        capture.tag === CAPTURE_TAGS.STRUCT_DEF ||
        capture.tag === CAPTURE_TAGS.ENUM_DEF ||
        capture.tag === CAPTURE_TAGS.INTERFACE_DEF
      ) {
        const fields = this.classFieldTypes.get(name);
        if (fields !== undefined && fields.size > 0) {
          capture.properties = {
            ...capture.properties,
            fieldTypes: JSON.stringify(Object.fromEntries(fields)),
          };
        }
        continue;
      }
      if (capture.tag === CAPTURE_TAGS.FUNCTION_DEF || capture.tag === CAPTURE_TAGS.METHOD_DEF) {
        const container = capture.properties?.['enclosingClass'];
        const ownerKey =
          typeof container === 'string' && container.length > 0 ? `${container}.${name}` : name;
        const locals = this.localTypes.get(`${ownerKey}\u0000${capture.startLine}`);
        if (locals !== undefined && locals.size > 0) {
          capture.properties = {
            ...capture.properties,
            localTypes: JSON.stringify(Object.fromEntries(locals)),
          };
        }
      }
    }
    this.classFieldTypes.clear();
    this.localTypes.clear();
    return super.decorateCaptures(captures);
  }

  // ---- Utility helpers ----

  /**
   * Find the first named child with the given type.
   */
  protected findNamedChild(node: TreeSitterSyntaxNode, type: string): TreeSitterSyntaxNode | null {
    for (const child of namedChildrenOf(node)) {
      if (child.type === type) return child;
    }
    return null;
  }

  private ln(source: string, offset: number): number {
    return lineOf(source, offset);
  }
}
