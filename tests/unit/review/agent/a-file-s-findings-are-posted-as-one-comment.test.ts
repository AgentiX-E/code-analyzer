/**
 * **As a user of the reading reviewer, a file's findings arrive as one comment that names all of them.** (R-328, §374)
 *
 * The reading agent files one comment per finding. Two concerns on one file therefore cost two comments - and on a
 * corpus whose judge matches one comment to at most one golden, a file's second finding can cost a denominator while
 * the first already answered the question. The fold reports the same findings as one comment per file, anchor first,
 * each further concern introduced by its line. These tests drive the real agent loop with a scripted model and assert
 * what was posted, what the ledger counted, and that the off switch changes nothing.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  foldCommentsByFile,
  foldFileConcerns,
} from '../../../../packages/intelligence/src/review/agent/fold-file.js';
import {
  BASELINE_AGENT_OPTIONS,
  ReviewAgent,
  SHIPPED_AGENT_OPTIONS,
} from '../../../../packages/intelligence/src/review/agent/review-agent.js';
import { DirectoryRepository } from '../../../../packages/intelligence/src/review/agent/repository.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../../../packages/intelligence/src/review/llm/provider.js';
import type { ReviewComment } from '../../../../packages/shared/src/types/graph.js';

const FILE_A = [
  'export function first(value: number): number {',
  '  if (value > 0) return value;',
  '  return 0;',
  '}',
  'export function second(value: number): number {',
  '  if (value < 0) return -value;',
  '  return value;',
  '}',
].join('\n');

const DIFF_A = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,8 +1,8 @@',
  ' export function first(value: number): number {',
  '-  if (value > 0) return value;',
  '+  if (value >= 0) return value;',
  '   return 0;',
  ' }',
  ' export function second(value: number): number {',
  '-  if (value < 0) return -value;',
  '+  if (value <= 0) return -value;',
  '   return value;',
  ' }',
].join('\n');

const FILE_B = ['export const TITLE = "x";', 'export const LIMIT = 10;'].join('\n');
const DIFF_B = [
  'diff --git a/src/b.ts b/src/b.ts',
  '--- a/src/b.ts',
  '+++ b/src/b.ts',
  '@@ -1,2 +1,2 @@',
  ' export const TITLE = "x";',
  '-export const LIMIT = 10;',
  '+export const LIMIT = 0;',
].join('\n');

/** Three drafted findings: two on `src/a.ts` at different lines and one on `src/b.ts`. */
const FINDINGS = [
  {
    path: 'src/a.ts',
    content:
      'The `value >= 0` branch returns on zero, so callers that treat zero as "no value" now take it.',
    existing_code: '  if (value >= 0) return value;',
    category: 'bug',
    severity: 'medium',
  },
  {
    path: 'src/a.ts',
    content: 'The negation on `value <= 0` makes every negative input positive twice.',
    existing_code: '  if (value <= 0) return -value;',
    category: 'bug',
    severity: 'high',
  },
  {
    path: 'src/b.ts',
    content: 'A zero limit disables the bound the constant names.',
    existing_code: 'export const LIMIT = 0;',
    category: 'bug',
    severity: 'low',
  },
];

/** A model that files the three findings in one call and then declares the review done. */
class FilingProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  private round = 0;

  async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    return this.result('nothing to filter');
  }

  async completeWithTools(_prompt: string, _tools: ToolDefinition[]): Promise<CompletionResult> {
    this.round += 1;
    if (this.round === 1) {
      return this.result('Filing three findings.', [
        { name: 'file_comment', arguments: JSON.stringify({ comments: FINDINGS }) },
      ]);
    }
    return this.result('Done.', [
      {
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: ['src/a.ts', 'src/b.ts'], skipped: [] }),
      },
    ]);
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }

  private result(
    content: string,
    calls: ReadonlyArray<{ name: string; arguments: string }> = [],
  ): CompletionResult {
    return {
      content,
      model: this.model,
      createdAt: new Date(0).toISOString(),
      finishReason: calls.length > 0 ? 'tool_calls' : 'stop',
      ...(calls.length === 0
        ? {}
        : {
            toolCalls: calls.map((call, at) => ({
              id: `call-${String(at)}`,
              name: call.name,
              arguments: call.arguments,
            })),
          }),
    };
  }
}

function repository(): DirectoryRepository {
  const root = mkdtempSync(join(tmpdir(), 'fold-file-'));
  for (const [path, text] of Object.entries({ 'src/a.ts': FILE_A, 'src/b.ts': FILE_B })) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, '..'), { recursive: true });
    writeFileSync(absolute, text);
  }
  return new DirectoryRepository({
    root,
    changed: new Map([
      ['src/a.ts', DIFF_A],
      ['src/b.ts', DIFF_B],
    ]),
  });
}

describe('the fold reports a file’s findings as one comment', () => {
  it('posts one comment per file, the anchor first and every further concern under its own line', async () => {
    const outcome = await new ReviewAgent(new FilingProvider(), {
      ...BASELINE_AGENT_OPTIONS,
      filter: false,
      fold: 'file',
    }).review({ repository: repository(), changedPaths: ['src/a.ts', 'src/b.ts'] });
    expect(outcome.comments.map((comment) => comment.path)).toEqual(['src/a.ts', 'src/b.ts']);
    const folded = outcome.comments[0] as ReviewComment;
    // **The anchor is the worst reading**: the high finding leads with its own sentence first, so the title a
    // consumer derives is still the strongest claim on the file.
    expect(folded.severity).toBe('high');
    expect(folded.startLine).toBe(6);
    expect(folded.foldedConcerns).toBe(2);
    expect(folded.content.startsWith('The negation on `value <= 0`')).toBe(true);
    expect(folded.content).toContain('Also at line 2: The `value >= 0` branch returns on zero');
    // The singleton file is untouched: no field, no rewrite.
    expect(outcome.comments[1]!.foldedConcerns).toBeUndefined();
    expect(outcome.ledger.foldedSites).toBe(1);
    expect(outcome.ledger.foldedConcerns).toBe(2);
    expect(outcome.ledger.foldedRemoved).toBe(1);
  });

  it('leaves the review byte-identical when the switch is off, which is the class default', async () => {
    const off = await new ReviewAgent(new FilingProvider(), {
      ...BASELINE_AGENT_OPTIONS,
      filter: false,
      fold: 'off',
    }).review({ repository: repository(), changedPaths: ['src/a.ts', 'src/b.ts'] });
    expect(off.comments).toHaveLength(3);
    expect(off.comments.every((comment) => comment.foldedConcerns === undefined)).toBe(true);
    expect(off.ledger.foldedSites).toBe(0);
    expect(off.ledger.foldedConcerns).toBe(0);
    expect(off.ledger.foldedRemoved).toBe(0);
    // **The class default stays `off`**; the confirmed fold arm is an explicit profile (`fold: 'file'`, the harness's
    // default), so category profiles that read individual comments are unaffected.
    expect(BASELINE_AGENT_OPTIONS.fold).toBe('off');
    expect(SHIPPED_AGENT_OPTIONS.fold).toBe('off');
  });

  it('refuses a fold name it does not know rather than reviewing with the wrong arm', () => {
    expect(() => new ReviewAgent(new FilingProvider(), { fold: 'path' as never })).toThrow(
      /agent fold must be one of off, file/u,
    );
  });
});

describe('the fold is a pure function over the comments it is given', () => {
  const comment = (over: Partial<ReviewComment>): ReviewComment => ({
    id: 'id',
    path: 'src/a.ts',
    content: 'claim',
    existingCode: 'code',
    startLine: 1,
    endLine: 1,
    category: 'bug',
    severity: 'medium',
    filtered: false,
    createdAt: '2026-12-24T00:00:00.000Z',
    ...over,
  });

  it('returns a singleton as the very same object', () => {
    const one = comment({});
    expect(foldFileConcerns([one])).toBe(one);
    const outcome = foldCommentsByFile([one]);
    expect(outcome.comments[0]).toBe(one);
    expect(outcome).toMatchObject({ sites: 0, concerns: 0, removed: 0 });
  });

  it('breaks a severity tie by the earliest finding and keeps the anchor’s own fields', () => {
    const early = comment({ id: 'early', content: 'first claim', startLine: 4 });
    const late = comment({
      id: 'late',
      content: 'second claim',
      startLine: 9,
      endLine: 9,
      severity: 'medium',
    });
    const folded = foldFileConcerns([early, late]);
    expect(folded.id).toBe('early');
    expect(folded.startLine).toBe(4);
    expect(folded.foldedConcerns).toBe(2);
    expect(folded.content).toBe('first claim\n\nAlso at line 9: second claim');
  });

  it('names a multi-line concern as a range and keeps files in first-appearance order', () => {
    const a1 = comment({ id: 'a1', path: 'src/a.ts', startLine: 2, endLine: 2, content: 'one' });
    const b1 = comment({ id: 'b1', path: 'src/b.ts', startLine: 1, content: 'other file' });
    const a2 = comment({
      id: 'a2',
      path: 'src/a.ts',
      startLine: 8,
      endLine: 9,
      content: 'range claim',
    });
    const outcome = foldCommentsByFile([a1, b1, a2]);
    expect(outcome.comments.map((entry) => entry.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(outcome.comments[0]!.content).toBe('one\n\nAlso at lines 8-9: range claim');
    expect(outcome).toMatchObject({ sites: 1, concerns: 2, removed: 1 });
  });

  it('orders three or more concerns by line and then by arrival, so the append is deterministic', () => {
    const lead = comment({
      id: 'lead',
      startLine: 1,
      endLine: 1,
      severity: 'high',
      content: 'lead',
    });
    const nine = comment({ id: 'nine', startLine: 9, endLine: 9, content: 'nine' });
    const lateFive = comment({
      id: 'late-five',
      startLine: 5,
      endLine: 5,
      content: 'late five',
      createdAt: '2026-12-24T00:01:00.000Z',
    });
    const earlyFive = comment({
      id: 'early-five',
      startLine: 5,
      endLine: 5,
      content: 'early five',
      createdAt: '2026-12-24T00:00:00.000Z',
    });
    const folded = foldFileConcerns([lead, nine, lateFive, earlyFive]);
    expect(folded.content).toBe(
      'lead\n\nAlso at line 5: early five\n\nAlso at line 5: late five\n\nAlso at line 9: nine',
    );
  });

  it('refuses an empty group because a fold with no finding has no comment to anchor', () => {
    expect(() => foldFileConcerns([])).toThrow(/at least one finding/u);
  });
});
