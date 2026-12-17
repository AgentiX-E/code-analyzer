// @code-analyzer — End-to-end: an absence claim needs a search over the checkout, not only the capped change (R-290)
//
// **The user story**: a reviewer on a 408-file pull request looks for a module a changed file imports, asks its search
// tool, hears "no occurrence", and reports that the module does not exist. ReviewBench run `49924134748` produced
// **four false findings of exactly that shape** on one 2 537-file pull request - two "missing module" claims, one
// "locale is not accepted" and one "nothing reads the thumbnail field" - all contradicted by files that exist in the
// checkout. The product path (`runPrReview --agent`) mapped only the selected changed files into `MappedRepository`
// with no fallback, so its read and search tools saw forty paths and called the rest of the repository absent.
//
// This test drives the delivered `runPrReview` agent path over a real git checkout with more than 400 source files
// where the imported module is in the tree but not in the change: the search must reach it and the read must return it.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runPrReview } from '../../packages/cli/src/commands/pr-review.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../packages/intelligence/src/review/llm/provider.js';

const CHANGED = 'packages/core/src/components/Editor.tsx';
const MODULE_PATH = 'packages/core/src/media/thumbnail.ts';
const BASE_EDITOR = 'import * as React from "react";\n';
const HEAD_EDITOR = [
  'import * as React from "react";',
  'import { computeThumbnailSize } from "../media/thumbnail.js";',
  '',
  'export const size = computeThumbnailSize(100, 50);',
  '',
].join('\n');
const MODULE = [
  'export const THUMBNAIL_MAX_DIMENSION = 64;',
  'export function computeThumbnailSize(w: number, h: number) {',
  '  return { width: Math.max(1, Math.round(w / 2)), height: Math.max(1, Math.round(h / 2)) };',
  '}',
  '',
].join('\n');

let root = '';

function git(args: string[]): void {
  execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
}

function write(relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function call(name: string, args: unknown): { id: string; name: string; arguments: string } {
  return { id: `${name}-1`, name, arguments: JSON.stringify(args) };
}

/** A provider whose answers are written down; the command, loop, repository and dispatcher all run for real. */
class ScriptedProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  private readonly answers: Array<() => Partial<CompletionResult>>;

  constructor(answers: Array<() => Partial<CompletionResult>>) {
    this.answers = answers;
  }

  private next(prompt: string): CompletionResult {
    this.prompts.push(prompt);
    const answer = this.answers.shift();
    const produced = answer === undefined ? {} : answer();
    return {
      content: produced.content ?? '',
      model: this.model,
      createdAt: new Date(0).toISOString(),
      finishReason: produced.finishReason ?? 'stop',
      ...(produced.toolCalls === undefined ? {} : { toolCalls: produced.toolCalls }),
    };
  }

  async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    return this.next(prompt);
  }

  async completeWithTools(
    prompt: string,
    _tools: ToolDefinition[],
    _options?: CompletionOptions,
  ): Promise<CompletionResult> {
    return this.next(prompt);
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'code-analyzer-absence-'));
  git(['init', '-q', '-b', 'main', '.']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Code Analyzer Test']);
  git(['config', 'commit.gpgsign', 'false']);
  for (let index = 0; index < 405; index += 1) {
    write(
      `a-modules/m${String(index).padStart(3, '0')}.ts`,
      `export const v${String(index)} = 1;\n`,
    );
  }
  write(MODULE_PATH, MODULE);
  write(CHANGED, BASE_EDITOR);
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  git(['checkout', '-q', '-b', 'feature']);
  write(CHANGED, HEAD_EDITOR);
  git(['add', '-A']);
  git(['commit', '-qm', 'feature']);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('runPrReview --agent searches and reads the checkout, not only the changed files', () => {
  it('finds the imported module past 400 files although it is not in the change, and reads its body', async () => {
    const provider = new ScriptedProvider([
      () => ({
        content: 'checking whether the imported module exists',
        toolCalls: [call('search_code', { query: 'computeThumbnailSize' })],
      }),
      () => ({
        content: 'opening the module',
        toolCalls: [call('read_file', { path: MODULE_PATH })],
      }),
      () => ({
        content: '',
        toolCalls: [call('task_done', { reviewed: [CHANGED], skipped: [] })],
      }),
    ]);
    const run = await runPrReview({
      repo: root,
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider,
      maxFiles: 40,
    });
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(provider.prompts[1]).toContain(MODULE_PATH);
    expect(provider.prompts[2]).toContain('export function computeThumbnailSize');
    expect(run.report.agent?.accounts).toEqual({ 'reviewed-clean': 1 });
  });
});
