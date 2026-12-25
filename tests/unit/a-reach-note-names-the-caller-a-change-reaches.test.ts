// **The note a review is told about what its change reaches: the caller, the line, and what nothing reads.**
//
// The end-to-end case `a-review-is-told-what-a-change-reaches` proves the note reaches an engine's prompt. The unit
// half is the pure index and note: a function declared in one file and called from another yields one line naming the
// caller and its line; a declaration no other file reads is counted as unread rather than omitted; and a file that
// declares nothing produces no note at all, which is a different answer from an empty one.

import { describe, expect, it } from 'vitest';

import { reachLine, reachNoteOf } from '../../packages/intelligence/src/review/index/cross-file.js';
import { buildRepoIndex } from '../../packages/intelligence/src/review/index/repo-index.js';

import type { RepoFile } from '../../packages/intelligence/src/review/index/repo-index.js';

const LIMIT = [
  'export function withinLimit(total: number, strict: boolean): boolean {',
  '  if (strict) return total < 5;',
  '  return total < 10;',
  '}',
  'export const UNUSED = 1;',
  '',
].join('\n');

const CALLER = [
  'import { withinLimit } from "./limit.js";',
  '',
  'export function check(total: number): boolean {',
  '  if (!withinLimit(total, true)) return false;',
  '  return withinLimit(total, false);',
  '}',
  '',
].join('\n');

const FILES: readonly RepoFile[] = [
  { path: 'src/limit.ts', text: LIMIT },
  { path: 'src/caller.ts', text: CALLER },
  { path: 'src/plain.ts', text: 'export const only = 1;\n' },
];

describe('the reach note names the caller the diff does not contain', () => {
  const index = buildRepoIndex(FILES);

  it('names the imported symbol, the importing file and its line', () => {
    const note = reachNoteOf(index, 'src/limit.ts');
    expect(note?.lines).toEqual(['withinLimit ← src/caller.ts:4']);
    expect(note?.importers).toBe(1);
  });

  it('counts the declared name no other file reads, and renders it beside the line', () => {
    const note = reachNoteOf(index, 'src/limit.ts');
    expect(note?.unread).toBe(1);
    expect(reachLine(note!)).toBe(
      'withinLimit ← src/caller.ts:4 · 1 name declared here is read by no other file',
    );
  });

  it('answers an empty note for a file nothing imports, rather than null', () => {
    const note = reachNoteOf(index, 'src/plain.ts');
    expect(note).toEqual({ path: 'src/plain.ts', lines: [], unread: 1, importers: 0 });
    expect(reachLine(note!)).toBe('1 name declared here is read by no other file');
  });

  it('answers null for a file that is not in the index and for one that declares nothing', () => {
    expect(reachNoteOf(index, 'src/notes.txt')).toBeNull();
    const empty = buildRepoIndex([{ path: 'src/readme.ts', text: '// no declarations here\n' }]);
    expect(reachNoteOf(empty, 'src/readme.ts')).toBeNull();
  });
});
