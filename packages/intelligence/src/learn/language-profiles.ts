// @code-analyzer/intelligence — the generated half of the language concept cards
//
// **Twelve languages have hand-authored cards; the other twenty-two wear a profile.** A profile is the handful of
// facts that decide how a concept is written in a language — the word that opens a declaration, the token that opens
// an import, the construct that gives the language its shape, and the token that opens a comment — and one generator
// turns those facts into the same `ConceptTemplate` rows the authored cards use. The table stays small enough to read
// in one sitting, and `Record<GeneratedLanguage, LanguageProfile>` makes a newly supported language a compile error
// until its profile exists, so the language list and the concept atlas cannot drift apart.

import type { AuthoredLanguage, ConceptTemplate } from './concepts.js';
import type { SupportedLanguage } from '@code-analyzer/shared';

/** Every supported language without a hand-authored card set: the generated half of the atlas. */
export type GeneratedLanguage = Exclude<SupportedLanguage, AuthoredLanguage>;

/** A token that may precede a declaration keyword, e.g. `pub fn`, `data class`, `local function`. */
const DECLARATION_MODIFIERS =
  '(?:(?:export|public|private|protected|abstract|open|final|static|async|local|case|sealed|data|suspend|pub)\\s+)*';

/** The one definition every generated documentation-comment card carries. */
const COMMENT_DEFINITION = 'How this language attaches a description to the declaration below it.';

/** A language's declaration keyword and the card it produces. */
export interface DeclarationRule {
  /** The word that opens a declaration, e.g. `fn`, `def`, `struct`. */
  readonly keyword: string;
  readonly concept: string;
  readonly definition: string;
}

/** A language's import or include form and the card it produces. */
export interface IncludeRule {
  /** The token that opens the import, e.g. `import`, `#include`, `@import(`. */
  readonly token: string;
  readonly concept: string;
  readonly definition: string;
  /** When true, the token is a call form that may sit anywhere on a line rather than at the line start. */
  readonly anywhere?: boolean;
}

/** A construct that is neither a declaration keyword nor an import, with the pattern that finds it. */
export interface LandmarkRule {
  readonly concept: string;
  readonly definition: string;
  readonly pattern: RegExp;
}

/** The facts that decide how one language's concept cards are generated. */
export interface LanguageProfile {
  readonly language: GeneratedLanguage;
  readonly declaration?: DeclarationRule;
  readonly include?: IncludeRule;
  readonly landmarks: readonly LandmarkRule[];
  /** The token that opens a single-line comment, when the language or format has comments. */
  readonly comment?: string;
}

/** Escape a literal token for use inside a `RegExp` source. */
function escapeToken(token: string): string {
  return token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** A token as a regex fragment that cannot match inside a longer identifier. */
function tokenPattern(token: string): string {
  const left = /^[A-Za-z0-9_]/u.test(token) ? '(?<![A-Za-z0-9_])' : '';
  const right = /[A-Za-z0-9_]$/u.test(token) ? '(?![A-Za-z0-9_])' : '';
  return `${left}${escapeToken(token)}${right}`;
}

/** Compile one language profile into the concept templates the card finder reads. */
export function generateConceptTemplates(profile: LanguageProfile): readonly ConceptTemplate[] {
  const templates: ConceptTemplate[] = [];
  if (profile.declaration !== undefined) {
    templates.push({
      concept: profile.declaration.concept,
      definition: profile.declaration.definition,
      pattern: new RegExp(
        `(?:^|\\n)[ \\t]*${DECLARATION_MODIFIERS}${tokenPattern(profile.declaration.keyword)}`,
      ),
    });
  }
  if (profile.include !== undefined) {
    const anchor =
      profile.include.anywhere === true ? '' : `(?:^|\\n)[ \\t]*${DECLARATION_MODIFIERS}`;
    templates.push({
      concept: profile.include.concept,
      definition: profile.include.definition,
      pattern: new RegExp(`${anchor}${tokenPattern(profile.include.token)}`),
    });
  }
  for (const landmark of profile.landmarks) {
    templates.push({
      concept: landmark.concept,
      definition: landmark.definition,
      pattern: landmark.pattern,
    });
  }
  if (profile.comment !== undefined) {
    templates.push({
      concept: 'documentation comment',
      definition: COMMENT_DEFINITION,
      pattern: new RegExp(`(?:^|\\n)[ \\t]*${escapeToken(profile.comment)}`),
    });
  }
  return templates;
}

/**
 * One profile per generated language, in `SUPPORTED_LANGUAGES` order.
 *
 * The twelve authored languages keep their richer hand-written cards: their concepts were chosen against real files
 * of each language. The profiles below cover every remaining language the pipeline parses — the ten priority
 * languages outside that set plus the data, markup, configuration and document formats whose syntax is their concept.
 */
export const GENERATED_LANGUAGE_PROFILES: Record<GeneratedLanguage, LanguageProfile> = {
  c: {
    language: 'c',
    declaration: {
      keyword: 'struct',
      concept: 'struct definition',
      definition: 'A named aggregate of fields declared as a struct.',
    },
    include: {
      token: '#include',
      concept: 'header include',
      definition: 'A preprocessor directive that textually includes another file.',
    },
    landmarks: [
      {
        concept: 'function definition',
        definition: 'A named function with a return type, a parameter list and a body.',
        pattern:
          /(?:^|\n)[ \t]*(?:static\s+|inline\s+|extern\s+)*[A-Za-z_]\w*(?:\s*\*)?\s+[A-Za-z_]\w*\s*\([^;\n]*\)\s*\{/u,
      },
    ],
    comment: '//',
  },
  dart: {
    language: 'dart',
    declaration: {
      keyword: 'class',
      concept: 'class declaration',
      definition: 'A named type that groups fields and methods.',
    },
    include: {
      token: 'import',
      concept: 'library import',
      definition: 'A directive that brings another library into scope.',
    },
    landmarks: [
      {
        concept: 'async future',
        definition: 'An asynchronous result carried by a Future and awaited by the caller.',
        pattern: /\bFuture\s*<|\bawait\s+/u,
      },
    ],
    comment: '//',
  },
  lua: {
    language: 'lua',
    declaration: {
      keyword: 'function',
      concept: 'function declaration',
      definition: 'A named function declared with `function` and closed by `end`.',
    },
    include: {
      token: 'require(',
      concept: 'module require',
      definition: 'A call that loads another module by name.',
      anywhere: true,
    },
    landmarks: [
      {
        concept: 'local binding',
        definition: 'A variable or function scoped to the block that declares it.',
        pattern: /(?:^|\n)[ \t]*local\s+[A-Za-z_]\w*/u,
      },
    ],
    comment: '--',
  },
  scala: {
    language: 'scala',
    declaration: {
      keyword: 'object',
      concept: 'object declaration',
      definition: 'A singleton instance declared with `object`.',
    },
    include: {
      token: 'import',
      concept: 'import',
      definition: 'A declaration that brings names from a package or object into scope.',
    },
    landmarks: [
      {
        concept: 'immutable value',
        definition: 'A named value bound once with `val`.',
        pattern: /(?:^|\n)[ \t]*(?:lazy\s+)?val\s+[A-Za-z_]\w*/u,
      },
    ],
    comment: '//',
  },
  zig: {
    language: 'zig',
    declaration: {
      keyword: 'fn',
      concept: 'function definition',
      definition: 'A named function introduced with `fn`.',
    },
    include: {
      token: '@import(',
      concept: 'import builtin',
      definition: 'The builtin that loads another file or package by name.',
      anywhere: true,
    },
    landmarks: [
      {
        concept: 'struct type',
        definition: 'A type declared by assigning a struct to a const.',
        pattern: /(?:^|\n)[ \t]*const\s+[A-Za-z_]\w*\s*=\s*struct\b/u,
      },
    ],
    comment: '//',
  },
  elixir: {
    language: 'elixir',
    declaration: {
      keyword: 'defmodule',
      concept: 'module definition',
      definition: 'A named module that groups functions.',
    },
    include: {
      token: 'import',
      concept: 'import',
      definition: "A declaration that brings another module's functions into scope.",
    },
    landmarks: [
      {
        concept: 'function clause',
        definition: 'A public or private function defined with `def` or `defp`.',
        pattern: /(?:^|\n)[ \t]*defp?\s+[A-Za-z_]\w*/u,
      },
    ],
    comment: '#',
  },
  hcl: {
    language: 'hcl',
    declaration: {
      keyword: 'resource',
      concept: 'resource block',
      definition: 'A block that declares one infrastructure resource and its type.',
    },
    landmarks: [
      {
        concept: 'interpolation',
        definition: 'A `${...}` expression that inserts another value into a string.',
        pattern: /\$\{[^}\n]+\}/u,
      },
    ],
    comment: '#',
  },
  dockerfile: {
    language: 'dockerfile',
    declaration: {
      keyword: 'FROM',
      concept: 'base image',
      definition: 'The image a build stage starts from.',
    },
    landmarks: [
      {
        concept: 'build step',
        definition: 'An instruction that runs a command or copies files into the image.',
        pattern: /(?:^|\n)[ \t]*(?:RUN|COPY|ADD)\s+/u,
      },
    ],
    comment: '#',
  },
  yaml: {
    language: 'yaml',
    landmarks: [
      {
        concept: 'mapping',
        definition: 'A key and its value written as `key: value`.',
        pattern: /(?:^|\n)[ \t]*[A-Za-z_][\w.-]*\s*:/u,
      },
      {
        concept: 'sequence item',
        definition: 'One entry of a list introduced with a dash.',
        pattern: /(?:^|\n)[ \t]*-\s+\S/u,
      },
      {
        concept: 'document start',
        definition: 'The marker that opens a YAML document.',
        pattern: /(?:^|\n)---(?:\s|$)/u,
      },
    ],
    comment: '#',
  },
  json: {
    language: 'json',
    landmarks: [
      {
        concept: 'key-value member',
        definition: 'A quoted key and its value separated by a colon.',
        pattern: /(?:^|\n)[ \t]*"[^"\n]+"\s*:/u,
      },
      {
        concept: 'nested container',
        definition: 'A member whose value opens a nested array or object.',
        pattern: /:\s*[[{]/u,
      },
      {
        concept: 'boolean or null literal',
        definition: 'A literal true, false or null carried by a member.',
        pattern: /:\s*(?:true|false|null)\b/u,
      },
    ],
  },
  toml: {
    language: 'toml',
    landmarks: [
      {
        concept: 'table header',
        definition: 'A bracketed heading that opens a table of keys.',
        pattern: /(?:^|\n)[ \t]*\[\[?[A-Za-z0-9_.-]+\]\]?/u,
      },
      {
        concept: 'key-value pair',
        definition: 'A key and its value separated by an equals sign.',
        pattern: /(?:^|\n)[ \t]*[A-Za-z0-9_.-]+\s*=/u,
      },
      {
        concept: 'inline array',
        definition: 'A key whose value is written as an inline array.',
        pattern: /=\s*\[/u,
      },
    ],
    comment: '#',
  },
  sql: {
    language: 'sql',
    landmarks: [
      {
        concept: 'select query',
        definition: 'A statement that reads rows from one or more tables.',
        pattern: /(?:^|\n)[ \t]*select\b/iu,
      },
      {
        concept: 'table definition',
        definition: 'A statement that creates a table and its columns.',
        pattern: /(?:^|\n)[ \t]*create\s+table\b/iu,
      },
      {
        concept: 'join',
        definition: 'A clause that combines rows from two tables on a condition.',
        pattern: /(?:^|\n)[ \t]*(?:inner\s+|left\s+|right\s+|full\s+)?join\b/iu,
      },
    ],
    comment: '--',
  },
  bash: {
    language: 'bash',
    declaration: {
      keyword: 'function',
      concept: 'function definition',
      definition: 'A named shell function introduced with `function`.',
    },
    include: {
      token: 'source',
      concept: 'script sourcing',
      definition: 'A statement that runs another script in the current shell.',
    },
    landmarks: [
      {
        concept: 'variable expansion',
        definition: 'A parameter expanded with a dollar sign.',
        pattern: /\$(?:\{[A-Za-z_]\w*\}|[A-Za-z_]\w*)/u,
      },
    ],
    comment: '#',
  },
  markdown: {
    language: 'markdown',
    landmarks: [
      {
        concept: 'heading',
        definition: 'A section title written with one to six leading hashes.',
        pattern: /(?:^|\n)#{1,6}[ \t]+\S/u,
      },
      {
        concept: 'link',
        definition: 'Link text followed by its target in parentheses.',
        pattern: /\[[^\]\n]+\]\([^)\n]+\)/u,
      },
      {
        concept: 'fenced code block',
        definition: 'Code fenced by a line of backticks or tildes.',
        pattern: /(?:^|\n)[ \t]*(?:```|~~~)/u,
      },
    ],
  },
  pdf: {
    language: 'pdf',
    landmarks: [
      {
        concept: 'pdf header',
        definition: 'The signature that opens a PDF document.',
        pattern: /%PDF-\d/u,
      },
      {
        concept: 'indirect object',
        definition: 'A numbered object that holds one part of the document.',
        pattern: /\b\d+\s+\d+\s+obj\b/u,
      },
      {
        concept: 'page object',
        definition: 'An object that describes one page of the document.',
        pattern: /\/Type\s*\/Page\b/u,
      },
    ],
  },
  html: {
    language: 'html',
    landmarks: [
      {
        concept: 'element tag',
        definition: 'An opening or closing tag that marks an element.',
        pattern: /<\/?[a-z][\w-]*/u,
      },
      {
        concept: 'attribute',
        definition: 'A named value written on an element such as href or class.',
        pattern: /[a-z-]+="[^"\n]*"/u,
      },
    ],
    comment: '<!--',
  },
  xml: {
    language: 'xml',
    landmarks: [
      {
        concept: 'xml declaration',
        definition: 'The declaration that opens an XML document with its version.',
        pattern: /<\?xml\b/u,
      },
      {
        concept: 'element tag',
        definition: 'An opening or closing tag that marks an element.',
        pattern: /<\/?[A-Za-z_][\w:.-]*/u,
      },
      {
        concept: 'namespace declaration',
        definition: 'An attribute that binds a prefix to a namespace URI.',
        pattern: /\bxmlns(?::[A-Za-z_][\w-]*)?="[^"]*"/u,
      },
    ],
    comment: '<!--',
  },
  css: {
    language: 'css',
    landmarks: [
      {
        concept: 'class selector',
        definition: 'A selector that targets elements by their class name.',
        pattern: /(?:^|\n)[ \t]*\.[A-Za-z_][\w-]*\s*[,{]/u,
      },
      {
        concept: 'custom property',
        definition: 'A named value declared with two leading dashes for reuse.',
        pattern: /--[A-Za-z_][\w-]*\s*:/u,
      },
      {
        concept: 'media query',
        definition: 'A rule block that applies styles under a media condition.',
        pattern: /@media[^{]*\{/u,
      },
    ],
    comment: '/*',
  },
  r: {
    language: 'r',
    include: {
      token: 'library(',
      concept: 'package attach',
      definition: 'A call that attaches an installed package to the search path.',
      anywhere: true,
    },
    landmarks: [
      {
        concept: 'assignment',
        definition: 'A value bound to a name with the left arrow.',
        pattern: /(?:^|\n)[ \t]*[A-Za-z_.][\w.]*\s*<-\s*/u,
      },
      {
        concept: 'function expression',
        definition: 'A function value built with `function(...)`.',
        pattern: /\bfunction\s*\(/u,
      },
    ],
    comment: '#',
  },
  groovy: {
    language: 'groovy',
    declaration: {
      keyword: 'def',
      concept: 'untyped definition',
      definition: 'A definition whose type is left to the runtime with `def`.',
    },
    include: {
      token: 'import',
      concept: 'import',
      definition: 'A declaration that brings names from a package or class into scope.',
    },
    landmarks: [
      {
        concept: 'GString interpolation',
        definition: 'A value interpolated into a string with `${...}`.',
        pattern: /\$\{[^}\n]+\}/u,
      },
    ],
    comment: '//',
  },
  svelte: {
    language: 'svelte',
    landmarks: [
      {
        concept: 'component script',
        definition: 'The script block that holds the component state and logic.',
        pattern: /(?:^|\n)[ \t]*<script\b/u,
      },
      {
        concept: 'template block',
        definition: 'A template directive such as `{#if}`, `{#each}` or `{:else}`.',
        pattern: /\{[#:/][a-z]\w*/u,
      },
      {
        concept: 'event handler',
        definition: 'A directive that runs code in response to a DOM event.',
        pattern: /\bon:[a-z]+=/u,
      },
    ],
    comment: '<!--',
  },
  arkts: {
    language: 'arkts',
    declaration: {
      keyword: 'struct',
      concept: 'struct declaration',
      definition: 'A named UI component or value type declared with `struct`.',
    },
    include: {
      token: 'import',
      concept: 'module import',
      definition: "A declaration that brings another module's exports into scope.",
    },
    landmarks: [
      {
        concept: 'decorator',
        definition: 'A decorator that marks a component, entry point or reactive state.',
        pattern: /@(?:Component|Entry|State|Prop|Link|Builder|Provide|Consume)\b/u,
      },
    ],
    comment: '//',
  },
};
