// @code-analyzer — End-to-end: an absence claim needs an exhaustive search (R-290)
//
// **The user story**: a reviewer on a pull request over a repository with more than 400 source files looks for a
// module a changed file imports, uses the review agent's search tool, hears "no occurrence", and reports that the
// module does not exist. ReviewBench run `49924134748` produced **four false findings of exactly that shape** on one
// 2 537-file pull request - two "missing module" claims, one "locale is not accepted" and one "nothing reads the
// thumbnail field" - all contradicted by files the bounded scan never opened (the search stopped at 400 files).
//
// This test drives the review agent's real loop over a real tree on disk and asserts what the model is told: an
// exhaustive search that finds the module names its path, a miss on an exhaustive scan says so, and a bounded scan
// says absence is not established.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { ReviewAgent } from '../../packages/intelligence/src/review/agent/review-agent.js';
import { DirectoryRepository } from '../../packages/intelligence/src/review/agent/repository.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../packages/intelligence/src/review/llm/provider.js';

const DIFF = [
  'diff --git a/packages/core/src/components/Editor.tsx b/packages/core/src/components/Editor.tsx',
  '--- a/packages/core/src/components/Editor.tsx',
  '+++ b/packages/core/src/components/Editor.tsx',
  '@@ -1,1 +1,2 @@',
  ' import * as React from "react";',
  '+import { computeThumbnailSize } from "../media/thumbnail.js";',
].join('\n');
const CHANGED = 'packages/core/src/components/Editor.tsx';
const CREATED: string[] = [];

function call(name: string, args: unknown): { id: string; name: string; arguments: string } {
  return { id: `${name}-1`, name, arguments: JSON.stringify(args) };
}

/** A provider whose answers are written down: the loop, the dispatcher and the repository all run for real. */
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

/** A tree with filler source files whose sorted names sort before the directory under test. */
function buildTree(filesAfter: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'code-analyzer-absence-'));
  CREATED.push(root);
  const write = (path: string, text: string): void => {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, text);
  };
  for (let index = 0; index < 405; index += 1) {
    write(
      `a-modules/m${String(index).padStart(3, '0')}.ts`,
      `export const v${String(index)} = 1;\n`,
    );
  }
  for (const [path, text] of Object.entries(filesAfter)) write(path, text);
  write(
    CHANGED,
    'import * as React from "react";\nimport { computeThumbnailSize } from "../media/thumbnail.js";\n',
  );
  return root;
}

afterAll(() => {
  for (const root of CREATED) rmSync(root, { recursive: true, force: true });
});

describe('a review agent over a 400+-file tree cannot turn a truncated search into a missing-module claim', () => {
  it('finds the module past the old 400-file ceiling and reports an exhaustive miss as exhaustive', async () => {
    const root = buildTree({
      'packages/core/src/media/thumbnail.ts':
        'export function computeThumbnailSize(w: number, h: number) { return { w, h }; }\n',
    });
    const repository = new DirectoryRepository({
      root,
      changed: new Map([[CHANGED, DIFF]]),
    });
    const provider = new ScriptedProvider([
      () => ({
        content: 'checking the imported module',
        toolCalls: [call('search_code', { query: 'computeThumbnailSize' })],
      }),
      () => ({
        content: 'checking a literal that does not exist',
        toolCalls: [call('search_code', { query: 'noSuchSymbolAnywhere' })],
      }),
      () => ({
        content: '',
        toolCalls: [call('task_done', { reviewed: [CHANGED], skipped: [] })],
      }),
    ]);
    const agent = new ReviewAgent(provider, { filter: false });
    await agent.review({ repository, changedPaths: [CHANGED] });

    // The second prompt carries the search result the first round was given, including the real module path.
    expect(provider.prompts[1]).toContain('packages/core/src/media/thumbnail.ts');
    // The third prompt carries the miss, which must say the whole index was searched rather than just "no occurrence".
    expect(provider.prompts[2]).toContain('the whole index was searched');
    expect(provider.prompts[2]).not.toContain('absence is NOT established');
  });

  it('says absence is not established when the repository search ceiling stops before the matching file', async () => {
    const root = buildTree({
      'z-media/thumbnail.ts': 'export function computeThumbnailSize() { return null; }\n',
    });
    const repository = new DirectoryRepository({
      root,
      changed: new Map([[CHANGED, DIFF]]),
      limits: { maxSearchFiles: 10 },
    });
    const provider = new ScriptedProvider([
      () => ({
        content: 'checking a module that sits past the scan ceiling',
        toolCalls: [call('search_code', { query: 'computeThumbnailSize' })],
      }),
      () => ({
        content: '',
        toolCalls: [call('task_done', { reviewed: [CHANGED], skipped: [] })],
      }),
    ]);
    const agent = new ReviewAgent(provider, { filter: false });
    await agent.review({ repository, changedPaths: [CHANGED] });

    expect(provider.prompts[1]).toContain('absence is NOT established');
    expect(provider.prompts[1]).toContain('10 of 407 indexed files');
  });
});
