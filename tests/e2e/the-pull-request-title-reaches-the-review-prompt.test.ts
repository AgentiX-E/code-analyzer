// @code-analyzer — End-to-end: the shipped `review pr --agent` reads the PR title into the reading prompt, and
// `--no-agent-title` restores the pre-title prompt
//
// **The user story, in one sentence**: *I asked for the reading reviewer and its prompt named the pull request
// `"Clamp the discount rate"` above the diff; when I passed `--no-agent-title` it made no metadata call and the prompt
// stayed the one every earlier figure was measured on.*
// **Why this is end-to-end rather than a unit test of `ReviewAgent`.** The shipped default only matters if the command
// reads the title from the pull request, carries it through the change set into the reviewer, and leaves the prompt
// untouched when the switch is off. The network is stubbed at `fetch` (the seam the change-set tests already use); the
// change resolution, the reviewer loop, the tool dispatch and the report all run for real.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runPrReview } from '../../packages/cli/src/commands/pr-review.js';

import type {
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../packages/intelligence/src/review/llm/provider.js';

const HEAD = [
  'export function discount(price, rate) {',
  '  const bounded = Math.min(Math.max(rate, 0), 1);',
  '  return price * (1 - bounded);',
  '}',
].join('\n');

const DIFF = [
  'diff --git a/src/discount.ts b/src/discount.ts',
  '--- a/src/discount.ts',
  '+++ b/src/discount.ts',
  '@@ -1,3 +1,4 @@',
  ' export function discount(price, rate) {',
  '-  return price * (1 - rate);',
  '+  const bounded = Math.min(Math.max(rate, 0), 1);',
  '+  return price * (1 - bounded);',
  ' }',
].join('\n');

const TITLE = 'Clamp the discount rate';

const FINDING = {
  path: 'src/discount.ts',
  content:
    'The clamp bounds `rate` to 0..1 before it is applied; a caller that passes a percentage as 5 now silently gets 1.',
  existing_code: '  const bounded = Math.min(Math.max(rate, 0), 1);',
  category: 'bug',
  severity: 'medium',
};

/** A scripted model that quotes the added clamp, files it and declares the file reviewed. */
class ScriptedReviewer implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];

  async complete(): Promise<CompletionResult> {
    return this.result('{"remove": []}');
  }

  async completeWithTools(prompt: string, _tools: ToolDefinition[]): Promise<CompletionResult> {
    this.prompts.push(prompt);
    return this.result('Filing.', [
      { name: 'file_comment', arguments: JSON.stringify({ comments: [FINDING] }) },
      {
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: ['src/discount.ts'], skipped: [] }),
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

function checkout(): string {
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-title-e2e-'));
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src/discount.ts'), `${HEAD}\n`, 'utf8');
  return dir;
}

/** Answer the diff request with the unified diff and the metadata request with a titled pull request. */
function stubGitHub(diff: string, title: string): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (headers['Accept'] === 'application/vnd.github.v3.diff') {
      return new Response(diff, { status: 200 });
    }
    return new Response(JSON.stringify({ number: 7, title }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('`review pr --agent` — the pull request title reaches the reading prompt by default', () => {
  it('shows the title in the prompt by default and still posts the grounded finding', async () => {
    const spy = stubGitHub(DIFF, TITLE);
    const provider = new ScriptedReviewer();

    const run = await runPrReview({
      repo: 'AgentiX-E/demo',
      pr: 7,
      token: 'test-token',
      checkout: checkout(),
      agent: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);

    expect(run.report.findings).toHaveLength(1);
    expect(run.report.findings[0]?.snippet).toBe(FINDING.existing_code);
    expect(provider.prompts.length).toBeGreaterThan(0);
    for (const prompt of provider.prompts) {
      expect(prompt).toContain(
        `<pull_request_title>\n${TITLE}\n</pull_request_title>\n\nOther files changed by this pull request`,
      );
    }
    // One diff request plus one metadata request for the title.
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('reads no title and leaves the prompt untouched when --no-agent-title turns it off', async () => {
    const spy = stubGitHub(DIFF, TITLE);
    const provider = new ScriptedReviewer();

    const run = await runPrReview({
      repo: 'AgentiX-E/demo',
      pr: 7,
      token: 'test-token',
      checkout: checkout(),
      agent: true,
      agentTitle: false,
      provider,
    });
    if (!run.ok) throw new Error(run.error);

    expect(run.report.findings).toHaveLength(1);
    for (const prompt of provider.prompts) {
      expect(prompt).not.toContain('<pull_request_title>');
      expect(prompt).not.toContain(TITLE);
    }
    // Only the diff request: the switch is off, so no title was asked for or paid for.
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('accepts --agent-title and --no-agent-title on the command a user types', () => {
    const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-title-cli-'));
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
    writeFileSync(join(dir, 'src/discount.ts'), 'export const rate = 0;\n', 'utf8');
    git('add', '.');
    git('commit', '--quiet', '-m', 'base');
    git('checkout', '--quiet', '-b', 'feature');
    writeFileSync(join(dir, 'src/discount.ts'), `${HEAD}\n`, 'utf8');
    git('add', '.');
    git('commit', '--quiet', '-m', 'clamp the rate');

    const root = join(import.meta.dirname, '..', '..');
    for (const flag of ['--agent-title', '--no-agent-title']) {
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
          flag,
          '--format',
          'json',
        ],
        {
          cwd: root,
          encoding: 'utf8',
          env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
        },
      );
      expect(result.status, flag).toBe(0);
      const report = JSON.parse(result.stdout) as { findings: unknown[] };
      expect(Array.isArray(report.findings), flag).toBe(true);
    }
  });
});
