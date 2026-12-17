// @code-analyzer — End-to-end: `review pr --agent` honours a pinned temperature (R-291)
//
// **The user story.** A researcher running the reviewer twice on the same pull request needs one variable changed, not
// two: the sampling temperature. This drives the delivered `runPrReview --agent` path over a real git checkout with a
// scripted provider that records the options of every model call. It asserts both entry points: the programmatic
// `temperature` option and the documented `CODE_ANALYZER_REVIEW_TEMPERATURE` environment variable; the explicit option
// wins; an unreadable environment value falls back to the default rather than becoming zero.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runPrReview } from '../../packages/cli/src/commands/pr-review.js';
import type {
  CompletionOptions,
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

const HEAD = [
  'export function charge(total, limit) {',
  '  const bound = Number(limit);',
  '  if (Number.isNaN(bound)) {',
  '    return 0;',
  '  }',
  '  if (bound > 1000) {',
  '    return bound;',
  '  }',
  '  return total;',
  '}',
].join('\n');

/** Answers with one read and then `task_done`, recording the options of every call. */
class RecordingReviewer implements LLMProvider {
  readonly name = 'recording';
  readonly model = 'recording-1';
  readonly temperatures: Array<number | undefined> = [];
  private round = 0;

  async complete(_prompt: string, options?: CompletionOptions): Promise<CompletionResult> {
    this.temperatures.push(options?.temperature);
    return { content: '{"remove": []}', model: this.model, createdAt: '', finishReason: 'stop' };
  }

  async completeWithTools(
    _prompt: string,
    _tools: ToolDefinition[],
    options?: CompletionOptions,
  ): Promise<CompletionResult> {
    this.temperatures.push(options?.temperature);
    this.round += 1;
    if (this.round === 1) {
      return {
        content: 'Reading the changed file.',
        model: this.model,
        createdAt: '',
        finishReason: 'stop',
        toolCalls: [{ id: 'read-1', name: 'read_file', arguments: '{"path":"src/charge.js"}' }],
      };
    }
    return {
      content: '',
      model: this.model,
      createdAt: '',
      finishReason: 'stop',
      toolCalls: [
        {
          id: 'done-1',
          name: 'task_done',
          arguments: JSON.stringify({ reviewed: ['src/charge.js'], skipped: [] }),
        },
      ],
    };
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }
}

function pullRequest(): string {
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-temperature-e2e-'));
  const git = (...args: string[]): void => {
    execFileSync('git', args, {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.com',
        GIT_COMMITTER_NAME: 'fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.com',
      },
    });
  };
  git('init', '--initial-branch=main', '--quiet');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'charge.js'), `${BASE}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  git('checkout', '--quiet', '-b', 'feature');
  writeFileSync(join(dir, 'src', 'charge.js'), `${HEAD}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'add a guard');
  return dir;
}

const savedTemperature = process.env['CODE_ANALYZER_REVIEW_TEMPERATURE'];

afterEach(() => {
  if (savedTemperature === undefined) delete process.env['CODE_ANALYZER_REVIEW_TEMPERATURE'];
  else process.env['CODE_ANALYZER_REVIEW_TEMPERATURE'] = savedTemperature;
});

describe('`review pr --agent` honours a pinned sampling temperature', () => {
  it('sends the programmatic temperature on every model call', async () => {
    const provider = new RecordingReviewer();
    const run = await runPrReview({
      repo: pullRequest(),
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
      temperature: 0,
    });
    if (!run.ok) throw new Error(run.error);
    expect(provider.temperatures.length).toBeGreaterThan(0);
    expect(provider.temperatures.every((value) => value === 0)).toBe(true);
  });

  it('reads CODE_ANALYZER_REVIEW_TEMPERATURE when no option is given', async () => {
    process.env['CODE_ANALYZER_REVIEW_TEMPERATURE'] = '0';
    const provider = new RecordingReviewer();
    const run = await runPrReview({
      repo: pullRequest(),
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
    });
    if (!run.ok) throw new Error(run.error);
    expect(provider.temperatures.length).toBeGreaterThan(0);
    expect(provider.temperatures.every((value) => value === 0)).toBe(true);
  });

  it('lets the explicit option win over the environment', async () => {
    process.env['CODE_ANALYZER_REVIEW_TEMPERATURE'] = '1';
    const provider = new RecordingReviewer();
    const run = await runPrReview({
      repo: pullRequest(),
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
      temperature: 0,
    });
    if (!run.ok) throw new Error(run.error);
    expect(provider.temperatures.every((value) => value === 0)).toBe(true);
  });

  it('ignores every unreadable or out-of-range environment value and keeps the default', async () => {
    for (const value of ['', '   ', 'not-a-temperature', '3', '-0.5', 'NaN']) {
      process.env['CODE_ANALYZER_REVIEW_TEMPERATURE'] = value;
      const provider = new RecordingReviewer();
      const run = await runPrReview({
        repo: pullRequest(),
        targetBranch: 'main',
        sourceBranch: 'feature',
        agent: true,
        provider,
      });
      if (!run.ok) throw new Error(run.error);
      expect(provider.temperatures.length).toBeGreaterThan(0);
      expect(provider.temperatures.every((temperature) => temperature === 0.1)).toBe(true);
    }
  });
});
