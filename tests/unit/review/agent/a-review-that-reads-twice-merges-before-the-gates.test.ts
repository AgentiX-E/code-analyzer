/**
 * **As a researcher, a review that reads twice keeps one claim and counts the agreement** (R-343, §403).
 *
 * The two-pass merge was priced at $0 from two committed draws (§402): a file either pass commented on appears once,
 * the union is gated once, and a claim both passes reached is stronger evidence than a claim one pass reached. These
 * tests drive the real agent loop with a scripted model and assert what reached the output, what the gates removed,
 * what the ledger recorded and that the one-pass default is unchanged.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BASELINE_AGENT_OPTIONS,
  MAX_REVIEW_PASSES,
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

const SAME = {
  path: 'src/a.ts',
  content:
    'Zero now takes the first branch, so a caller that reads zero as "missing" gets it back.',
  existing_code: '  if (value >= 0) return value;',
  category: 'bug',
  severity: 'medium',
};

const OTHER = {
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

/** A model scripted turn by turn; every prompt and tool list is recorded. */
class ScriptedProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  readonly offered: string[][] = [];
  private at = 0;

  constructor(private readonly turns: ReadonlyArray<Turn>) {}

  async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    return this.result('{"remove": []}');
  }

  async completeWithTools(prompt: string, tools: ToolDefinition[]): Promise<CompletionResult> {
    this.prompts.push(prompt);
    this.offered.push(tools.map((tool) => tool.name));
    const turn = this.turns[Math.min(this.at, this.turns.length - 1)];
    this.at += 1;
    if (turn === undefined || turn.kind === 'done') {
      return this.result('Done.', [
        {
          name: 'task_done',
          arguments: JSON.stringify({ reviewed: ['src/a.ts'], skipped: [] }),
        },
      ]);
    }
    if (turn.kind === 'silent') return this.result('Nothing new to report.');
    const calls: Array<{ name: string; arguments: string }> = [
      { name: 'file_comment', arguments: JSON.stringify({ comments: turn.comments }) },
    ];
    if (turn.done === true) {
      calls.push({
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: ['src/a.ts'], skipped: [] }),
      });
    }
    return this.result('Filing.', calls);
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

function repository(): DirectoryRepository {
  const root = mkdtempSync(join(tmpdir(), 'two-pass-'));
  const absolute = join(root, 'src/a.ts');
  mkdirSync(join(absolute, '..'), { recursive: true });
  writeFileSync(absolute, FILE_A);
  return new DirectoryRepository({ root, changed: new Map([['src/a.ts', DIFF_A]]) });
}

const BASE = { ...BASELINE_AGENT_OPTIONS, filter: false, fold: 'off' as const };

describe('a review that reads twice merges the two passes before its gates', () => {
  it('keeps both passes’ distinct claims in pass order and records what each pass filed', async () => {
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [SAME], done: true },
      { kind: 'batch', comments: [OTHER], done: true },
    ]);
    const outcome = await new ReviewAgent(provider, { ...BASE, passes: 2 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(provider.prompts).toHaveLength(2);
    expect(outcome.comments.map((comment) => comment.content)).toEqual([
      SAME.content,
      OTHER.content,
    ]);
    expect(outcome.ledger.passes).toBe(2);
    expect(outcome.ledger.passDrafts).toEqual([1, 1]);
    expect(outcome.ledger.draftsFiled).toBe(2);
    expect(outcome.ledger.groups).toBe(2);
    // **Each pass is its own budget, and the review's ledger is the sum**, so a two-pass bill is not one pass's.
    expect(outcome.ledger.rounds).toBe(2);
    // **Trace lines name the pass** only when there is more than one, so a one-pass trace is unchanged.
    expect(outcome.trace[0]).toMatch(/^p1 g1 r1/u);
    expect(outcome.trace[1]).toMatch(/^p2 g1 r1/u);
  });

  it('keeps a claim both passes made once, with agreement two, and counts the duplicate', async () => {
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [SAME], done: true },
      { kind: 'batch', comments: [SAME], done: true },
    ]);
    const outcome = await new ReviewAgent(provider, { ...BASE, passes: 2 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.comments[0]?.agreement).toBe(2);
    expect(outcome.ledger.draftsFiled).toBe(2);
    expect(outcome.drops.filter((drop) => drop.reason === 'duplicate')).toHaveLength(1);
  });

  it('applies the per-file ceiling to the merged union, spending the first pass before the second', async () => {
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [SAME], done: true },
      { kind: 'batch', comments: [OTHER], done: true },
    ]);
    const outcome = await new ReviewAgent(provider, {
      ...BASE,
      passes: 2,
      maxFindingsPerFile: 1,
    }).review({ repository: repository(), changedPaths: ['src/a.ts'] });
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.comments[0]?.content).toBe(SAME.content);
    expect(outcome.drops.filter((drop) => drop.reason === 'over-budget')).toHaveLength(1);
  });

  it('asks the discovery question once per pass when both are on, and counts both calls', async () => {
    const provider = new ScriptedProvider([
      { kind: 'batch', comments: [SAME], done: true },
      { kind: 'batch', comments: [OTHER] },
      { kind: 'batch', comments: [SAME], done: true },
      { kind: 'batch', comments: [] },
    ]);
    const outcome = await new ReviewAgent(provider, {
      ...BASE,
      passes: 2,
      discovery: 1,
    }).review({ repository: repository(), changedPaths: ['src/a.ts'] });
    expect(outcome.ledger.discoveryCalls).toBe(2);
    expect(outcome.ledger.passDrafts).toEqual([2, 1]);
    expect(outcome.trace.some((line) => line.startsWith('p1 discovery: '))).toBe(true);
    expect(outcome.trace.some((line) => line.startsWith('p2 discovery: '))).toBe(true);
    // **The whole loop ran twice**: two reading rounds and two discovery calls, minus the deduplicated claim.
    expect(provider.prompts).toHaveLength(4);
  });

  it('runs one pass, one budget and an unprefixed trace when passes is left at its default', async () => {
    const provider = new ScriptedProvider([{ kind: 'batch', comments: [SAME], done: true }]);
    const outcome = await new ReviewAgent(provider, { ...BASE }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(provider.prompts).toHaveLength(1);
    expect(outcome.ledger.passes).toBe(1);
    expect(outcome.ledger.passDrafts).toEqual([1]);
    expect(outcome.trace[0]).toMatch(/^g1 r1/u);
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.comments[0]?.agreement).toBeUndefined();
  });

  it('keeps the one-pass default in both arms and refuses a pass count outside 1..4', () => {
    expect(BASELINE_AGENT_OPTIONS.passes).toBe(1);
    expect(SHIPPED_AGENT_OPTIONS.passes).toBe(1);
    expect(MAX_REVIEW_PASSES).toBe(4);
    for (const bad of [0, 5, 1.5, -1, Number.NaN]) {
      expect(() => new ReviewAgent(new ScriptedProvider([]), { passes: bad })).toThrow(
        /agent passes must be a whole number from 1 to 4/u,
      );
    }
  });
});
