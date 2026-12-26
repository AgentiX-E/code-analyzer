/**
 * **As a reviewer, the reading prompt shows the pull request's title only when asked, and the measured prompt is byte
 * for byte the one it always was** (R-355, §421).
 *
 * §420 priced the title as the one prompt input never shown at $0 (`title-open`: title-only missed goldens cover both
 * floors' credits on all three committed budget-7 draws). The device is one option on the agent - `title` - and the
 * title travels with the review call rather than the constructor, because one agent configuration is used for many
 * pull requests. These cases drive the real loop with a scripted model and assert the prompt, the ordering of the
 * block, the normalisation, the blank-title fallback, the two-pass reach, and the shipped default against the
 * measured baseline that keeps the title off.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AGENT_ARM_DIVERGENCE,
  BASELINE_AGENT_OPTIONS,
  SHIPPED_AGENT_OPTIONS,
  ReviewAgent,
} from '../../../../packages/intelligence/src/review/agent/review-agent.js';
import { DirectoryRepository } from '../../../../packages/intelligence/src/review/agent/repository.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../../../packages/intelligence/src/review/llm/provider.js';

const FILE_A = [
  'export function first(value: number): number {',
  '  if (value >= 0) return value;',
  '  return 0;',
  '}',
].join('\n');

const DIFF_A = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,4 +1,4 @@',
  ' export function first(value: number): number {',
  '-  if (value > 0) return value;',
  '+  if (value >= 0) return value;',
  '   return 0;',
  ' }',
].join('\n');

const DIFF_B = [
  'diff --git a/lib/b.ts b/lib/b.ts',
  '--- a/lib/b.ts',
  '+++ b/lib/b.ts',
  '@@ -1,2 +1,3 @@',
  ' export const b = 1;',
  '+export const c = 2;',
  ' export const d = 3;',
].join('\n');

/** A model that files nothing and declares the group reviewed; every prompt and tool list is recorded. */
class ScriptedProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];

  async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    return this.result('{"remove": []}');
  }

  async completeWithTools(prompt: string, _tools: ToolDefinition[]): Promise<CompletionResult> {
    this.prompts.push(prompt);
    const paths = seenPathsOf(prompt);
    return this.result('Done.', [
      {
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: paths, skipped: [] }),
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

/** The file paths a group prompt showed, read back so `task_done` can account for them. */
function seenPathsOf(prompt: string): string[] {
  return [...prompt.matchAll(/<file path="([^"]+)">/gu)].map((match) => match[1] ?? '');
}

function repository(): DirectoryRepository {
  const root = mkdtempSync(join(tmpdir(), 'agent-title-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'lib'), { recursive: true });
  writeFileSync(join(root, 'src/a.ts'), FILE_A);
  writeFileSync(
    join(root, 'lib/b.ts'),
    'export const b = 1;\nexport const c = 2;\nexport const d = 3;\n',
  );
  return new DirectoryRepository({
    root,
    changed: new Map([
      ['src/a.ts', DIFF_A],
      ['lib/b.ts', DIFF_B],
    ]),
  });
}

const BASE = { ...BASELINE_AGENT_OPTIONS, filter: false, fold: 'off' as const };

describe('the reading prompt shows the pull request title only when asked', () => {
  it('keeps every prompt byte for byte the measured one when the option is off, even if a title is passed', async () => {
    const off = new ScriptedProvider();
    await new ReviewAgent(off, { ...BASE }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    const withTitle = new ScriptedProvider();
    await new ReviewAgent(withTitle, { ...BASE }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
      title: 'Add a configurable device limit',
    });

    expect(withTitle.prompts.length).toBeGreaterThan(0);
    expect(withTitle.prompts).toEqual(off.prompts);
    for (const prompt of withTitle.prompts) {
      expect(prompt).not.toContain('<pull_request_title>');
      expect(prompt).not.toContain('configurable device limit');
    }
  });

  it('puts the title above the changed-file list in every group when the option is on', async () => {
    const provider = new ScriptedProvider();
    const outcome = await new ReviewAgent(provider, { ...BASE, title: true }).review({
      repository: repository(),
      changedPaths: ['src/a.ts', 'lib/b.ts'],
      title: 'Add a configurable device limit',
    });

    expect(outcome.comments).toEqual([]);
    // Two directories are two groups, and each group's prompt carries the title.
    expect(provider.prompts.length).toBe(2);
    for (const prompt of provider.prompts) {
      expect(prompt).toContain(
        '<pull_request_title>\nAdd a configurable device limit\n</pull_request_title>\n\nOther files changed by this pull request',
      );
      expect(prompt.indexOf('<pull_request_title>')).toBeLessThan(prompt.indexOf('<file path="'));
    }
  });

  it('normalises a multi-line title to one line and trims it', async () => {
    const provider = new ScriptedProvider();
    await new ReviewAgent(provider, { ...BASE, title: true }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
      title: '  Fix the\n  retry  counter\tagain  ',
    });

    expect(provider.prompts[0]).toContain(
      '<pull_request_title>\nFix the retry counter again\n</pull_request_title>',
    );
  });

  it('adds no block when the title is missing or blank even with the option on', async () => {
    const off = new ScriptedProvider();
    await new ReviewAgent(off, { ...BASE }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    const blank = new ScriptedProvider();
    await new ReviewAgent(blank, { ...BASE, title: true }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
      title: '   \n\t ',
    });
    const missing = new ScriptedProvider();
    await new ReviewAgent(missing, { ...BASE, title: true }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });

    expect(blank.prompts).toEqual(off.prompts);
    expect(missing.prompts).toEqual(off.prompts);
    expect(blank.prompts.join('\n')).not.toContain('<pull_request_title>');
  });

  it('shows the title in both independent passes when asked', async () => {
    const provider = new ScriptedProvider();
    await new ReviewAgent(provider, { ...BASE, title: true, passes: 2 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
      title: 'Guard the empty cart',
    });

    expect(provider.prompts.length).toBe(2);
    for (const prompt of provider.prompts) {
      expect(prompt).toContain('<pull_request_title>\nGuard the empty cart\n</pull_request_title>');
    }
  });

  it('shows the title under the shipped default while the measured baseline keeps it off', async () => {
    expect(BASELINE_AGENT_OPTIONS.title).toBe(false);
    expect(SHIPPED_AGENT_OPTIONS.title).toBe(true);
    expect(AGENT_ARM_DIVERGENCE).toEqual(['allowOffDiff', 'title']);

    const shipped = new ScriptedProvider();
    const outcome = await new ReviewAgent(shipped, {
      ...SHIPPED_AGENT_OPTIONS,
      filter: false,
      fold: 'off',
    }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
      title: 'Add a configurable device limit',
    });
    expect(outcome.comments).toEqual([]);
    expect(shipped.prompts.length).toBeGreaterThan(0);
    for (const prompt of shipped.prompts)
      expect(prompt).toContain(
        '<pull_request_title>\nAdd a configurable device limit\n</pull_request_title>',
      );

    const baseline = new ScriptedProvider();
    await new ReviewAgent(baseline, { ...BASE }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
      title: 'Add a configurable device limit',
    });
    for (const prompt of baseline.prompts) expect(prompt).not.toContain('<pull_request_title>');
  });
});
