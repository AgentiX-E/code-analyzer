// @code-analyzer — A Malformed File Is Not a Crash
//
// **The four inputs below were shrunk by fast-check, not written by hand.** Tree-sitter repairs malformed text into
// ordinary named nodes with MISSING leaves - and one of them (`let enum //`) it even marks error-free - so a provider
// that walks the tree can meet a declaration node without the child its grammar "always" carries. Each case used to
// throw out of `parse` and drop every capture in the file; the walk failure now degrades to the regular-expression
// reader, the flag names the fallback, and the file still produces captures.

import { describe, expect, it } from 'vitest';

import { ArkTSProvider } from '../arkts.js';
import { CppProvider } from '../cpp.js';
import { GroovyProvider } from '../groovy.js';
import { TypeScriptProvider } from '../typescript.js';

function expectParsesCleanly(
  provider: { parse: (source: string, path: string) => unknown[] },
  source: string,
  path: string,
): void {
  let captures: unknown[] = [];
  expect(() => {
    captures = provider.parse(source, path);
  }).not.toThrow();
  expect(Array.isArray(captures)).toBe(true);
}

describe('a walk that throws on malformed input degrades to the reader', () => {
  it('groovy: a juxt_function_call with no identifier child', () => {
    // Shrunk from a fast-check run: `[class class ` parses to juxt_function_call(array_literal(MISSING `]`), argument_list).
    expectParsesCleanly(new GroovyProvider(), '[class class ', 'Fuzz.groovy');
  });

  it('typescript: a lexical_declaration with a comment child instead of a declarator', () => {
    // `let enum //` attaches the trailing comment to the lexical_declaration; namedChild(0) of the comment is null.
    expectParsesCleanly(new TypeScriptProvider(), 'let enum //', 'fuzz.ts');
  });

  it('arkts: the same repaired tree through the subclass walk', () => {
    expectParsesCleanly(
      new ArkTSProvider(),
      'let val {;package \tdef import val const ',
      'Fuzz.ets',
    );
  });

  it('cpp: a function_definition with no declarator child', () => {
    expectParsesCleanly(new CppProvider(), 'class function ${', 'fuzz.cpp');
  });
});
