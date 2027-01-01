// @code-analyzer/intelligence — line-anchored file lessons that expire
//
// **A lesson is a set of line ranges, not a paragraph.** Each section names a 1-based inclusive range that does not
// overlap any other section, and the lesson carries the SHA-256 of the file it was written against. When the file's
// bytes move, `resolveFileLesson` reports the lesson as stale and hides the prose instead of teaching lines that no
// longer say what the lesson claims. The ranges are derived from the symbol ranges the pipeline already extracted, so
// a lesson never invents a function.

import { createHash } from 'node:crypto';

import type { FileLesson, LessonSection } from '@code-analyzer/shared';

/** The SHA-256 a file lesson is pinned to. */
export function hashContent(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/** One symbol range as the lesson builder reads it. */
export interface LessonSymbol {
  readonly name: string;
  readonly kind: string;
  readonly startLine: number;
  readonly endLine: number;
}

/** A file as the lesson builder reads it. */
export interface LessonFile {
  readonly path: string;
  readonly content: string;
}

export const MIN_LESSON_SECTIONS = 2;
export const MAX_LESSON_SECTIONS = 10;

interface CleanSymbol {
  readonly name: string;
  readonly kind: string;
  readonly startLine: number;
  readonly endLine: number;
}

/** Keep the ranges that fit the file, sort them, and drop any range that overlaps the previous one. */
function cleanSymbols(symbols: readonly LessonSymbol[], lineCount: number): CleanSymbol[] {
  const valid = symbols
    .filter(
      (symbol) =>
        symbol.startLine >= 1 &&
        symbol.endLine >= symbol.startLine &&
        symbol.startLine <= lineCount,
    )
    .map((symbol) => ({
      name: symbol.name,
      kind: symbol.kind,
      startLine: symbol.startLine,
      endLine: Math.min(symbol.endLine, lineCount),
    }))
    // **At one start line the outer range wins**, so a function keeps its title over the parameters and locals
    // that begin on the same line as its signature: sorted longest first, then by name for equal ranges.
    .sort(
      (a, b) => a.startLine - b.startLine || b.endLine - a.endLine || a.name.localeCompare(b.name),
    );
  const accepted: CleanSymbol[] = [];
  let lastEnd = 0;
  for (const symbol of valid) {
    if (symbol.startLine <= lastEnd) continue;
    accepted.push(symbol);
    lastEnd = symbol.endLine;
  }
  return accepted;
}

/**
 * Turn a list of starts into at most `maxSections` contiguous ranges covering `1..lineCount`.
 *
 * Boundaries are 1-based start lines of each section plus a sentinel `lineCount + 1`. When there are more sections
 * than allowed, the internal boundaries are re-spaced evenly from the ones that exist, so the chosen boundaries are
 * always real starts. When the file has more than one line and only one section would result, the file is split in
 * half so a multi-line lesson always has at least two sections.
 */
function buildRanges(
  cuts: readonly number[],
  lineCount: number,
  maxSections: number,
): [number, number][] {
  const internal = [...new Set(cuts.filter((cut) => cut > 1 && cut <= lineCount))].sort(
    (a, b) => a - b,
  );
  let boundaries = [1, ...internal, lineCount + 1];
  if (boundaries.length - 1 < MIN_LESSON_SECTIONS && lineCount >= MIN_LESSON_SECTIONS) {
    boundaries = [1, Math.ceil(lineCount / 2) + 1, lineCount + 1];
  }
  if (boundaries.length - 1 > maxSections) {
    const picked = new Set<number>([1, lineCount + 1]);
    for (let k = 1; k < maxSections; k++) {
      const index = Math.min(internal.length - 1, Math.floor((k * internal.length) / maxSections));
      picked.add(internal[index] as number);
    }
    boundaries = [...picked].sort((a, b) => a - b);
  }
  const ranges: [number, number][] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    ranges.push([boundaries[i] as number, (boundaries[i + 1] as number) - 1]);
  }
  return ranges;
}

/** Build a deterministic lesson for one file from its text and its symbol ranges. */
export function buildFileLesson(
  file: LessonFile,
  symbols: readonly LessonSymbol[],
  options?: { readonly maxSections?: number },
): FileLesson {
  const lines = file.content.split('\n');
  const lineCount = lines.length;
  const maxSections = Math.min(
    MAX_LESSON_SECTIONS,
    Math.max(MIN_LESSON_SECTIONS, options?.maxSections ?? MAX_LESSON_SECTIONS),
  );
  const accepted = cleanSymbols(symbols, lineCount);
  const ranges = buildRanges(
    accepted.map((symbol) => symbol.startLine),
    lineCount,
    maxSections,
  );
  const sections: LessonSection[] = ranges.map(([from, to]) => {
    const symbol = accepted.find((candidate) => candidate.startLine === from);
    if (symbol === undefined) {
      return {
        title: `Lines ${from}–${to}`,
        lineRange: [from, to] as const,
        explanation: `Lines ${from}–${to} hold the code around the symbols in this file.`,
      };
    }
    return {
      title: `\`${symbol.name}\` — ${symbol.kind.toLowerCase()}`,
      lineRange: [from, to] as const,
      explanation: `${symbol.name} (${symbol.kind.toLowerCase()}) spans lines ${from}–${to}.`,
    };
  });
  return {
    filePath: file.path,
    contentHash: hashContent(file.content),
    overview: `\`${file.path}\` has ${lineCount} lines, ${accepted.length} symbols and ${sections.length} sections.`,
    sections,
  };
}

/** The result of reading a lesson against the current file bytes. */
export interface ResolvedLesson {
  readonly stale: boolean;
  readonly note: string | null;
  readonly sections: readonly LessonSection[];
}

/**
 * Read a lesson against the file's current content. A stale lesson keeps its shape but hides every explanation —
 * teaching the wrong lines is worse than teaching none — and returns the one sentence a reader needs.
 */
export function resolveFileLesson(lesson: FileLesson, content: string): ResolvedLesson {
  if (hashContent(content) !== lesson.contentHash) {
    return { stale: true, note: 'stale: this file moved', sections: [] };
  }
  return { stale: false, note: null, sections: lesson.sections };
}

/** True when the lesson no longer describes the file. */
export function isLessonStale(lesson: FileLesson, content: string): boolean {
  return hashContent(content) !== lesson.contentHash;
}

/** Attach a tour order to a section without mutating the lesson, for the section a tour step links to. */
export function withTourOrder(
  lesson: FileLesson,
  sectionIndex: number,
  tourOrder: number,
): FileLesson {
  const target = lesson.sections[sectionIndex];
  if (target === undefined) return lesson;
  const sections = lesson.sections.map((section, index) =>
    index === sectionIndex ? { ...section, tourOrder } : section,
  );
  return { ...lesson, sections };
}
