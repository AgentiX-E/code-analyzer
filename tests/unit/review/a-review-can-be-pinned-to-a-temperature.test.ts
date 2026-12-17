// A review can be pinned to a sampling temperature — R-291
//
// **The user story.** *I want the same pull request reviewed twice to be the same review, so that a difference between
// two runs is a difference in the reviewer and not in the sampler.* Every published figure in this repository before
// R-291 was measured at the default 0.1, and three runs of the same slice at that setting produced augmented macro
// precision/recall 0.5/0.203704, 0.111111/0.133333 and 0.333333/0.120370. The loop's temperature is now an option; the
// default stays where the measurements were taken, and an out-of-range value is refused rather than clamped.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_REVIEW_TEMPERATURE,
  ReviewAgent,
} from '../../../packages/intelligence/src/review/agent/review-agent.js';
import { DirectoryRepository } from '../../../packages/intelligence/src/review/agent/repository.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../../packages/intelligence/src/review/llm/provider.js';

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,1 +1,2 @@',
  ' const a = 1;',
  '+const b = 2;',
].join('\n');

/** Records the options of every model call and ends the task on the first round. */
class RecordingProvider implements LLMProvider {
  readonly name = 'recording';
  readonly model = 'recording-1';
  readonly options: Array<CompletionOptions | undefined> = [];

  async complete(_prompt: string, options?: CompletionOptions): Promise<CompletionResult> {
    this.options.push(options);
    return { content: '{"remove": []}', model: this.model, createdAt: '', finishReason: 'stop' };
  }

  async completeWithTools(
    _prompt: string,
    _tools: ToolDefinition[],
    options?: CompletionOptions,
  ): Promise<CompletionResult> {
    this.options.push(options);
    return {
      content: '',
      model: this.model,
      createdAt: '',
      finishReason: 'stop',
      toolCalls: [
        {
          id: 'done-1',
          name: 'task_done',
          arguments: JSON.stringify({ reviewed: ['src/a.ts'], skipped: [] }),
        },
      ],
    };
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }
}

function repository(): DirectoryRepository {
  const root = mkdtempSync(join(tmpdir(), 'agent-temperature-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), 'const a = 1;\nconst b = 2;\n');
  return new DirectoryRepository({ root, changed: new Map([['src/a.ts', DIFF]]) });
}

describe('the reading loop sends the temperature it was configured with', () => {
  it('defaults to the temperature every published figure was measured at', async () => {
    const provider = new RecordingProvider();
    await new ReviewAgent(provider, { filter: false }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(DEFAULT_REVIEW_TEMPERATURE).toBe(0.1);
    expect(provider.options.length).toBeGreaterThan(0);
    expect(provider.options.every((options) => options?.temperature === 0.1)).toBe(true);
  });

  it('sends zero when pinned to zero, on every round', async () => {
    const provider = new RecordingProvider();
    await new ReviewAgent(provider, { filter: false, temperature: 0 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(provider.options.length).toBeGreaterThan(0);
    expect(provider.options.every((options) => options?.temperature === 0)).toBe(true);
  });

  it('sends an arbitrary in-range value unchanged, so a sweep is the value it was given', async () => {
    const provider = new RecordingProvider();
    await new ReviewAgent(provider, { filter: false, temperature: 1.25 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(provider.options.every((options) => options?.temperature === 1.25)).toBe(true);
  });

  it('refuses a temperature outside the wire protocol rather than clamping it', () => {
    const provider = new RecordingProvider();
    for (const bad of [-0.01, 2.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new ReviewAgent(provider, { temperature: bad })).toThrow(RangeError);
      expect(() => new ReviewAgent(provider, { temperature: bad })).toThrow(
        /temperature must be a finite number between 0 and 2/,
      );
    }
  });
});
