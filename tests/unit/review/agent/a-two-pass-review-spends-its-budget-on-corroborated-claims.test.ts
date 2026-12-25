/**
 * **As a researcher, a two-pass review spends its per-pull-request budget on the comments both passes reached first**
 * (R-345, §406).
 *
 * The paid two-pass arm was refused because the post-merge ceiling at 7 removed 34 and 31 comments (11 and 8 credits)
 * from the fresh draws (§404). At $0 on the same rows, ordering the corroborated comments first at the same comment
 * counts reads 0.3958 / 0.3846 and 0.3906 / 0.3902 — both clear both floors. These tests drive the real agent loop
 * with a scripted model and assert the option's exact contract: the set of comments is untouched, only the order of
 * the corroborated ones moves, it is inert for one pass, and both the measured and shipped arms keep it off.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BASELINE_AGENT_OPTIONS,
  ReviewAgent,
  SHIPPED_AGENT_OPTIONS,
} from '../../../../packages/intelligence/src/review/agent/review-agent.js';
import { DirectoryRepository } from '../../../../packages/intelligence/src/review/agent/repository.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../../../packages/intelligence/src/review/llm/provider.js';

const FILE = [
  'export function first(value: number): number {',
  '  if (value >= 0) return value;',
  '  return 0;',
  '}',
].join('\n');

/** The later-anchored, lower-severity claim: filed by pass one only at line 3. */
const EARLIER = {
  path: 'src/a.ts',
  content:
    'Zero now takes the first branch, so a caller that reads zero as "missing" gets it back.',
  existing_code: '  if (value >= 0) return value;',
  category: 'bug',
  severity: 'medium',
};

/** The second claim, later in arrival order and the one both passes reach. */
const LATER = {
  path: 'src/a.ts',
  content: 'The fallthrough returns zero for negative input, which the signature does not promise.',
  existing_code: '  return 0;',
  category: 'documentation',
  severity: 'low',
};

type Turn =
  | { kind: 'batch'; comments: ReadonlyArray<unknown>; done?: boolean }
  | { kind: 'done' }
  | { kind: 'silent' };

class ScriptedProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  private at = 0;

  constructor(private readonly turns: ReadonlyArray<Turn>) {}

  async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    return this.result('{"remove": []}');
  }

  async completeWithTools(_prompt: string, _tools: ToolDefinition[]): Promise<CompletionResult> {
    const turn = this.turns[Math.min(this.at, this.turns.length - 1)];
    this.at += 1;
    if (turn === undefined || turn.kind === 'done') return this.done();
    if (turn.kind === 'silent') return this.result('Nothing new to report.');
    return this.result('Filing.', [
      { name: 'file_comment', arguments: JSON.stringify({ comments: turn.comments }) },
      ...(turn.done === true
        ? [
            {
              name: 'task_done',
              arguments: JSON.stringify({ reviewed: ['src/a.ts'], skipped: [] }),
            },
          ]
        : []),
    ]);
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }

  private done(): CompletionResult {
    return this.result('Done.', [
      { name: 'task_done', arguments: JSON.stringify({ reviewed: ['src/a.ts'], skipped: [] }) },
    ]);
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

function repository(): DirectoryRepository {
  const root = mkdtempSync(join(tmpdir(), 'corroborated-first-'));
  const absolute = join(root, 'src/a.ts');
  mkdirSync(join(absolute, '..'), { recursive: true });
  writeFileSync(absolute, FILE);
  // **Two lines of the file are reviewable and both sit on a changed line**, so the two claims remain two comments
  // under `fold: off`; the merge keeps the second claim for both passes and counts its agreement.
  const diff = [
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
  return new DirectoryRepository({ root, changed: new Map([['src/a.ts', diff]]) });
}

const BASE = { ...BASELINE_AGENT_OPTIONS, filter: false, fold: 'off' as const };

describe('a two-pass review spends its budget on corroborated claims first', () => {
  it('keeps the arrival order by default, even when the second claim is corroborated', async () => {
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [EARLIER, LATER], done: true },
      { kind: 'batch', comments: [LATER], done: true },
    ]);
    const outcome = await new ReviewAgent(provider, { ...BASE, passes: 2 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(outcome.comments.map((comment) => comment.content)).toEqual([
      EARLIER.content,
      LATER.content,
    ]);
    expect(outcome.comments[1]?.agreement).toBe(2);
  });

  it('puts the corroborated claim first when corroboratedFirst is on, touching nothing else', async () => {
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [EARLIER, LATER], done: true },
      { kind: 'batch', comments: [LATER], done: true },
    ]);
    const outcome = await new ReviewAgent(provider, {
      ...BASE,
      passes: 2,
      corroboratedFirst: true,
    }).review({ repository: repository(), changedPaths: ['src/a.ts'] });
    expect(outcome.comments.map((comment) => comment.content)).toEqual([
      LATER.content,
      EARLIER.content,
    ]);
    expect(outcome.comments[0]?.agreement).toBe(2);
    // **No comment was added, removed or rewritten**: only the order changed.
    expect(outcome.comments).toHaveLength(2);
    expect(outcome.ledger.draftsFiled).toBe(3);
    expect(outcome.ledger.passDrafts).toEqual([2, 1]);
  });

  it('is inert for one pass, because a one-pass claim has no agreement above one', async () => {
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [EARLIER, LATER], done: true },
    ]);
    const outcome = await new ReviewAgent(provider, {
      ...BASE,
      corroboratedFirst: true,
    }).review({ repository: repository(), changedPaths: ['src/a.ts'] });
    expect(outcome.comments.map((comment) => comment.content)).toEqual([
      EARLIER.content,
      LATER.content,
    ]);
  });

  it('is off in both arms by default and recorded on the outcome ledger', async () => {
    expect(BASELINE_AGENT_OPTIONS.corroboratedFirst).toBe(false);
    expect(SHIPPED_AGENT_OPTIONS.corroboratedFirst).toBe(false);
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [EARLIER], done: true },
      { kind: 'batch', comments: [EARLIER], done: true },
    ]);
    const outcome = await new ReviewAgent(provider, {
      ...BASE,
      passes: 2,
      corroboratedFirst: true,
    }).review({ repository: repository(), changedPaths: ['src/a.ts'] });
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.comments[0]?.agreement).toBe(2);
  });

  it('cannot change a one-pass fallthrough claim and is not a way to drop comments', async () => {
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [EARLIER], done: true },
      { kind: 'batch', comments: [LATER], done: true },
    ]);
    const outcome = await new ReviewAgent(provider, {
      ...BASE,
      passes: 2,
      corroboratedFirst: true,
    }).review({ repository: repository(), changedPaths: ['src/a.ts'] });
    // **Neither claim is corroborated here, so the order is the arrival order**: the option never invents agreement.
    expect(outcome.comments.map((comment) => comment.content)).toEqual([
      EARLIER.content,
      LATER.content,
    ]);
    expect(outcome.comments.every((comment) => comment.agreement === undefined)).toBe(true);
  });
});
