// @code-analyzer — the cross-session Q&A story, end to end through the MCP tool surface.
//
// **A user's story, not a package's:** "I am continuing work on a repository in a new session. I want to ask where a
// symbol is parsed and have the answer use the code graph plus what I recorded from a past pull request, the current
// pull request, and an earlier conversation - and I want today's exchange to be there tomorrow, after a restart."
//
// Nothing is simulated except the absence of a model: the checkout is a real directory, the pipeline is the shipped
// one, the tools are executed through the registry the MCP server builds, and the memory is a real SQLite file that a
// second `ToolContextImpl` opens after the first is closed.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PipelineOrchestrator, createAllPhases } from '@code-analyzer/analyzer';
import { getDefaultConfig } from '@code-analyzer/core';
import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';
import { afterAll, describe, expect, it } from 'vitest';

import { fixedScratch } from './scratch-root.js';

import type { GraphEdge, GraphNode, PipelineContext } from '@code-analyzer/shared';

const SCRATCH = fixedScratch('code-analyzer-cross-session-qanda');
const REPO = join(SCRATCH, 'repo');
const MEMORY = join(SCRATCH, 'memory.sqlite');

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function writeFixture(): void {
  mkdirSync(join(REPO, 'src'), { recursive: true });
  writeFileSync(
    join(REPO, 'src', 'auth.py'),
    [
      'def parse_token(raw):',
      '    """Split an authorization token at the dot separator."""',
      '    return raw.split(".")[0]',
      '',
      'def verify_token(raw):',
      '    """Parse and check a token."""',
      '    return parse_token(raw) != ""',
      '',
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    join(REPO, 'src', 'session.py'),
    ['def load_session(token):', '    return {"token": token}', ''].join('\n'),
    'utf8',
  );
  writeFileSync(join(REPO, 'README.md'), '# auth service\n', 'utf8');
}

async function analyse(root: string): Promise<InMemoryGraphStore> {
  const ctx = {
    projectId: 'auth-service',
    rootPath: root,
    config: getDefaultConfig(),
    signal: new AbortController().signal,
    metadata: {},
  } as unknown as PipelineContext;
  const pipeline = await new PipelineOrchestrator(createAllPhases()).execute(ctx);
  const store = new InMemoryGraphStore();
  const ids = new Map<number, number>();
  for (const node of pipeline.graph.nodes.values() as Iterable<GraphNode>) {
    ids.set(node.id, store.insertNode(node));
  }
  for (const edge of pipeline.graph.edges.values() as Iterable<GraphEdge>) {
    const source = ids.get(edge.sourceId);
    const target = ids.get(edge.targetId);
    if (source === undefined || target === undefined) continue;
    store.insertEdge({
      projectId: edge.projectId,
      sourceId: source,
      targetId: target,
      type: edge.type,
      properties: edge.properties,
      weight: edge.weight,
    });
  }
  return store;
}

function payload(result: {
  content: Array<{ text?: string }>;
  isError?: boolean;
}): Record<string, unknown> {
  if (result.isError === true) throw new Error(`tool failed: ${String(result.content[0]?.text)}`);
  return JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>;
}

describe('a returning user asks a question with code, PR and chat memory', () => {
  it('recalls past PRs, the current PR and earlier chats, answers from code, and survives a restart', async () => {
    writeFixture();
    const store = await analyse(REPO);
    const registry = createToolRegistry();
    const first = new ToolContextImpl(store, {
      llm: null,
      memoryPath: MEMORY,
      cortexRoot: null,
    });
    first.setProjectRoot('auth-service', REPO);

    // Record the three non-code sources the story names: a past PR, the current PR, and an old chat session.
    expect(
      payload(
        await registry.execute(
          'session_memory',
          {
            action: 'record',
            kind: 'pr',
            sessionId: 'owner/auth-service#41',
            text: 'PR #41 moved token parsing into src/auth.py parse_token.',
          },
          first,
          { profile: 'analysis' },
        ),
      )['appended'],
    ).toBe(1);
    expect(
      payload(
        await registry.execute(
          'session_memory',
          {
            action: 'record',
            kind: 'pr',
            sessionId: 'owner/auth-service#42',
            text: 'Current PR #42 changes parse_token to split on colon.',
          },
          first,
          { profile: 'analysis' },
        ),
      )['appended'],
    ).toBe(1);
    expect(
      payload(
        await registry.execute(
          'session_memory',
          {
            action: 'record',
            kind: 'chat',
            sessionId: 'earlier-chat',
            texts: [
              'User: which file parses the token?',
              'Assistant: src/auth.py defines parse_token.',
            ],
          },
          first,
          { profile: 'analysis' },
        ),
      )['appended'],
    ).toBe(2);

    // Ask with a session id: the answer comes from the code graph and the request carries recalled memory.
    const answer = payload(
      await registry.execute(
        'ask_codebase',
        {
          question: 'where is parse_token defined?',
          generate: false,
          sessionId: 'today',
          projectId: 'auth-service',
          scope: 'workspace',
        },
        first,
        { profile: 'analysis' },
      ),
    );
    expect((answer['rankedFiles'] as string[]).some((file) => file.endsWith('src/auth.py'))).toBe(
      true,
    );
    const memory = answer['memory'] as {
      sessionId: string;
      implementation: string;
      recalled: Array<{ kind: string; sessionId: string; text: string }>;
      recorded: { appended: number } | null;
    };
    expect(memory.sessionId).toBe('today');
    expect(memory.implementation).toBe('cortex-compatible');
    expect(
      memory.recalled.some(
        (turn) => turn.kind === 'pr' && turn.sessionId === 'owner/auth-service#41',
      ),
    ).toBe(true);
    expect(
      memory.recalled.some(
        (turn) => turn.kind === 'pr' && turn.sessionId === 'owner/auth-service#42',
      ),
    ).toBe(true);
    expect(
      memory.recalled.some((turn) => turn.kind === 'chat' && turn.sessionId === 'earlier-chat'),
    ).toBe(true);
    expect(memory.recorded?.appended).toBe(2);

    // A second session recalls the first exchange.
    const tomorrow = payload(
      await registry.execute(
        'ask_codebase',
        {
          question: 'where is parse_token defined?',
          generate: false,
          sessionId: 'tomorrow',
          projectId: 'auth-service',
        },
        first,
        { profile: 'analysis' },
      ),
    );
    const tomorrowMemory = tomorrow['memory'] as { recalled: Array<{ sessionId: string }> };
    expect(tomorrowMemory.recalled.some((turn) => turn.sessionId === 'today')).toBe(true);

    await first.closeSessionMemories();
    store.close();

    // A new process (new store, new context) opens the same database and still reads today's turn.
    const restartedStore = await analyse(REPO);
    const second = new ToolContextImpl(restartedStore, {
      llm: null,
      memoryPath: MEMORY,
      cortexRoot: null,
    });
    const history = payload(
      await registry.execute(
        'session_memory',
        { action: 'history', kind: 'chat', sessionId: 'today' },
        second,
        { profile: 'analysis' },
      ),
    );
    expect(history['count']).toBe(2);
    expect((history['turns'] as string[])[0]).toContain('User: where is parse_token defined?');
    expect((history['turns'] as string[])[1]).toContain('Assistant:');

    const listed = payload(
      await registry.execute('session_memory', { action: 'list' }, second, { profile: 'analysis' }),
    );
    expect(listed['count']).toBe(5);

    // Erasing a sentence removes it wherever it appears, and stats follow.
    const erased = payload(
      await registry.execute(
        'session_memory',
        {
          action: 'forget',
          texts: ['Current PR #42 changes parse_token to split on colon.'],
        },
        second,
        { profile: 'analysis' },
      ),
    );
    expect(erased).toMatchObject({ held: 1, erased: 1 });
    const stats = payload(
      await registry.execute('session_memory', { action: 'stats' }, second, {
        profile: 'analysis',
      }),
    );
    expect(stats['implementation']).toBe('cortex-compatible');
    expect(stats['turns']).toBe(7);

    await second.closeSessionMemories();
    restartedStore.close();
  }, 120_000);
});
