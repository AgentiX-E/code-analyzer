// **Search in the CLI is the search that was measured: the same store, the same pipeline, the same engine.**
//
// The end-to-end case `a-search-in-the-cli-is-the-search-that-was-measured` runs the command as a reader does and
// compares the order with the engine's. The unit half is the two facts underneath: a question with no checkout is
// refused with a sentence rather than answered with an empty list, and a question with a checkout is indexed through
// the same pipeline the server uses and answered by the graph's own ranking.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { defaultProjectId, searchGraph } from '../../packages/cli/src/commands/search.js';

const ROOT = mkdtempSync(join(tmpdir(), 'code-analyzer-search-cli-'));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

mkdirSync(join(ROOT, 'src'), { recursive: true });
writeFileSync(
  join(ROOT, 'src/retry.ts'),
  [
    'export class RetryPolicy {',
    '  canRetry(attempt: number): boolean {',
    '    return attempt < 3;',
    '  }',
    '}',
    '',
  ].join('\n'),
);

describe('a question with no checkout is refused in words', () => {
  it('answers failure with the sentence that says what to pass', async () => {
    const output = await searchGraph({ query: 'RetryPolicy' });
    expect(output.success).toBe(false);
    expect(output.results).toEqual([]);
    expect(output.error).toBe(
      'No checkout named: pass --directory (or -d) with the repository to index and search',
    );
  });
});

describe('a question with a checkout is indexed through the pipeline and answered by the engine', () => {
  it('ranks the declaration the query names, with its file and a numeric score', async () => {
    const output = await searchGraph({ query: 'RetryPolicy', directory: ROOT });
    expect(output.success).toBe(true);
    expect(output.totalResults).toBeGreaterThanOrEqual(1);
    const top = output.results[0];
    expect(top?.name).toBe('RetryPolicy');
    expect(top?.file.endsWith('src/retry.ts')).toBe(true);
    expect(typeof top?.score).toBe('number');
  });

  it('names the project after the checkout rather than the working directory', () => {
    expect(defaultProjectId(ROOT, ROOT)).toBe(basename(ROOT));
    expect(defaultProjectId(ROOT, join(ROOT, 'src'))).toBe('..');
  });
});
