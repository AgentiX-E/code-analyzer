// **An answer with no index: the locate command ranks paths from a bounded read and says what it read.**
//
// The end-to-end case `locate-without-index` builds a checkout the analyser refuses and proves `locate` answers it
// anyway. The unit half is the command's own contract on a small fixture: the file the question names is first, the
// answer names the size of the space it ranked, the fusion with a declaration list reports that it fused and with what
// constant, and the declaration reader accepts both the JSON and the one-path-per-line forms a shell produces.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { locateRepository, readDeclarations } from '../../packages/cli/src/commands/locate.js';

const ROOT = mkdtempSync(join(tmpdir(), 'code-analyzer-locate-'));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

mkdirSync(join(ROOT, 'src'), { recursive: true });
writeFileSync(
  join(ROOT, 'src/retry.ts'),
  [
    'export class RetryPolicy {',
    '  private budget = 3;',
    '  canRetry(attempt: number): boolean {',
    '    return attempt < this.budget;',
    '  }',
    '}',
    '',
  ].join('\n'),
);
writeFileSync(
  join(ROOT, 'src/cache.ts'),
  [
    'export class LruCache {',
    '  get(key: string): string | undefined {',
    '    return this.entries.get(key);',
    '  }',
    '}',
    '',
  ].join('\n'),
);
writeFileSync(join(ROOT, 'README.md'), '# Service\nRetry policy docs at length.\n');

const QUESTION = 'where is the retry policy budget checked';

describe('locate ranks a checkout without building an index', () => {
  it('answers the file the question names first and states the size of the space it ranked', () => {
    const output = locateRepository({ question: QUESTION, directory: ROOT });
    expect(output.success).toBe(true);
    expect(output.files[0]).toBe('src/retry.ts');
    expect(output.answerSpace).toBe(2);
    expect(output.bodyRanked).toEqual(['src/retry.ts']);
    expect(output.fused).toBe(false);
    expect(output.k).toBeNull();
    expect(output.truncated).toBe(false);
  });

  it('fuses a declaration list and reports that it fused and at which constant', () => {
    const declarations = join(ROOT, 'declarations.txt');
    writeFileSync(declarations, '# a ranking from a shell\nsrc/cache.ts\n\nsrc/retry.ts\n');
    const output = locateRepository({
      question: QUESTION,
      directory: ROOT,
      declarationsFile: declarations,
    });
    expect(output.success).toBe(true);
    expect(output.fused).toBe(true);
    expect(typeof output.k).toBe('number');
    expect(output.files[0]).toBe('src/retry.ts');
    expect(output.fileLevel).toBeDefined();
  });
});

describe('a declaration list is read in the two forms a caller writes', () => {
  it('reads one path per line, skipping blanks and comments', () => {
    const path = join(ROOT, 'lines.txt');
    writeFileSync(path, '# comment\nsrc/cache.ts\n\n  src/retry.ts  \n');
    expect(readDeclarations(path)).toEqual(['src/cache.ts', 'src/retry.ts']);
  });

  it('reads a JSON array and refuses an array that is not strings', () => {
    const json = join(ROOT, 'paths.json');
    writeFileSync(json, JSON.stringify(['src/retry.ts', 'src/cache.ts']));
    expect(readDeclarations(json)).toEqual(['src/retry.ts', 'src/cache.ts']);

    const numbers = join(ROOT, 'numbers.json');
    writeFileSync(numbers, '[1, 2, 3]');
    expect(() => readDeclarations(numbers)).toThrow(/not an array of strings/u);

    const empty = join(ROOT, 'empty.txt');
    writeFileSync(empty, '   \n');
    expect(readDeclarations(empty)).toEqual([]);
  });
});
