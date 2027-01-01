import { SUPPORTED_LANGUAGES } from '@code-analyzer/shared';
import { describe, expect, it } from 'vitest';

import {
  AUTHORED_CONCEPT_LANGUAGES,
  GENERATED_CONCEPT_LANGUAGES,
  cardsForRepository,
  cardsFromFile,
  conceptTemplatesFor,
  lineAtIndex,
} from '../learn/concepts.js';

const AUTHORED_SAMPLES: Readonly<Record<string, string>> = {
  typescript:
    'export interface Foo {\n  bar: string;\n}\nexport async function run() {\n  await x();\n}',
  javascript: 'export const run = () => 1;\nasync function go() {\n  await y();\n}',
  java: 'public class A {\n  @Override\n  public void f() {}\n}\ninterface B {}',
  python: '@dec\ndef f(x: int) -> int:\n    return x\nclass C:\n    pass',
  kotlin: 'data class User(val id: Int)\nsuspend fun load(): User = TODO()\nval x = 1',
  swift: 'public struct S {}\nprotocol P {}\nfunc f() {\n  guard let v = x else { return }\n}',
  go: 'package main\ntype S struct {\n}\nfunc f() (int, error) {\n  if err != nil {\n  }\n  return 0, nil\n}',
  rust: 'fn f(x: &str) -> Result<i32, E> {\n}\npub trait T {}',
  csharp: 'namespace Demo {\n  public string Name { get; set; }\n  async Task Run() {}\n}',
  ruby: 'def run\n  items.each do |x|\n  end\nend\nmodule M\nend',
  php: '<?php\nfunction run($x) {\n  return $x;\n}\nnamespace App;',
  cpp: '#include <vector>\ntemplate <typename T>\nnamespace n {\n}',
};

const GENERATED_SAMPLES: Readonly<Record<string, string>> = {
  c: '#include <stdio.h>\nstruct Point {\n  int x;\n};\nstatic int add(int a, int b) {\n  return a + b;\n}\n// sum',
  dart: "import 'dart:async';\nclass Order {\n  Future<String> load() async {\n    return await fetch();\n  }\n}\n// note",
  lua: 'local json = require("json")\nfunction load(path)\n  return json.decode(path)\nend\n-- note',
  scala: 'import scala.util.Try\nobject Main {\n  val limit = 10\n}\n// note',
  zig: 'const std = @import("std");\npub fn main() void {}\nconst Point = struct {\n  x: i32,\n};\n// note',
  elixir: 'defmodule Orders do\n  import Env\n  def create(x) do\n    x\n  end\nend\n# note',
  hcl: 'resource "aws_s3_bucket" "logs" {\n  bucket = "${var.prefix}-logs"\n}\n# note',
  dockerfile: 'FROM node:22\nRUN npm ci\nCOPY . /app\n# note',
  yaml: '---\nname: build\nsteps:\n  - checkout\n# note',
  json: '{\n  "name": "app",\n  "tags": ["a"],\n  "debug": true\n}',
  toml: '[package]\nname = "demo"\ntags = ["a", "b"]\n# note',
  sql: 'CREATE TABLE orders (\n  id INT\n);\nSELECT o.id FROM orders o\nJOIN users u ON u.id = o.user_id;\n-- note',
  bash: 'function deploy() {\n  source ./env.sh\n  echo "$HOME"\n}\n# note',
  markdown: '# Title\n\nSee [docs](https://example.com).\n\n```ts\nconst a = 1;\n```',
  pdf: '%PDF-1.7\n1 0 obj\n<< /Type /Page >>\nendobj',
  html: '<!DOCTYPE html>\n<html lang="en">\n  <body class="page">\n    <!-- note -->\n  </body>\n</html>',
  xml: '<?xml version="1.0"?>\n<catalog xmlns:bk="urn:books">\n  <bk:book/>\n  <!-- note -->\n</catalog>',
  css: '.card {\n  --gap: 8px;\n}\n@media (max-width: 600px) {\n  .card { padding: 4px; }\n}\n/* note */',
  r: 'library(stats)\nadd <- function(a, b) {\n  a + b\n}\n# note',
  groovy:
    'import groovy.json.JsonSlurper\ndef load(path) {\n  return "reading ${path}"\n}\n// note',
  svelte:
    '<script>\n  let count = 0;\n</script>\n{#if count > 0}\n  <button on:click={() => (count -= 1)}>-</button>\n{/if}\n<!-- note -->',
  arkts:
    "import router from '@ohos.router';\n@Entry\n@Component\nstruct Index {\n  @State count: number = 0;\n}\n// note",
};

describe('language concept cards', () => {
  it('covers every supported language with authored or generated templates and keeps a generic fallback', () => {
    expect(AUTHORED_CONCEPT_LANGUAGES).toHaveLength(12);
    expect(GENERATED_CONCEPT_LANGUAGES).toHaveLength(22);
    const covered = [...AUTHORED_CONCEPT_LANGUAGES, ...GENERATED_CONCEPT_LANGUAGES];
    expect(new Set(covered).size).toBe(covered.length);
    expect([...covered].sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    expect(conceptTemplatesFor('typescript')).toHaveLength(3);
    expect(conceptTemplatesFor('lua').map((template) => template.concept)).toEqual([
      'function declaration',
      'module require',
      'local binding',
      'documentation comment',
    ]);
    expect(conceptTemplatesFor('json')).toHaveLength(3);
    // **An unrecognised name still gets the generic set**, so a file whose language string is empty or new is not
    // left without any card at all.
    const generic = conceptTemplatesFor('klingon');
    expect(generic.map((template) => template.concept)).toEqual([
      'imports',
      'exported surface',
      'documentation comment',
    ]);
    const genericFile = cardsFromFile('klingon', {
      path: 'init.kl',
      content: 'import x\npublic foo\n// c',
    });
    expect(genericFile).toHaveLength(3);
    expect(conceptTemplatesFor('klingon')).toBe(generic);
  });

  it('finds every authored concept in a representative snippet of its language', () => {
    for (const language of AUTHORED_CONCEPT_LANGUAGES) {
      const content = AUTHORED_SAMPLES[language] as string;
      const cards = cardsFromFile(language, { path: `sample.${language}`, content });
      expect(
        cards.map((card) => card.concept),
        language,
      ).toEqual(conceptTemplatesFor(language).map((template) => template.concept));
      for (const card of cards) {
        expect(card.language).toBe(language);
        expect(card.definition.length).toBeGreaterThan(10);
        expect(card.whereInRepo).toHaveLength(1);
        expect(card.whereInRepo[0]?.filePath).toBe(`sample.${language}`);
        expect(card.whereInRepo[0]?.line).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('finds every generated concept in a representative snippet of its language', () => {
    for (const language of GENERATED_CONCEPT_LANGUAGES) {
      const content = GENERATED_SAMPLES[language] as string;
      const cards = cardsFromFile(language, { path: `sample.${language}`, content });
      expect(
        cards.map((card) => card.concept),
        language,
      ).toEqual(conceptTemplatesFor(language).map((template) => template.concept));
      for (const card of cards) {
        expect(card.language).toBe(language);
        expect(card.definition.length).toBeGreaterThan(10);
        expect(card.whereInRepo).toHaveLength(1);
        expect(card.whereInRepo[0]?.filePath).toBe(`sample.${language}`);
        expect(card.whereInRepo[0]?.line).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('hides a generated card when its pattern does not occur in the file', () => {
    expect(cardsFromFile('yaml', { path: 'notes.yaml', content: 'plain text' })).toEqual([]);
    expect(cardsFromFile('dockerfile', { path: 'app', content: 'echo hello' })).toEqual([]);
    const partial = cardsFromFile('json', {
      path: 'package.json',
      content: '{\n  "name": "ok"\n}',
    });
    expect(partial.map((card) => card.concept)).toEqual(['key-value member']);
  });

  it('reports 1-based lines for matches at the start of a line and after a newline', () => {
    expect(lineAtIndex('a\nb\nc', 0)).toBe(1);
    expect(lineAtIndex('a\nb\nc', 2)).toBe(2);
    expect(lineAtIndex('a\nb\nc', 4)).toBe(3);
    const cards = cardsFromFile('typescript', {
      path: 'x.ts',
      content: 'const a = 1;\ninterface Foo {}',
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]?.whereInRepo[0]?.line).toBe(2);
    const yaml = cardsFromFile('yaml', { path: 'x.yaml', content: 'a: 1\n- item\n# note' });
    expect(yaml.map((card) => card.whereInRepo[0]?.line)).toEqual([1, 2, 3]);
  });

  it('omits every concept without a real occurrence', () => {
    expect(cardsFromFile('typescript', { path: 'x.ts', content: 'const a = 1;' })).toEqual([]);
    expect(cardsForRepository('typescript', [{ path: 'x.ts', content: 'const a = 1;' }])).toEqual(
      [],
    );
  });

  it('collects occurrences across files in path order up to the limit', () => {
    const files = [
      { path: 'b.ts', content: 'export interface B {}' },
      { path: 'a.ts', content: 'export interface A {}' },
      { path: 'c.ts', content: 'export interface C {}' },
    ];
    const both = cardsForRepository('typescript', files);
    expect(both).toHaveLength(1);
    expect(both[0]?.concept).toBe('interface');
    expect(both[0]?.whereInRepo).toEqual([
      { filePath: 'a.ts', line: 1 },
      { filePath: 'b.ts', line: 1 },
    ]);
    const one = cardsForRepository('typescript', files, 1);
    expect(one[0]?.whereInRepo).toEqual([{ filePath: 'a.ts', line: 1 }]);
  });
});
