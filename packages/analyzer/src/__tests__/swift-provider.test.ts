import { describe, it, expect } from 'vitest';
import { CAPTURE_TAGS } from '@code-analyzer/shared';
import type { UnifiedCapture } from '@code-analyzer/shared';

import { SwiftProvider } from '../languages/swift.js';
import type { ParsedImport } from '../languages/provider.js';
import type { TreeSitterLanguage, TreeSitterSyntaxNode } from '../languages/tree-sitter-base.js';

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

// A minimal in-memory TreeSitterSyntaxNode. Used to exercise defensive branches
// that real tree-sitter Swift cannot produce from valid input (a declaration
// without a type_identifier, an `access_modifier` child emitted by other
// tree-sitter versions, etc.).
function makeNode(
  type: string,
  children: TreeSitterSyntaxNode[] = [],
  text?: string,
  parent: TreeSitterSyntaxNode | null = null,
): TreeSitterSyntaxNode {
  return {
    type,
    text: text ?? children.map((c) => c.text).join(''),
    startIndex: 0,
    endIndex: 0,
    startPosition: { row: 0, column: 0 },
    endPosition: { row: 0, column: 0 },
    childCount: children.length,
    namedChildCount: children.length,
    hasError: false,
    child: (i: number) => children[i]!,
    namedChild: (i: number) => children[i]!,
    childForFieldName: () => null,
    parent,
    walk: () => ({
      nodeType: type,
      nodeText: '',
      startIndex: 0,
      endIndex: 0,
      startPosition: { row: 0, column: 0 },
      endPosition: { row: 0, column: 0 },
      gotoFirstChild: () => false,
      gotoNextSibling: () => false,
      gotoParent: () => false,
    }),
  };
}

// Exposes the protected AST-walk methods so their defensive branches can be
// exercised directly with synthetic nodes.
class TestableSwiftProvider extends SwiftProvider {
  public walkAndCaptureForTest(node: TreeSitterSyntaxNode): UnifiedCapture[] {
    const captures: UnifiedCapture[] = [];
    this.walkAndCapture(node, captures);
    return captures;
  }

  public walkForImportsForTest(node: TreeSitterSyntaxNode): ParsedImport[] {
    const imports: ParsedImport[] = [];
    this.walkForImports(node, imports);
    return imports;
  }

  public checkExportedForTest(node: TreeSitterSyntaxNode, symbolName: string): boolean {
    return this.checkExported(node, symbolName);
  }

  public argumentCountForTest(node: TreeSitterSyntaxNode): number | undefined {
    return this.argumentCountOf(node);
  }

  public extractCalleeTextForTest(node: TreeSitterSyntaxNode): string | undefined {
    return this.extractCalleeText(node);
  }

  public extractCallNameForTest(node: TreeSitterSyntaxNode): string | undefined {
    return this.extractCallName(node);
  }
}

// Simulates a runtime where the tree-sitter grammar is unavailable, forcing
// the provider onto its regex-based fallback methods.
class NoGrammarSwiftProvider extends SwiftProvider {
  protected override loadGrammar(): TreeSitterLanguage | null {
    return null;
  }
}

describe('SwiftProvider', () => {
  const provider = new SwiftProvider();

  describe('language metadata', () => {
    it('should report correct language', () => {
      expect(provider.language).toBe('swift');
    });

    it('should have correct display name', () => {
      expect(provider.displayName).toBe('Swift');
    });

    it('should have .swift extension', () => {
      expect(provider.extensions).toContain('.swift');
    });

    it('should have named import semantics', () => {
      expect(provider.importSemantics).toBe('named');
    });
  });

  describe('parse — type declarations', () => {
    it('should extract a class', () => {
      const code = 'class Foo {}';
      const captures = provider.parse(code, 't.swift');
      const classes = captures.filter((c) => c.tag === CAPTURE_TAGS.CLASS_DEF);
      expect(classes.some((c) => c.name === 'Foo')).toBe(true);
    });

    it('should extract a struct', () => {
      const code = 'struct Point { var x: Int }';
      const captures = provider.parse(code, 't.swift');
      const structs = captures.filter((c) => c.tag === CAPTURE_TAGS.STRUCT_DEF);
      expect(structs.some((c) => c.name === 'Point')).toBe(true);
    });

    it('should extract an enum', () => {
      const code = 'enum Color { case red }';
      const captures = provider.parse(code, 't.swift');
      const enums = captures.filter((c) => c.tag === CAPTURE_TAGS.ENUM_DEF);
      expect(enums.some((c) => c.name === 'Color')).toBe(true);
    });

    it('should extract an extension', () => {
      const code = 'extension Foo {}';
      const captures = provider.parse(code, 't.swift');
      const exts = captures.filter((c) => c.tag === CAPTURE_TAGS.CLASS_DEF);
      expect(exts.some((c) => c.name === 'Foo' && c.properties?.['isExtension'] === 'true')).toBe(
        true,
      );
    });

    it('should extract a protocol', () => {
      const code = 'protocol Drawable {}';
      const captures = provider.parse(code, 't.swift');
      const protos = captures.filter((c) => c.tag === CAPTURE_TAGS.INTERFACE_DEF);
      expect(protos.some((c) => c.name === 'Drawable')).toBe(true);
    });

    it('should extract an actor', () => {
      const code = 'actor Counter { var count = 0 }';
      const captures = provider.parse(code, 't.swift');
      const actors = captures.filter((c) => c.tag === CAPTURE_TAGS.CLASS_DEF);
      expect(actors.some((c) => c.name === 'Counter' && c.properties?.['isActor'] === 'true')).toBe(
        true,
      );
    });

    it('should extract a resultBuilder attribute', () => {
      const code = '@resultBuilder struct Builder {}';
      const captures = provider.parse(code, 't.swift');
      const builders = captures.filter((c) => c.properties?.['isResultBuilder'] === 'true');
      expect(builders.some((c) => c.name === 'Builder')).toBe(true);
    });
  });

  describe('parse — functions and properties', () => {
    it('should extract a function with async/throws', () => {
      const code = 'func greet() async throws {}';
      const captures = provider.parse(code, 't.swift');
      const funcs = captures.filter((c) => c.tag === CAPTURE_TAGS.FUNCTION_DEF);
      expect(funcs.some((c) => c.name === 'greet' && c.properties?.['isAsync'] === 'true')).toBe(
        true,
      );
    });

    it('should mark a throwing function with hasThrows', () => {
      const code = 'func load() throws {}';
      const captures = provider.parse(code, 't.swift');
      const funcs = captures.filter((c) => c.tag === CAPTURE_TAGS.FUNCTION_DEF);
      expect(funcs.some((c) => c.name === 'load' && c.properties?.['hasThrows'] === 'true')).toBe(
        true,
      );
    });

    it('should mark a rethrowing function with hasThrows', () => {
      const code = 'func map() rethrows {}';
      const captures = provider.parse(code, 't.swift');
      const funcs = captures.filter((c) => c.tag === CAPTURE_TAGS.FUNCTION_DEF);
      expect(funcs.some((c) => c.name === 'map' && c.properties?.['hasThrows'] === 'true')).toBe(
        true,
      );
    });

    it('should leave hasThrows false for a plain function', () => {
      const code = 'func plain() {}';
      const captures = provider.parse(code, 't.swift');
      const funcs = captures.filter((c) => c.tag === CAPTURE_TAGS.FUNCTION_DEF);
      expect(funcs.some((c) => c.name === 'plain' && c.properties?.['hasThrows'] === 'false')).toBe(
        true,
      );
    });

    it('should extract a variable and constant', () => {
      const code = 'var name: String = "x"\nlet count = 1';
      const captures = provider.parse(code, 't.swift');
      const vars = captures.filter((c) => c.tag === CAPTURE_TAGS.VARIABLE_DEF);
      const consts = captures.filter((c) => c.tag === CAPTURE_TAGS.CONSTANT_DEF);
      expect(vars.some((c) => c.name === 'name')).toBe(true);
      expect(consts.some((c) => c.name === 'count')).toBe(true);
    });
  });

  describe('parse — imports', () => {
    it('should extract a simple import', () => {
      const code = 'import Foundation';
      const captures = provider.parse(code, 't.swift');
      const imports = captures.filter((c) => c.tag === CAPTURE_TAGS.IMPORT);
      expect(imports.some((c) => c.name === 'Foundation')).toBe(true);
    });

    it('should extract a submodule import', () => {
      const code = 'import UIKit.UIViewController';
      const captures = provider.parse(code, 't.swift');
      const imports = captures.filter((c) => c.tag === CAPTURE_TAGS.IMPORT);
      expect(imports.some((c) => c.name === 'UIKit.UIViewController')).toBe(true);
    });
  });

  describe('extractImports', () => {
    it('should extract module path with last segment as name', () => {
      const code = 'import UIKit.UIViewController';
      const imports = provider.extractImports(code);
      expect(
        imports.some(
          (i) => i.source === 'UIKit.UIViewController' && i.names.includes('UIViewController'),
        ),
      ).toBe(true);
    });
  });

  describe('isExported', () => {
    it('should report a public class as exported', () => {
      expect(provider.isExported('public class Foo {}', 'Foo')).toBe(true);
    });

    it('should report a private class as not exported', () => {
      expect(provider.isExported('private class Bar {}', 'Bar')).toBe(false);
    });

    it('should report an open function as exported', () => {
      expect(provider.isExported('open func setup() {}', 'setup')).toBe(true);
    });

    it('should report a public class as not matching a different symbol', () => {
      expect(provider.isExported('public class Foo {}', 'Bar')).toBe(false);
    });

    it('should report an open struct as exported', () => {
      expect(provider.isExported('open struct Point {}', 'Point')).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Real grammar edge cases
  // -------------------------------------------------------------------------

  describe('attribute edge cases (real grammar)', () => {
    it('ignores a non-resultBuilder attribute', () => {
      const code = '@objc class Legacy {}';
      const captures = provider.parse(code, 't.swift');
      const builders = captures.filter((c) => c.properties?.['isResultBuilder'] === 'true');
      expect(builders).toHaveLength(0);
    });

    it('ignores a resultBuilder attribute on a non-class declaration', () => {
      const code = '@resultBuilder func build() {}';
      const captures = provider.parse(code, 't.swift');
      const builders = captures.filter((c) => c.properties?.['isResultBuilder'] === 'true');
      expect(builders).toHaveLength(0);
    });
  });
});

// ---------------------------------------------------------------------------
// Fallback methods (grammar unavailable)
// ---------------------------------------------------------------------------

describe('SwiftProvider fallback (grammar unavailable)', () => {
  const provider = new NoGrammarSwiftProvider();

  it('parses functions via regex', () => {
    const captures = provider.parse('func greet() {}', 'f.swift');
    const funcs = captures.filter((c) => c.tag === CAPTURE_TAGS.FUNCTION_DEF);
    expect(funcs.some((f) => f.name === 'greet')).toBe(true);
  });

  it('parses classes with and without a base class', () => {
    const captures = provider.parse('class Foo: Bar {}\nclass Baz {}', 'f.swift');
    const classes = captures.filter((c) => c.tag === CAPTURE_TAGS.CLASS_DEF);
    expect(classes.some((c) => c.name === 'Foo' && c.properties?.['baseClasses'] === 'Bar')).toBe(
      true,
    );
    expect(classes.some((c) => c.name === 'Baz' && c.properties?.['baseClasses'] === '')).toBe(
      true,
    );
  });

  it('parses structs with and without a base protocol', () => {
    const captures = provider.parse('struct A: Equatable {}\nstruct B {}', 'f.swift');
    const structs = captures.filter((c) => c.tag === CAPTURE_TAGS.STRUCT_DEF);
    expect(
      structs.some((c) => c.name === 'A' && c.properties?.['baseClasses'] === 'Equatable'),
    ).toBe(true);
    expect(structs.some((c) => c.name === 'B' && c.properties?.['baseClasses'] === '')).toBe(true);
  });

  it('parses protocols, enums, and extensions via regex', () => {
    const captures = provider.parse('protocol P {}\nenum E { case a }\nextension E {}', 'f.swift');
    expect(captures.some((c) => c.tag === CAPTURE_TAGS.INTERFACE_DEF && c.name === 'P')).toBe(true);
    expect(captures.some((c) => c.tag === CAPTURE_TAGS.ENUM_DEF && c.name === 'E')).toBe(true);
    expect(
      captures.some(
        (c) =>
          c.tag === CAPTURE_TAGS.CLASS_DEF &&
          c.name === 'E' &&
          c.properties?.['isExtension'] === 'true',
      ),
    ).toBe(true);
  });

  it('parses var and let declarations via regex', () => {
    const captures = provider.parse('var x: Int = 1\nlet y = 2', 'f.swift');
    expect(captures.some((c) => c.tag === CAPTURE_TAGS.VARIABLE_DEF && c.name === 'x')).toBe(true);
    expect(captures.some((c) => c.tag === CAPTURE_TAGS.CONSTANT_DEF && c.name === 'y')).toBe(true);
  });

  it('extracts imports through the fallback parser', () => {
    const captures = provider.parse('import Foundation\nfunc g() {}', 'f.swift');
    expect(captures.some((c) => c.tag === CAPTURE_TAGS.IMPORT && c.name === 'Foundation')).toBe(
      true,
    );
  });

  it('sorts same-line captures by byte offset', () => {
    const captures = provider.parse('var a = 1; let b = 2;', 'f.swift');
    expect(captures).toHaveLength(2);
    expect(captures[0]!.startByte).toBeLessThan(captures[1]!.startByte);
  });

  it('extracts simple and dotted imports via regex', () => {
    const imports = provider.extractImports('import Foundation\nimport UIKit.UIViewController');
    expect(imports.some((i) => i.source === 'Foundation' && i.names.includes('Foundation'))).toBe(
      true,
    );
    expect(
      imports.some(
        (i) => i.source === 'UIKit.UIViewController' && i.names.includes('UIViewController'),
      ),
    ).toBe(true);
  });

  it('extracts scoped imports via regex', () => {
    const imports = provider.extractImports('import class UIKit.UIView');
    expect(imports.some((i) => i.source === 'UIKit.UIView')).toBe(true);
  });

  it('returns no imports for plain source', () => {
    expect(provider.extractImports('func f() {}')).toHaveLength(0);
  });

  it('detects exported declarations via regex', () => {
    expect(provider.isExported('public func f() {}', 'f')).toBe(true);
    expect(provider.isExported('open class C {}', 'C')).toBe(true);
    expect(provider.isExported('public struct S {}', 'S')).toBe(true);
    expect(provider.isExported('public var v = 1', 'v')).toBe(true);
    expect(provider.isExported('public let l = 1', 'l')).toBe(true);
  });

  it('returns false for non-exported symbols', () => {
    expect(provider.isExported('func f() {}', 'f')).toBe(false);
    expect(provider.isExported('internal class C {}', 'C')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Defensive branches exercised with synthetic AST nodes
// ---------------------------------------------------------------------------

describe('SwiftProvider defensive branches (synthetic nodes)', () => {
  const provider = new TestableSwiftProvider();

  describe('checkExported — access modifier variants', () => {
    it('treats a direct access_modifier public child as exported', () => {
      const node = makeNode('class_declaration', [
        makeNode('access_modifier', [], 'public'),
        makeNode('type_identifier', [], 'Foo'),
      ]);
      expect(provider.checkExportedForTest(node, 'Foo')).toBe(true);
    });

    it('treats a direct access_modifier private child as not exported', () => {
      const node = makeNode('class_declaration', [
        makeNode('access_modifier', [], 'private'),
        makeNode('type_identifier', [], 'Foo'),
      ]);
      expect(provider.checkExportedForTest(node, 'Foo')).toBe(false);
    });

    it('treats a direct access_control_modifier open child as exported', () => {
      const node = makeNode('class_declaration', [
        makeNode('access_control_modifier', [], 'open'),
        makeNode('type_identifier', [], 'Foo'),
      ]);
      expect(provider.checkExportedForTest(node, 'Foo')).toBe(true);
    });
  });

  describe('walkAndCapture — declaration without a name', () => {
    it('emits no struct capture for a class_declaration without a type_identifier', () => {
      const node = makeNode('class_declaration', [], 'struct Point {}');
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures.filter((c) => c.tag === CAPTURE_TAGS.STRUCT_DEF)).toEqual([]);
    });

    it('emits no enum capture for a class_declaration without a type_identifier', () => {
      const node = makeNode('class_declaration', [], 'enum Color {}');
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures.filter((c) => c.tag === CAPTURE_TAGS.ENUM_DEF)).toEqual([]);
    });

    it('emits no extension capture when the user_type is absent', () => {
      const node = makeNode('class_declaration', [], 'extension Foo {}');
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures.filter((c) => c.tag === CAPTURE_TAGS.CLASS_DEF)).toEqual([]);
    });

    it('emits no extension capture when the user_type has no type_identifier', () => {
      const node = makeNode('class_declaration', [makeNode('user_type', [])], 'extension Foo {}');
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures.filter((c) => c.tag === CAPTURE_TAGS.CLASS_DEF)).toEqual([]);
    });

    it('emits no actor capture for a class_declaration without a type_identifier', () => {
      const node = makeNode('class_declaration', [], 'actor Counter {}');
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures.filter((c) => c.tag === CAPTURE_TAGS.CLASS_DEF)).toEqual([]);
    });

    it('emits no class capture for a class_declaration without a type_identifier', () => {
      const node = makeNode('class_declaration', [], 'class Foo {}');
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures.filter((c) => c.tag === CAPTURE_TAGS.CLASS_DEF)).toEqual([]);
    });

    it('emits no protocol capture for a protocol_declaration without a type_identifier', () => {
      const node = makeNode('protocol_declaration', [], 'protocol P {}');
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures.filter((c) => c.tag === CAPTURE_TAGS.INTERFACE_DEF)).toEqual([]);
    });
  });

  describe('walkAndCapture — function name fallback', () => {
    it('falls back to an identifier child when simple_identifier is absent', () => {
      const node = makeNode('function_declaration', [makeNode('identifier', [], 'greet')]);
      const captures = provider.walkAndCaptureForTest(node);
      const funcs = captures.filter((c) => c.tag === CAPTURE_TAGS.FUNCTION_DEF);
      expect(funcs).toHaveLength(1);
      expect(funcs[0]!.name).toBe('greet');
    });

    it('emits no capture for a function with no name at all', () => {
      const node = makeNode('function_declaration', []);
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures.filter((c) => c.tag === CAPTURE_TAGS.FUNCTION_DEF)).toEqual([]);
    });
  });

  describe('walkAndCapture — resultBuilder attribute', () => {
    it('resolves the declaration name via an identifier child', () => {
      const decl = makeNode('class_declaration', [makeNode('identifier', [], 'Builder')]);
      const modifiers = makeNode('modifiers', []);
      const attribute = makeNode('attribute', [], '@resultBuilder', modifiers);
      modifiers.parent = decl;
      attribute.parent = modifiers;
      const captures = provider.walkAndCaptureForTest(attribute);
      const builders = captures.filter((c) => c.properties?.['isResultBuilder'] === 'true');
      expect(builders.some((c) => c.name === 'Builder')).toBe(true);
    });

    it('resolves the declaration name via a simple_identifier child', () => {
      const decl = makeNode('class_declaration', [makeNode('simple_identifier', [], 'Builder')]);
      const modifiers = makeNode('modifiers', []);
      const attribute = makeNode('attribute', [], '@resultBuilder', modifiers);
      modifiers.parent = decl;
      attribute.parent = modifiers;
      const captures = provider.walkAndCaptureForTest(attribute);
      const builders = captures.filter((c) => c.properties?.['isResultBuilder'] === 'true');
      expect(builders.some((c) => c.name === 'Builder')).toBe(true);
    });

    it('emits no capture when the declaration has no name', () => {
      const decl = makeNode('class_declaration', []);
      const modifiers = makeNode('modifiers', []);
      const attribute = makeNode('attribute', [], '@resultBuilder', modifiers);
      modifiers.parent = decl;
      attribute.parent = modifiers;
      const captures = provider.walkAndCaptureForTest(attribute);
      expect(captures.filter((c) => c.properties?.['isResultBuilder'] === 'true')).toEqual([]);
    });
  });

  describe('walkAndCapture — property without a name', () => {
    it('emits no capture when the pattern has no simple_identifier', () => {
      const pattern = makeNode('pattern', [makeNode('tuple_pattern', [])]);
      const node = makeNode('property_declaration', [
        makeNode('value_binding_pattern', [], 'var'),
        pattern,
      ]);
      const captures = provider.walkAndCaptureForTest(node);
      expect(
        captures.filter(
          (c) => c.tag === CAPTURE_TAGS.VARIABLE_DEF || c.tag === CAPTURE_TAGS.CONSTANT_DEF,
        ),
      ).toEqual([]);
    });

    it('emits no capture when the property has no pattern at all', () => {
      const node = makeNode('property_declaration', [makeNode('value_binding_pattern', [], 'var')]);
      const captures = provider.walkAndCaptureForTest(node);
      expect(captures).toEqual([]);
    });
  });

  describe('walkAndCapture — import declaration', () => {
    it('resolves the import name from a type_identifier child', () => {
      const node = makeNode('import_declaration', [makeNode('type_identifier', [], 'Foundation')]);
      const captures = provider.walkAndCaptureForTest(node);
      const imports = captures.filter((c) => c.tag === CAPTURE_TAGS.IMPORT);
      expect(imports.some((c) => c.name === 'Foundation')).toBe(true);
    });

    it('falls back to stripping the import keyword when no name node exists', () => {
      const node = makeNode('import_declaration', [], 'import Something');
      const captures = provider.walkAndCaptureForTest(node);
      const imports = captures.filter((c) => c.tag === CAPTURE_TAGS.IMPORT);
      expect(imports.some((c) => c.name === 'Something')).toBe(true);
    });
  });

  describe('walkForImports — import declaration parts', () => {
    it('collects a type_identifier part', () => {
      const node = makeNode('import_declaration', [makeNode('type_identifier', [], 'UIKit')]);
      const imports = provider.walkForImportsForTest(node);
      expect(imports.some((i) => i.source === 'UIKit' && i.names.includes('UIKit'))).toBe(true);
    });

    it('collects a simple_identifier part', () => {
      const node = makeNode('import_declaration', [
        makeNode('simple_identifier', [], 'Foundation'),
      ]);
      const imports = provider.walkForImportsForTest(node);
      expect(imports.some((i) => i.source === 'Foundation')).toBe(true);
    });

    it('returns no import for an import_declaration with no identifier parts', () => {
      const node = makeNode('import_declaration', [makeNode('string', [], '"unused"')]);
      expect(provider.walkForImportsForTest(node)).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------
// Swift facts the dead-code measurement depends on
// ---------------------------------------------------------------------------

describe('SwiftProvider — declaration facts', () => {
  const provider = new SwiftProvider();

  it('reads struct, enum, extension and actor keywords past their modifiers', () => {
    const code = [
      'public struct CBC: BlockMode {',
      '  internal let options: BlockModeOption',
      '  private let lock = ReadWriteLock()',
      '}',
      'internal enum FlushMode { case always }',
      'extension Lock { internal func withLockVoid() {} }',
      'actor Counter { func increment() {} }',
    ].join('\n');
    const captures = provider.parse(code, 'Sources/Logging/Facts.swift');
    const struct = captures.find((c) => c.tag === CAPTURE_TAGS.STRUCT_DEF && c.name === 'CBC');
    expect(struct).toBeDefined();
    expect(struct?.properties?.['baseClasses']).toBe('BlockMode');
    expect(struct?.properties?.['visibility']).toBe('public');
    expect(JSON.parse(String(struct?.properties?.['fieldTypes']))).toEqual({
      options: 'BlockModeOption',
      lock: 'ReadWriteLock',
    });
    const enumCapture = captures.find(
      (c) => c.tag === CAPTURE_TAGS.ENUM_DEF && c.name === 'FlushMode',
    );
    expect(enumCapture?.properties?.['visibility']).toBe('internal');
    const extension = captures.find((c) => c.tag === CAPTURE_TAGS.CLASS_DEF && c.name === 'Lock');
    expect(extension?.properties?.['isExtension']).toBe('true');
    const member = captures.find(
      (c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'withLockVoid',
    );
    expect(member?.properties?.['enclosingClass']).toBe('Lock');
    expect(member?.properties?.['visibility']).toBe('internal');
    const actor = captures.find((c) => c.tag === CAPTURE_TAGS.CLASS_DEF && c.name === 'Counter');
    expect(actor?.properties?.['isActor']).toBe('true');
    const actorMethod = captures.find(
      (c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'increment',
    );
    expect(actorMethod?.properties?.['enclosingClass']).toBe('Counter');
  });

  it('files a member of a type as a Method and a top-level function as a Function', () => {
    const code = [
      'public func free() {}',
      'public struct S {',
      '  func member() {}',
      '  func outer() {',
      '    func nested() {}',
      '  }',
      '}',
    ].join('\n');
    const captures = provider.parse(code, 't.swift');
    expect(captures.find((c) => c.name === 'free')?.tag).toBe(CAPTURE_TAGS.FUNCTION_DEF);
    expect(captures.find((c) => c.name === 'member')?.tag).toBe(CAPTURE_TAGS.METHOD_DEF);
    expect(captures.find((c) => c.name === 'nested')?.tag).toBe(CAPTURE_TAGS.FUNCTION_DEF);
    expect(captures.find((c) => c.name === 'nested')?.properties?.['local']).toBe('true');
  });

  it('places a declaration on the line its name is written on, not on its attribute', () => {
    const code = ['@inlinable', 'func rotateLeft(_ value: UInt8) -> UInt8 { value }'].join('\n');
    const captures = provider.parse(code, 't.swift');
    const rotate = captures.find((c) => c.name === 'rotateLeft');
    expect(rotate?.startLine).toBe(2);
  });

  it('collects typed parameters and locals so the resolver knows what a receiver is', () => {
    const code = [
      'class Runner {',
      '  private let lock = ReadWriteLock()',
      '  @inlinable',
      '  func run(handler: Handler?, count n: Int) -> Result {',
      '    let helper = Helper()',
      '    self.lock.withReaderLock { helper.work() }',
      '    return Result()',
      '  }',
      '}',
    ].join('\n');
    const captures = provider.parse(code, 'Sources/Logging/Runner.swift');
    const method = captures.find((c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'run');
    expect(method?.startLine).toBe(4);
    expect(method?.properties?.['returnType']).toBe('Result');
    expect(JSON.parse(String(method?.properties?.['localTypes']))).toEqual({ helper: 'Helper' });
    const handler = captures.find(
      (c) => c.tag === CAPTURE_TAGS.VARIABLE_DEF && c.name === 'handler',
    );
    expect(handler?.properties?.['parameterType']).toBe('Handler');
    expect(handler?.properties?.['parameterOwner']).toBe('Runner.run');
    const count = captures.find((c) => c.tag === CAPTURE_TAGS.VARIABLE_DEF && c.name === 'n');
    expect(count?.properties?.['parameterType']).toBe('Int');
    const owner = captures.find((c) => c.tag === CAPTURE_TAGS.CLASS_DEF && c.name === 'Runner');
    expect(JSON.parse(String(owner?.properties?.['fieldTypes']))).toEqual({
      lock: 'ReadWriteLock',
    });
  });

  it('emits a TYPE_REFERENCE for the path a user type names', () => {
    const code = 'struct Stream { let mode: Logger.MetadataProvider? }';
    const captures = provider.parse(code, 't.swift');
    const reference = captures.find(
      (c) => c.tag === CAPTURE_TAGS.TYPE_REFERENCE && c.name === 'Logger.MetadataProvider',
    );
    expect(reference).toBeDefined();
  });

  it('masks conditional-compilation directives so the enclosing type keeps its members', () => {
    const code = [
      'public enum LoggingSystem {',
      '  internal static func bootstrapInternal() {}',
      '  #if DEBUG',
      '  internal static func warnOnce() {}',
      '  #endif',
      '}',
    ].join('\n');
    const captures = provider.parse(code, 't.swift');
    const warnOnce = captures.find(
      (c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'warnOnce',
    );
    expect(warnOnce?.properties?.['enclosingClass']).toBe('LoggingSystem');
  });

  it('keeps parsing declarations after an unrecoverable error span', () => {
    const code = ['struct A {', '  func ok() {}', '}', 'func broken( {{{'].join('\n');
    const captures = provider.parse(code, 't.swift');
    expect(captures.some((c) => c.name === 'ok')).toBe(true);
  });

  it('treats a member of a public extension as exported unless it writes its own modifier', () => {
    expect(provider.isExported('public extension Box { func value() -> Int { 1 } }', 'value')).toBe(
      true,
    );
    expect(
      provider.isExported('public extension Box { internal func hidden() -> Int { 1 } }', 'hidden'),
    ).toBe(false);
    expect(provider.isExported('extension Box { func plain() {} }', 'plain')).toBe(false);
  });
});

describe('SwiftProvider — ERROR spans are holes', () => {
  it('walks no declaration out of an ERROR node', () => {
    class Exposed extends SwiftProvider {
      public walkFor(node: TreeSitterSyntaxNode): UnifiedCapture[] {
        const captures: UnifiedCapture[] = [];
        this.walkAndCapture(node, captures);
        return captures;
      }
    }
    const hidden = makeNode('simple_identifier', [], 'ShouldNotAppear');
    const error: TreeSitterSyntaxNode = {
      ...makeNode('ERROR', [hidden]),
      startPosition: { row: 0, column: 0 },
      endPosition: { row: 1, column: 0 },
    };
    const captures = new Exposed().walkFor(error);
    expect(captures).toEqual([]);
  });
});

describe('SwiftProvider — remaining declaration arms', () => {
  const provider = new SwiftProvider();

  it('keeps the base type of a generic annotation and reads type arguments as their own nodes', () => {
    const captures = provider.parse('struct Boxed { let box: Box<Int> }', 't.swift');
    const boxed = captures.find((c) => c.name === 'Boxed');
    expect(boxed?.properties?.['fieldTypes']).toBe('{"box":"Box"}');
  });

  it('records no field type for a qualified or lowercase constructor initializer', () => {
    const qualified = provider.parse('struct Q { let x = Foo.bar() }', 't.swift');
    expect(qualified.find((c) => c.name === 'Q')?.properties?.['fieldTypes']).toBeUndefined();
    const lower = provider.parse('struct L { let x = make() }', 't.swift');
    expect(lower.find((c) => c.name === 'L')?.properties?.['fieldTypes']).toBeUndefined();
  });

  it('drops a field and a local whose type is declared twice with different types', () => {
    const field = provider.parse('struct D { let a: Alpha; let a: Beta }', 't.swift');
    expect(field.find((c) => c.name === 'D')?.properties?.['fieldTypes']).toBeUndefined();
    const local = provider.parse(
      'func dup() { let v: Alpha = Alpha(); let v: Beta = Beta() }',
      't.swift',
    );
    expect(local.find((c) => c.name === 'dup')?.properties?.['localTypes']).toBeUndefined();
  });

  it('keeps a repeated declaration of the same type and files locals in free functions and methods', () => {
    const sameField = provider.parse('struct S { let a: Alpha; let a: Alpha }', 't.swift');
    expect(sameField.find((c) => c.name === 'S')?.properties?.['fieldTypes']).toBe('{"a":"Alpha"}');
    const sameLocal = provider.parse(
      'func dup() { let v: Alpha = Alpha(); let v: Alpha = Alpha() }',
      't.swift',
    );
    expect(sameLocal.find((c) => c.name === 'dup')?.properties?.['localTypes']).toBe(
      '{"v":"Alpha"}',
    );
    const top = provider.parse('func free() { let x: Int = 1 }', 't.swift');
    expect(top.find((c) => c.name === 'free')?.properties?.['localTypes']).toBe('{"x":"Int"}');
    const method = provider.parse('struct M { func run() { let y: Int = 1 } }', 't.swift');
    expect(method.find((c) => c.name === 'run')?.properties?.['localTypes']).toBe('{"y":"Int"}');
  });

  it('skips an unnamed parameter and a parameter the grammar gave no type', () => {
    const unnamed = provider.parse('func g(_: Int) {}', 't.swift');
    expect(unnamed.filter((c) => c.tag === CAPTURE_TAGS.VARIABLE_DEF)).toEqual([]);
    const untyped = provider.parse('func h(x) {}', 't.swift');
    expect(untyped.filter((c) => c.tag === CAPTURE_TAGS.VARIABLE_DEF)).toEqual([]);
  });

  it('reads open and attribute-bearing public extensions', () => {
    expect(provider.isExported('open extension Box { func v() {} }', 'v')).toBe(true);
    expect(provider.isExported('@inlinable public extension Box { func v() {} }', 'v')).toBe(true);
    expect(provider.isExported('@inlinable extension Box { func v() {} }', 'v')).toBe(false);
  });

  it('answers the synthetic AST arms: no call suffix, a nameless extension and a untyped inheritance', () => {
    const exposed = new TestableSwiftProvider();
    expect(exposed.argumentCountForTest(makeNode('call_expression', []))).toBeUndefined();
    const suffixOnly = makeNode('call_expression', [makeNode('call_suffix', [])]);
    expect(exposed.argumentCountForTest(suffixOnly)).toBeUndefined();
    const typed = makeNode('call_expression', [
      makeNode('call_suffix', [
        makeNode('value_arguments', [
          makeNode('value_argument', [], 'a'),
          makeNode('value_argument', [], 'b'),
        ]),
      ]),
    ]);
    expect(exposed.argumentCountForTest(typed)).toBe(2);

    const namelessExtension = makeNode('class_declaration', [
      makeNode('extension', [], 'extension'),
    ]);
    const prop = makeNode('property_declaration', [], 'x');
    prop.parent = namelessExtension;
    const scope = (
      exposed as unknown as {
        swiftPropertyScope: (node: TreeSitterSyntaxNode) => unknown;
      }
    ).swiftPropertyScope;
    expect(scope.call(exposed, prop)).toBeUndefined();

    const privates = exposed as unknown as {
      swiftInheritedNames: (node: TreeSitterSyntaxNode) => string | undefined;
      swiftEnclosingTypeName: (node: TreeSitterSyntaxNode) => string | undefined;
    };
    expect(
      privates.swiftInheritedNames(
        makeNode('struct_declaration', [makeNode('inheritance_specifier', [])]),
      ),
    ).toBeUndefined();
    const userType = makeNode('user_type', [makeNode('type_identifier', [], 'Widget')]);
    const parent = makeNode('class_declaration', [makeNode('class', [], 'class'), userType]);
    const inner = makeNode('property_declaration', [], 'x');
    inner.parent = parent;
    expect(privates.swiftEnclosingTypeName(inner)).toBe('Widget');
    const bareParent = makeNode('class_declaration', [
      makeNode('class', [], 'class'),
      makeNode('user_type', []),
    ]);
    inner.parent = bareParent;
    expect(privates.swiftEnclosingTypeName(inner)).toBeUndefined();
    const tokenOnly = makeNode('class_declaration', [makeNode('class', [], 'class')]);
    inner.parent = tokenOnly;
    expect(privates.swiftEnclosingTypeName(inner)).toBeUndefined();
  });
});

describe('SwiftProvider — CryptoSwift declaration facts', () => {
  const provider = new SwiftProvider();

  it('names a qualified extension target by its last segment and files nested types under their owner', () => {
    const code = [
      'extension CS.BigUInt { func shiftedLeft() {} }',
      'struct Outer { struct Inner {} }',
    ].join('\n');
    const captures = provider.parse(code, 'Sources/CryptoSwift/CS_BigInt.swift');
    const extension = captures.find(
      (c) => c.tag === CAPTURE_TAGS.CLASS_DEF && c.properties?.['isExtension'] === 'true',
    );
    expect(extension?.name).toBe('BigUInt');
    const member = captures.find(
      (c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'shiftedLeft',
    );
    expect(member?.properties?.['enclosingClass']).toBe('BigUInt');
    const nested = captures.find((c) => c.tag === CAPTURE_TAGS.STRUCT_DEF && c.name === 'Inner');
    expect(nested?.properties?.['enclosingClass']).toBe('Outer');
  });

  it('captures initializers with labels and defaults, deinitializers and subscripts as members', () => {
    const code = [
      'struct Box {',
      '  init(bytes: [UInt8], fromIndex index: Int = 0) { cleanup() }',
      '  deinit { cleanup() }',
      '  subscript(index: Int) -> Int { get { 0 } set { } }',
      '}',
    ].join('\n');
    const captures = provider.parse(code, 'Sources/M/Box.swift');
    const init = captures.find((c) => c.tag === CAPTURE_TAGS.CONSTRUCTOR_DEF);
    expect(init?.name).toBe('init');
    expect(init?.startLine).toBe(2);
    expect(init?.properties?.['enclosingClass']).toBe('Box');
    expect(init?.properties?.['parameterLabels']).toBe('["bytes","fromIndex?"]');
    const parameter = captures.find(
      (c) => c.tag === CAPTURE_TAGS.VARIABLE_DEF && c.name === 'index',
    );
    expect(parameter?.properties?.['parameterOwner']).toBe('Box.init');
    expect(parameter?.properties?.['parameterIndex']).toBe('1');
    expect(parameter?.properties?.['parameterType']).toBe('Int');
    const deinit = captures.find((c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'deinit');
    expect(deinit?.properties?.['enclosingClass']).toBe('Box');
    const subscript = captures.find(
      (c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'subscript',
    );
    expect(subscript?.properties?.['enclosingClass']).toBe('Box');
  });

  it('captures a navigation expression as an access of its leading path', () => {
    const code =
      'enum IDENTIFIERS { static let SEQUENCE = 1 }\nfunc f() { _ = IDENTIFIERS.SEQUENCE.rawValue }';
    const captures = provider.parse(code, 't.swift');
    const accesses = captures.filter((c) => c.tag === CAPTURE_TAGS.VARIABLE_ACCESS);
    expect(accesses.some((c) => c.name === 'SEQUENCE' && c.text === 'IDENTIFIERS.SEQUENCE')).toBe(
      true,
    );
    expect(accesses.some((c) => c.name === 'rawValue')).toBe(true);
  });

  it('keeps angle brackets that belong to an operator name', () => {
    const captures = provider.parse(
      'struct Ops { public static func &<<(lhs: Int, rhs: Int) -> Int { lhs } }',
      't.swift',
    );
    const operator = captures.find((c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === '&<<');
    expect(operator).toBeDefined();
    expect(operator?.properties?.['visibility']).toBe('public');
    expect(
      provider.isExported('public static func &<<(lhs: Int, rhs: Int) -> Int { lhs }', '&<<'),
    ).toBe(true);
  });

  it('strips a generic clause from a named function but not from an operator', () => {
    const captures = provider.parse(
      ['func foo<T>(x: T) {}', 'func <=(lhs: Int, rhs: Int) -> Bool { true }'].join('\n'),
      't.swift',
    );
    expect(captures.some((c) => c.name === 'foo')).toBe(true);
    expect(captures.some((c) => c.name === '<=')).toBe(true);
  });

  it('rebuilds a callee written after a binary expression with the receiver on the right', () => {
    const code = [
      'func f() {',
      '  _ = IDENTIFIERS.INTERGER.bytes + self.asn1LengthPrefixed(1)',
      '  _ = a * self.d.e()',
      '}',
    ].join('\n');
    const captures = provider.parse(code, 't.swift');
    const calls = captures.filter((c) => c.tag === CAPTURE_TAGS.METHOD_CALL);
    expect(calls.find((c) => c.name === 'asn1LengthPrefixed')?.text).toBe(
      'self.asn1LengthPrefixed',
    );
    expect(calls.find((c) => c.name === 'e')?.text).toBe('self.d.e');
  });

  it('records the argument labels of a call, including unlabeled positions', () => {
    const code = [
      'func f() {',
      '  _ = UInt16(bytes: 1, fromIndex: 2)',
      '  _ = UInt16(3)',
      '  _ = Foo(a: 1, 2)',
      '}',
    ].join('\n');
    const captures = provider.parse(code, 't.swift');
    const uint = captures
      .filter((c) => c.tag === CAPTURE_TAGS.FUNCTION_CALL && c.name === 'UInt16')
      .map((c) => c.properties?.['argumentLabels']);
    expect(uint).toEqual(['["bytes","fromIndex"]', '[""]']);
    const foo = captures.find((c) => c.tag === CAPTURE_TAGS.FUNCTION_CALL && c.name === 'Foo');
    expect(foo?.properties?.['argumentLabels']).toBe('["a",""]');
  });

  it('treats a public initializer and subscript in an extension as exported', () => {
    expect(provider.isExported('public init(bytes: [UInt8]) {}', 'init')).toBe(true);
    expect(
      provider.isExported('public extension Box { subscript(i: Int) -> Int { 0 } }', 'subscript'),
    ).toBe(true);
    expect(provider.isExported('public extension Box { init(x: Int) {} }', 'init')).toBe(true);
  });
});

describe('SwiftProvider — remaining CryptoSwift branches', () => {
  const provider = new SwiftProvider();

  it('exports a public subscript and an operator in a public extension', () => {
    expect(
      provider.isExported('struct Box { public subscript(i: Int) -> Int { 0 } }', 'subscript'),
    ).toBe(true);
    expect(
      provider.isExported(
        'public extension Ops { static func &<<(lhs: Int, rhs: Int) -> Int { lhs } }',
        '&<<',
      ),
    ).toBe(true);
    expect(provider.isExported('private extension Box { func hidden() {} }', 'hidden')).toBe(false);
    expect(provider.isExported('class Box { func plain() {} }', 'plain')).toBe(false);
  });

  it('files no local type from an initializer body and answers a generic annotation', () => {
    const captures = provider.parse(
      ['struct Init { init() { let x = 1 } }', 'struct G { let a: Box<Int> }'].join('\n'),
      't.swift',
    );
    const init = captures.find((c) => c.tag === CAPTURE_TAGS.CONSTRUCTOR_DEF);
    expect(init?.properties?.['enclosingClass']).toBe('Init');
    const g = captures.find((c) => c.name === 'G');
    expect(g?.properties?.['fieldTypes']).toBe('{"a":"Box"}');
    const optional = provider.parse('struct P { let tuple: (Int, String)? }', 't.swift');
    expect(optional.find((c) => c.name === 'P')?.properties?.['fieldTypes']).toBeUndefined();
    const array = provider.parse('struct A { let arr: [Int] }', 't.swift');
    expect(array.find((c) => c.name === 'A')?.properties?.['fieldTypes']).toBeUndefined();
  });

  it('answers the synthetic Swift AST arms: absent nav suffix, absent keyword tokens and absent callees', () => {
    const exposed = new TestableSwiftProvider();
    expect(exposed.walkAndCaptureForTest(makeNode('navigation_expression', [], 'a'))).toEqual([]);
    const init = exposed.walkAndCaptureForTest(makeNode('init_declaration', [], 'init() {}'));
    expect(init.some((c) => c.tag === CAPTURE_TAGS.CONSTRUCTOR_DEF && c.name === 'init')).toBe(
      true,
    );
    const deinit = exposed.walkAndCaptureForTest(makeNode('deinit_declaration', [], 'deinit {}'));
    expect(deinit.some((c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'deinit')).toBe(true);
    expect(
      exposed.walkAndCaptureForTest(
        makeNode('function_declaration', [makeNode('func', [], 'func')], 'func +'),
      ),
    ).toEqual([]);
    expect(exposed.extractCallNameForTest(makeNode('call_expression', []))).toBeUndefined();
    const nav = makeNode('navigation_expression', [makeNode('simple_identifier', [], 'a')], 'a');
    const call = makeNode('call_expression', [nav], 'a');
    expect(exposed.extractCalleeTextForTest(call)).toBe('a');
  });
});

describe('SwiftProvider — protocol requirements, typealiases and operator syntax', () => {
  const provider = new SwiftProvider();

  it('captures a protocol function requirement as a member of the protocol', () => {
    const captures = provider.parse(
      ['protocol Worker {', '  func encrypt(data: [UInt8]) -> [UInt8]', '}'].join('\n'),
      'Worker.swift',
    );
    const requirement = captures.find(
      (c) => c.tag === CAPTURE_TAGS.METHOD_DEF && c.name === 'encrypt',
    );
    expect(requirement).toBeDefined();
    expect(requirement?.properties?.['enclosingClass']).toBe('Worker');
    expect(requirement?.properties?.['filePath']).toBe('Worker.swift');
    expect(requirement?.startLine).toBe(2);
  });

  it('captures a typealias with the type it names and leaves a closure alias unaliased', () => {
    const captures = provider.parse(
      [
        'private typealias FactoryBox = ReplaceOnceBox<LogHandler>',
        'typealias Plain = Int',
        'typealias Callback = (Int) -> Void',
      ].join('\n'),
      'Logger.swift',
    );
    const alias = (name: string) =>
      captures.find((c) => c.tag === CAPTURE_TAGS.TYPE_DEF && c.name === name);
    expect(alias('FactoryBox')?.properties?.['aliasOf']).toBe('ReplaceOnceBox');
    expect(alias('Plain')?.properties?.['aliasOf']).toBe('Int');
    expect(alias('Callback')).toBeDefined();
    expect(alias('Callback')?.properties?.['aliasOf']).toBeUndefined();
  });

  it('skips a synthetic protocol requirement or typealias that names nothing', () => {
    const exposed = new TestableSwiftProvider();
    expect(
      exposed.walkAndCaptureForTest(makeNode('protocol_function_declaration', [], 'func')),
    ).toEqual([]);
    expect(
      exposed.walkAndCaptureForTest(makeNode('typealias_declaration', [], 'typealias')),
    ).toEqual([]);
    expect(
      exposed
        .walkAndCaptureForTest(
          makeNode('typealias_declaration', [makeNode('type_identifier', [], 'Empty')], 'Empty'),
        )
        .map((capture) => capture.name),
    ).toEqual(['Empty']);
  });

  it('captures operator syntax as a call on the identifier left operand', () => {
    const code = [
      'func f(ghash: UInt128, other: UInt128) {',
      '  _ = ghash ^ other',
      '  _ = ghash == other',
      '  _ = ghash != other',
      '  _ = ghash <= other',
      '  _ = ghash &>> other',
      '  var value = ghash',
      '  value += other',
      '  _ = value & other',
      '  _ = -value',
      '  _ = foo(&value)',
      '  let ok = !(ghash != other)',
      '}',
    ].join('\n');
    const captures = provider.parse(code, 'Ops.swift');
    const ops = captures.filter(
      (c) => c.tag === CAPTURE_TAGS.METHOD_CALL && c.properties?.['operatorSyntax'] === 'true',
    );
    const at = (line: number) =>
      ops.filter((c) => c.startLine === line).map((c) => ({ name: c.name, text: c.text }));
    expect(at(2)).toEqual([{ name: '^', text: 'ghash.^' }]);
    expect(at(4)).toEqual([{ name: '!=', text: 'ghash.!=' }]);
    expect(at(5)).toEqual([{ name: '<=', text: 'ghash.<=' }]);
    expect(at(6)).toEqual([{ name: '&>>', text: 'ghash.&>>' }]);
    expect(at(8)).toEqual([{ name: '+=', text: 'value.+=' }]);
    expect(at(9)).toEqual([{ name: '&', text: 'value.&' }]);
    expect(at(10)).toEqual([{ name: '-', text: 'value.-' }]);
    expect(at(12)).toEqual([{ name: '!=', text: 'ghash.!=' }]);
    expect(
      ops.every(
        (c) => c.properties?.['receiver'] === 'ghash' || c.properties?.['receiver'] === 'value',
      ),
    ).toBe(true);
  });

  it('omits a receiver that is not a plain identifier and skips non-operator tokens', () => {
    const code = [
      'func f(a: Int, b: Int, c: Int, x: inout Int) {',
      '  _ = (a + b) + c',
      '  _ = a &+ b',
      '  _ = f(a: 1, b: 2, c: 3, x: &x)',
      '  var y = a',
      '  y = b',
      '}',
    ].join('\n');
    const captures = provider.parse(code, 'Ops.swift');
    const ops = captures.filter(
      (c) => c.tag === CAPTURE_TAGS.METHOD_CALL && c.properties?.['operatorSyntax'] === 'true',
    );
    const paren = ops.find((c) => c.text === '+');
    expect(paren).toBeDefined();
    expect(paren?.properties?.['receiver']).toBeUndefined();
    expect(ops.some((c) => c.name === '&+')).toBe(true);
    expect(ops.some((c) => c.name === '=')).toBe(false);
  });

  it('skips a synthetic operator expression that carries no operator token', () => {
    const exposed = new TestableSwiftProvider();
    expect(
      exposed.walkAndCaptureForTest(
        makeNode('infix_expression', [makeNode('simple_identifier', [], 'a')], 'a'),
      ),
    ).toEqual([]);
    expect(
      exposed.walkAndCaptureForTest(
        makeNode('prefix_expression', [makeNode('simple_identifier', [], 'a')], 'a'),
      ),
    ).toEqual([]);
  });
});
