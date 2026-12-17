// The precision filter reads the repository it is checking
//
// **Why this file exists.** Three repeats of the ReviewBench slice at temperature 0 produced the same two false
// findings on the emdash pull request (`seo.ts:106` and `middleware.ts:193`) and one on disaster-ninja-fe
// (`GenericRenderer.ts:234`). Both emdash claims were about a file outside the diff: the sitemap index route and the
// auth-provider route table - and both claims were contradicted by those files. The filter could not see them: its
// prompt says *"you see only the diffs below"*, so a claim about an unchanged file could only be kept. **These tests
// drive the filter with a real repository and a scripted model, and assert what the filter was shown and what it refuses
// to remove.**

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FILTER_EVIDENCE_MAX_CHARS,
  FILTER_EVIDENCE_MAX_FILES,
  ReviewAgent,
} from '../../../../packages/intelligence/src/review/agent/review-agent.js';
import { DirectoryRepository } from '../../../../packages/intelligence/src/review/agent/repository.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../../../packages/intelligence/src/review/llm/provider.js';

const MIDDLEWARE = [
  'export function isFastRoute(url) {',
  '  return authRoutes.some((r) => url.pathname === r.pattern);',
  '}',
].join('\n');

const DIFF_MIDDLEWARE = [
  'diff --git a/src/middleware.ts b/src/middleware.ts',
  '--- a/src/middleware.ts',
  '+++ b/src/middleware.ts',
  '@@ -1,1 +1,3 @@',
  '+export function isFastRoute(url) {',
  '+  return authRoutes.some((r) => url.pathname === r.pattern);',
  '+}',
].join('\n');

const AUTH = [
  'export const authRoutes = [',
  "  { pattern: '/.well-known/atproto-client-metadata.json' },",
  "  { pattern: '/_emdash/api/auth/atproto/login' },",
  '];',
].join('\n');

const FINDING = {
  path: 'src/middleware.ts',
  content:
    'The fast path compares `url.pathname === r.pattern`, but the routes declared in `src/routes/auth.ts` are ' +
    'path templates (see `authRoutes`), so a concrete URL never reaches the branch.',
  existing_code: '  return authRoutes.some((r) => url.pathname === r.pattern);',
  category: 'bug',
  severity: 'medium',
};

/** **A scripted reviewer plus a scripted filter.** The agent loop runs for real; only the answers are written down. */
class ScriptedProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly filterPrompts: string[] = [];
  private round = 0;

  constructor(
    private readonly finding: Record<string, unknown>,
    private readonly filterAnswer: string,
  ) {}

  async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    this.filterPrompts.push(prompt);
    return this.result(this.filterAnswer);
  }

  async completeWithTools(_prompt: string, _tools: ToolDefinition[]): Promise<CompletionResult> {
    this.round += 1;
    if (this.round === 1) {
      return this.result('Filing one finding.', [
        { name: 'file_comment', arguments: JSON.stringify({ comments: [this.finding] }) },
      ]);
    }
    return this.result('Done.', [
      {
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: ['src/middleware.ts'], skipped: [] }),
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

function repositoryFor(files: Record<string, string>): DirectoryRepository {
  const root = mkdtempSync(join(tmpdir(), 'filter-evidence-'));
  for (const [path, text] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, '..'), { recursive: true });
    writeFileSync(absolute, text);
  }
  return new DirectoryRepository({
    root,
    changed: new Map([['src/middleware.ts', DIFF_MIDDLEWARE]]),
  });
}

const KEEP = '{"remove": []}';

describe('the filter is shown the repository the comment refers to', () => {
  it('includes a file the comment names by path, with its numbered lines', async () => {
    const provider = new ScriptedProvider(FINDING, KEEP);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.comments).toHaveLength(1);
    const prompt = provider.filterPrompts[0] ?? '';
    expect(prompt).toContain('<repository_evidence>');
    expect(prompt).toContain('<file path="src/routes/auth.ts">');
    expect(prompt).toContain('/.well-known/atproto-client-metadata.json');
    expect(outcome.ledger.evidenceFiles).toBeGreaterThanOrEqual(1);
    expect(outcome.ledger.evidenceChars).toBeGreaterThan(0);
  });

  it('finds a file through a backticked symbol when the comment names no path', async () => {
    const provider = new ScriptedProvider(
      {
        ...FINDING,
        content:
          'The `authRoutes` table holds path templates, so the compared patterns never match.',
      },
      KEEP,
    );
    await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    const prompt = provider.filterPrompts[0] ?? '';
    expect(prompt).toContain('<file path="src/routes/auth.ts">');
    expect(prompt).toContain('authRoutes');
  });

  it('does not include files the comment neither names nor mentions', async () => {
    const provider = new ScriptedProvider(FINDING, KEEP);
    await new ReviewAgent(provider).review({
      repository: repositoryFor({
        'src/middleware.ts': MIDDLEWARE,
        'src/routes/auth.ts': AUTH,
        'src/decoy.ts': 'export const DECOY_MARKER = 1;',
      }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(provider.filterPrompts[0]).not.toContain('DECOY_MARKER');
    expect(provider.filterPrompts[0]).not.toContain('src/decoy.ts');
  });

  it('reads a named file once and stays under the evidence ceiling', async () => {
    const files: Record<string, string> = { 'src/middleware.ts': MIDDLEWARE };
    const named: string[] = [];
    for (let at = 0; at < 8; at += 1) {
      const path = `src/part${String(at)}.ts`;
      files[path] = `${'export const PADDING = 1;\n'.repeat(400)}// PART_${String(at)}\n`;
      named.push(path);
    }
    const provider = new ScriptedProvider(
      { ...FINDING, content: `The claim depends on ${named.join(', ')}.` },
      KEEP,
    );
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor(files),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.ledger.evidenceFiles).toBeLessThanOrEqual(FILTER_EVIDENCE_MAX_FILES);
    expect(outcome.ledger.evidenceChars).toBeLessThanOrEqual(FILTER_EVIDENCE_MAX_CHARS);
    const prompt = provider.filterPrompts[0] ?? '';
    const blocks = prompt.match(/<file path="/g) ?? [];
    expect(blocks.length).toBeLessThanOrEqual(FILTER_EVIDENCE_MAX_FILES);
    // **The same file named twice is one evidence block**, because a second copy is paid for in tokens and says
    // nothing new.
    const duplicate = new ScriptedProvider(
      { ...FINDING, content: 'See src/routes/auth.ts and src/routes/auth.ts again.' },
      KEEP,
    );
    await new ReviewAgent(duplicate).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(
      (duplicate.filterPrompts[0] ?? '').match(/<file path="src\/routes\/auth.ts">/g)?.length,
    ).toBe(1);
  });
});

describe('how a named file is resolved and bounded', () => {
  it('resolves a bare file name by suffix against the index', async () => {
    const provider = new ScriptedProvider(
      { ...FINDING, content: 'The table in `auth.ts` declares literal patterns.' },
      KEEP,
    );
    await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(provider.filterPrompts[0]).toContain('<file path="src/routes/auth.ts">');
  });

  it('stops searching after eight backticked symbols in one comment', async () => {
    const queries: string[] = [];
    class RecordingRepository extends DirectoryRepository {
      override search(
        query: string,
        options?: { limit?: number; suffix?: string },
      ): ReturnType<DirectoryRepository['search']> {
        queries.push(query);
        return super.search(query, options);
      }
    }
    const root = mkdtempSync(join(tmpdir(), 'filter-symbols-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'middleware.ts'), MIDDLEWARE, 'utf8');
    const symbols = Array.from({ length: 10 }, (_, at) => `symbol${String(at)}`);
    writeFileSync(
      join(root, 'src', 'table.ts'),
      symbols.map((name) => `export const ${name} = 1;`).join('\n'),
      'utf8',
    );
    const provider = new ScriptedProvider(
      { ...FINDING, content: symbols.map((name) => `\`${name}\``).join(' ') },
      KEEP,
    );
    await new ReviewAgent(provider).review({
      repository: new RecordingRepository({
        root,
        changed: new Map([['src/middleware.ts', DIFF_MIDDLEWARE]]),
      }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(queries).toContain('symbol7');
    expect(queries).not.toContain('symbol8');
  });

  it('skips an indexed path that cannot be read instead of failing the filter', async () => {
    class GhostRepository extends DirectoryRepository {
      override listFiles(): ReadonlyArray<string> {
        return [...super.listFiles(), 'src/ghost.ts'].sort();
      }
      override readFile(path: string): ReturnType<DirectoryRepository['readFile']> {
        if (path === 'src/ghost.ts') return null;
        return super.readFile(path);
      }
    }
    const root = mkdtempSync(join(tmpdir(), 'filter-ghost-'));
    mkdirSync(join(root, 'src', 'routes'), { recursive: true });
    writeFileSync(join(root, 'src', 'middleware.ts'), MIDDLEWARE, 'utf8');
    writeFileSync(join(root, 'src', 'routes', 'auth.ts'), AUTH, 'utf8');
    const provider = new ScriptedProvider(
      { ...FINDING, content: 'See src/ghost.ts and src/routes/auth.ts.' },
      KEEP,
    );
    const outcome = await new ReviewAgent(provider).review({
      repository: new GhostRepository({
        root,
        changed: new Map([['src/middleware.ts', DIFF_MIDDLEWARE]]),
      }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.ledger.evidenceFiles).toBe(1);
    expect(provider.filterPrompts[0]).toContain('<file path="src/routes/auth.ts">');
    expect(provider.filterPrompts[0]).not.toContain('<file path="src/ghost.ts">');
  });
});

describe('a removal must quote a line that exists', () => {
  it('removes a comment when the cited line is in the repository evidence', async () => {
    const provider = new ScriptedProvider(
      FINDING,
      JSON.stringify({
        remove: [{ index: 0, line: "pattern: '/.well-known/atproto-client-metadata.json'" }],
      }),
    );
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.comments).toEqual([]);
    expect(outcome.ledger.filtered).toBe(1);
    expect(outcome.drops[0]?.reason).toBe('filtered');
    expect(outcome.drops[0]?.detail).toContain('atproto-client-metadata');
  });

  it('refuses a removal whose cited line exists in no diff and no evidence', async () => {
    const provider = new ScriptedProvider(
      FINDING,
      JSON.stringify({ remove: [{ index: 0, line: 'this line was never in the repository' }] }),
    );
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.ledger.filtered).toBe(0);
  });

  it('refuses a fabricating quote that is too short to identify a line', async () => {
    const provider = new ScriptedProvider(
      FINDING,
      JSON.stringify({ remove: [{ index: 0, line: '}' }] }),
    );
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.ledger.filtered).toBe(0);
  });
});
