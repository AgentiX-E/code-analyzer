// @code-analyzer — Fuzzed language parsing on arbitrary source text
//
// **A parser is the one place where arbitrary text is the normal input.** Every priority language provider is fed
// random and token-rich sources and asserted to keep the capture contract: an array whose line and byte spans are
// well-formed, the same answer for the same input, and **no state carried from the previous file** (a doc comment
// that leaks from one file into the next is the bug this property exists to catch).
//
// This is also the fuzzer OpenSSF Scorecard detects: its TypeScript language spec credits a repository whose `.ts`
// files import `fast-check`, and `checks/raw/fuzzing.go` reads the import, not a comment.

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ArkTSProvider } from '../../packages/analyzer/src/languages/arkts.js';
import { BashProvider } from '../../packages/analyzer/src/languages/bash.js';
import { CProvider } from '../../packages/analyzer/src/languages/c.js';
import { CppProvider } from '../../packages/analyzer/src/languages/cpp.js';
import { CSharpProvider } from '../../packages/analyzer/src/languages/csharp.js';
import { CssProvider } from '../../packages/analyzer/src/languages/css.js';
import { DartProvider } from '../../packages/analyzer/src/languages/dart.js';
import { DockerfileProvider } from '../../packages/analyzer/src/languages/dockerfile.js';
import { ElixirProvider } from '../../packages/analyzer/src/languages/elixir.js';
import { GoProvider } from '../../packages/analyzer/src/languages/go.js';
import { GroovyProvider } from '../../packages/analyzer/src/languages/groovy.js';
import { HclProvider } from '../../packages/analyzer/src/languages/hcl.js';
import { HtmlProvider } from '../../packages/analyzer/src/languages/html.js';
import { JavaProvider } from '../../packages/analyzer/src/languages/java.js';
import { JavaScriptProvider } from '../../packages/analyzer/src/languages/javascript.js';
import { JsonProvider } from '../../packages/analyzer/src/languages/json.js';
import { KotlinProvider } from '../../packages/analyzer/src/languages/kotlin.js';
import { LuaProvider } from '../../packages/analyzer/src/languages/lua.js';
import { MarkdownProvider } from '../../packages/analyzer/src/languages/markdown.js';
import { PhpProvider } from '../../packages/analyzer/src/languages/php.js';
import { PythonProvider } from '../../packages/analyzer/src/languages/python.js';
import { RProvider } from '../../packages/analyzer/src/languages/r.js';
import { RubyProvider } from '../../packages/analyzer/src/languages/ruby.js';
import { RustProvider } from '../../packages/analyzer/src/languages/rust.js';
import { ScalaProvider } from '../../packages/analyzer/src/languages/scala.js';
import { SqlProvider } from '../../packages/analyzer/src/languages/sql.js';
import { SvelteProvider } from '../../packages/analyzer/src/languages/svelte.js';
import { SwiftProvider } from '../../packages/analyzer/src/languages/swift.js';
import { TomlProvider } from '../../packages/analyzer/src/languages/toml.js';
import { TypeScriptProvider } from '../../packages/analyzer/src/languages/typescript.js';
import { XmlProvider } from '../../packages/analyzer/src/languages/xml.js';
import { YamlProvider } from '../../packages/analyzer/src/languages/yaml.js';
import { ZigProvider } from '../../packages/analyzer/src/languages/zig.js';

import type { LanguageProvider } from '../../packages/analyzer/src/languages/provider.js';

interface FuzzTarget {
  name: string;
  provider: LanguageProvider;
  filePath: string;
}

const TARGETS: FuzzTarget[] = [
  { name: 'java', provider: new JavaProvider(), filePath: 'Fuzz.java' },
  { name: 'javascript', provider: new JavaScriptProvider(), filePath: 'fuzz.js' },
  { name: 'typescript', provider: new TypeScriptProvider(), filePath: 'fuzz.ts' },
  { name: 'python', provider: new PythonProvider(), filePath: 'fuzz.py' },
  { name: 'groovy', provider: new GroovyProvider(), filePath: 'fuzz.groovy' },
  { name: 'xml', provider: new XmlProvider(), filePath: 'fuzz.xml' },
  { name: 'yaml', provider: new YamlProvider(), filePath: 'fuzz.yaml' },
  { name: 'json', provider: new JsonProvider(), filePath: 'fuzz.json' },
  { name: 'kotlin', provider: new KotlinProvider(), filePath: 'Fuzz.kt' },
  { name: 'swift', provider: new SwiftProvider(), filePath: 'Fuzz.swift' },
  { name: 'arkts', provider: new ArkTSProvider(), filePath: 'Fuzz.ets' },
  { name: 'rust', provider: new RustProvider(), filePath: 'fuzz.rs' },
  { name: 'go', provider: new GoProvider(), filePath: 'fuzz.go' },
  { name: 'csharp', provider: new CSharpProvider(), filePath: 'Fuzz.cs' },
  { name: 'php', provider: new PhpProvider(), filePath: 'fuzz.php' },
  { name: 'ruby', provider: new RubyProvider(), filePath: 'fuzz.rb' },
  { name: 'cpp', provider: new CppProvider(), filePath: 'fuzz.cpp' },
  { name: 'c', provider: new CProvider(), filePath: 'fuzz.c' },
  { name: 'dart', provider: new DartProvider(), filePath: 'fuzz.dart' },
  { name: 'lua', provider: new LuaProvider(), filePath: 'fuzz.lua' },
  { name: 'scala', provider: new ScalaProvider(), filePath: 'fuzz.scala' },
  { name: 'zig', provider: new ZigProvider(), filePath: 'fuzz.zig' },
  { name: 'elixir', provider: new ElixirProvider(), filePath: 'fuzz.ex' },
  { name: 'hcl', provider: new HclProvider(), filePath: 'fuzz.hcl' },
  { name: 'dockerfile', provider: new DockerfileProvider(), filePath: 'Dockerfile' },
  { name: 'sql', provider: new SqlProvider(), filePath: 'fuzz.sql' },
  { name: 'bash', provider: new BashProvider(), filePath: 'fuzz.sh' },
  { name: 'toml', provider: new TomlProvider(), filePath: 'fuzz.toml' },
  { name: 'markdown', provider: new MarkdownProvider(), filePath: 'fuzz.md' },
  { name: 'html', provider: new HtmlProvider(), filePath: 'fuzz.html' },
  { name: 'css', provider: new CssProvider(), filePath: 'fuzz.css' },
  { name: 'r', provider: new RProvider(), filePath: 'fuzz.r' },
  { name: 'svelte', provider: new SvelteProvider(), filePath: 'Fuzz.svelte' },
];

const TOKENS = [
  'class ',
  'function ',
  'const ',
  'export ',
  'return ',
  'if ',
  'def ',
  'fun ',
  'val ',
  'import ',
  'package ',
  '@',
  '{',
  '}',
  '(',
  ')',
  '[',
  ']',
  '<',
  '>',
  '"',
  "'",
  '`',
  ';',
  ':',
  '=',
  '#',
  '//',
  '/*',
  '*/',
  '\n',
  '\t',
  '\\',
  '${',
  '&&',
  '=>',
  'λ',
  '中文',
];

const tokenSourceArb = fc
  .array(fc.constantFrom(...TOKENS), { maxLength: 40 })
  .map((tokens) => tokens.join(''));

/** Arbitrary text, plus a token-rich generator that lands on real grammar shapes far more often. */
const sourceArb = fc.oneof(
  { weight: 1, arbitrary: fc.string({ maxLength: 100 }) },
  { weight: 3, arbitrary: tokenSourceArb },
);

describe('fuzz: every language provider keeps the capture contract on arbitrary source', () => {
  for (const target of TARGETS) {
    it(`${target.name}: parse returns well-formed captures and never throws`, () => {
      fc.assert(
        fc.property(sourceArb, (source) => {
          const captures = target.provider.parse(source, target.filePath);
          expect(Array.isArray(captures)).toBe(true);
          for (const capture of captures) {
            expect(typeof capture.tag).toBe('string');
            expect(capture.tag.length).toBeGreaterThan(0);
            expect(typeof capture.text).toBe('string');
            expect(Number.isInteger(capture.startLine)).toBe(true);
            expect(Number.isInteger(capture.endLine)).toBe(true);
            expect(capture.startLine).toBeGreaterThanOrEqual(1);
            expect(capture.endLine).toBeGreaterThanOrEqual(capture.startLine);
            expect(Number.isInteger(capture.startByte)).toBe(true);
            expect(Number.isInteger(capture.endByte)).toBe(true);
            expect(capture.startByte).toBeGreaterThanOrEqual(0);
            expect(capture.endByte).toBeGreaterThanOrEqual(capture.startByte);
          }
        }),
        { numRuns: 80 },
      );
    });

    it(`${target.name}: extractImports returns well-formed imports and never throws`, () => {
      fc.assert(
        fc.property(sourceArb, (source) => {
          const imports = target.provider.extractImports(source);
          expect(Array.isArray(imports)).toBe(true);
          for (const entry of imports) {
            expect(typeof entry.source).toBe('string');
            expect(Array.isArray(entry.names)).toBe(true);
            expect(Number.isInteger(entry.lineNumber)).toBe(true);
          }
        }),
        { numRuns: 60 },
      );
    });

    it(`${target.name}: parsing is deterministic and leaks no state between files`, () => {
      let counter = 0;
      fc.assert(
        fc.property(sourceArb, sourceArb, (first, second) => {
          counter += 1;
          const path = counter % 2 === 0 ? target.filePath : `other-${counter}.txt`;
          const a1 = target.provider.parse(first, target.filePath);
          const b1 = target.provider.parse(second, path);
          const a2 = target.provider.parse(first, target.filePath);
          expect(a2).toEqual(a1);
          expect(Array.isArray(b1)).toBe(true);
        }),
        { numRuns: 30 },
      );
    });

    it(`${target.name}: a zero-width prefix does not change what is parsed`, () => {
      fc.assert(
        fc.property(sourceArb, (source) => {
          const plain = target.provider.parse(source, target.filePath);
          const prefixed = target.provider.parse(`\uFEFF${source}`, target.filePath);
          expect(prefixed).toEqual(plain);
        }),
        { numRuns: 30 },
      );
    });
  }
});

describe('fuzz: JSON provider accepts every JSON value and round-trips its shape', () => {
  const jsonProvider = new JsonProvider();

  it('parses any fc.jsonValue serialization without throwing, deterministically', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const text = JSON.stringify(value);
        const first = jsonProvider.parse(text, 'fuzz.json');
        const second = jsonProvider.parse(text, 'fuzz.json');
        expect(second).toEqual(first);
        // Every capture keeps the contract even for deeply nested values.
        for (const capture of first) {
          expect(capture.startLine).toBeGreaterThanOrEqual(1);
          expect(capture.endLine).toBeGreaterThanOrEqual(capture.startLine);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('extracts a capture for every top-level key of an object', () => {
    const objectArb = fc.dictionary(
      fc.stringMatching(/^[a-zA-Z_][a-zA-Z0-9_]{0,12}$/),
      fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.string({ maxLength: 20 })),
      { maxKeys: 8 },
    );
    fc.assert(
      fc.property(objectArb, (object) => {
        const captures = jsonProvider.parse(JSON.stringify(object), 'fuzz.json');
        const names = new Set(captures.map((capture) => capture.name));
        for (const key of Object.keys(object)) {
          expect(names.has(key)).toBe(true);
        }
      }),
      { numRuns: 60 },
    );
  });
});
