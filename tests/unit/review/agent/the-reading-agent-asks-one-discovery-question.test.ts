/**
 * **As a researcher, the reading agent asks one discovery question per pull request after its rounds.** (R-340, §397)
 *
 * The reading agent's emitted precision is ~0.38 and its misses sit on claims no comment states (§395). The device is
 * one further call per pull request, offered only `file_comment` and `task_done`, shown the diffs and the comments it
 * already filed and asked for at most `discovery` new claims. These tests drive the real agent loop with a scripted
 * model and assert what was filed, what the cap did, and that the off switch (`discovery: 0`, the class default)
 * leaves the review byte-identical and makes no further call.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DISCOVERY_DIFF_MAX_CHARS,
  DISCOVERY_FILED_MAX_CHARS,
  discoveryDiffs,
  discoveryPrompt,
  filedLine,
} from '../../../../packages/intelligence/src/review/agent/discovery.js';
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

const FILE_A = [
  'export function first(value: number): number {',
  '  if (value > 0) return value;',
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

const INITIAL = {
  path: 'src/a.ts',
  content:
    'The `value >= 0` branch returns on zero, so callers that treat zero as "no value" now take it.',
  existing_code: '  if (value >= 0) return value;',
  category: 'bug',
  severity: 'medium',
};

const DISCOVERY = [
  {
    path: 'src/a.ts',
    content: 'Zero is a valid index upstream, so returning it here masks a missing row.',
    existing_code: '  if (value >= 0) return value;',
    category: 'security',
    severity: 'high',
  },
  {
    path: 'src/a.ts',
    content: 'The comment on line 2 still promises a strict positive check.',
    existing_code: '  return 0;',
    category: 'documentation',
    severity: 'low',
  },
  {
    path: 'src/a.ts',
    content: 'A third claim above the registered cap.',
    existing_code: 'export function first(value: number): number {',
    category: 'bug',
    severity: 'low',
  },
];

type Turn =
  | { kind: 'files'; comments: ReadonlyArray<unknown>; said?: string }
  | { kind: 'done' }
  | { kind: 'tools'; names: ReadonlyArray<{ name: string; arguments: string }>; said?: string }
  | { kind: 'silent' };

/** A model scripted turn by turn; `prompts` records every prompt it was shown. */
class ScriptedProvider implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  readonly offered: string[][] = [];
  private at = 0;

  constructor(private readonly turns: ReadonlyArray<Turn>) {}

  async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    return this.result('nothing to filter');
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
    if (turn.kind === 'files') {
      return this.result(turn.said ?? 'Filing.', [
        { name: 'file_comment', arguments: JSON.stringify({ comments: turn.comments }) },
      ]);
    }
    return this.result(
      turn.said ?? 'Calling.',
      turn.names.map((call, index) => ({ id: `call-${String(index)}`, ...call })),
    );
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
  const root = mkdtempSync(join(tmpdir(), 'discovery-'));
  const absolute = join(root, 'src/a.ts');
  mkdirSync(join(absolute, '..'), { recursive: true });
  writeFileSync(absolute, FILE_A);
  return new DirectoryRepository({ root, changed: new Map([['src/a.ts', DIFF_A]]) });
}

const BASE = { ...BASELINE_AGENT_OPTIONS, filter: false, fold: 'off' as const };

describe('the discovery question is one call per pull request and the cap is the registered one', () => {
  it('files the new claims after the rounds, capped at the option, and counts what the cap refused', async () => {
    const provider = new ScriptedProvider([
      { kind: 'files', comments: [INITIAL] },
      { kind: 'done' },
      { kind: 'files', comments: DISCOVERY },
      { kind: 'done' },
    ]);
    const outcome = await new ReviewAgent(provider, { ...BASE, discovery: 2 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    // Three turns of the reading loop are not spent: the second call is the filing round (`maxRounds` 4 leaves it as
    // turn two only when the first declares done); this test stops the group on the second turn and then asks once.
    expect(provider.prompts.length).toBe(3);
    const question = provider.prompts[2] as string;
    expect(question).toContain('Comments already filed on this pull request');
    expect(question).toContain('The `value >= 0` branch returns on zero');
    expect(question).toContain('<file path="src/a.ts">');
    expect(question).toContain('File at most 2 new finding(s) for the whole pull request');
    // **The discovery call is offered the filing tools and nothing else**: no read, no search.
    expect(provider.offered[2]).toEqual(['file_comment', 'task_done']);
    expect(outcome.comments).toHaveLength(3);
    expect(outcome.comments.map((comment) => comment.content)).toEqual([
      INITIAL.content,
      DISCOVERY[0]!.content,
      DISCOVERY[1]!.content,
    ]);
    expect(outcome.ledger.discoveryCalls).toBe(1);
    expect(outcome.ledger.discoveryFiled).toBe(2);
    expect(outcome.ledger.discoveryCapped).toBe(1);
    expect(outcome.trace.some((line) => line.startsWith('discovery: file_comment'))).toBe(true);
  });

  it('leaves the review byte-identical and asks no question when the switch is off, which is the class default', async () => {
    const provider = new ScriptedProvider([
      { kind: 'files', comments: [INITIAL] },
      { kind: 'done' },
      { kind: 'files', comments: DISCOVERY },
    ]);
    const outcome = await new ReviewAgent(provider, { ...BASE, discovery: 0 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(provider.prompts).toHaveLength(2);
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.ledger.discoveryCalls).toBe(0);
    expect(outcome.ledger.discoveryFiled).toBe(0);
    expect(outcome.ledger.discoveryCapped).toBe(0);
    expect(BASELINE_AGENT_OPTIONS.discovery).toBe(0);
    expect(SHIPPED_AGENT_OPTIONS.discovery).toBe(0);
  });

  it('refuses a discovery cap that is not a whole number from 0 to 8', () => {
    for (const bad of [9, -1, 1.5, Number.NaN]) {
      expect(() => new ReviewAgent(new ScriptedProvider([]), { discovery: bad })).toThrow(
        /agent discovery cap must be a whole number from 0 to 8/u,
      );
    }
  });

  it('refuses a tool the question was not offered and records a silent answer without filing', async () => {
    const provider = new ScriptedProvider([
      { kind: 'done' },
      {
        kind: 'tools',
        names: [{ name: 'read_file', arguments: JSON.stringify({ path: 'src/a.ts' }) }],
      },
    ]);
    const outcome = await new ReviewAgent(provider, { ...BASE, discovery: 1 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    // The group ends on its first `task_done`, so the second call is the discovery question.
    expect(outcome.comments).toHaveLength(0);
    expect(outcome.trace.some((line) => line.includes('discovery refused read_file'))).toBe(true);
    expect(outcome.ledger.discoveryCalls).toBe(1);
    expect(outcome.ledger.discoveryFiled).toBe(0);
  });

  it('answers a question that calls nothing with a silent trace line', async () => {
    const provider = new ScriptedProvider([{ kind: 'done' }, { kind: 'silent' }]);
    const outcome = await new ReviewAgent(provider, { ...BASE, discovery: 2 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(outcome.trace.some((line) => line.startsWith('discovery: (no tool call)'))).toBe(true);
    expect(outcome.ledger.discoveryFiled).toBe(0);
  });

  it('parses a malformed file_comment argument as an empty call rather than throwing', async () => {
    const provider = new ScriptedProvider([
      { kind: 'done' },
      { kind: 'done' },
      {
        kind: 'tools',
        names: [{ name: 'file_comment', arguments: '{not json' }],
      },
    ]);
    const outcome = await new ReviewAgent(provider, { ...BASE, discovery: 1 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(outcome.ledger.discoveryFiled).toBe(0);
    expect(outcome.ledger.discoveryCalls).toBe(1);
  });

  it('still asks once when the reading rounds filed nothing, and says so in the prompt', async () => {
    const provider = new ScriptedProvider([
      { kind: 'done' },
      { kind: 'files', comments: [DISCOVERY[0]!] },
    ]);
    const outcome = await new ReviewAgent(provider, { ...BASE, discovery: 1 }).review({
      repository: repository(),
      changedPaths: ['src/a.ts'],
    });
    expect(provider.prompts[1]).toContain('the reading rounds filed nothing for this pull request');
    expect(outcome.comments).toHaveLength(1);
    expect(outcome.ledger.discoveryFiled).toBe(1);
  });

  it('files nothing and asks no question when the pull request changes no file', async () => {
    const provider = new ScriptedProvider([{ kind: 'files', comments: [INITIAL] }]);
    const outcome = await new ReviewAgent(provider, { ...BASE, discovery: 2 }).review({
      repository: new DirectoryRepository({
        root: mkdtempSync(join(tmpdir(), 'empty-')),
        changed: new Map(),
      }),
      changedPaths: [],
    });
    expect(provider.prompts).toHaveLength(0);
    expect(outcome.comments).toHaveLength(0);
    expect(outcome.ledger.discoveryCalls).toBe(0);
  });
});

describe('the discovery prompt is a pure function over the diffs and the filed comments', () => {
  it('lists a filed comment with its path and a bounded body', () => {
    const long = 'x'.repeat(DISCOVERY_FILED_MAX_CHARS + 50);
    const line = filedLine({ path: 'src/a.ts', content: long }, 0);
    expect(line.startsWith('1. src/a.ts: ')).toBe(true);
    expect(line.length).toBe('1. src/a.ts: '.length + DISCOVERY_FILED_MAX_CHARS);
  });

  it('clips the diffs to the ceiling and notes an empty one', () => {
    const huge = discoveryDiffs([
      { path: 'a.ts', diff: 'y'.repeat(DISCOVERY_DIFF_MAX_CHARS + 100) },
    ]);
    expect(huge).toContain('<file path="a.ts">');
    expect(huge.length).toBeLessThan(DISCOVERY_DIFF_MAX_CHARS + 100);
    expect(discoveryDiffs([])).toBe('(no diff text was available)');
    const two = discoveryDiffs(
      [
        { path: 'a.ts', diff: 'a'.repeat(30) },
        { path: 'b.ts', diff: 'b'.repeat(30) },
      ],
      40,
    );
    expect(two).toContain('<file path="a.ts">');
    expect(two).toContain('<file path="b.ts">');
    const full = discoveryDiffs(
      [
        { path: 'a.ts', diff: 'a'.repeat(40) },
        { path: 'b.ts', diff: 'b'.repeat(30) },
      ],
      40,
    );
    expect(full).toContain('<file path="a.ts">');
    expect(full).not.toContain('<file path="b.ts">');
  });

  it('states the cap once by number and lists nothing as none', () => {
    const prompt = discoveryPrompt([{ path: 'src/a.ts', diff: DIFF_A }], [], 2);
    expect(prompt).toContain('(none: the reading rounds filed nothing');
    expect(prompt).toContain('File at most 2 new finding(s)');
  });
});
