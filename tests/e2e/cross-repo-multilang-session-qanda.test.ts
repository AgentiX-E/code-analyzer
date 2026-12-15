// @code-analyzer — cross-repository, multi-language question answering with cross-session memory, end to end.
//
// **A user's story, not a package's:** "I work across a Python service and a TypeScript/Java console. In a new
// session I want to ask where tokens are parsed across both repositories, with what I recorded from past pull
// requests, code notes and earlier chats available beside the code graph — and I want today's exchange to survive
// a restart." Both checkouts are real directories indexed by the shipped cross-repo indexer and pipeline; the
// tools run through the MCP registry; memory is a real SQLite file reopened by a second tool context.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { CrossRepoIndexer, RepoGroupManager } from '@code-analyzer/intelligence';
import { ToolContextImpl, createToolRegistry } from '@code-analyzer/mcp';
import { afterAll, describe, expect, it } from 'vitest';

import { fixedScratch } from './scratch-root.js';

const SCRATCH = fixedScratch('code-analyzer-cross-repo-session-qanda');
const BILLING = join(SCRATCH, 'billing-service');
const CONSOLE = join(SCRATCH, 'web-console');
const MEMORY = join(SCRATCH, 'memory.sqlite');
const GROUP = 'polyglot-workspace';

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function writeFile(root: string, path: string, content: string): void {
  const full = join(root, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function writeCheckouts(): void {
  writeFile(BILLING, 'pyproject.toml', '[project]\nname = "billing-service"\n');
  writeFile(
    BILLING,
    'src/billing/token.py',
    [
      'def parse_token(raw):',
      '    """Split a bearer token at its dot separator."""',
      '    return raw.split(".")[0]',
      '',
      'def verify_token(raw):',
      '    """Parse and check a billing token."""',
      '    return parse_token(raw) != ""',
      '',
    ].join('\n'),
  );
  writeFile(CONSOLE, 'package.json', JSON.stringify({ name: 'web-console', private: true }));
  writeFile(
    CONSOLE,
    'src/token.ts',
    [
      'export function parseToken(raw: string): string {',
      '  return raw.split(".")[0] ?? "";',
      '}',
      '',
      'export function verifyToken(raw: string): boolean {',
      '  return parseToken(raw).length > 0;',
      '}',
      '',
    ].join('\n'),
  );
  writeFile(
    CONSOLE,
    'src/legacy/TokenPolicy.java',
    [
      'public final class TokenPolicy {',
      '  public static boolean verifyToken(String raw) {',
      '    return raw != null && !raw.isEmpty();',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  writeFile(CONSOLE, 'config/token.yaml', 'token:\n  separator: dot\n');
}

async function openWorkspace(): Promise<InMemoryGraphStore> {
  const store = new InMemoryGraphStore();
  const groups = new RepoGroupManager();
  groups.createGroup(GROUP, 'acme', 'billing service and web console');
  groups.addRepo(GROUP, 'acme', 'billing-service', '', BILLING);
  groups.addRepo(GROUP, 'acme', 'web-console', '', CONSOLE);
  await new CrossRepoIndexer(store, groups).indexGroup(GROUP, { pipeline: true });
  return store;
}

function payload(result: {
  content: Array<{ text?: string }>;
  isError?: boolean;
}): Record<string, unknown> {
  if (result.isError === true) throw new Error(`tool failed: ${String(result.content[0]?.text)}`);
  return JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>;
}

describe('cross-repo, multi-language question answering with cross-session memory', () => {
  it('answers across two repositories and remembers PR, code and chat sources across a restart', async () => {
    writeCheckouts();
    const store = await openWorkspace();
    const registry = createToolRegistry();
    const first = new ToolContextImpl(store, {
      llm: null,
      memoryPath: MEMORY,
      cortexRoot: null,
    });
    first.setProjectRoot('acme/billing-service', BILLING);
    first.setProjectRoot('acme/web-console', CONSOLE);

    const record = async (args: Record<string, unknown>): Promise<number> => {
      const result = payload(
        await registry.execute('session_memory', args, first, { profile: 'analysis' }),
      );
      return result['appended'] as number;
    };

    expect(
      await record({
        action: 'record',
        kind: 'pr',
        sessionId: 'acme/billing-service#12',
        text: 'PR #12 moved billing token parsing into src/billing/token.py parse_token.',
      }),
    ).toBe(1);
    expect(
      await record({
        action: 'record',
        kind: 'pr',
        sessionId: 'acme/web-console#7',
        text: 'PR #7 moved web-console parseToken into src/token.ts.',
      }),
    ).toBe(1);
    expect(
      await record({
        action: 'record',
        kind: 'code',
        sessionId: 'cross-repo-notes',
        text: 'Both the Python billing service and the TypeScript console verify bearer tokens.',
      }),
    ).toBe(1);
    expect(
      await record({
        action: 'record',
        kind: 'chat',
        sessionId: 'earlier-chat',
        text: 'Earlier chat: parse_token is in billing-service token.py and parseToken is in web-console token.ts.',
      }),
    ).toBe(1);

    const answer = payload(
      await registry.execute(
        'ask_codebase',
        {
          question:
            'where is parse_token parseToken defined across the billing and console repositories?',
          generate: false,
          scope: 'workspace',
          sessionId: 'multi-today',
        },
        first,
        { profile: 'analysis' },
      ),
    );
    const ranked = answer['rankedFiles'] as string[];
    expect(ranked.some((file) => file.endsWith('src/billing/token.py'))).toBe(true);
    expect(ranked.some((file) => file.endsWith('src/token.ts'))).toBe(true);
    const memory = answer['memory'] as {
      sessionId: string;
      recalled: Array<{ kind: string; sessionId: string; text: string }>;
      recorded: { appended: number } | null;
    };
    expect(memory.sessionId).toBe('multi-today');
    expect(
      memory.recalled.some(
        (turn) => turn.kind === 'pr' && turn.sessionId === 'acme/billing-service#12',
      ),
    ).toBe(true);
    expect(
      memory.recalled.some((turn) => turn.kind === 'pr' && turn.sessionId === 'acme/web-console#7'),
    ).toBe(true);
    expect(
      memory.recalled.some((turn) => turn.kind === 'code' && turn.sessionId === 'cross-repo-notes'),
    ).toBe(true);
    expect(memory.recorded?.appended).toBe(2);

    // A later session resolves the earlier exchange in a different language and repository pair.
    const followUp = payload(
      await registry.execute(
        'ask_codebase',
        {
          question: 'which Java class verifies tokens in the console?',
          generate: false,
          scope: 'workspace',
          sessionId: 'multi-tomorrow',
        },
        first,
        { profile: 'analysis' },
      ),
    );
    const followUpMemory = followUp['memory'] as { recalled: Array<{ sessionId: string }> };
    expect(followUpMemory.recalled.some((turn) => turn.sessionId === 'multi-today')).toBe(true);
    expect(
      (followUp['rankedFiles'] as string[]).some((file) => file.endsWith('TokenPolicy.java')),
    ).toBe(true);

    await first.closeSessionMemories();
    store.close();

    // A fresh store, context and opened database still hold today's exchange.
    const restartedStore = await openWorkspace();
    const second = new ToolContextImpl(restartedStore, {
      llm: null,
      memoryPath: MEMORY,
      cortexRoot: null,
    });
    second.setProjectRoot('acme/billing-service', BILLING);
    const history = payload(
      await registry.execute(
        'session_memory',
        { action: 'history', kind: 'chat', sessionId: 'multi-today' },
        second,
        { profile: 'analysis' },
      ),
    );
    expect(history['turns']).toHaveLength(2);
    const listed = payload(
      await registry.execute('session_memory', { action: 'list' }, second, { profile: 'analysis' }),
    );
    expect(
      (listed['sessions'] as Array<{ sessionId: string }>).some(
        (row) => row.sessionId === 'multi-today',
      ),
    ).toBe(true);
    await second.closeSessionMemories();
    restartedStore.close();
  }, 120_000);
});
