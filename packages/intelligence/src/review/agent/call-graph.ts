// @code-analyzer/intelligence — bounded caller and callee lookups for the reading reviewer
//
// **Why a review needs these two questions.** A diff shows a changed function; the defect it introduces is often only
// visible at a call site elsewhere - a caller that still passes the old argument order, a caller that compares a
// return value to the old shape, a call the changed function makes into a helper whose contract moved. The agent's
// existing tools can read a file and search a literal, and neither says **which symbol encloses the use** or
// **whether the scan that found nothing actually reached the end of the index**. Those are the facts an absence
// claim stands on.
//
// **Lexical, deterministic, and bounded.** Each lookup reads files through the reviewer's own `ReviewRepository`,
// scans the symbol index's comment-and-string-masked lines (`FileSymbolIndex.codes`) rather than raw text, uses no
// model and no regular expression built from anything but a validated identifier, and stops at a stated file,
// character and hit ceiling. **A ceiling that stopped the scan is part of the result**, because a complete-looking
// caller list that was cut short is the one wrong answer worse than no answer.
//
// **The scan is not a compiler.** A dynamic call through an alias or reflection is not a caller this lexical pass can
// see, and a same-name call in another module is reported as a reference rather than attributed. The tool text says
// so; the prompt tells the reviewer to open what it relies on.

import { buildSymbolIndex, languageOf } from '../index/symbols.js';

import type { ReviewRepository } from './repository.js';
import type { FileSymbolIndex, SourceLanguage } from '../index/symbols.js';

/** Files one caller lookup may open. Default 400. */
export const DEFAULT_CALL_SCAN_FILES = 400;
/** Source characters one caller lookup may read. Default 1,000,000. */
export const DEFAULT_CALL_SCAN_CHARS = 1_000_000;
/** Hits one lookup may return. Default 40. */
export const MAX_CALL_HITS = 40;

/** The source languages a caller scan reads. Documents and unknown files are skipped, not guessed at. */
const CALL_LANGUAGES: ReadonlySet<SourceLanguage> = new Set<SourceLanguage>([
  'typescript',
  'javascript',
  'arkts',
  'go',
  'python',
  'c',
  'csharp',
  'php',
  'java',
  'kotlin',
  'groovy',
  'ruby',
  'swift',
]);

/** Words that can precede `(` without being a call to a named function. */
const CALLEE_KEYWORDS: ReadonlySet<string> = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'function',
  'typeof',
  'new',
  'super',
  'this',
  'async',
  'await',
  'throw',
  'yield',
  'constructor',
  'case',
  'do',
  'else',
  'try',
  'until',
  'elif',
  'except',
  'with',
  'match',
  'when',
  'foreach',
]);

/** Why a lookup stopped where it did. `complete` is the only reason that supports an absence claim. */
export type CallScanReason =
  'complete' | 'file-limit' | 'char-limit' | 'hit-limit' | 'truncated-read';

/** What a lookup actually examined, so a short answer cannot be read as an exhaustive one. */
export interface CallScanCoverage {
  readonly filesScanned: number;
  readonly filesEligible: number;
  readonly charsScanned: number;
  readonly exhaustive: boolean;
  readonly reason: CallScanReason;
}

/** How one reference uses the symbol. */
export type CallReferenceKind = 'call' | 'mention';

export interface CallerHit {
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  /** The source line, trimmed and capped for a transcript. */
  readonly text: string;
  readonly kind: CallReferenceKind;
  /** The innermost declaration whose span contains the line, or null. */
  readonly enclosing: string | null;
}

export interface CallerLookup {
  readonly ok: true;
  readonly symbol: string;
  readonly hits: readonly CallerHit[];
  readonly coverage: CallScanCoverage;
}

export interface CalleeScope {
  readonly symbol: string;
  readonly startLine: number;
  readonly endLine: number;
}

export interface CalleeHit {
  readonly symbol: string;
  readonly path: string;
  /** 1-based line of the call site. */
  readonly line: number;
  /** The declaration line when the called name is declared in this file, otherwise null. */
  readonly declaredAtLine: number | null;
}

export interface CalleeLookup {
  readonly ok: true;
  readonly path: string;
  readonly scope: CalleeScope | null;
  readonly hits: readonly CalleeHit[];
  readonly coverage: CallScanCoverage;
}

export interface CalleeFailure {
  readonly ok: false;
  readonly reason: 'absent' | 'symbol-not-found';
  readonly path: string;
  readonly symbol: string | null;
}

export type CalleeLookupResult = CalleeLookup | CalleeFailure;

export interface CallLookupLimits {
  readonly maxFiles?: number;
  readonly maxChars?: number;
  readonly maxHits?: number;
}

/** **A symbol is one plain identifier.** Anything else - a dotted path, a pattern, whitespace - would either build a
 * regular expression from caller text or silently scan for the wrong thing, so it is refused before a file is read. */
export function isCallSymbol(symbol: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(symbol);
}

interface FlatSymbol {
  readonly name: string;
  readonly startLine: number;
  readonly endLine: number;
}

function flatSymbols(index: FileSymbolIndex): FlatSymbol[] {
  const out: FlatSymbol[] = [];
  for (const symbol of index.symbols) {
    out.push({ name: symbol.name, startLine: symbol.startLine, endLine: symbol.endLine });
    for (const member of symbol.members) {
      out.push({ name: member.name, startLine: member.startLine, endLine: member.endLine });
    }
  }
  return out;
}

/**
 * **The smallest enclosing declaration, breaking equal spans toward the earlier start line.**
 *
 * Encoding the rank as one comparable number (`span * 1_000_000 + startLine`) makes the tie-break a single `<`
 * instead of nested comparisons. A file has fewer than a million lines, so the second term never changes the span
 * order.
 */
function enclosingOf(flat: readonly FlatSymbol[], line: number): string | null {
  // **The smallest enclosing declaration, breaking equal spans toward the earlier start line.** Encoding the rank
  // as one number (`span * 1_000_000 + startLine`) keeps the ordering in a single comparator; a source file has far
  // fewer than a million lines, so the second term never changes the span order.
  const inside = flat.filter((symbol) => line >= symbol.startLine && line <= symbol.endLine);
  inside.sort(
    (left, right) =>
      (left.endLine - left.startLine) * 1_000_000 +
      left.startLine -
      ((right.endLine - right.startLine) * 1_000_000 + right.startLine),
  );
  return inside[0]?.name ?? null;
}

function declarationLinesOf(flat: readonly FlatSymbol[], name: string): ReadonlySet<number> {
  const lines = new Set<number>();
  for (const symbol of flat) if (symbol.name === name) lines.add(symbol.startLine);
  return lines;
}

function declarationLineMap(flat: readonly FlatSymbol[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const symbol of flat) {
    map.set(symbol.name, Math.min(map.get(symbol.name) ?? Infinity, symbol.startLine));
  }
  return map;
}

/** Import, export-from and include statements name a binding rather than a use, so a caller lookup skips them. */
function isImportLine(code: string): boolean {
  const trimmed = code.trimStart();
  return (
    /^import\b/u.test(trimmed) ||
    /^export\s+(?:\*|\{[^}]*\})\s+from\b/u.test(trimmed) ||
    /^package\b/u.test(trimmed) ||
    /^using\b/u.test(trimmed) ||
    /^#include\b/u.test(trimmed) ||
    /^require\s*\(/u.test(trimmed)
  );
}

function positiveLimit(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 1) return fallback;
  return Math.floor(value);
}

function eligibleFiles(repository: ReviewRepository): string[] {
  return repository
    .listFiles()
    .filter((path) => CALL_LANGUAGES.has(languageOf(path)))
    .sort();
}

/**
 * **Comment and string masking that keeps template interpolation code visible.**
 *
 * The symbol index's `codes` blank the whole template literal, including `${...}`, because a declaration reader does
 * not need an expression inside a string. **A caller lookup does**: `` `Total: ${formatPrice(total)}` `` is a real call
 * site, and the first version of this module read `codes` and reported no caller at all on the end-to-end fixture. So
 * the masking here is local to the lookup and treats backtick templates in the languages that have interpolation as
 * code inside `${...}`, string text outside it, and comments as comments everywhere. Comments and ordinary string
 * bodies are still masked, because a name in a sentence or a log message is not a call site.
 */
function maskCodeLines(language: SourceLanguage, lines: readonly string[]): string[] {
  const hashComment = language === 'python' || language === 'ruby';
  const templates = language === 'typescript' || language === 'javascript' || language === 'arkts';
  const out: string[] = [];
  type Mode = 'code' | 'line' | 'block' | 'single' | 'double' | 'backtick' | 'triple';
  let mode: Mode = 'code';
  let tripleMarker = '';
  /** Every open template expression, with the brace depth its closing `}` has to return to. */
  const templateStack: number[] = [];
  let braceDepth = 0;
  for (const raw of lines) {
    let masked = '';
    let at = 0;
    while (at < raw.length) {
      const ch = raw.charAt(at);
      const next = raw.charAt(at + 1);
      if (mode === 'line') {
        masked += ' ';
        at += 1;
        continue;
      }
      if (mode === 'block') {
        if (ch === '*' && next === '/') {
          masked += '  ';
          mode = 'code';
          at += 2;
          continue;
        }
        masked += ' ';
        at += 1;
        continue;
      }
      if (mode === 'triple') {
        if (raw.startsWith(tripleMarker, at)) {
          masked += ' '.repeat(tripleMarker.length);
          at += tripleMarker.length;
          mode = 'code';
          continue;
        }
        masked += ' ';
        at += 1;
        continue;
      }
      if (mode === 'single' || mode === 'double') {
        const end = mode === 'single' ? "'" : '"';
        if (ch === '\\' && at + 1 < raw.length) {
          masked += '  ';
          at += 2;
          continue;
        }
        if (ch === end) {
          masked += ' ';
          mode = 'code';
          at += 1;
          continue;
        }
        masked += ' ';
        at += 1;
        continue;
      }
      if (mode === 'backtick') {
        if (templates && ch === '$' && next === '{') {
          masked += '  ';
          templateStack.push(braceDepth);
          mode = 'code';
          braceDepth = 0;
          at += 2;
          continue;
        }
        if (ch === '\\' && at + 1 < raw.length) {
          masked += '  ';
          at += 2;
          continue;
        }
        if (ch === '`') {
          masked += ' ';
          mode = 'code';
          at += 1;
          continue;
        }
        masked += ' ';
        at += 1;
        continue;
      }
      // code mode
      if (ch === '/' && next === '/') {
        mode = 'line';
        masked += '  ';
        at += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        mode = 'block';
        masked += '  ';
        at += 2;
        continue;
      }
      if (hashComment && ch === '#') {
        mode = 'line';
        masked += ' ';
        at += 1;
        continue;
      }
      if (
        (language === 'python' || language === 'ruby') &&
        (raw.startsWith("'''", at) || raw.startsWith('"""', at))
      ) {
        tripleMarker = raw.startsWith("'''", at) ? "'''" : '"""';
        mode = 'triple';
        masked += ' '.repeat(tripleMarker.length);
        at += tripleMarker.length;
        continue;
      }
      if (ch === "'" || ch === '"' || (ch === '`' && templates)) {
        mode = ch === "'" ? 'single' : ch === '"' ? 'double' : 'backtick';
        masked += ' ';
        at += 1;
        continue;
      }
      if (ch === '`' && language === 'go') {
        mode = 'backtick';
        masked += ' ';
        at += 1;
        continue;
      }
      if (templates && templateStack.length > 0) {
        if (ch === '{') braceDepth += 1;
        if (ch === '}') {
          if (braceDepth === 0) {
            masked += ' ';
            mode = 'backtick';
            braceDepth = templateStack.pop() as number;
            at += 1;
            continue;
          }
          braceDepth -= 1;
        }
      }
      masked += ch;
      at += 1;
    }
    // End of line ends a line comment and an ordinary single-line string; a template or block comment continues.
    if (mode === 'line') mode = 'code';
    if (mode === 'single' || mode === 'double') mode = 'code';
    out.push(masked);
  }
  return out;
}

/**
 * **Every reference to a plain identifier, bounded by files, characters and hits.**
 *
 * A declaration of the symbol is not a reference and an import is not a use; every other occurrence on a code line
 * (comments and strings are masked by the symbol index) is a `call` when the identifier is followed by `(` and a
 * `mention` otherwise. The coverage object states which ceiling stopped the scan, if any.
 */
export function findCallersIn(
  repository: ReviewRepository,
  symbol: string,
  limits: CallLookupLimits = {},
): CallerLookup {
  const maxFiles = positiveLimit(limits.maxFiles, DEFAULT_CALL_SCAN_FILES);
  const maxChars = positiveLimit(limits.maxChars, DEFAULT_CALL_SCAN_CHARS);
  const maxHits = positiveLimit(limits.maxHits, MAX_CALL_HITS);
  const files = eligibleFiles(repository);
  const word = new RegExp(`(^|[^A-Za-z0-9_$])${symbol}(?![A-Za-z0-9_$])`, 'u');
  const call = new RegExp(`(^|[^A-Za-z0-9_$])${symbol}\\s*\\(`, 'u');
  const hits: CallerHit[] = [];
  let filesScanned = 0;
  let charsScanned = 0;
  let stop: CallScanReason = 'complete';
  let sawIncomplete = false;

  for (const path of files) {
    if (filesScanned >= maxFiles) {
      stop = 'file-limit';
      break;
    }
    const file = repository.readFile(path);
    if (file === null) {
      // **A path the index lists and the reader cannot open is not a file that was scanned.** Counting it as scanned
      // would turn an unreadable file into evidence of absence, so the scan is marked incomplete instead.
      sawIncomplete = true;
      continue;
    }
    if (charsScanned + file.text.length > maxChars) {
      stop = 'char-limit';
      break;
    }
    filesScanned += 1;
    charsScanned += file.text.length;
    if (file.truncated) sawIncomplete = true;
    const index = buildSymbolIndex(path, file.text);
    const masked = maskCodeLines(languageOf(path), index.lines);
    const flat = flatSymbols(index);
    const declarations = declarationLinesOf(flat, symbol);
    for (const [at, code] of masked.entries()) {
      const line = at + 1;
      if (declarations.has(line) || isImportLine(code) || !word.test(code)) continue;
      hits.push({
        path,
        line,
        text: (index.lines[at] as string).trim().slice(0, 240),
        kind: call.test(code) ? 'call' : 'mention',
        enclosing: enclosingOf(flat, line),
      });
      if (hits.length >= maxHits) {
        stop = 'hit-limit';
        break;
      }
    }
    if (stop === 'hit-limit') break;
  }

  if (stop === 'complete' && (sawIncomplete || filesScanned < files.length)) {
    stop = 'truncated-read';
  }
  return {
    ok: true,
    symbol,
    hits,
    coverage: {
      filesScanned,
      filesEligible: files.length,
      charsScanned,
      exhaustive: stop === 'complete',
      reason: stop,
    },
  };
}

/**
 * **The calls made inside one declaration (or a whole file), with same-file declaration lines resolved.**
 *
 * `findCalleesIn` reads one file and returns `absent` for a path the repository does not hold, `symbol-not-found` for
 * a name it does not declare, and otherwise a bounded, source-ordered list of called identifiers. A called name
 * declared in the same file carries its declaration line; one declared elsewhere carries `null` rather than a guess.
 */
export function findCalleesIn(
  repository: ReviewRepository,
  path: string,
  symbol?: string,
  limits: CallLookupLimits = {},
): CalleeLookupResult {
  const maxHits = positiveLimit(limits.maxHits, MAX_CALL_HITS);
  const file = repository.readFile(path);
  if (file === null) return { ok: false, reason: 'absent', path, symbol: symbol ?? null };
  const index = buildSymbolIndex(path, file.text);
  const masked = maskCodeLines(languageOf(path), index.lines);
  const flat = flatSymbols(index);
  let scope: CalleeScope | null = null;
  if (symbol !== undefined) {
    const found = flat
      .filter((entry) => entry.name === symbol)
      .sort((left, right) => left.startLine - right.startLine)[0];
    if (found === undefined) return { ok: false, reason: 'symbol-not-found', path, symbol };
    scope = { symbol: found.name, startLine: found.startLine, endLine: found.endLine };
  }
  const start = scope?.startLine ?? 1;
  const end = scope?.endLine ?? masked.length;
  const declarations = declarationLineMap(flat);
  const hits: CalleeHit[] = [];
  const seen = new Set<string>();
  let stop: CallScanReason = 'complete';
  const call = /([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/gu;
  for (let line = start; line <= end; line += 1) {
    const code = masked[line - 1] as string;
    call.lastIndex = 0;
    let match = call.exec(code);
    while (match !== null) {
      const name = match[1] as string;
      match = call.exec(code);
      if (CALLEE_KEYWORDS.has(name)) continue;
      const declaration = declarations.get(name);
      // **The declaration's own line is not a call to itself.** `function total(` and `foo(x) {` are declarations the
      // symbol index already answered; counting them as callees would make every non-recursive function look recursive.
      if (declaration === line) continue;
      const key = `${name}:${String(line)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({
        symbol: name,
        path,
        line,
        declaredAtLine: declaration === undefined ? null : declaration,
      });
      if (hits.length >= maxHits) {
        stop = 'hit-limit';
        break;
      }
    }
    if (stop === 'hit-limit') break;
  }
  if (stop === 'complete' && file.truncated) stop = 'truncated-read';
  return {
    ok: true,
    path,
    scope,
    hits,
    coverage: {
      filesScanned: 1,
      filesEligible: 1,
      charsScanned: file.text.length,
      exhaustive: stop === 'complete',
      reason: stop,
    },
  };
}

function coverageNote(coverage: CallScanCoverage): string {
  if (coverage.exhaustive) return 'scan complete';
  return `NOT exhaustive (${coverage.reason}); a missing entry here is not proof of absence`;
}

/** How a caller lookup is rendered into the model's transcript. */
export function formatCallerLookup(lookup: CallerLookup): string {
  const { coverage } = lookup;
  const header =
    `Callers of "${lookup.symbol}": ${String(lookup.hits.length)} reference(s) in ` +
    `${String(coverage.filesScanned)} of ${String(coverage.filesEligible)} source file(s) scanned ` +
    `(${String(coverage.charsScanned)} chars; ${coverageNote(coverage)}).`;
  if (lookup.hits.length === 0) {
    return (
      header +
      '\n' +
      (coverage.exhaustive
        ? `No references to "${lookup.symbol}" were found — absence holds for the indexed source files.`
        : `No references to "${lookup.symbol}" were found in the part of the index that was scanned; the scan was not exhaustive.`)
    );
  }
  const lines = lookup.hits.map((hit) => {
    const scope = hit.enclosing === null ? '' : `, in ${hit.enclosing}`;
    return `- ${hit.path}:${String(hit.line)} [${hit.kind}${scope}] ${hit.text}`;
  });
  return [header, ...lines].join('\n');
}

/** How a callee lookup is rendered into the model's transcript. */
export function formatCalleeLookup(lookup: CalleeLookup): string {
  const scope =
    lookup.scope === null
      ? 'in the whole file'
      : `within ${lookup.scope.symbol} (lines ${String(lookup.scope.startLine)}-${String(lookup.scope.endLine)})`;
  const header =
    `Calls in ${lookup.path} ${scope}: ${String(lookup.hits.length)} call(s) ` +
    `(${coverageNote(lookup.coverage)}).`;
  if (lookup.hits.length === 0) return `${header}\nNo calls found in that scope.`;
  const lines = lookup.hits.map((hit) => {
    const declaration =
      hit.declaredAtLine === null
        ? 'not declared in this file'
        : `declared in ${hit.path}:${String(hit.declaredAtLine)}`;
    return `- line ${String(hit.line)}: ${hit.symbol}() [${declaration}]`;
  });
  return [header, ...lines].join('\n');
}
