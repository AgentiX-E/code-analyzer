// @code-analyzer — End-to-end: a claim about another file is checked against that file before it is posted
//
// **The user story, in one sentence**: *I added a route fast path, and the review said the comparison is dead because
// provider routes are templates — pointing at a route table it did not open. The route table it named says every
// pattern is a literal string, and the review did not post the comment.* Three repeats of the ReviewBench slice at
// temperature 0 filed exactly this false claim (`middleware.ts:193`) and one about a sitemap index (`seo.ts:106`);
// both were contradicted by unchanged files outside the diff, which the old filter could not see. **This test drives
// `runPrReview --agent` over a real git repository, so the repository retrieval, the filter prompt, the evidence check
// and the report are all the paths a user meets.**

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { runPrReview } from '../../packages/cli/src/commands/pr-review.js';

import type {
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../packages/intelligence/src/review/llm/provider.js';

const ROUTES = [
  'export const authRoutes = [',
  "  { pattern: '/.well-known/atproto-client-metadata.json' },",
  "  { pattern: '/_emdash/api/auth/atproto/login' },",
  '];',
].join('\n');

const MIDDLEWARE_BASE = [
  'import { authRoutes } from "./routes.js";',
  'export function isFastRoute(url) {',
  '  return false;',
  '}',
].join('\n');

const MIDDLEWARE_HEAD = [
  'import { authRoutes } from "./routes.js";',
  'export function isFastRoute(url) {',
  '  return authRoutes.some((r) => url.pathname === r.pattern);',
  '}',
].join('\n');

const FINDING = {
  path: 'src/middleware.js',
  content:
    'The fast path compares `url.pathname === r.pattern`, but the patterns in `src/routes.js` are route templates, ' +
    'so a concrete URL never equals one and the branch is dead.',
  existing_code: '  return authRoutes.some((r) => url.pathname === r.pattern);',
  category: 'bug',
  severity: 'medium',
};

/** **A scripted reviewer and a scripted filter.** The loop, repository and wire-up are the real command path. */
class ScriptedProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly filterPrompts: string[] = [];
  private round = 0;

  constructor(
    private readonly filterAnswer: string,
    private readonly findings: ReadonlyArray<Record<string, unknown>> = [FINDING],
  ) {}

  async complete(prompt: string): Promise<CompletionResult> {
    this.filterPrompts.push(prompt);
    return this.result(this.filterAnswer);
  }

  async completeWithTools(_prompt: string, _tools: ToolDefinition[]): Promise<CompletionResult> {
    this.round += 1;
    if (this.round === 1) {
      return this.result('Filing what the diff shows.', [
        { name: 'file_comment', arguments: JSON.stringify({ comments: this.findings }) },
      ]);
    }
    return this.result('Reviewed.', [
      {
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: ['src/middleware.js'], skipped: [] }),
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

function pullRequestWithFastPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-evidence-e2e-'));
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf-8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.com',
        GIT_COMMITTER_NAME: 'fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.com',
      },
    });
  git('init', '--initial-branch=main', '--quiet');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'routes.js'), `${ROUTES}\n`, 'utf8');
  writeFileSync(join(dir, 'src', 'middleware.js'), `${MIDDLEWARE_BASE}\n`, 'utf8');
  // **A large unchanged file an early comment names.** R-292 measured the filter's single shared ceiling being spent
  // by the comments that come first; this file is bigger than any fair per-comment share.
  writeFileSync(
    join(dir, 'src', 'huge.js'),
    `${'export const PADDING = 1;\n'.repeat(1_000)}// HUGE_FILE_TAIL\n`,
    'utf8',
  );
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  git('checkout', '--quiet', '-b', 'feature');
  writeFileSync(join(dir, 'src', 'middleware.js'), `${MIDDLEWARE_HEAD}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'add the fast path');
  return dir;
}

describe('a claim contradicted by an unchanged file is withdrawn before the report', () => {
  it('shows the filter the named file and drops the comment when the filter quotes it', async () => {
    const dir = pullRequestWithFastPath();
    const provider = new ScriptedProvider(
      JSON.stringify({
        remove: [{ index: 0, line: "pattern: '/.well-known/atproto-client-metadata.json'" }],
      }),
    );
    const run = await runPrReview({
      repo: dir,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);

    const prompt = provider.filterPrompts[0] ?? '';
    expect(prompt).toContain('<repository_evidence>');
    expect(prompt).toContain('<file path="src/routes.js">');
    expect(prompt).toContain('/.well-known/atproto-client-metadata.json');
    expect(run.report.findings.filter((finding) => finding.source === 'agent')).toEqual([]);
    expect(run.report.agent?.draftsFiled).toBe(1);
    expect(run.report.agent?.evidenceFiles).toBeGreaterThanOrEqual(1);
    expect(run.report.agent?.evidenceChars).toBeGreaterThan(0);
    expect(run.report.agent?.evidence).toEqual([
      { path: 'src/routes.js', chars: ROUTES.length + 1, comments: [0] },
    ]);
    expect(run.report.agent?.filter).toEqual({
      status: 'answered',
      proposed: 1,
      rejected: 0,
      rejectedQuotes: [],
      removed: 1,
      replyChars: JSON.stringify({
        remove: [{ index: 0, line: "pattern: '/.well-known/atproto-client-metadata.json'" }],
      }).length,
      removedCitations: ["pattern: '/.well-known/atproto-client-metadata.json'"],
    });
  });

  it('gives a later comment its own file even when an earlier comment names a file larger than the ceiling', async () => {
    const dir = pullRequestWithFastPath();
    const aboutHuge = {
      path: 'src/middleware.js',
      content: 'The fast path repeats what src/huge.js already computes.',
      existing_code: FINDING.existing_code,
      category: 'maintainability',
      severity: 'low',
    };
    const provider = new ScriptedProvider(
      JSON.stringify({
        remove: [{ index: 1, line: "pattern: '/.well-known/atproto-client-metadata.json'" }],
      }),
      [aboutHuge, FINDING],
    );
    const run = await runPrReview({
      repo: dir,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);

    const prompt = provider.filterPrompts[0] ?? '';
    expect(prompt).toContain('<file path="src/huge.js">');
    expect(prompt).toContain('<file path="src/routes.js">');
    expect(prompt).not.toContain('HUGE_FILE_TAIL');
    // **The second comment was withdrawn on a real line; the first was kept.**
    const kept = run.report.findings.filter((finding) => finding.source === 'agent');
    expect(kept.map((finding) => finding.description)).toEqual([aboutHuge.content]);
    expect(run.report.agent?.draftsFiled).toBe(2);
    expect(run.report.agent?.evidenceFiles).toBeGreaterThanOrEqual(2);
    expect(run.report.agent?.evidenceChars).toBeLessThanOrEqual(16_000);
    const evidence = run.report.agent?.evidence ?? [];
    expect(evidence.find((entry) => entry.path === 'src/routes.js')?.comments).toEqual([1]);
    expect(evidence.find((entry) => entry.path === 'src/huge.js')?.comments).toEqual([0]);
    expect(run.report.agent?.filter.removed).toBe(1);
  });

  it('keeps the comment when the filter quotes a line that is in no diff and no file', async () => {
    const dir = pullRequestWithFastPath();
    const provider = new ScriptedProvider(
      JSON.stringify({ remove: [{ index: 0, line: 'route templates are declared elsewhere' }] }),
    );
    const run = await runPrReview({
      repo: dir,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);

    expect(run.report.findings.some((finding) => finding.source === 'agent')).toBe(true);
    expect(run.report.agent?.filter.status).toBe('answered');
    expect(run.report.agent?.filter.rejected).toBe(1);
  });

  it('accepts a contradiction quoted with the line-number prefix the evidence block prints', async () => {
    const dir = pullRequestWithFastPath();
    const provider = new ScriptedProvider(
      JSON.stringify({
        remove: [
          { index: 0, line: "   2|   { pattern: '/.well-known/atproto-client-metadata.json' }," },
        ],
      }),
    );
    const run = await runPrReview({
      repo: dir,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);

    expect(run.report.findings.filter((finding) => finding.source === 'agent')).toEqual([]);
    expect(run.report.agent?.filter.removed).toBe(1);
    expect(run.report.agent?.filter.rejected).toBe(0);
  });
});
