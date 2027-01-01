import { describe, expect, it } from 'vitest';

import {
  AUTHORED_CONCEPT_LANGUAGES,
  cardsForRepository,
  cardsFromFile,
  conceptTemplatesFor,
  lineAtIndex,
} from '../learn/concepts.js';

const SAMPLES: Readonly<Record<string, string>> = {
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

describe('language concept cards', () => {
  it('authors twelve languages and falls back to three generic concepts for the rest', () => {
    expect(AUTHORED_CONCEPT_LANGUAGES).toHaveLength(12);
    expect(AUTHORED_CONCEPT_LANGUAGES).toContain('typescript');
    expect(conceptTemplatesFor('typescript')).toHaveLength(3);
    const generic = conceptTemplatesFor('lua');
    expect(generic.map((template) => template.concept)).toEqual([
      'imports',
      'exported surface',
      'documentation comment',
    ]);
    const genericFile = cardsFromFile('lua', {
      path: 'init.lua',
      content: 'import x\npublic foo\n-- // c',
    });
    expect(genericFile).toHaveLength(3);
    expect(conceptTemplatesFor('lua')).toBe(generic);
  });

  it('finds every authored concept in a representative snippet of its language', () => {
    for (const language of AUTHORED_CONCEPT_LANGUAGES) {
      const content = SAMPLES[language] as string;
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
