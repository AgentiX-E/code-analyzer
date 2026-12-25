// @code-analyzer — End-to-end: `review pr --agent --passes 2 --corroborated-first` posts the corroborated finding first
//
// **The user story, in one sentence**: *I asked for two independent readings and the report put the finding both
// passes reached at the top of the pull request, ahead of a finding only one pass made, without adding or removing a
// comment.* **Why this is end-to-end rather than a unit test of `ReviewAgent`.** The option only matters if the
// command reaches it: `--corroborated-first` on the CLI, the option carried into the reviewer, the corroborated
// comment ordered first in the report, and the off default leaving the arm's arrival order unchanged.

import { execFileSync, spawnSync } from 'node:child_process';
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

/** The claim only pass one makes, on the guard line. */
const ONLY_ONE = {
  path: 'src/charge.js',
  content:
    'The `bound > 1000` guard returns `bound`, so a caller above the limit is charged the full amount instead of being clamped.',
  existing_code: '  if (bound > 1000) {',
  category: 'bug',
  severity: 'high',
};

/** The claim both passes make, on the line after it. */
const BOTH = {
  path: 'src/charge.js',
  content:
    'The clamp assigns `bound` to `capped` and returns it unchanged, so the guard never clamps anything.',
  existing_code: '    const capped = bound;',
  category: 'documentation',
  severity: 'low',
};

type Turn =
  { kind: 'read' } | { kind: 'files'; comments: ReadonlyArray<unknown> } | { kind: 'done' };

/** Scripted model: pass one files ONLY_ONE then BOTH; pass two files BOTH again. */
class TwoPassReviewer implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  private at = 0;
  private turns: Turn[] = [
    { kind: 'read' },
    { kind: 'files', comments: [ONLY_ONE, BOTH] },
    { kind: 'done' },
    { kind: 'read' },
    { kind: 'files', comments: [BOTH] },
    { kind: 'done' },
  ];

  async complete(): Promise<CompletionResult> {
    return this.result('{"remove": []}');
  }

  async completeWithTools(prompt: string, tools: ToolDefinition[]): Promise<CompletionResult> {
    this.prompts.push(prompt);
    const turn = this.turns[Math.min(this.at, this.turns.length - 1)] as Turn;
    this.at += 1;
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
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-corroborated-first-e2e-'));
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

describe('`review pr --agent --passes 2 --corroborated-first` — corroborated findings first', () => {
  it('orders the claim both passes reached ahead of the single-pass claim at the same comment count', async () => {
    const dir = pullRequestWithAGuard();
    const provider = new TwoPassReviewer();

    const run = await runPrReview({
      repo: dir,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      passes: 2,
      corroboratedFirst: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);

    const { report } = run;
    expect(report.findings).toHaveLength(2);
    const snippets = report.findings.map((finding) => finding.snippet);
    // **The corroborated claim comes first, and the single-pass claim is still there**: the option reorders, it
    // does not add or drop a comment.
    expect(snippets[0]).toBe('    const capped = bound;');
    expect(snippets[1]).toBe('  if (bound > 1000) {');
    expect(report.findings[0]?.agreement).toBe(2);
    expect(report.findings[1]?.agreement).toBeUndefined();
    expect(report.agent?.passes).toBe(2);
    expect(report.agent?.passDrafts).toEqual([2, 1]);
    expect(report.agent?.draftsFiled).toBe(3);

    const text = formatPrReviewReport(report, 'text');
    expect(text).toContain('Reviewer: agent —');
    expect(text).toContain('across 2 merged passes (2 + 1)');
  });

  it('keeps the arm’s arrival order when the option is absent', async () => {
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

    const snippets = run.report.findings.map((finding) => finding.snippet);
    expect(snippets[0]).toBe('  if (bound > 1000) {');
    expect(snippets[1]).toBe('    const capped = bound;');
    expect(run.report.findings[1]?.agreement).toBe(2);
  });

  it('accepts the flag on the command a user types without a model and writes the report', () => {
    const dir = pullRequestWithAGuard();
    const root = join(import.meta.dirname, '..', '..');
    const result = spawnSync(
      join(root, 'node_modules', '.bin', 'tsx'),
      [
        'packages/cli/src/index.ts',
        'review',
        'pr',
        '--repo',
        dir,
        '--target-branch',
        'main',
        '--source-branch',
        'feature',
        '--corroborated-first',
        '--format',
        'json',
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
      },
    );
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout) as { findings: unknown[] };
    expect(Array.isArray(report.findings)).toBe(true);
  });
});
