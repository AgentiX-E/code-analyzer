// @code-analyzer/intelligence — language concept cards backed by real occurrences
//
// **A concept card is a definition plus a pointer, and without the pointer it is not shown.** Twelve languages have
// hand-authored concepts here (the priority set: TypeScript, JavaScript, Java, Python, Kotlin, Swift, Go, Rust, C#,
// Ruby, PHP, C++); every other supported language is compiled from a profile in `language-profiles.ts`, so each of
// the languages the pipeline parses teaches its own syntax rather than three generic slots. An unrecognised language
// name still falls back to the generic set. A card whose pattern matches no line of the repository is dropped rather
// than shown without evidence.

import { GENERATED_LANGUAGE_PROFILES, generateConceptTemplates } from './language-profiles.js';

import type { GeneratedLanguage } from './language-profiles.js';
import type { ConceptCard, FactRef, SupportedLanguage } from '@code-analyzer/shared';

/** One concept definition and the pattern that finds a real occurrence of it. */
export interface ConceptTemplate {
  readonly concept: string;
  readonly definition: string;
  readonly pattern: RegExp;
}

/** A file as the concept finder reads it. */
export interface ConceptFile {
  readonly path: string;
  readonly content: string;
}

const GENERIC_CONCEPTS: readonly ConceptTemplate[] = [
  {
    concept: 'imports',
    definition: "How this language brings another file's declarations into scope.",
    pattern:
      /(?:^|\n)[ \t]*(?:import\b|from\s+\S+\s+import\b|#include\b|require\s*\(|using\b|use\b)/,
  },
  {
    concept: 'exported surface',
    definition: 'How this language marks a declaration as visible outside its file.',
    pattern: /(?:^|\n)[ \t]*(?:export\b|public\b|pub\b)/,
  },
  {
    concept: 'documentation comment',
    definition: 'How this language attaches a description to the declaration below it.',
    pattern: /\/\*\*|\/\/|#[ \t]/,
  },
];

/** The twelve languages whose cards are written by hand, in authoring order. */
export const AUTHORED_LANGUAGE_IDS = [
  'typescript',
  'javascript',
  'java',
  'python',
  'kotlin',
  'swift',
  'go',
  'rust',
  'csharp',
  'ruby',
  'php',
  'cpp',
] as const;

/** One of the twelve languages with a hand-authored card set. */
export type AuthoredLanguage = (typeof AUTHORED_LANGUAGE_IDS)[number];

const AUTHORED_CONCEPTS: Record<AuthoredLanguage, readonly ConceptTemplate[]> = {
  typescript: [
    {
      concept: 'interface',
      definition: 'A named structural contract that an object must satisfy.',
      pattern: /(?:^|\n)[ \t]*(?:export\s+)?interface\s+\w+/,
    },
    {
      concept: 'type annotation',
      definition: 'A declared type on a value, parameter or return position.',
      pattern: /:\s*(?:string|number|boolean|Promise<)\b/,
    },
    {
      concept: 'async function',
      definition: 'A function that returns a promise and may await another promise.',
      pattern: /(?:^|\n)[ \t]*(?:export\s+)?async\s+(?:function\b|\()/,
    },
  ],
  javascript: [
    {
      concept: 'module export',
      definition: 'A declaration published to importers through the module system.',
      pattern: /(?:^|\n)[ \t]*export\s+(?:default\s+)?(?:function|const|class|async)\b/,
    },
    {
      concept: 'arrow function',
      definition: 'A function expression with lexical `this`, written with a fat arrow.',
      pattern: /=>\s*[{(]|\([^()]*\)\s*=>/,
    },
    {
      concept: 'async function',
      definition: 'A function that returns a promise and may await another promise.',
      pattern: /(?:^|\n)[ \t]*async\s+function\b|\bawait\s+/,
    },
  ],
  java: [
    {
      concept: 'class declaration',
      definition: 'A named reference type that groups state and behaviour.',
      pattern: /(?:^|\n)[ \t]*(?:public\s+)?(?:final\s+|abstract\s+)?class\s+\w+/,
    },
    {
      concept: 'annotation',
      definition: 'Metadata attached to a declaration with an at-sign.',
      pattern: /(?:^|\n)[ \t]*@\w+/,
    },
    {
      concept: 'interface',
      definition: 'A named contract that classes can implement.',
      pattern: /(?:^|\n)[ \t]*(?:public\s+)?interface\s+\w+/,
    },
  ],
  python: [
    {
      concept: 'decorator',
      definition: 'A callable applied to a function or class with an at-sign.',
      pattern: /(?:^|\n)[ \t]*@\w+/,
    },
    {
      concept: 'class definition',
      definition: 'A named type that groups attributes and methods.',
      pattern: /(?:^|\n)[ \t]*class\s+\w+/,
    },
    {
      concept: 'type hint',
      definition: 'A declared parameter or return type attached to a definition.',
      pattern: /def\s+\w+\([^)]*:\s*\w+|->\s*\w+/,
    },
  ],
  kotlin: [
    {
      concept: 'class declaration',
      definition: 'A named type, optionally a data class with generated equality.',
      pattern: /(?:^|\n)[ \t]*(?:data\s+|sealed\s+|open\s+)?class\s+\w+/,
    },
    {
      concept: 'function',
      definition: 'A named block of behaviour introduced with `fun`.',
      pattern: /(?:^|\n)[ \t]*(?:suspend\s+)?fun\s+\w+/,
    },
    {
      concept: 'read-only binding',
      definition: 'A value bound once with `val`, or reassignable with `var`.',
      pattern: /(?:^|\n)[ \t]*(?:val|var)\s+\w+/,
    },
  ],
  swift: [
    {
      concept: 'struct',
      definition: 'A value type that groups properties and methods.',
      pattern: /(?:^|\n)[ \t]*(?:public\s+)?struct\s+\w+/,
    },
    {
      concept: 'protocol',
      definition: 'A contract that types adopt by implementing its requirements.',
      pattern: /(?:^|\n)[ \t]*(?:public\s+)?protocol\s+\w+/,
    },
    {
      concept: 'optional binding',
      definition: 'A guard or optional type that makes absence explicit before use.',
      pattern: /(?:^|\n)[ \t]*guard\s+(?:let|var)\b|\w+\?(?:[.,)\s]|$)/,
    },
  ],
  go: [
    {
      concept: 'package clause',
      definition: 'The package name every file in a directory shares.',
      pattern: /(?:^|\n)package\s+\w+/,
    },
    {
      concept: 'struct type',
      definition: 'A named aggregate of fields declared with `type ... struct`.',
      pattern: /(?:^|\n)[ \t]*type\s+\w+\s+struct\s*\{/,
    },
    {
      concept: 'error return',
      definition: 'An explicit `error` result checked by the caller.',
      pattern: /\)\s*\(?[^\n)]*\berror\b\)?|if\s+err\s*!=\s*nil/,
    },
  ],
  rust: [
    {
      concept: 'borrowing',
      definition: 'A reference that lends a value without taking ownership.',
      pattern: /&\s*(?:mut\s+)?\w+/,
    },
    {
      concept: 'trait',
      definition: 'A set of methods a type can implement.',
      pattern: /(?:^|\n)[ \t]*(?:pub\s+)?trait\s+\w+/,
    },
    {
      concept: 'result type',
      definition: 'A return type that carries either a value or an error.',
      pattern: /Result<\s*\w+/,
    },
  ],
  csharp: [
    {
      concept: 'namespace',
      definition: 'A named scope that groups related types.',
      pattern: /(?:^|\n)[ \t]*namespace\s+[\w.]+/,
    },
    {
      concept: 'auto-property',
      definition: 'A property with compiler-generated backing storage.',
      pattern: /(?:^|\n)[ \t]*(?:public|private|protected)\s+[\w<>?[\]]+\s+\w+\s*\{\s*get;/,
    },
    {
      concept: 'async task',
      definition: 'An asynchronous method whose result is a `Task`.',
      pattern: /\bTask(?:<[^>]+>)?\b/,
    },
  ],
  ruby: [
    {
      concept: 'method definition',
      definition: 'A named method introduced with `def`.',
      pattern: /(?:^|\n)[ \t]*def\s+\w+/,
    },
    {
      concept: 'block',
      definition: 'An anonymous block passed to an iterator with `do` or braces.',
      pattern: /(?:^|\n)[ \t]*\w+\.each\s+do\b|\{\s*\|[^|]+\|/,
    },
    {
      concept: 'module or class',
      definition: 'A named namespace or type introduced with `module` or `class`.',
      pattern: /(?:^|\n)[ \t]*(?:module|class)\s+\w+/,
    },
  ],
  php: [
    {
      concept: 'function or method',
      definition: 'A named callable introduced with `function`.',
      pattern: /(?:^|\n)[ \t]*(?:public\s+|private\s+|protected\s+)?function\s+\w+/,
    },
    {
      concept: 'variable',
      definition: 'A name prefixed with a dollar sign.',
      pattern: /\$\w+/,
    },
    {
      concept: 'namespace import',
      definition: 'A declaration that imports or names a namespace.',
      pattern: /(?:^|\n)[ \t]*(?:namespace|use)\s+[\w\\]+/,
    },
  ],
  cpp: [
    {
      concept: 'header include',
      definition: 'A preprocessor directive that textually includes another file.',
      pattern: /(?:^|\n)#include\b/,
    },
    {
      concept: 'template',
      definition: 'A declaration parameterised over types or values.',
      pattern: /template\s*</,
    },
    {
      concept: 'namespace',
      definition: 'A named scope that groups declarations.',
      pattern: /(?:^|\n)[ \t]*namespace\s+\w+\s*\{/,
    },
  ],
};

/** The languages compiled from a profile, in `SUPPORTED_LANGUAGES` order. */
export const GENERATED_CONCEPT_LANGUAGES: readonly GeneratedLanguage[] = Object.keys(
  GENERATED_LANGUAGE_PROFILES,
) as GeneratedLanguage[];

function compileProfiles(): Record<GeneratedLanguage, readonly ConceptTemplate[]> {
  const entries = GENERATED_CONCEPT_LANGUAGES.map(
    (language) =>
      [language, generateConceptTemplates(GENERATED_LANGUAGE_PROFILES[language])] as const,
  );
  return Object.fromEntries(entries) as Record<GeneratedLanguage, readonly ConceptTemplate[]>;
}

const GENERATED_CONCEPTS = compileProfiles();

/**
 * Every supported language's templates. **Typed as `Record<SupportedLanguage, …>` on purpose**: adding a language to
 * the shared union fails `tsc` here until its cards — authored or generated — exist.
 */
const ALL_CONCEPTS: Readonly<Record<SupportedLanguage, readonly ConceptTemplate[]>> = {
  ...AUTHORED_CONCEPTS,
  ...GENERATED_CONCEPTS,
};

/** The languages that carry hand-authored concept cards. */
export const AUTHORED_CONCEPT_LANGUAGES: readonly AuthoredLanguage[] = [...AUTHORED_LANGUAGE_IDS];

/** The templates for a language: its own set when supported, the three generic concepts otherwise. */
export function conceptTemplatesFor(language: string): readonly ConceptTemplate[] {
  return (
    (ALL_CONCEPTS as Readonly<Record<string, readonly ConceptTemplate[]>>)[language] ??
    GENERIC_CONCEPTS
  );
}

/** The 1-based line of a character index. */
export function lineAtIndex(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

/** The line a regex match starts on, counting a leading newline as the boundary before the token. */
function matchLine(content: string, index: number): number {
  const offset = content.charAt(index) === '\n' ? 1 : 0;
  return lineAtIndex(content, index + offset);
}

/** Cards for one file: a concept is included only when its pattern matches a real line. */
export function cardsFromFile(language: string, file: ConceptFile): ConceptCard[] {
  const cards: ConceptCard[] = [];
  for (const template of conceptTemplatesFor(language)) {
    const match = template.pattern.exec(file.content);
    if (match === null) continue;
    cards.push({
      language,
      concept: template.concept,
      definition: template.definition,
      whereInRepo: [{ filePath: file.path, line: matchLine(file.content, match.index) }],
    });
  }
  return cards;
}

/**
 * Cards for a repository: files are read in path order, each concept collects up to `limit` real occurrences, and a
 * concept with no occurrence is omitted.
 */
export function cardsForRepository(
  language: string,
  files: readonly ConceptFile[],
  limit = 2,
): ConceptCard[] {
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const cards: ConceptCard[] = [];
  for (const template of conceptTemplatesFor(language)) {
    const where: FactRef[] = [];
    for (const file of sorted) {
      if (where.length >= limit) break;
      const match = template.pattern.exec(file.content);
      if (match === null) continue;
      where.push({ filePath: file.path, line: matchLine(file.content, match.index) });
    }
    if (where.length === 0) continue;
    cards.push({
      language,
      concept: template.concept,
      definition: template.definition,
      whereInRepo: where,
    });
  }
  return cards;
}
