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
  FILTER_EVIDENCE_PER_COMMENT_CHARS,
  FILTER_EVIDENCE_PER_COMMENT_FILES,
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
    private readonly finding: Record<string, unknown> | ReadonlyArray<Record<string, unknown>>,
    private readonly filterAnswer: string,
    private readonly failFilter = false,
  ) {}

  async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    this.filterPrompts.push(prompt);
    if (this.failFilter) throw new Error('the filter call failed');
    return this.result(this.filterAnswer);
  }

  async completeWithTools(_prompt: string, _tools: ToolDefinition[]): Promise<CompletionResult> {
    this.round += 1;
    if (this.round === 1) {
      return this.result('Filing one finding.', [
        {
          name: 'file_comment',
          arguments: JSON.stringify({
            comments: Array.isArray(this.finding) ? this.finding : [this.finding],
          }),
        },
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

function repositoryFor(
  files: Record<string, string>,
  changed: ReadonlyArray<string> = ['src/middleware.ts'],
): DirectoryRepository {
  const root = mkdtempSync(join(tmpdir(), 'filter-evidence-'));
  for (const [path, text] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, '..'), { recursive: true });
    writeFileSync(absolute, text);
  }
  const diffs = new Map<string, string>();
  for (const path of changed) {
    diffs.set(
      path,
      path === 'src/middleware.ts'
        ? DIFF_MIDDLEWARE
        : `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,3 @@\n${files[path] ?? ''}`,
    );
  }
  return new DirectoryRepository({ root, changed: diffs });
}

/** Three distinct anchor lines of the changed file, so two comments can sit on different lines. */
const LINES = MIDDLEWARE.split('\n');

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

  it('stops searching after four backticked symbols in one comment', async () => {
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
    expect(queries).toContain('symbol3');
    expect(queries).not.toContain('symbol4');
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

describe('the evidence budget is per comment and shared fairly', () => {
  it('gives a late comment its own evidence after an early comment spends its full budget', async () => {
    const huge = 'export const PADDING = 1;\n'.repeat(1_000);
    const first = {
      ...FINDING,
      content: 'The claim depends on src/huge-a.ts and src/huge-b.ts.',
      existing_code: LINES[0],
    };
    const second = {
      ...FINDING,
      content: 'The route table lives in src/routes/auth.ts and contradicts this.',
      existing_code: LINES[2],
    };
    const provider = new ScriptedProvider([first, second], KEEP);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({
        'src/middleware.ts': MIDDLEWARE,
        'src/huge-a.ts': huge,
        'src/huge-b.ts': huge,
        'src/routes/auth.ts': AUTH,
      }),
      changedPaths: ['src/middleware.ts'],
    });
    const prompt = provider.filterPrompts[0] ?? '';
    // **R-292's failure, as a test**: the early comment spends its share; the late comment still gets its file.
    expect(prompt).toContain('<file path="src/routes/auth.ts">');
    expect(prompt).toContain('/.well-known/atproto-client-metadata.json');
    expect(outcome.ledger.evidenceFiles).toBe(2);
    expect(outcome.ledger.evidenceChars).toBeLessThanOrEqual(FILTER_EVIDENCE_MAX_CHARS);
  });

  it('caps each comment at two files and its own character budget', async () => {
    const files: Record<string, string> = { 'src/middleware.ts': MIDDLEWARE };
    const named: string[] = [];
    for (let at = 0; at < 4; at += 1) {
      const path = `src/part${String(at)}.ts`;
      files[path] = `export const PART_${String(at)} = 1;\n`;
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
    const prompt = provider.filterPrompts[0] ?? '';
    expect(outcome.ledger.evidenceFiles).toBe(FILTER_EVIDENCE_PER_COMMENT_FILES);
    expect(prompt).toContain('<file path="src/part0.ts">');
    expect(prompt).toContain('<file path="src/part1.ts">');
    expect(prompt).not.toContain('<file path="src/part2.ts">');
    expect(prompt).not.toContain('<file path="src/part3.ts">');
  });

  it('truncates one named file at the per-comment budget and stops before the next one', async () => {
    const huge = `${'export const PADDING = 1;\n'.repeat(800)}// TAIL_MARKER\n`;
    const provider = new ScriptedProvider(
      { ...FINDING, content: 'See src/huge.ts and src/small.ts.' },
      KEEP,
    );
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({
        'src/middleware.ts': MIDDLEWARE,
        'src/huge.ts': huge,
        'src/small.ts': 'export const SMALL_MARKER = 1;\n',
      }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.ledger.evidenceFiles).toBe(1);
    expect(outcome.ledger.evidenceChars).toBe(FILTER_EVIDENCE_PER_COMMENT_CHARS);
    const prompt = provider.filterPrompts[0] ?? '';
    expect(prompt).not.toContain('TAIL_MARKER');
  });

  it('does not search for a member expression or a token shorter than four characters', async () => {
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
    const root = mkdtempSync(join(tmpdir(), 'filter-narrow-'));
    mkdirSync(join(root, 'src', 'routes'), { recursive: true });
    writeFileSync(join(root, 'src', 'middleware.ts'), MIDDLEWARE, 'utf8');
    writeFileSync(join(root, 'src', 'routes', 'auth.ts'), AUTH, 'utf8');
    writeFileSync(
      join(root, 'src', 'other.ts'),
      'export const x = (r) => r.pattern;\nexport const id = 1;',
      'utf8',
    );
    const provider = new ScriptedProvider(
      {
        ...FINDING,
        content:
          'The comparison `r.pattern` in `id` never matches the routes declared in `authRoutes`.',
      },
      KEEP,
    );
    const outcome = await new ReviewAgent(provider).review({
      repository: new RecordingRepository({
        root,
        changed: new Map([['src/middleware.ts', DIFF_MIDDLEWARE]]),
      }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(queries).toEqual(['authRoutes']);
    const prompt = provider.filterPrompts[0] ?? '';
    expect(prompt).toContain('<file path="src/routes/auth.ts">');
    expect(prompt).not.toContain('<file path="src/other.ts">');
    expect(outcome.ledger.evidenceFiles).toBe(2);
  });

  it('shares one file named by two comments as a single evidence block', async () => {
    const findings = [
      { ...FINDING, content: 'See src/routes/auth.ts.', existing_code: LINES[0] },
      {
        ...FINDING,
        content: 'As src/routes/auth.ts says, and see src/extra.ts too.',
        existing_code: LINES[2],
      },
    ];
    const provider = new ScriptedProvider(findings, KEEP);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({
        'src/middleware.ts': MIDDLEWARE,
        'src/routes/auth.ts': AUTH,
        'src/extra.ts': 'export const EXTRA_MARKER = 1;',
      }),
      changedPaths: ['src/middleware.ts'],
    });
    const prompt = provider.filterPrompts[0] ?? '';
    expect(prompt.match(/<file path="src\/routes\/auth.ts">/g)?.length).toBe(1);
    expect(prompt).toContain('EXTRA_MARKER');
    expect(outcome.ledger.evidenceFiles).toBe(2);
  });

  it('stops at the review ceiling when more comments name files than it allows', async () => {
    const total = FILTER_EVIDENCE_MAX_FILES + 1;
    const files: Record<string, string> = {};
    const changed: string[] = [];
    const findings: Array<Record<string, unknown>> = [];
    for (let at = 0; at < total; at += 1) {
      const path = `src/part${String(at)}.ts`;
      const line = `export const PART_${String(at)} = 1;`;
      files[path] = line;
      changed.push(path);
      findings.push({
        ...FINDING,
        path,
        existing_code: line,
        content: `The claim depends on ${path}.`,
      });
    }
    const provider = new ScriptedProvider(findings, KEEP);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor(files, changed),
      changedPaths: changed,
    });
    expect(outcome.ledger.evidenceFiles).toBe(FILTER_EVIDENCE_MAX_FILES);
    const prompt = provider.filterPrompts[0] ?? '';
    const evidence = prompt.slice(prompt.indexOf('\n<repository_evidence>\n'));
    expect(evidence).not.toContain(`<file path="src/part${String(FILTER_EVIDENCE_MAX_FILES)}.ts">`);
    expect(evidence).toContain('<file path="src/part0.ts">');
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

describe('the filter ledger records what each comment was shown and what the filter replied (R-294)', () => {
  it('records the evidence file with the comment that named it, and an empty answer as answered', async () => {
    const provider = new ScriptedProvider(FINDING, KEEP);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.ledger.evidence).toContainEqual({
      path: 'src/routes/auth.ts',
      chars: AUTH.length,
      comments: [0],
    });
    expect(outcome.ledger.filterReport).toEqual({
      status: 'answered',
      proposed: 0,
      rejected: 0,
      rejectedQuotes: [],
      removed: 0,
      replyChars: KEEP.length,
      removedCitations: [],
    });
  });

  it('lists every comment that named a shared evidence file', async () => {
    const findings = [
      { ...FINDING, content: 'See src/routes/auth.ts.', existing_code: LINES[0] },
      { ...FINDING, content: 'Also src/routes/auth.ts.', existing_code: LINES[2] },
    ];
    const provider = new ScriptedProvider(findings, KEEP);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.ledger.evidence).toHaveLength(1);
    expect(outcome.ledger.evidence[0]?.comments).toEqual([0, 1]);
  });

  it('counts a supported removal as one proposal and one removal', async () => {
    const answer = JSON.stringify({
      remove: [{ index: 0, line: "pattern: '/.well-known/atproto-client-metadata.json'" }],
    });
    const provider = new ScriptedProvider(FINDING, answer);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.ledger.filterReport).toEqual({
      status: 'answered',
      proposed: 1,
      rejected: 0,
      rejectedQuotes: [],
      removed: 1,
      replyChars: answer.length,
      removedCitations: ["pattern: '/.well-known/atproto-client-metadata.json'"],
    });
  });

  it('records an unsupported quote as rejected instead of silently ignoring it', async () => {
    const answer = JSON.stringify({
      remove: [{ index: 0, line: 'this line was never in the repository' }],
    });
    const provider = new ScriptedProvider(FINDING, answer);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.ledger.filterReport).toEqual({
      status: 'answered',
      proposed: 1,
      rejected: 1,
      rejectedQuotes: ['this line was never in the repository'],
      removed: 0,
      replyChars: answer.length,
      removedCitations: [],
    });
  });

  it('counts malformed entries as rejected and quotes only the unsupported line text', async () => {
    const answer = JSON.stringify({
      remove: [
        null,
        { index: 9, line: 'x' },
        { index: 0 },
        ...Array.from({ length: 6 }, (_, at) => ({
          index: 0,
          line: `missing line ${String(at)}`,
        })),
      ],
    });
    const provider = new ScriptedProvider(FINDING, answer);
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.ledger.filterReport.proposed).toBe(9);
    expect(outcome.ledger.filterReport.rejected).toBe(9);
    expect(outcome.ledger.filterReport.rejectedQuotes).toEqual([
      'missing line 0',
      'missing line 1',
      'missing line 2',
      'missing line 3',
      'missing line 4',
    ]);
    expect(outcome.ledger.filterReport.removed).toBe(0);
  });

  it('accepts a quote copied with the numbered line prefix shown in the evidence block', async () => {
    const provider = new ScriptedProvider(
      FINDING,
      JSON.stringify({
        remove: [
          { index: 0, line: "    2|   { pattern: '/.well-known/atproto-client-metadata.json' }," },
        ],
      }),
    );
    const outcome = await new ReviewAgent(provider).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.comments).toEqual([]);
    expect(outcome.ledger.filtered).toBe(1);
  });

  it('records an unparseable reply as unparseable and a failed call as failed', async () => {
    const unparseable = new ScriptedProvider(FINDING, 'I cannot tell.');
    const first = await new ReviewAgent(unparseable).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(first.comments).toHaveLength(1);
    expect(first.ledger.filterReport.status).toBe('unparseable');
    expect(first.ledger.filterReport.replyChars).toBe('I cannot tell.'.length);

    const failing = new ScriptedProvider(FINDING, KEEP, true);
    const second = await new ReviewAgent(failing).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(second.comments).toHaveLength(1);
    expect(second.ledger.filterReport).toEqual({
      status: 'failed',
      proposed: 0,
      rejected: 0,
      rejectedQuotes: [],
      removed: 0,
      replyChars: 0,
      removedCitations: [],
    });
    expect(second.ledger.evidence.some((entry) => entry.path === 'src/routes/auth.ts')).toBe(true);
  });

  it('records skipped when the filter is disabled', async () => {
    const provider = new ScriptedProvider(FINDING, KEEP);
    const outcome = await new ReviewAgent(provider, { filter: false }).review({
      repository: repositoryFor({ 'src/middleware.ts': MIDDLEWARE, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.ledger.evidence).toEqual([]);
    expect(outcome.ledger.filterReport.status).toBe('skipped');
  });
});

describe('the filter ledger records the citations it accepted (R-295)', () => {
  it('records an accepted citation, capped at five, and truncates a long one to 120 characters', async () => {
    const long = 'const marker = "' + 'a'.repeat(140) + '";';
    const text = [
      long,
      'const b = 1;',
      'const c = 2;',
      'const d = 3;',
      'const e = 4;',
      'const f = 5;',
    ].join('\n');
    const findings = text.split('\n').map((line, at) => ({
      ...FINDING,
      content: `finding number ${String(at)}`,
      existing_code: line,
    }));
    const answer = JSON.stringify({
      remove: findings.map((_, at) => ({ index: at, line: at === 0 ? long : 'const ' })),
    });
    const provider = new ScriptedProvider(findings, answer);
    const outcome = await new ReviewAgent(provider, { maxFindingsPerFile: 6 }).review({
      repository: repositoryFor({ 'src/middleware.ts': text, 'src/routes/auth.ts': AUTH }),
      changedPaths: ['src/middleware.ts'],
    });
    expect(outcome.comments).toEqual([]);
    expect(outcome.ledger.filterReport.removed).toBe(6);
    expect(outcome.ledger.filterReport.removedCitations).toHaveLength(5);
    expect(outcome.ledger.filterReport.removedCitations[0]).toHaveLength(120);
    expect(outcome.ledger.filterReport.removedCitations[0]).toBe(long.slice(0, 120));
    expect(outcome.ledger.filterReport.removedCitations.slice(1)).toEqual(
      Array.from({ length: 4 }, () => 'const'),
    );
  });
});
