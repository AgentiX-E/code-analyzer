// @code-analyzer/analyzer — TypeScript Tree-sitter Provider
// Replaces regex-based parsing with tree-sitter AST for 99.9%+ accuracy.

import { CAPTURE_TAGS } from '@code-analyzer/shared';

import { collectCLikeTaint } from './base-c-like.js';
import { FUNCTION_SCOPED_CONSTANTS } from './constant-fold.js';
import { MEMBER_CALLEE_CONTAINERS } from './container-calls.js';
import { JSDOC_MARKERS } from './doc-comment-markers.js';
import { readDocComments } from './doc-comments.js';
import { lineOf } from './line-index.js';
import { childrenOf, namedChildrenOf } from './syntax-children.js';
import { cursorNode, walkPreOrder } from './syntax-cursor.js';
import { C_FAMILY_CALL_NODE_TYPES, TreeSitterBaseProvider } from './tree-sitter-base.js';
import { CALLS_OF, ELEMENT_OF, ownerKeyOf } from '../resolution/receiver-types.js';

import type { ConstantDialect } from './constant-fold.js';
import type { ContainerDialect } from './container-calls.js';
import type { ParsedImport } from './provider.js';
import type { TaintCollections } from './taint-scan.js';
import type {
  NodeTypeMapping,
  TreeSitterLanguage,
  TreeSitterSyntaxNode,
} from './tree-sitter-base.js';
import type { UnifiedCapture, CaptureTag } from '@code-analyzer/shared';

const tsExtensions = ['.ts', '.tsx', '.mts', '.cts'];
const tsGlobs = ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts', '**/*.d.ts'];

/**
 * The node types this language has anything to say about.
 *
 * **Every other type in a file is skipped for the price of one `Set.has`**, which is what lets the walk read the tree
 * through a cursor instead of materialising it. The set is built from the mapping table plus the types whose arms do
 * not go through a mapping: `lexical_declaration` carries the `const`/`let` bindings, `import_statement` is a capture
 * of its own, `arrow_function` is named by the declarator above it, the parameter arm hangs off the two declarations
 * that can own parameters, and `return_statement` is the only place a value leaves a function.
 *
 * **`return_statement` was in the arm and not in this set**, so the arm never ran: the walk never stopped at a return,
 * no name was recorded as leaving, and every TypeScript callee answered "no return reads this parameter" — the one
 * answer a summary must not give by accident. An arm outside the set is a comment, not code.
 */
function captureTypesFor(
  mappings: NodeTypeMapping[],
  callNodeTypes: ReadonlySet<string>,
): ReadonlySet<string> {
  const types = new Set<string>(callNodeTypes);
  for (const mapping of mappings) types.add(mapping.nodeType);
  types.add('lexical_declaration');
  types.add('import_statement');
  types.add('arrow_function');
  types.add('function_declaration');
  types.add('method_definition');
  types.add('return_statement');
  return types;
}

/**
 * The type a declaration was annotated with, as written, or `undefined` when it carries no annotation.
 *
 * **The text and not an interpretation.** `Index`, `pkg.Index` and `Index<T>` are three different questions and the
 * caller is the one that knows how to reduce them; this returns `Index`, `pkg.Index` and `Index<T>` and lets
 * `simpleTypeName` refuse the last. The leading colon is syntax, not part of the name.
 */
/** The owner key a binding declared outside every function is filed under. */
const MODULE_SCOPE = '';

function declaredTypeOf(node: TreeSitterSyntaxNode): string | undefined {
  for (const child of namedChildrenOf(node)) {
    if (child.type !== 'type_annotation') continue;
    const text = child.text.replace(/^:\s*/, '').trim();
    return text.length === 0 ? undefined : text;
  }
  return undefined;
}

/**
 * The return type an arrow writes, as a property, or nothing.
 *
 * `declaredTypeOf` already reads a `type_annotation` child, and an arrow states its return the same way - the field is
 * called `return_type` in the grammar and the node is the same `type_annotation`, so the fact needs no second reader.
 */
function declaredReturnPropertyOf(body: TreeSitterSyntaxNode): Record<string, string> {
  const declared = declaredTypeOf(body);
  return declared === undefined ? {} : { returnType: `: ${declared}` };
}

/**
 * The path a member expression writes, as the binding a call on the name returns from.
 *
 * `ZodString.create` is `@calls:ZodString.create`, and a computed member (`handlers[name]`) or a call in the qualifier
 * (`build().create`) states no path and is refused - the two refusals every other path rule in this file makes.
 */
function memberPathOf(node: TreeSitterSyntaxNode): string | undefined {
  const object = node.childForFieldName('object');
  const property = node.childForFieldName('property');
  if (object === null || object === undefined || property === null || property === undefined) {
    return undefined;
  }
  if (object.type !== 'identifier' || property.type !== 'property_identifier') return undefined;
  return `${CALLS_OF}${object.text}.${property.text}`;
}

/**
 * The class an explicit `as ClassName` assertion names, or `undefined` for any other assertion.
 *
 * **An assertion is a type the source states, as explicit as a `:` annotation.** `const cluster = this.redis as
 * Cluster` in `redis/ioredis@5.4.2` writes the type of `cluster` directly, so recording it asks the reader no question
 * it cannot answer from the declarations it already holds. The grammar gives a plain assertion a direct
 * `type_identifier` child; every form this module must not reduce to a class name gives a different node - `as const`
 * has no type child at all, `as Array<T>` a `generic_type`, `as pkg.Type` a `nested_type_identifier` and `as string`
 * a `predefined_type`. Reading only the `type_identifier` refuses those four without guessing what they mean.
 */
function asCastTypeOf(node: TreeSitterSyntaxNode): string | undefined {
  if (node.type !== 'as_expression') return undefined;
  for (const child of namedChildrenOf(node)) {
    if (child.type === 'type_identifier') return child.text;
  }
  return undefined;
}

/**
 * The method name a `this.<method>(…)` call writes, or `undefined` for any other callee.
 *
 * **`this` rather than an arbitrary object, and a plain property rather than a computed member.** The enclosing
 * class is the only qualifier the provider can name at this point, and the reader holds the declarations that say
 * what the method returns. Every other callee - `obj.m()`, `this[m]()`, a bare `m()`, a chained `this.a.b()` - names
 * no method of the class the local is written in, so it is refused here instead of being guessed.
 */
function thisCallPathOf(node: TreeSitterSyntaxNode): string | undefined {
  const callee = node.childForFieldName('function');
  if (callee === null || callee === undefined || callee.type !== 'member_expression')
    return undefined;
  const object = callee.childForFieldName('object');
  const property = callee.childForFieldName('property');
  if (object === null || object === undefined || property === null || property === undefined) {
    return undefined;
  }
  if (object.type !== 'this' || property.type !== 'property_identifier') return undefined;
  return property.text;
}

/**
 * The class a field's initialiser constructs, when it constructs one.
 *
 * **`private other = new Box()` is a declaration**, and it names one class the way an annotation does. Anything else
 * in the initialiser - a call, a literal, a member - is a value this provider cannot reduce to a type, and the same
 * refusal the local rule makes is made here.
 */
function constructedTypeOf(node: TreeSitterSyntaxNode): string | undefined {
  for (const child of namedChildrenOf(node)) {
    if (child.type !== 'new_expression') continue;
    const callee = child.childForFieldName('constructor');
    if (callee === null || callee === undefined) return undefined;
    if (callee.type !== 'identifier') return undefined;
    return callee.text;
  }
  return undefined;
}

/**
 * Whether a parameter also declares a field. TypeScript spells that with a modifier, and the modifiers are the only
 * two the grammar allows on a parameter - an anonymous `readonly` token and a named `accessibility_modifier`.
 */
function writesField(parameter: TreeSitterSyntaxNode): boolean {
  return childrenOf(parameter).some(
    (child) => child.type === 'readonly' || child.type === 'accessibility_modifier',
  );
}

/**
 * The node types a type is written inside, and the only places this walk looks for a type reference.
 *
 * **Three anchors and not every type production.** A type is written after a `:` (`type_annotation`), on the right of
 * an alias (`type_alias_declaration`), or in the list a declaration is generic over (`type_parameters`); every other
 * spelling - a return type, a generic argument, a union - is inside one of the three, so anchoring on the compositions
 * instead would both miss `Map<string, Widget>` and read the same name twice.
 */
const TYPE_REFERENCE_ANCHORS: readonly string[] = [
  'type_annotation',
  'type_alias_declaration',
  'type_parameters',
];

/**
 * The node types whose **first named child is written rather than used**.
 *
 * **A type position both uses names and makes them.** `<T extends Widget>` reads `Widget` and declares `T`;
 * `type A = B` reads `B` and declares `A`; `{ [K in keyof T]: U }` declares `K`. A walk that collected every identifier
 * under a type would file each of those binders as a reference to a declaration nothing declares - and the grammar
 * spells a binder with exactly the node type a use has (`type_identifier`), so position is the only thing that tells
 * them apart.
 *
 * **And one member that is not a binder but is recorded elsewhere already**: `z.ZodTypeAny` is a
 * `nested_type_identifier` whose first child is the module the file imported. The import statement is the fact about
 * `z`; a reference to it here would be a second answer to a question that has one, and would file every qualified type
 * in a checkout against any symbol that happens to share the module's name.
 */
const FIRST_NAMED_CHILD_IS_NOT_A_USE: ReadonlySet<string> = new Set([
  'required_parameter',
  'optional_parameter',
  'type_parameter',
  'type_alias_declaration',
  'index_signature',
  'mapped_type_clause',
  'nested_type_identifier',
]);

export class TypeScriptProvider extends TreeSitterBaseProvider {
  /**
   * **This language's exports are `export_statement` nodes**, which is the one syntax `exportedNamesByCursor` reads.
   * The base default answers `null` so that a modifier-export language is not told its file exports nothing; this
   * provider is the one the collector was written for, so it keeps the single-pass speed.
   */
  override exportedNames(source: string): Set<string> | null {
    return this.exportStatementNames(source);
  }
  /**
   * The byte offsets already filed as a type reference during the current parse.
   *
   * **A name written once is one reference, and the anchors nest.** `type Obj = { w: Widget }` is anchored at the
   * alias *and* at the property's annotation, so the second visit would file `Widget` twice and the graph would carry
   * two `USES_TYPE` edges for one mention. The walk is pre-order, so the outer anchor always wins and the inner one is
   * dropped by identity rather than by text - two distinct `Widget`s on two lines share the text and not the offset.
   */
  private readonly emittedTypeReferences = new Set<number>();

  /**
   * The type parameters this file declares, by name.
   *
   * **A type parameter is a declaration and the walk is pre-order, so the declaration arrives first.** `(v: T)` in
   * `<T extends typeof Box>(v: T)` names the `T` declared three tokens to its left, which is not a symbol in any graph
   * and resolves to nothing - a reference that is only a lookup. **The cost of keeping it is a false edge**: a file
   * that also declares `class T` would have every mention of the type parameter filed against it.
   *
   * **Name-scoped and not lexically scoped, deliberately.** Following the annotation's ancestors to find the owner
   * that declares the name is an ancestor walk per reference with child materialisation at every step; on a 3,479
   * reference file that is the cost of the file, spent to avoid a lookup. The set is cleared per file for the same
   * reason the offsets are.
   */
  private readonly typeParameterNames = new Set<string>();

  /** The field types recorded during the current parse, by class name. **Cleared at the end of every parse.** */
  private readonly classFieldTypes = new Map<string, Map<string, string>>();

  /** The local types recorded during the current parse, by the function that declares them. Cleared with the fields. */
  private readonly localTypes = new Map<string, Map<string, string>>();

  /** The type each alias names, for the aliases whose right-hand side names one. Cleared with the fields. */
  private readonly typeAliases = new Map<string, string>();

  readonly language: string = 'typescript';
  readonly displayName: string = 'TypeScript';
  readonly extensions: string[] = tsExtensions;
  readonly globs: string[] = tsGlobs;
  readonly importSemantics = 'named' as const;

  protected override loadGrammar(): TreeSitterLanguage | null {
    // tree-sitter-typescript is a direct dependency of the analyzer, so this
    // require never throws in the bundled runtime.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const tsGrammar = require('tree-sitter-typescript') as {
      typescript: TreeSitterLanguage;
      tsx: TreeSitterLanguage;
    };
    return tsGrammar.typescript;
  }

  /** Two node types are calls in this grammar, and the walk stops nowhere else. */
  protected override callNodeTypes(): ReadonlySet<string> {
    return C_FAMILY_CALL_NODE_TYPES;
  }

  /**
   * **TypeScript documents with `/**` too, and a `//` line is still a note.**
   *
   * The grammar is the JavaScript one with annotations, so it has the same `comment` node for both forms; the language's
   * own documentation tooling recognises the doubled star alone.
   */
  protected override docCommentMarkers(): readonly string[] {
    return JSDOC_MARKERS;
  }

  protected override getNodeMappings(): NodeTypeMapping[] {
    return [
      {
        nodeType: 'function_declaration',
        captureTag: CAPTURE_TAGS.FUNCTION_DEF,
        nameChildType: 'identifier',
      },
      {
        nodeType: 'arrow_function',
        captureTag: CAPTURE_TAGS.FUNCTION_DEF,
        nameChildType: 'identifier',
      },
      {
        nodeType: 'class_declaration',
        captureTag: CAPTURE_TAGS.CLASS_DEF,
        nameChildType: 'type_identifier',
      },
      // **`abstract class` is a class**, and this grammar spells it with its own node type. See `CLASS_NODE_TYPES`.
      {
        nodeType: 'abstract_class_declaration',
        captureTag: CAPTURE_TAGS.CLASS_DEF,
        nameChildType: 'type_identifier',
      },

      {
        nodeType: 'method_definition',
        captureTag: CAPTURE_TAGS.METHOD_DEF,
        nameChildType: 'property_identifier',
      },
      {
        nodeType: 'interface_declaration',
        captureTag: CAPTURE_TAGS.INTERFACE_DEF,
        nameChildType: 'type_identifier',
      },
      {
        nodeType: 'type_alias_declaration',
        captureTag: CAPTURE_TAGS.TYPE_DEF,
        nameChildType: 'type_identifier',
      },
      {
        nodeType: 'enum_declaration',
        captureTag: CAPTURE_TAGS.ENUM_DEF,
        nameChildType: 'identifier',
      },
      {
        nodeType: 'variable_declaration',
        captureTag: CAPTURE_TAGS.VARIABLE_DEF,
        nameChildType: 'identifier',
      },
      { nodeType: 'decorator', captureTag: CAPTURE_TAGS.DECORATOR, useFirstNamedChild: true },
      { nodeType: 'comment', captureTag: CAPTURE_TAGS.DOCSTRING, useFirstNamedChild: true },
    ];
  }

  // ---- Override walk-and-capture for TypeScript-specific logic ----

  /**
   * Every identifier under `node`, in document order.
   *
   * **A cursor pass, because this is asked once per call argument** - and an argument is often an expression with a
   * dozen nodes in it, of which at most a few are identifiers. The nodes it does collect are materialised; the rest are
   * a string comparison each.
   */
  private namesIn(node: TreeSitterSyntaxNode): TreeSitterSyntaxNode[] {
    const out: TreeSitterSyntaxNode[] = [];
    walkPreOrder(node, (type, _depth, cursor) => {
      if (type === 'identifier') out.push(cursorNode<TreeSitterSyntaxNode>(cursor));
    });
    return out;
  }

  /**
   * Every name a type position writes, as a `type.reference` capture.
   *
   * **The grammar spells a use and a declaration with the same node type**, so this walk follows the structure rather
   * than the text: an identifier under a type is a use unless it is the first named child of a production that writes
   * one (`FIRST_NAMED_CHILD_IS_NOT_A_USE`), and what has already been filed is remembered by byte offset so a nested
   * anchor cannot file the same name twice.
   *
   * **A `predefined_type` names nothing and is skipped as a subtree**, which is why `string` is absent from the edges:
   * a reference to it would be a mention of a declaration no file makes, and every consumer of a mention would have to
   * learn to ignore the same eleven words.
   */
  private captureTypeReferences(anchor: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const visit = (node: TreeSitterSyntaxNode): void => {
      const type = node.type;
      if (type === 'predefined_type') return;
      if (type === 'type_identifier' || type === 'identifier') {
        this.emitTypeReference(node, captures);
        return;
      }
      const written = FIRST_NAMED_CHILD_IS_NOT_A_USE.has(type)
        ? namedChildrenOf(node)[0]
        : undefined;
      for (const child of childrenOf(node)) {
        if (written !== undefined && child.startIndex === written.startIndex) {
          // **The one written name that is remembered rather than only skipped**, because it is what keeps a reference
          // to it out of the graph: see `typeParameterNames`.
          if (type === 'type_parameter') this.typeParameterNames.add(child.text);
          continue;
        }
        visit(child);
      }
    };
    visit(anchor);
  }

  /** One name, once, as the reference the kind `type` was declared for. */
  private emitTypeReference(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    if (this.typeParameterNames.has(node.text)) return;
    if (this.emittedTypeReferences.has(node.startIndex)) return;
    this.emittedTypeReferences.add(node.startIndex);
    captures.push(this.buildCapture(node, CAPTURE_TAGS.TYPE_REFERENCE, node));
  }

  /**
   * Every capture this language emits, from **one cursor pass**.
   *
   * **The walk this replaced materialised every node in the file in order to compare its type against a mapping
   * table.** A file of 700 lines holds about 6 000 nodes and emits about 60 captures, so 99 % of that materialisation
   * was spent deciding not to look. Measured on this repository's own TypeScript, the capture and import walks were
   * **18 % of a full index** between them.
   *
   * **The set below is what makes it cheap**: a node whose type is not in it costs one `Set.has` and no node object,
   * which is the only way a cursor is faster than the array it replaces - a cursor that yields nodes is twice as slow.
   */
  protected override walkAndCapture(root: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const mappings = this.getNodeMappings();
    const wanted = this.captureTypes(mappings);

    walkPreOrder(
      root,
      (nodeType, _depth, cursor) => {
        if (!wanted.has(nodeType)) return;
        this.captureNode(cursorNode<TreeSitterSyntaxNode>(cursor), nodeType, mappings, captures);
      },
      this.opaqueSubtrees(),
    );
  }

  /**
   * The node types this walk stops at.
   *
   * **A dialect that sees productions this grammar does not adds them here**, and its arms go in `captureExtra`.
   * Splitting the set from the arms is what keeps the walk a traversal: a type outside the set is never materialised.
   */
  protected captureTypes(mappings: NodeTypeMapping[]): ReadonlySet<string> {
    // **One extra type, and it is not in the mapping table on purpose.** `app.use = function use() {}` defines a
    // function, but the name it defines comes from the left of the assignment rather than from a child of the
    // function, so no row of a `nodeType → nameChildType` table can express it. The walk stops at the assignment and
    // the arm in `captureNode` reads both halves.
    //
    // **And two more, for the same reason one layer down: a field's declared type lives on a node no mapping row
    // describes.** `index: Index;` is a `public_field_definition` whose name is a `property_identifier` and whose type
    // is a sibling `type_annotation`, so a table of `nodeType → nameChildType` cannot carry the second half. Without
    // the type the resolver cannot answer `this.index.buildIndex()`, which is the shape that made two receiver
    // relaxations fail their own measurement in iteration 42.
    //
    // **The fourth is the other spelling of a named function.** `const convertMap = function (input) {…}` is a
    // declaration of `convertMap`, and no row of the table can say so, because a `function_expression` has no name of
    // its own and the name it takes comes from the `variable_declarator` above it. Without this the constant was the
    // only capture, so the body had no declaration to belong to: `redis/ioredis@5.4.2` writes **15** of its argument
    // and reply transformers this way, and none of them was a caller in the graph.
    return new Set([
      ...captureTypesFor(mappings, this.callNodeTypes()),
      'assignment_expression',
      'public_field_definition',
      'property_signature',
      'function_expression',
      'method_signature',
      'abstract_method_signature',
      'variable_declarator',
      'for_in_statement',
      // **A class expression, which no mapping row can describe**: the node has a `name` field and the *keyword* it
      // starts with has the same node type and no name at all, so a `nodeType → nameChildType` row captures both and
      // names the second one `class`. The arm below reads the field and skips the token.
      'class',
      // **And the three anchors a type is written inside.** `type.reference` was a reference kind with no producer:
      // the mapping in `captureTagToReferenceKind` was right and nothing ever emitted the tag, so a 3,479-reference
      // TypeScript file held **zero** type references and no edge could follow from one.
      ...TYPE_REFERENCE_ANCHORS,
    ]);
  }

  /**
   * A dialect's own arms, applied to every node this walk stops at, before the TypeScript ones.
   *
   * **This is a hook rather than an override of the walk** because the walk no longer calls itself: a subclass that
   * replaced the walk was reached once per node through dynamic dispatch, and a subclass that replaces this is reached
   * the same way - which is the property ArkTS's four cases exist to check.
   */
  protected captureExtra(
    _node: TreeSitterSyntaxNode,
    _nodeType: string,
    _captures: UnifiedCapture[],
  ): void {
    // TypeScript itself has nothing beyond its mapping table.
  }

  /**
   * What this language has to say about one node.
   *
   * **Separated from the walk so the walk is a traversal and nothing else.** The arms below are unchanged - this is the
   * body the recursive walk ran, with the recursion removed and the two values it used to read from the node handed to
   * it instead.
   */
  private captureNode(
    node: TreeSitterSyntaxNode,
    nodeType: string,
    mappings: NodeTypeMapping[],
    captures: UnifiedCapture[],
  ): void {
    this.captureExtra(node, nodeType, captures);

    // **What this declaration says it returns, read before the branch that captures it.** The property is attached to
    // the capture afterwards, by line, because the arms below build captures in six different places and a fact that
    // belongs to the declaration should not have to be repeated in each of them.
    if (nodeType === 'method_definition' || nodeType === 'function_declaration') {
      const declaredName = this.extractNameFromNode(node);
      if (declaredName !== undefined) {
        this.recordDeclaredReturn(node, 'return_type', declaredName);
        // **And how many arguments it takes**, which is the overload's deciding fact in a language whose optional
        // parameters make the range a range rather than a number.
        this.recordDeclaredArity(node, declaredName);
      }
    }

    if (nodeType === 'assignment_expression') {
      this.captureMemberAssignment(node, captures);
      return;
    }

    // **A function expression carries no name, and the declarator above it does.** `const f = function () {…}` is the
    // same declaration `const f = () => {…}` is, and only the second one was captured — so the first was a `Constant`
    // in the graph, which no call can be attributed to and no call can resolve to.
    if (nodeType === 'function_expression') {
      this.captureBoundFunction(node, captures);
      return;
    }

    // **A class expression is a class, and its body belongs to it.** `this.Command = class CustomScriptCommand extends
    // Command { toWritable() {…} }` is how `redis/ioredis@v5.4.2` writes `Script`: without this arm the members were
    // attributed to the class lexically containing the expression, so a call inside them resolved against a class they
    // have no relation to. **The keyword token has this node type too and no name**, which is why the field is read
    // rather than the type.
    if (nodeType === 'class') {
      const nameNode = node.childForFieldName('name');
      if (nameNode !== null && nameNode !== undefined) {
        this.captureClassExpression(node, nameNode, captures);
      }
      return;
    }

    if (nodeType === 'public_field_definition' || nodeType === 'property_signature') {
      this.captureFieldDeclaration(node, captures);
      this.captureFieldFunction(node, captures);
      return;
    }

    // **A type alias names a type, and this walk filed the name and nothing else.** `export type ZodTypeAny =
    // ZodType<any, any, any>` is the only spelling `colinhacks/zod@3.23.8` uses for the parameters of its own test
    // helpers - `function checkErrors(a: z.ZodTypeAny, bad: any)` - so eight test files' `a.nullable().parse(bad)` had a
    // receiver whose type named no class. The alias is a statement and not an inference: its right-hand side either
    // names one type or it does not, and a shape (`{ x: number }`) or a union (`string | number`) names none.
    if (nodeType === 'type_alias_declaration') {
      // **No early return**: the mapping table below already emits the declaration, and this pass only adds the fact
      // that the name stands for another type.
      this.captureTypeAlias(node);
    }

    // **A name a type writes is a name the code depends on, and nothing in the graph said so.** `abstract class Class`
    // in `colinhacks/zod@3.23.8` is named exactly once, inside `<T extends typeof Class>`, and the dead-code pass -
    // which reads call edges and mention edges - reported it as dead on a library that publishes every name it
    // declares. The position is a type position; the dependency is not different from a call's.
    if (TYPE_REFERENCE_ANCHORS.includes(nodeType)) {
      this.captureTypeReferences(node, captures);
    }

    // **A local declares a type the same way a field does, and nothing recorded it.** `const _this = this`,
    // `const buffers = new MixedBuffers()` and `const chosen: Index = …` are three spellings of one fact, and a call
    // written on the name is uninformed without it: `redis/ioredis@5.4.2` writes `const _this = this` twice in
    // `cluster/index.ts` and `Redis.ts`, and **eleven** of the call pairs the TypeScript checker expects are calls on
    // such a name. The arm records the fact and emits no capture - a local is not a symbol, which is the same reason a
    // field with a type is not one.
    if (nodeType === 'variable_declarator') {
      this.captureLocalType(node);
      return;
    }

    // **A loop variable's type is the element type of what the loop iterates.** `for (const sentinel of this.sentinels)`
    // annotates nothing: the type belongs to `sentinels`, and `Sentinel[]` names `Sentinel` only to a reader that knows
    // what `[]` means for a binding made by `of`. `redis/ioredis@5.4.2` writes its failover detector this way, and the
    // three call pairs the checker expects there — `sentinel.client.disconnect(…)`, `.subscribe(…)`, `.on(…)` — were
    // unanswerable for want of one reduction.
    if (nodeType === 'for_in_statement') {
      this.captureLoopBinding(node);
      return;
    }

    // **A method a contract declares is a declaration.** `interface Respondable { resolve(result: any): void }` gives
    // every implementation a name to answer to, and a call written on a receiver whose declared type is the contract
    // reaches *this* declaration or none at all.
    if (nodeType === 'method_signature' || nodeType === 'abstract_method_signature') {
      this.captureContractMember(node, captures);
      return;
    }

    // **A method of an object literal is not a declaration, and calling it one cost this product two wrong findings.**
    // `Object.defineProperty(exports, "Promise", { get() {…}, set() {…} })` in `redis/ioredis@5.4.2` gave `lib/index.ts`
    // two module-scope symbols called `get` and `set`, and the dead-code pass reported them — a report about a
    // declaration nobody can name, because a symbol's identity here is its qualified name and an object literal's member
    // has none: two literals in one file both declaring `get` would share one name and one node.
    //
    // **They are not lost work.** An object literal is created when its enclosing statement runs, so the calls inside
    // these bodies still reach the graph as module-level calls from the file — which is the same liveness, stated as the
    // fact that is true. `vulture` and `ts-prune` never see them either; this is the one place where agreeing with the
    // competitors is agreement with the grammar.
    if (
      nodeType === 'method_definition' &&
      (node.parent?.type === 'object' || node.parent?.type === 'object_pattern')
    ) {
      return;
    }

    for (const mapping of mappings) {
      if (nodeType === mapping.nodeType) {
        // Special handling for method_definition: skip if name is 'constructor'
        if (nodeType === 'method_definition') {
          const nameChild = this.findNamedChild(node, 'property_identifier');
          if (nameChild && nameChild.text === 'constructor') {
            // Emit as constructor instead
            captures.push(this.buildCapture(node, CAPTURE_TAGS.CONSTRUCTOR_DEF, nameChild));
            break;
          }
        }

        // Special handling for variable_declaration (var / ambient declare var)
        if (nodeType === 'variable_declaration') {
          // tree-sitter-typescript emits `variable_declaration` only for `var`
          // (and ambient `declare var`); `const`/`let` produce `lexical_declaration`.
          // Every named child is a `variable_declarator`, so the tag is always
          // VARIABLE_DEF and declarators can be iterated directly.
          for (const declarator of namedChildrenOf(node)) {
            // The first named child is the binding name. Destructuring
            // (`var { a, b } = obj`) yields an object/array pattern instead of an
            // identifier, so it is skipped rather than mislabeling the RHS value.
            const nameChild = declarator.namedChild(0);
            if (nameChild.type === 'identifier') {
              captures.push(this.buildCapture(node, CAPTURE_TAGS.VARIABLE_DEF, nameChild));
            }
          }
          break;
        }

        // Special handling for arrow_function
        if (nodeType === 'arrow_function') {
          // Arrow functions are only named when bound to a `variable_declarator`
          // (e.g. `const f = () => {}`); callbacks (`.map(...)`) and IIFEs are
          // skipped because their parent is not a variable_declarator.
          const parent = node.parent;
          if (parent && parent.type === 'variable_declarator') {
            // Destructured names (`const { a } = () => {}`) leave no identifier,
            // so the name child may be absent.
            const nameChild = this.findNamedChild(parent, 'identifier');
            if (nameChild) {
              const cap = this.buildCapture(node, CAPTURE_TAGS.FUNCTION_DEF, nameChild);
              cap.properties = {
                ...cap.properties,
                arrow: 'true',
                async: String(node.text.includes('async')),
              };
              captures.push(cap);
            }
          }
          break;
        }

        // Special handling for comment (only JSDoc-style)
        if (nodeType === 'comment') {
          if (node.text.startsWith('/**')) {
            captures.push(this.buildCapture(node, CAPTURE_TAGS.DOCSTRING, node));
          }
          break;
        }

        // Default handling
        this.emitCapture(node, mapping, captures);
        break;
      }
    }

    // Also handle lexical_declaration
    if (nodeType === 'lexical_declaration') {
      for (let i = 0; i < node.namedChildCount; i++) {
        // `lexical_declaration` (`const`/`let`) holds only `variable_declarator`
        // children. The first named child of each declarator is the binding name;
        // destructuring yields an object/array pattern instead of an identifier.
        const child = node.namedChild(i);
        const nameChild = child.namedChild(0);
        const valueChild = child.namedChild(1); // value expression
        if (nameChild.type === 'identifier') {
          // **A declarator whose value is a function declares a function**, whichever of the two spellings it uses, and
          // the function arm above has already emitted that declaration. Capturing the binding a second time as a
          // `const` would give the same name two kinds - and the kind is what decides whether its body is a caller.
          const isFunction =
            valueChild?.type === 'arrow_function' || valueChild?.type === 'function_expression';
          if (!isFunction) {
            const isConst = node.text.startsWith('const');
            const tag = isConst ? CAPTURE_TAGS.CONSTANT_DEF : CAPTURE_TAGS.VARIABLE_DEF;
            captures.push(this.buildCapture(node, tag, nameChild));
          }
        }
      }
    }

    // Handle import_statement as capture
    // **A parameter is a binding too, and nothing recorded it.** `attachArgumentBindings` resolves a call's
    // arguments against the function's bindings, so a parameter passed to a callee - `inner(x)` inside
    // `function inner(x) { db.query(x) }` - was written as `-1` and could never be matched to the taint the wave
    // carries as "parameter 0 of inner". Emitting a def per parameter is what puts it in that map.
    if (nodeType === 'function_declaration' || nodeType === 'method_definition') {
      // **A declaration of either kind always carries `formal_parameters`.** Error recovery replaces the whole
      // declaration with an `ERROR` node rather than handing one over without a parameter list, so the arm reads the
      // lists it finds instead of guarding for a shape the grammar cannot produce.
      for (const params of namedChildrenOf(node).filter(
        (child) => child.type === 'formal_parameters',
      )) {
        // **The function's own name, because a parameter is filed under the function that declares it.** A method
        // belongs to its class and is spelled `Class.method`; a module-level function is spelled by its name alone,
        // which is the same identity its graph node carries.
        const ownerName = this.extractNameFromNode(node);
        for (const [parameterIndex, parameter] of namedChildrenOf(params).entries()) {
          // **A TypeScript parameter is always wrapped** - `required_parameter` or `optional_parameter` - so the name
          // is a child and never the node itself; a bare `identifier` parameter is the JavaScript grammar's shape, and
          // it is `JavaScriptProvider` that reads it. A destructured parameter has no name of its own and is skipped.
          const parameterName = namedChildrenOf(parameter).find((c) => c.type === 'identifier');
          if (parameterName) {
            // **The position, so a call site's argument can be matched to it.** `buildCapture` has no place for a
            // property, so the fields it needs are composed here rather than added to a helper every other caller
            // would then have to ignore.
            //
            // **And the declared type, which is what a call on this parameter needs.** `connectHandler(self: Redis)`
            // makes `self.get(…)` a call on a `Redis`, and without the annotation the resolver has a name and no type
            // to look a member up in - which is why `globalUnique` scored 0 of 18 claims on `redis/ioredis`.
            const capture = this.buildCapture(
              parameterName,
              CAPTURE_TAGS.VARIABLE_DEF,
              parameterName,
            );
            const parameterType = declaredTypeOf(parameter);
            // **A parameter with a modifier is also a field.** `constructor(private readonly redis: DataHandledable)`
            // writes a member the constructor body never mentions, and `this.redis.condition.subscriber.add(...)` four
            // methods later is a call three declarations deep that starts at it. Two of ioredis's constructor
            // parameters carry the six fields those calls walk through.
            if (parameterType !== undefined && writesField(parameter)) {
              this.recordFieldType(parameter, parameterName.text, parameterType);
            }
            captures.push({
              ...capture,
              properties: {
                ...capture.properties,
                parameterIndex: String(parameterIndex),
                ...(ownerName === undefined
                  ? {}
                  : {
                      parameterOwner: ownerKeyOf(capture.containerName, ownerName),
                    }),
                ...(parameterType === undefined ? {} : { parameterType }),
              },
            });
          }
        }
      }
    }

    // **The use side, which TypeScript never emitted.** It recorded a definition, a constant and a call, and nothing
    // that says a name is *used* - so the pipeline had a definition and no use to follow and produced no finding.
    if (nodeType === 'call_expression') {
      // **The call site itself is not captured here, and that is the fix rather than an omission.** This block used
      // to push a second capture for the same node - `buildCapture(node, tag, callee)` - while `walkAndCapture` also
      // called `emitCallCapture` for every call node, so **one TypeScript call site became two `CALLS` edges**: the
      // same caller, the same callee, the same line, two rows. The base class now reads the callee's own text, which
      // is the part this block existed to supply, so there is one producer instead of two.
      const args = node.child(1);
      // **Every name in an argument, not only the ones written bare.** `db.query(id + suffix)` passes taint through
      // an expression, and recording only the direct identifier children left the sink statement contributing no use -
      // a flow that stops one statement before the sink.
      for (const [argIndex, argument] of namedChildrenOf(args).entries()) {
        for (const name of this.namesIn(argument)) {
          // **The argument the name sits in.** A template literal with two substitutions is ONE argument, and without
          // this its two names were counted as two - so the taint was held to be at a position the callee has no
          // parameter for, and the flow reached no sink.
          captures.push({
            ...this.buildCapture(name, CAPTURE_TAGS.VARIABLE_ACCESS, name),
            properties: { filePath: this.filePath, argIndex: String(argIndex) },
          });
        }
      }
    }

    if (nodeType === 'return_statement') {
      // **The only place a value leaves a function.** Nothing in this provider recorded a return either, so a
      // callee's returns read no names and the caller had to assume every argument reached every result. A bare
      // `return;` names nothing, which is why the list of names can be empty and needs no guard.
      const value = namedChildrenOf(node)[0];
      if (value !== undefined) this.captureReturnAccesses(node, this.namesIn(value), captures);
    }

    if (nodeType === 'import_statement') {
      captures.push(this.buildImportCapture(node));
    }

    // Also capture call expressions (AST-based call sites)
    if (this.isCallNodeType(nodeType)) {
      this.emitCallCapture(node, captures);
    }
  }

  // ---- Import extraction ----

  /**
   * Imports, from **one cursor pass**.
   *
   * **The same change as the capture walk, for the same reason**: a file holds a handful of import statements among
   * thousands of nodes, and the walk materialised all of them to find out. Measured at **13.7 % of a full index**.
   *
   * **A static import is not descended into**, which is what the early `return` in the recursive version said: the
   * depth it was entered at is recorded, and every node below that depth is skipped until the walk climbs back out.
   */
  protected override walkForImports(root: TreeSitterSyntaxNode, imports: ParsedImport[]): void {
    /** The depth of the import statement being skipped, or -1 when nothing is being skipped. */
    let insideImport = -1;

    walkPreOrder(root, (type, depth, cursor) => {
      if (insideImport >= 0) {
        if (depth > insideImport) return;
        insideImport = -1;
      }

      if (type === 'import_statement') {
        this.extractTypeScriptImport(cursorNode<TreeSitterSyntaxNode>(cursor), imports);
        insideImport = depth;
        return;
      }

      // **A barrel is not an import, and until it was read, every name behind one was unreachable.** `colinhacks/zod`
      // publishes `parse` from `src/types.ts` through `src/external.ts` and then `src/index.ts`, so `z.parse(…)` in a
      // test file names a file that declares no `parse` at all - and the twelve call pairs the checker expects there
      // were answered by nothing. The statement to read is `export … from`, and its direction is the reverse of an
      // import's, so it is captured as itself rather than as an import.
      //
      // **The subtree is not skipped**, unlike an import's: an exported declaration can hold a dynamic `import("./x")`,
      // and closing the walk over the whole statement to read its header would lose that call.
      if (type === 'export_statement') {
        this.extractTypeScriptReexport(cursorNode<TreeSitterSyntaxNode>(cursor), imports);
        return;
      }

      // Dynamic imports: `import('x')` is a call whose callee is the `import` keyword.
      if (type === 'call_expression') {
        const node = cursorNode<TreeSitterSyntaxNode>(cursor);
        for (const child of childrenOf(node)) {
          if (child.type === 'import') {
            this.extractDynamicImport(node, imports);
            break;
          }
        }
      }
    });
  }

  private extractTypeScriptImport(node: TreeSitterSyntaxNode, imports: ParsedImport[]): void {
    let sourcePath = '';
    let importType: 'named' | 'default' | 'namespace' = 'named';
    const names: string[] = [];

    for (const child of childrenOf(node)) {
      if (child.type === 'string') {
        // Extract path from string like 'foo' or "foo"
        const raw = child.text;
        sourcePath = raw.slice(1, -1);
      }

      if (child.type === 'import_clause') {
        for (let j = 0; j < child.childCount; j++) {
          const sub = child.child(j);

          if (sub.type === 'namespace_import') {
            importType = 'namespace';
            // namespace_import (`* as ns`) always carries exactly one identifier.
            const nameNode = this.findDeepChild(sub, 'identifier');
            names.push(nameNode!.text);
          } else if (sub.type === 'named_imports') {
            importType = 'named';
            for (let k = 0; k < sub.childCount; k++) {
              const spec = sub.child(k);
              if (spec.type === 'import_specifier') {
                // An import_specifier holds the imported name and, when aliased
                // (`{ foo as bar }`), a trailing local alias — both `identifier`
                // nodes. Record the trailing identifier (the local binding),
                // matching the regex fallback. A malformed alias (`{ foo as }`)
                // leaves an empty trailing identifier, which is skipped.
                const nameNode = spec.namedChild(spec.namedChildCount - 1);
                if (nameNode.text) names.push(nameNode.text);
              }
            }
          } else {
            // The only remaining import_clause child type is `identifier` (default import).
            importType = 'default';
            names.push(sub.text);
          }
        }
      }
    }

    // Side-effect-only imports (`import 'x'` or `import {} from 'x'`) carry no
    // names and are intentionally skipped.
    if (sourcePath && names.length > 0) {
      imports.push({
        source: sourcePath,
        names,
        type: importType,
        lineNumber: node.startPosition.row + 1,
      });
    }
  }

  private extractDynamicImport(node: TreeSitterSyntaxNode, imports: ParsedImport[]): void {
    for (const child of childrenOf(node)) {
      if (child.type === 'arguments') {
        // Dynamic imports may be non-literal (`import(specifier)`), in which
        // case the arguments hold an identifier rather than a `string`.
        const strNode = this.findDeepChild(child, 'string');
        if (strNode) {
          imports.push({
            source: strNode.text.slice(1, -1),
            names: [],
            type: 'default',
            lineNumber: node.startPosition.row + 1,
          });
        }
      }
    }
  }

  /**
   * The names a file publishes on another file's behalf: `export * from "x"` and `export { a as b } from "x"`.
   *
   * **The name recorded is the name a consumer writes, and the alias is the name the target declares.** `export
   * { parse as go } from "./types"` publishes `go`; a consumer importing `go` from this file is asking the target for
   * `parse`, so both halves have to be kept. The star form records `*`, which says "whatever the target exports".
   *
   * **Three things in the grammar are deliberately not re-exports.** `export { local }` with no `from` publishes a
   * name this file already declares, and the file's own declaration index already answers it. `export * as ns` binds
   * one value - the module object - rather than the module's names, so a consumer's `ns.member(…)` is a member of a
   * *value* and belongs to the receiver-type rule, not here. And `export =` / `export default` publish a single
   * unnamed thing, which no name-based lookup can ask for.
   *
   * **The anonymous `*` is read positionally**, because the grammar makes it a token rather than a named node:
   * verified with a parser probe, not assumed - `export * from "x"` has a `*` child and no `export_clause`, while
   * `export { a }` has an `export_clause` and no `*`.
   */
  private extractTypeScriptReexport(node: TreeSitterSyntaxNode, imports: ParsedImport[]): void {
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

    // A clause with no source publishes names from this file, which the file's own index already holds.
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

  // ---- Export detection ----

  protected override checkExported(node: TreeSitterSyntaxNode, symbolName: string): boolean {
    // export statement
    if (node.type === 'export_statement') {
      // Check if any declaration inside exports this symbol
      for (const child of childrenOf(node)) {
        if (child.type === 'export_clause') {
          for (let j = 0; j < child.childCount; j++) {
            const spec = child.child(j);
            if (spec.type === 'export_specifier') {
              // `export { foo as bar }` holds two identifiers (local name and
              // alias); either may be the symbol the caller is looking for.
              // export_specifier children are always `identifier` nodes.
              for (let k = 0; k < spec.namedChildCount; k++) {
                const nameNode = spec.namedChild(k);
                if (nameNode.text === symbolName) return true;
              }
            }
          }
        }

        // export default / export const / export interface / ... — the exported
        // declaration is a direct child of the export_statement.
        const declTypes = [
          'function_declaration',
          'class_declaration',
          'abstract_class_declaration',
          'class',
          'interface_declaration',
          'type_alias_declaration',
          'enum_declaration',
          'lexical_declaration',
          'variable_declaration',
        ];
        if (declTypes.includes(child.type)) {
          let nameNode =
            this.findNamedChild(child, 'identifier') ||
            this.findNamedChild(child, 'type_identifier');
          // export const x = 1 → lexical_declaration → variable_declarator → identifier
          if (!nameNode) {
            // lexical/variable_declaration always nests its binding in a variable_declarator.
            const declarator = this.findDeepChild(child, 'variable_declarator');
            nameNode = this.findNamedChild(declarator!, 'identifier');
          }
          if (nameNode && nameNode.text === symbolName) return true;
        }
      }
      return false; // Don't keep recursing
    }

    // tree-sitter-typescript always wraps exported declarations in an
    // `export_statement` (verified for top-level, namespace, module, and ambient
    // declarations), so a bare declaration never carries an `export` prefix.
    // Recurse into children to find symbols nested inside non-export nodes.
    for (const child of childrenOf(node)) {
      if (this.checkExported(child, symbolName)) return true;
    }

    return false;
  }

  // ---- Helpers ----

  /**
   * The type a local binding declares, or `undefined` when it declares none this module can defend.
   *
   * **Three spellings, and each one is written rather than inferred.** An annotation says the type; a `new` expression
   * says the class; `= this` says the enclosing object. Anything else - `const x = compute()` - is a return type this
   * provider does not have, and a resolver that guessed it would be guessing.
   *
   * **`= this` is recorded as the enclosing class rather than as the word `this`**, because the two readings of a bare
   * `self` are already this resolver's hardest case: inside a method it is the object, and inside a free function it is
   * a parameter whose annotation is the only evidence. Resolving the alias where the class is known keeps that
   * distinction in one place.
   */
  private captureLocalType(declarator: TreeSitterSyntaxNode): void {
    // A destructuring declaration binds several names to the shape of one value, and the shape is not a declaration
    // this module can read.
    const nameNode = this.findNamedChild(declarator, 'identifier');
    if (nameNode === null) return;
    // **A binding written outside a function is visible to the whole file**, and `colinhacks/zod@3.23.8` writes its
    // entire shorthand constructor family that way - `const stringType = ZodString.create` beside the arrows that call
    // it. The owner key is empty because no function owns the declaration.
    const ownerKey = this.enclosingFunctionKeyOf(declarator) ?? MODULE_SCOPE;
    const type = this.localTypeOf(declarator);
    if (type === undefined) return;
    let bucket = this.localTypes.get(ownerKey);
    if (bucket === undefined) {
      bucket = new Map();
      this.localTypes.set(ownerKey, bucket);
    }
    // **The first declaration wins and a second one drops the name**, which is the rule every other name follows here:
    // a name bound twice with two types has no type this module can defend.
    if (bucket.has(nameNode.text) && bucket.get(nameNode.text) !== type) {
      bucket.delete(nameNode.text);
      return;
    }
    bucket.set(nameNode.text, type);
  }

  /**
   * A `for…of` binding, recorded as the *iterable* rather than a type.
   *
   * **The provider writes the path it saw and the reader resolves it**, because only the reader holds the file's
   * declarations: `this.sentinels` is a field of a class whose annotation is two nodes away, and `items` is a parameter
   * of a function declared above. Reducing the path here would file its last segment as a class name.
   *
   * Three shapes are refused, and each for its own reason: `for…in` iterates keys, and a key is a `string` in
   * TypeScript; an iterable written as an expression (`[1, 2, 3]`, `this.build()`) declares no annotation anywhere; and
   * a destructuring binding names a shape this module does not read.
   */
  private captureLoopBinding(node: TreeSitterSyntaxNode): void {
    // **The keyword is an anonymous child, not a field.** tree-sitter-typescript parses both loops into
    // `for_in_statement` and distinguishes them by a bare `of` or `in` token, which is the only place the difference is
    // written — `node.childForFieldName('operator')` answers `null` on both.
    let iteratesValues = false;
    for (const child of childrenOf(node)) {
      if (child.type === 'in') return;
      if (child.type === 'of') {
        iteratesValues = true;
        break;
      }
    }
    if (!iteratesValues) return;
    const left = node.childForFieldName('left');
    const right = node.childForFieldName('right');
    if (left === null || left === undefined || right === null || right === undefined) return;
    // **The binding is a bare `identifier`**, with `const`/`let` left as anonymous tokens beside it — measured on this
    // grammar rather than assumed: `for (const leaf of this.leaves)` parses to `left: (identifier)`, not to a
    // `variable_declaration`. A destructuring binding is an `object_pattern` and is refused here, because the shape it
    // names is not a type this module reads.
    if (left.type !== 'identifier') return;
    const nameNode = left;
    // A path and nothing else: `a`, `this.a`, `a.b`. Anything with a call, an index or a literal in it is an expression
    // the call site wrote, and the call site is not a declaration.
    if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(right.text)) return;
    const ownerKey = this.enclosingFunctionKeyOf(node);
    if (ownerKey === undefined) return;
    let bucket = this.localTypes.get(ownerKey);
    if (bucket === undefined) {
      bucket = new Map();
      this.localTypes.set(ownerKey, bucket);
    }
    const recorded = `${ELEMENT_OF}${right.text}`;
    if (bucket.has(nameNode.text) && bucket.get(nameNode.text) !== recorded) {
      bucket.delete(nameNode.text);
      return;
    }
    bucket.set(nameNode.text, recorded);
  }

  /**
   * The type a type alias names, which is the right-hand side exactly when that side is one type reference.
   *
   * **Three shapes name a type and everything else names a shape.** `ZodType<any, any, any>` is a `generic_type` whose
   * name is `ZodType`, `Client` is a `type_identifier`, and `typeof f` is the type of a value - which is a different
   * question and the one this refuses. An object type, a union, an array and a function type all name nothing a member
   * can be found in, and a qualified name (`z.Base`) leaves the qualifier to the resolver's import pass.
   */
  private captureTypeAlias(node: TreeSitterSyntaxNode): void {
    const nameNode = this.findNamedChild(node, 'type_identifier');
    if (nameNode === null) return;
    const value = node.childForFieldName('value');
    if (value === null || value === undefined) return;
    const named = value.type === 'type_identifier' ? value.text : this.genericTypeNameOf(value);
    if (named === undefined || named.includes('.')) return;
    this.typeAliases.set(nameNode.text, named);
  }

  /** The name a `generic_type` is written on, or `undefined` when the node is not one. */
  private genericTypeNameOf(node: TreeSitterSyntaxNode): string | undefined {
    if (node.type !== 'generic_type') return undefined;
    for (const child of namedChildrenOf(node)) {
      if (child.type === 'type_identifier') return child.text;
      // `ZodType<T["_output"]>` names `ZodType` and its arguments are not part of the name.
      if (child.type !== 'nested_type_identifier') continue;
      const head = this.findNamedChild(child, 'type_identifier');
      return head === null ? undefined : head.text;
    }
    return undefined;
  }

  /**
   * What one declarator says about the name it binds: its annotation, its `new`, its `this`, or a member it aliases.
   *
   * **An alias of a member is the fourth spelling, and it is written rather than inferred.** `const stringType =
   * ZodString.create` binds a name to a class's static function, so calling the name returns what calling that member
   * returns - which is the only way to type `const ostring = () => stringType().optional()`, the shape every shorthand
   * constructor in `colinhacks/zod@3.23.8` is written in. The path is filed unresolved, because whether the qualifier
   * names a class is a question only the reader's index can answer.
   */
  private localTypeOf(declarator: TreeSitterSyntaxNode): string | undefined {
    const annotated = declaredTypeOf(declarator);
    if (annotated !== undefined) return annotated;
    for (const child of childrenOf(declarator)) {
      if (child.type === 'this') return this.containerNameOf(declarator);
      if (child.type === 'member_expression') return memberPathOf(child);
      // **An explicit `as ClassName` assertion states the local's type, the way `:` does.**
      // `const cluster = this.redis as Cluster` names the class the developer asserted; the reader resolves a call
      // on `cluster` through the same class chain an annotation would use. Only a plain `type_identifier` is read:
      // `as const`, `as Array<T>`, `as pkg.Type` and `as string` write another node shape and are refused, not guessed.
      if (child.type === 'as_expression') {
        const asserted = asCastTypeOf(child);
        return asserted;
      }
      // **A local bound to `this.method()` carries what that method returns, not the call's spelling.**
      // `const item = this.shiftCommand(reply)` is how `redis/ioredis@5.4.2` types the receiver of
      // `item.command.resolve(reply)`. Recorded as `@calls:Class.method` - the same binding already written for a
      // name aliased to a member (`const stringType = ZodString.create`) - so the reader can answer it with the
      // method's declared return type. Only the `this.<identifier>()` shape with a known enclosing class is read:
      // a free call, a computed member and a call on another value declare nothing here and are refused, rather
      // than guessed from the callee's name. Whether the method actually declares a return type is the reader's
      // question, and its refusal there keeps an untyped method from producing an edge.
      if (child.type === 'call_expression') {
        const ownCall = thisCallPathOf(child);
        if (ownCall === undefined) return undefined;
        const owner = this.containerNameOf(declarator);
        return owner === undefined ? undefined : `${CALLS_OF}${owner}.${ownCall}`;
      }
      if (child.type !== 'new_expression') continue;
      const callee = this.findNamedChild(child, 'identifier');
      return callee === null ? undefined : callee.text;
    }
    return undefined;
  }

  /**
   * The key the resolver files a function's own declarations under, which is `Class.method` or the bare name.
   *
   * **The climb skips every function that is not a declaration.** A callback handed to a call - `items.forEach(() => …)`
   * - declares nothing, so its locals belong to the function that wrote it, which is also the owner the resolver names
   * at the call site. A named function expression or an arrow bound to a `variable_declarator` *is* a declaration, and
   * its key is the name it was bound to.
   */
  private enclosingFunctionKeyOf(node: TreeSitterSyntaxNode): string | undefined {
    let current = node.parent;
    while (current !== null && current !== undefined) {
      const named =
        current.type === 'function_declaration' ||
        current.type === 'method_definition' ||
        current.type === 'generator_function_declaration';
      if (named) {
        const name = this.extractNameFromNode(current);
        return name === undefined ? undefined : ownerKeyOf(this.containerNameOf(current), name);
      }
      const anonymous = current.type === 'function_expression' || current.type === 'arrow_function';
      const bound = anonymous ? current.parent : null;
      if (bound !== null && bound !== undefined && bound.type === 'variable_declarator') {
        const name = this.findNamedChild(bound, 'identifier');
        return name === null ? undefined : ownerKeyOf(this.containerNameOf(bound), name.text);
      }
      current = current.parent;
    }
    return undefined;
  }

  /**
   * A field, with the type it was declared to have.
   *
   * **Only a field with an annotation is captured**, and the capture is marked `typeFact` so the parse phase files it
   * with the file's declarations without inserting a node for it. Both halves of that were measured:
   *
   * * A field with no type is not a fact anybody can resolve through, and capturing one would move every count in the
   *   product for an edge the resolver could not build.
   * * A field **with** a type, inserted as a symbol, moved the search index: this repository's own docstring-search
   *   benchmark fell **0.9894 -> 0.9748 MRR** when 13 891 `Property` nodes joined the corpus, because a field whose
   *   name overlaps a function's now competes with it for the query. The resolver needs the type and not a node;
   *   `buildFileTypes` reads the declarations of a file, and a declaration it can read is a fact whether or not the
   *   graph stores it.
   */
  private captureFieldDeclaration(node: TreeSitterSyntaxNode, _captures: UnifiedCapture[]): void {
    // A computed key (`[key: string]: T`) and an index signature have no property name, so there is nothing to file
    // the type under and the node is skipped rather than filed under the text of the whole expression.
    const nameNode = this.findNamedChild(node, 'property_identifier');
    if (nameNode === null) return;
    // **An initialised field states its type too, when the initialiser is a construction.** `private other = new
    // Box()` writes no annotation and names exactly one class; a call on the field had no receiver for want of it.
    const fieldType = declaredTypeOf(node) ?? constructedTypeOf(node);
    if (fieldType === undefined) return;
    this.recordFieldType(node, nameNode.text, fieldType);
  }

  /** File one field's type under the class the node sits in, dropping a name two declarations disagree about. */
  private recordFieldType(node: TreeSitterSyntaxNode, field: string, fieldType: string): void {
    const className = this.containerNameOf(node);
    if (className === undefined) return;
    let fields = this.classFieldTypes.get(className);
    if (fields === undefined) {
      fields = new Map();
      this.classFieldTypes.set(className, fields);
    }
    // **The first declaration wins and a second one drops the name**, on the same rule the resolver applies to every
    // other name: a field declared twice with two types has no type this module can defend.
    if (fields.has(field) && fields.get(field) !== fieldType) fields.delete(field);
    else fields.set(field, fieldType);
  }

  /**
   * The declaration a `function_expression` makes, which is the name of the variable it is bound to.
   *
   * `const transformer = function (args) {…}` and `const transformer = (args) => {…}` are one declaration written two
   * ways, and only the second was in the graph. A callback passed straight into a call declares nothing - `items.map(
   * function (x) {…})` has no name - so only a `variable_declarator` parent is read, which is the same condition the
   * arrow arm applies.
   */
  private captureBoundFunction(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const parent = node.parent;
    // **A callback declares nothing, and it is the same condition the arrow arm applies.** `items.map(function (x)
    // {…})` binds the function to an argument rather than to a name.
    if (parent?.type !== 'variable_declarator') return;
    const nameNode = this.findNamedChild(parent, 'identifier');
    if (nameNode === null) return;
    const capture = this.buildCapture(node, CAPTURE_TAGS.FUNCTION_DEF, nameNode);
    captures.push({
      ...capture,
      properties: {
        ...capture.properties,
        arrow: 'false',
        async: String(node.text.trimStart().startsWith('async')),
      },
    });
  }

  /**
   * A member a contract declares - `find(id: string): string;` in an `interface`, `abstract m(): void` in a class.
   *
   * **It has no body, so it is never the source of a call.** What it is, is what a call can *reach*: the graph could
   * not answer `repository.find(id)` for a receiver declared as the interface, because the interface emitted one node
   * for itself and none for its members. On `redis/ioredis@5.4.2` the checker resolves three call pairs to exactly
   * this shape - `resolve` in `Respondable`, `handleReconnection` and `recoverFromFatalError` in `Condition` - and this
   * graph had nothing at the other end of any of them.
   *
   * **Filed as `Method` and under the interface that declares it**, which is the same identity an implemented method
   * has; the two stay apart because their names are qualified by different containers.
   */
  private captureContractMember(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const nameNode = this.findNamedChild(node, 'property_identifier');
    if (nameNode === null) return;
    const owner = this.containerNameOf(node);
    if (owner === undefined) return;
    captures.push({
      tag: CAPTURE_TAGS.METHOD_DEF,
      text: node.text,
      startLine: node.startPosition.row + 1,
      endLine: node.endPosition.row + 1,
      startByte: nameNode.startIndex,
      endByte: nameNode.endIndex,
      name: nameNode.text,
      containerName: owner,
      properties: { filePath: this.filePath, contract: 'true' },
    });
  }

  /**
   * A field whose value is a function is a member of the class, and it is the *only* spelling some classes use.
   *
   * `static lazycreate = <T extends ZodRawShape>(…) => new ZodObject(…)` and `handler = (event) => {…}` are methods in
   * the program the compiler emits: the arrow is created once and its `this` is the instance. `colinhacks/zod@3.23.8`
   * declares **35** of them, `ZodObject.lazycreate` and the `create`/`createWithPreprocess` family among them, and
   * none of those bodies had a declaration to belong to - the field was a type fact and nothing else. So every call
   * written inside one was attributed to whatever enclosed the class, or to nothing.
   *
   * **Filed as a member and not as a field.** The graph's `Property` label is what the search index reads and what the
   * measurement in `captureFieldDeclaration` is about; a callable has to be reachable by name, by `this.` and by a
   * class-typed receiver, and every one of those paths reads `Method`.
   */
  private captureFieldFunction(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const nameNode = this.findNamedChild(node, 'property_identifier');
    if (nameNode === null) return;
    const body = namedChildrenOf(node).find(
      (child) => child.type === 'arrow_function' || child.type === 'function_expression',
    );
    if (body === undefined) return;
    const owner = this.containerNameOf(node);
    if (owner === undefined) return;
    captures.push({
      tag: CAPTURE_TAGS.METHOD_DEF,
      text: body.text,
      startLine: node.startPosition.row + 1,
      endLine: node.endPosition.row + 1,
      startByte: nameNode.startIndex,
      endByte: body.endIndex,
      name: nameNode.text,
      containerName: owner,
      properties: {
        filePath: this.filePath,
        async: String(body.text.trimStart().startsWith('async')),
        fieldFunction: 'true',
        // **The arrow declares its return, and the capture dropped it.** `static create = (): ZodString => {…}` is
        // every constructor in `colinhacks/zod`'s type system, and `const stringType = ZodString.create` can only
        // inherit a return type from a declaration that has one.
        ...declaredReturnPropertyOf(body),
      },
    });
  }

  /**
   * The nearest container of `node` that has a name.
   *
   * **A container can be anonymous, and the one that owns an interface's fields always is.** `interface Shape { radius:
   * Radius }` puts the `property_signature` inside an `object_type`, which is a container type with no name - so the
   * first answer is `undefined` and the name is one level up, on the `interface_declaration`. The climb is bounded
   * because every step goes strictly upwards.
   */
  private containerNameOf(node: TreeSitterSyntaxNode): string | undefined {
    let container = this.findContainerNode(node);
    while (container !== null) {
      const name = this.extractContainerName(container);
      if (name !== undefined) return name;
      // **An anonymous class declares no name, and the class around it is not that name.** `return class { run() {} }`
      // writes a member of an object nobody names; filing it under the class that contains the expression answers an
      // unrelated class's member with it, which is worse than filing nothing.
      if (container.type === 'class') return undefined;
      container = container.parent === null ? null : this.findContainerNode(container);
    }
    return undefined;
  }

  /**
   * The field types this walk recorded, filed onto the class each one belongs to.
   *
   * **One property on the class rather than a symbol per field** - see `decorateCaptures` for the measurement. A class
   * that declares no annotated field carries nothing, so the graph of a file is unchanged when the file has no
   * annotations in it.
   */
  protected override decorateCaptures(captures: UnifiedCapture[]): UnifiedCapture[] {
    for (const capture of captures) {
      this.attachFieldTypes(capture);
      this.attachLocalTypes(capture);
      this.attachTypeAlias(capture);
    }
    this.attachModuleLocals(captures);
    this.classFieldTypes.clear();
    this.localTypes.clear();
    this.typeAliases.clear();
    // **And the offsets, or the next file would inherit this one's.** The set is keyed by byte offset, which is not
    // unique across files: the second file of a checkout would drop every type reference whose position matched a
    // position the first file had already filed.
    this.emittedTypeReferences.clear();
    this.typeParameterNames.clear();
    // **The returns and arities this walk read are attached here, and until iteration 60 they were not attached at
    // all.** `recordDeclaredReturn` was called for every TypeScript method and `decorateCaptures` never read the map
    // back, so **the declared return type was recorded for every TypeScript file and reached no capture** - the fact
    // existed, the feature did not, and the doc that claimed it was wrong. The map also grew for the whole run, since
    // the only place that cleared it was the attach that never ran. One call, two defects.
    return this.attachDeclaredFacts(captures);
  }

  /** The field types a class carries, filed on the class capture. */
  private attachFieldTypes(capture: UnifiedCapture): void {
    if (
      capture.tag !== CAPTURE_TAGS.CLASS_DEF &&
      capture.tag !== CAPTURE_TAGS.INTERFACE_DEF &&
      capture.tag !== CAPTURE_TAGS.STRUCT_DEF
    ) {
      return;
    }
    const name = capture.name;
    if (name === undefined) return;
    const fields = this.classFieldTypes.get(name);
    if (fields === undefined || fields.size === 0) return;
    capture.properties = {
      ...capture.properties,
      fieldTypes: JSON.stringify(Object.fromEntries(fields)),
    };
  }

  /**
   * The local types a function declares, filed on the function capture.
   *
   * **Filed by the key the resolver will ask with**, which is the same `Class.method` a parameter is filed under - so a
   * local and a parameter of one function are answered by one lookup with one owner chain in front of it.
   */
  private attachLocalTypes(capture: UnifiedCapture): void {
    if (
      capture.tag !== CAPTURE_TAGS.FUNCTION_DEF &&
      capture.tag !== CAPTURE_TAGS.METHOD_DEF &&
      capture.tag !== CAPTURE_TAGS.CONSTRUCTOR_DEF
    ) {
      return;
    }
    const name = capture.name;
    if (name === undefined) return;
    const locals = this.localTypes.get(ownerKeyOf(capture.containerName, name));
    if (locals === undefined || locals.size === 0) return;
    capture.properties = {
      ...capture.properties,
      localTypes: JSON.stringify(Object.fromEntries(locals)),
    };
  }

  /**
   * A class expression, filed as the class it is.
   *
   * **The heritage clause is read here rather than by the generic property pass**, because that pass only runs for the
   * node types in its own list and a class expression is not one of them: `class Inner extends Base` names a base the
   * walk would otherwise never see, and a member reached through it resolved to nothing.
   */
  private captureClassExpression(
    node: TreeSitterSyntaxNode,
    nameNode: TreeSitterSyntaxNode,
    captures: UnifiedCapture[],
  ): void {
    const capture = this.buildCapture(node, CAPTURE_TAGS.CLASS_DEF, nameNode);
    const baseClasses = this.extractBaseClasses(node);
    const interfaces = this.extractInterfaces(node);
    captures.push({
      ...capture,
      properties: {
        ...capture.properties,
        ...(baseClasses === undefined ? {} : { baseClasses }),
        ...(interfaces === undefined ? {} : { interfaces }),
      },
    });
  }

  /**
   * The bindings written at module scope, carried on one declaration so the reader can file them once.
   *
   * **A `FileTypes` is built per file, so one carrier is enough**, and the first callable in the capture list is the
   * one that holds them. Duplicating them onto every callable instead would put a file's constants into every one of
   * its functions - `colinhacks/zod`'s `types.ts` holds both and the copy would be quadratic. A file with no callable
   * at all has no call site either, so nothing is lost by dropping them there.
   */
  private attachModuleLocals(captures: UnifiedCapture[]): void {
    const module = this.localTypes.get(MODULE_SCOPE);
    if (module === undefined || module.size === 0) return;
    const carrier = captures.find(
      (capture) =>
        capture.tag === CAPTURE_TAGS.FUNCTION_DEF ||
        capture.tag === CAPTURE_TAGS.METHOD_DEF ||
        capture.tag === CAPTURE_TAGS.CONSTRUCTOR_DEF,
    );
    if (carrier === undefined) return;
    carrier.properties = {
      ...carrier.properties,
      moduleLocals: JSON.stringify(Object.fromEntries(module)),
    };
  }

  /**
   * The type an alias names, filed on the alias's own declaration.
   *
   * **`export type ZodTypeAny = ZodType<any, any, any>` is a statement about a name.** Eight of `colinhacks/zod`'s test
   * files write `function checkErrors(a: z.ZodTypeAny, bad: any)` and then `a.nullable().parse(bad)`, and the receiver
   * named an alias no class map holds. The right-hand side is read as written and reduced by the reader, the same split
   * every other type fact here makes.
   */
  private attachTypeAlias(capture: UnifiedCapture): void {
    if (capture.tag !== CAPTURE_TAGS.TYPE_DEF) return;
    const name = capture.name;
    if (name === undefined) return;
    const target = this.typeAliases.get(name);
    if (target === undefined) return;
    capture.properties = { ...capture.properties, aliasOf: target };
  }

  /**
   * A function defined by assigning it to a member, which the mapping table cannot express.
   *
   * `app.use = function use(fn) {...}`, `Router.prototype.get = function () {...}`, `handlers.onError = (e) => {...}` -
   * the name is on the left and the function is on the right, so the row that names an arrow function from its
   * `variable_declarator` parent never fires and the function does not exist in the index. **Express's
   * `lib/application.js` is 661 lines of this shape**, and the JavaScript provider had the same hole; both arms were
   * written from the same real checkouts.
   *
   * **No container is recorded**: the receiver is a variable, not a type, and a container node per receiver would put
   * `app`, `req` and `res` in the graph as classes. A computed member is refused for the same reason a guessed name is:
   * `handlers[name] = ...` defines a function whose name is a value.
   */
  private captureMemberAssignment(node: TreeSitterSyntaxNode, captures: UnifiedCapture[]): void {
    const [left, right] = namedChildrenOf(node);
    if (!left || !right) return;
    if (right.type !== 'function_expression' && right.type !== 'arrow_function') return;
    const name = this.assignedName(left);
    if (!name) return;
    const owner = this.prototypeOwnerOf(left);
    captures.push(
      this.attachDocComment({
        tag: CAPTURE_TAGS.FUNCTION_DEF,
        text: left.text,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        startByte: left.startIndex,
        endByte: left.endIndex,
        name,
        ...(owner === undefined ? {} : { containerName: owner }),
        // **`X.prototype.m = function () {…}` is a method of `X`, and it is the only spelling this walk can prove.**
        // ioredis replaces `Pipeline.prototype.multi` to deprecate it; the function arrived as a module-scope symbol
        // called `multi`, so nothing connected it to the exported class and the dead-code pass reported it — advice a
        // reader would follow by deleting a deprecation shim the package ships on purpose. `X.y = …` is not treated the
        // same way, because `app.use = …` is express's whole public surface and `app` is a variable: only a constructor
        // has a `prototype`, so only that spelling names a class without a symbol table.
        properties: {
          filePath: this.filePath,
          assignedTo: left.text,
          async: String(right.text.trimStart().startsWith('async')),
          // **The property the reachability pass reads to answer "is this a member", and the name the graph files it
          // under.** Both, because they are different readers: `membersOf` reads the property, the naming pass reads
          // the container.
          ...(owner === undefined ? {} : { enclosingClass: owner }),
        },
      }),
    );
  }

  /** The class whose prototype a member assignment extends — `Pipeline` in `Pipeline.prototype.multi = …`. */
  private prototypeOwnerOf(left: TreeSitterSyntaxNode): string | undefined {
    if (left.type !== 'member_expression') return undefined;
    const target = left.namedChild(0);
    if (target === undefined || target.type !== 'member_expression') return undefined;
    const property = target.namedChild(1);
    if (property === undefined || property.text !== 'prototype') return undefined;
    const owner = target.namedChild(0);
    return owner === undefined || owner.type !== 'identifier' ? undefined : owner.text;
  }

  /** The name a member assignment defines, or `null` when it defines one this walk cannot spell. */
  private assignedName(left: TreeSitterSyntaxNode): string | null {
    if (left.type === 'identifier') return left.text;
    if (left.type !== 'member_expression') return null;
    const last = namedChildrenOf(left).at(-1);
    if (!last) return null;
    return last.type === 'property_identifier' || last.type === 'identifier' ? last.text : null;
  }

  private buildCapture(
    node: TreeSitterSyntaxNode,
    tag: CaptureTag,
    nameNode: TreeSitterSyntaxNode,
  ): UnifiedCapture {
    let containerName: string | undefined;
    const container = this.findContainerNode(node);
    if (container) {
      const cn =
        this.findNamedChild(container, 'type_identifier') ||
        this.findNamedChild(container, 'identifier');
      if (cn) containerName = cn.text;
    }

    // **`attachDocComment` because this method replaced the base's capture path.** The provider overrides
    // `walkAndCapture` and builds its captures here, so the base's `emitCapture` never runs for this language - and the
    // doc-comment mechanism lived there and reached nothing. **One call, and every declaration this provider emits
    // carries the comment above it.**
    return this.attachDocComment({
      tag,
      text: node.text,
      startLine: node.startPosition.row + 1,
      endLine: node.endPosition.row + 1,
      startByte: nameNode.startIndex,
      endByte: nameNode.endIndex,
      name: nameNode.text,
      containerName,
      properties: { filePath: this.filePath },
    });
  }

  private buildImportCapture(node: TreeSitterSyntaxNode): UnifiedCapture {
    let sourcePath = '';
    for (const child of childrenOf(node)) {
      if (child.type === 'string') {
        sourcePath = child.text.slice(1, -1);
        break;
      }
    }

    return {
      tag: CAPTURE_TAGS.IMPORT,
      text: sourcePath,
      startLine: node.startPosition.row + 1,
      endLine: node.endPosition.row + 1,
      startByte: node.startIndex,
      endByte: node.endIndex,
      name: sourcePath,
      properties: { filePath: this.filePath, importType: 'named', names: '' },
    };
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
      const result = this.findDeepChild(node.namedChild(i), type);
      if (result) return result;
    }
    return null;
  }

  // ---- Fallback (regex-based) ----

  public override fallbackParse(source: string, filePath: string): UnifiedCapture[] {
    const captures: UnifiedCapture[] = [];

    // Function declarations
    const funcRegex = /\b(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+(\w+)/g;
    let match: RegExpExecArray | null;
    while ((match = funcRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.FUNCTION_DEF,
        text: match[1]!,
        startLine: this.lineFromOffset(source, match.index),
        endLine: this.lineFromOffset(source, match.index + match[0].length),
        startByte: match.index,
        endByte: match.index + match[0].length,
        name: match[1]!,
        properties: { filePath },
      });
    }

    // Classes
    const classRegex = /(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+(\w+)/g;
    while ((match = classRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.CLASS_DEF,
        text: `class ${match[1]!}`,
        startLine: this.lineFromOffset(source, match.index),
        endLine: this.lineFromOffset(source, match.index + match[0].length),
        startByte: match.index,
        endByte: match.index + match[0].length,
        name: match[1]!,
        properties: { filePath },
      });
    }

    // Interfaces
    const ifaceRegex = /(?:export\s+)?interface\s+(\w+)/g;
    while ((match = ifaceRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.INTERFACE_DEF,
        text: `interface ${match[1]!}`,
        startLine: this.lineFromOffset(source, match.index),
        endLine: this.lineFromOffset(source, match.index + match[0].length),
        startByte: match.index,
        endByte: match.index + match[0].length,
        name: match[1]!,
        properties: { filePath },
      });
    }

    // Type aliases
    const typeRegex = /(?:export\s+)?type\s+(\w+)/g;
    while ((match = typeRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.TYPE_DEF,
        text: `type ${match[1]!}`,
        startLine: this.lineFromOffset(source, match.index),
        endLine: this.lineFromOffset(source, match.index + match[0].length),
        startByte: match.index,
        endByte: match.index + match[0].length,
        name: match[1]!,
        properties: { filePath },
      });
    }

    // Enums
    const enumRegex = /(?:export\s+)?(?:const\s+)?enum\s+(\w+)/g;
    while ((match = enumRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.ENUM_DEF,
        text: `enum ${match[1]!}`,
        startLine: this.lineFromOffset(source, match.index),
        endLine: this.lineFromOffset(source, match.index + match[0].length),
        startByte: match.index,
        endByte: match.index + match[0].length,
        name: match[1]!,
        properties: { filePath },
      });
    }

    // Arrow functions
    const arrowRegex = /(?:const|let|var)\s+(\w{1,128})\s*=\s*(?:async\s+)?\([^)]{0,512}\)\s*=>/g;
    while ((match = arrowRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.FUNCTION_DEF,
        text: match[1]!,
        startLine: this.lineFromOffset(source, match.index),
        endLine: this.lineFromOffset(source, match.index + match[0].length),
        startByte: match.index,
        endByte: match.index + match[0].length,
        name: match[1]!,
        properties: { arrow: 'true', filePath },
      });
    }

    // Variables
    const varRegex =
      /(?:export\s+)?(?:const|let|var)\s+(\w{1,128})(?:[ \t]*:[^=\n]{0,256})?[ \t]*=(?![^=]*=>)/g;
    while ((match = varRegex.exec(source)) !== null) {
      captures.push({
        tag: match[0].includes('const') ? CAPTURE_TAGS.CONSTANT_DEF : CAPTURE_TAGS.VARIABLE_DEF,
        text: match[1]!,
        startLine: this.lineFromOffset(source, match.index),
        endLine: this.lineFromOffset(source, match.index + match[0].length),
        startByte: match.index,
        endByte: match.index + match[0].length,
        name: match[1]!,
        properties: { filePath },
      });
    }

    // Imports as captures
    const parsed = this.fallbackExtractImports(source);
    for (const imp of parsed) {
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

    // Decorators
    const decRegex = /@(\w{1,128})(?:\([^)]{0,512}\))?/g;
    while ((match = decRegex.exec(source)) !== null) {
      captures.push({
        tag: CAPTURE_TAGS.DECORATOR,
        text: match[0],
        startLine: this.lineFromOffset(source, match.index),
        endLine: this.lineFromOffset(source, match.index + match[0].length),
        startByte: match.index,
        endByte: match.index + match[0].length,
        name: match[1]!.split('(')[0],
        properties: { decorator: match[1]!.split('(')[0]!, filePath },
      });
    }

    // JSDoc
    for (const doc of readDocComments(source)) {
      captures.push({
        tag: CAPTURE_TAGS.DOCSTRING,
        text: doc.text,
        startLine: this.lineFromOffset(source, doc.start),
        endLine: this.lineFromOffset(source, doc.end),
        startByte: doc.start,
        endByte: doc.end,
        properties: { filePath },
      });
    }

    return captures.sort((a, b) => a.startLine - b.startLine || a.startByte - b.startByte);
  }

  public override fallbackExtractImports(source: string): ParsedImport[] {
    const imports: ParsedImport[] = [];
    const regex =
      /import\s+(?:type\s+)?(?:(\*)\s+as\s+(\w{1,128})|(\{[^{}\n]*\})|(\w{1,128}))\s+from\s+['"]([^'"\n]+)['"]/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(source)) !== null) {
      const path = match[5]!;
      const line = this.lineFromOffset(source, match.index);
      if (match[2]) {
        imports.push({ source: path, names: [match[2]], type: 'namespace', lineNumber: line });
      } else if (match[3]) {
        const names = this.parseNamedImports(match[3]);
        imports.push({ source: path, names, type: 'named', lineNumber: line });
      } else {
        // The regex alternation always captures exactly one group; the remaining
        // case is the default import (capture group 4).
        imports.push({ source: path, names: [match[4]!], type: 'default', lineNumber: line });
      }
    }

    // Dynamic imports
    const dynRegex = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((match = dynRegex.exec(source)) !== null) {
      imports.push({
        source: match[1]!,
        names: [],
        type: 'default',
        lineNumber: this.lineFromOffset(source, match.index),
      });
    }
    return imports;
  }

  public override fallbackIsExported(source: string, symbolName: string): boolean {
    const patterns = [
      new RegExp(
        `export\\s+(?:default\\s+)?(?:function|class|const|let|var|interface|type|enum|abstract\\s+class)\\s+${escapeRegex(symbolName)}\\b`,
      ),
      new RegExp(`export\\s*\\{[^}]*\\b${escapeRegex(symbolName)}\\b[^}]*\\}`),
    ];
    return patterns.some((p) => p.test(source));
  }

  private lineFromOffset(source: string, offset: number): number {
    return lineOf(source, offset);
  }

  private parseNamedImports(braceContent: string): string[] {
    const names: string[] = [];
    const regex = /(\w+)(?:\s+as\s+(\w+))?/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(braceContent)) !== null) {
      names.push(match[2] ?? match[1]!);
    }
    return names;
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

/* escapeRegex is shared with the regex fallback's fallbackIsExported. */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
