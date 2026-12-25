// @code-analyzer — End-to-end: `review pr --agent --passes 2` reads twice and posts one merged list
//
// **The user story, in one sentence**: *I asked the reviewer for two independent readings of my pull request, and the
// report showed every defect once, counted the two passes that agreed on one of them, and reported the bill of both
// passes.* **Why this is end-to-end rather than a unit test of `ReviewAgent`.** The merge only matters if the command
// reaches it: `--passes` on the CLI, the option carried into the reviewer, the merged comments flattened into report
// findings, the pass count and per-pass drafts in the report, and the one-pass default leaving the report unchanged.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { formatPrReviewReport, runPrReview } from '../../packages/cli/src/commands/pr-review.js';

import type {
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../packages/intelligence/src/review/llm/provider.js';

const BASE = [
  'export function charge(total, limit) {',
  '  const bound = Number(limit);',
  '  if (Number.isNaN(bound)) {',
  '    return 0;',
  '  }',
  '  return total;',
  '}',
].join('\n');

const FILE = [
  'export function charge(total, limit) {',
  '  const bound = Number(limit);',
  '  if (Number.isNaN(bound)) {',
  '    return 0;',
  '  }',
  '  if (bound > 1000) {',
  '    const capped = bound;',
  '    return capped;',
  '  }',
  '  return total;',
  '}',
].join('\n');

const SHARED = {
  path: 'src/charge.js',
  content:
    'The `bound > 1000` guard returns `bound`, so a caller above the limit is charged the full amount instead of being clamped.',
  existing_code: '  if (bound > 1000) {',
  category: 'bug',
  severity: 'high',
};

const SECOND = {
  path: 'src/charge.js',
  content:
    'The clamp assigns `bound` to `capped` and returns it unchanged, so the guard never clamps anything.',
  existing_code: '    const capped = bound;',
  category: 'documentation',
  severity: 'low',
};

type Turn =
  { kind: 'read' } | { kind: 'files'; comments: ReadonlyArray<unknown> } | { kind: 'done' };

/** Scripted model: pass one reads and files SHARED; pass two reads and files SHARED again plus SECOND. */
class TwoPassReviewer implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  private at = 0;
  private turns: Turn[] = [
    { kind: 'read' },
    { kind: 'files', comments: [SHARED] },
    { kind: 'done' },
    { kind: 'read' },
    { kind: 'files', comments: [SHARED, SECOND] },
    { kind: 'done' },
  ];

  async complete(): Promise<CompletionResult> {
    return this.result('{"remove": []}');
  }

  async completeWithTools(prompt: string, tools: ToolDefinition[]): Promise<CompletionResult> {
    this.prompts.push(prompt);
    const turn = this.turns[Math.min(this.at, this.turns.length - 1)] as Turn;
    this.at += 1;
    // **A filing round offers only the filing tools**, so the read turn is only valid while `read_file` is offered.
    if (turn.kind === 'read' && tools.some((tool) => tool.name === 'read_file')) {
      return this.result('Reading the guard.', [
        { name: 'read_file', arguments: JSON.stringify({ path: 'src/charge.js' }) },
      ]);
    }
    if (turn.kind === 'files') {
      return this.result('Filing.', [
        { name: 'file_comment', arguments: JSON.stringify({ comments: turn.comments }) },
      ]);
    }
    return this.result('Done.', [
      {
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: ['src/charge.js'], skipped: [] }),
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

function pullRequestWithAGuard(): string {
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-two-pass-e2e-'));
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
  writeFileSync(join(dir, 'src', 'charge.js'), `${BASE}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  git('checkout', '--quiet', '-b', 'feature');
  writeFileSync(join(dir, 'src', 'charge.js'), `${FILE}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'add the limit guard');
  return dir;
}

describe('`review pr --agent --passes 2` — two readings, one merged list', () => {
  it('posts the shared defect once with agreement two, the second claim once, and reports both passes', async () => {
    const dir = pullRequestWithAGuard();
    const provider = new TwoPassReviewer();

    const run = await runPrReview({
      repo: dir,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      passes: 2,
      provider,
    });
    if (!run.ok) throw new Error(run.error);

    const { report } = run;
    expect(report.findings).toHaveLength(2);
    const shared = report.findings.find((finding) => finding.snippet === '  if (bound > 1000) {');
    const second = report.findings.find(
      (finding) => finding.snippet === '    const capped = bound;',
    );
    expect(shared).toBeDefined();
    expect(second).toBeDefined();
    // **Both passes reached the same line and category, and the merged comment says so** - the field
    // `--emission corroborated` reads, so two independent passes are the second producer.
    expect(shared?.agreement).toBe(2);
    expect(second?.agreement).toBeUndefined();
    expect(
      report.findings.filter((finding) => finding.snippet === '  if (bound > 1000) {'),
    ).toHaveLength(1);

    expect(report.agent?.passes).toBe(2);
    expect(report.agent?.passDrafts).toEqual([1, 2]);
    expect(report.agent?.draftsFiled).toBe(3);
    // **The reading loop ran twice**: three tool rounds per pass, each carrying the system prompt.
    expect(
      provider.prompts.filter((prompt) => prompt.includes('You are a senior engineer reviewing')),
    ).toHaveLength(6);

    const text = formatPrReviewReport(report, 'text');
    expect(text).toContain('Reviewer: agent —');
    expect(text).toContain('across 2 merged passes (1 + 2)');
  });

  it('leaves the one-pass report unchanged when --passes is absent', async () => {
    const dir = pullRequestWithAGuard();
    const provider = new TwoPassReviewer();
    const run = await runPrReview({
      repo: dir,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);
    expect(run.report.agent?.passes).toBe(1);
    expect(run.report.agent?.passDrafts).toEqual([1]);
    const text = formatPrReviewReport(run.report, 'text');
    expect(text).not.toContain('merged passes');
  });
});
