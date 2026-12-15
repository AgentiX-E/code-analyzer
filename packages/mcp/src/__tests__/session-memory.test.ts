// @code-analyzer/mcp — session_memory tool and ask_codebase memory integration tests
//
// **The user story is cross-session**: a question asked in session A is remembered, and a question asked in session B
// recalls that exchange into the prompt while still answering from the code graph. These cases drive the registered
// handlers through real `ToolContextImpl` instances over real SQLite (`:memory:` or a temporary file), so nothing is
// stubbed except the provider that produces prose.

import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { HybridSearchEngine } from '@code-analyzer/intelligence';
import { afterEach, describe, expect, it } from 'vitest';

import { askCodebaseTool } from '../tools/ask.js';
import { createToolRegistry } from '../tools/index.js';
import {
  sessionMemoryHandler,
  sessionMemorySchema,
  sessionMemoryTool,
} from '../tools/session-memory.js';
import { ToolContextImpl } from '../tools/tool-context.js';

import type { LLMProvider } from '@code-analyzer/intelligence';

const tempDirs: string[] = [];
const contexts: ToolContextImpl[] = [];

afterEach(async () => {
  while (contexts.length > 0) {
    const context = contexts.pop();
    if (context !== undefined) await context.closeSessionMemories();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-session-memory-'));
  tempDirs.push(dir);
  return dir;
}

function buildStore(): InMemoryGraphStore {
  const store = new InMemoryGraphStore();
  store.insertNode({
    projectId: 'owner/one',
    label: 'Function',
    name: 'parse_token',
    qualifiedName: 'auth.parse_token',
    filePath: 'app/auth.py',
    startLine: 1,
    endLine: 4,
    language: 'python',
    properties: { body: 'def parse_token(raw):\n    return raw.split(".")[0]\n' },
    complexity: null,
    isExported: true,
  } as never);
  return store;
}

function memoryContext(
  extra: { memoryPath?: string; cortexRoot?: string | null } = {},
): ToolContextImpl {
  const store = buildStore();
  const context = new ToolContextImpl(store, {
    llm: null,
    memoryPath: ':memory:',
    cortexRoot: null,
    ...extra,
  });
  contexts.push(context);
  return context;
}

function payload(result: { content: Array<{ text?: string }> }): Record<string, unknown> {
  const text = result.content[0]?.text;
  if (typeof text !== 'string') throw new Error('no text payload');
  return JSON.parse(text) as Record<string, unknown>;
}

function fakeProvider(answer: string, prompts: string[] = []): LLMProvider {
  return {
    name: 'fake',
    model: 'fake-1',
    complete: (prompt: string) => {
      prompts.push(prompt);
      return Promise.resolve({
        content: answer,
        model: 'fake-1',
        createdAt: '2026-12-15T00:00:00.000Z',
        finishReason: 'stop',
      });
    },
    completeWithTools: () =>
      Promise.resolve({
        content: answer,
        model: 'fake-1',
        createdAt: '2026-12-15T00:00:00.000Z',
        finishReason: 'stop',
      }),
    healthCheck: () => Promise.resolve(true),
  };
}

describe('session_memory schema and registration', () => {
  it('declares every parameter and registers inside the analysis tool set', () => {
    expect(sessionMemorySchema.required).toEqual(['action']);
    expect(Object.keys(sessionMemorySchema.properties).sort()).toEqual([
      'action',
      'kind',
      'limit',
      'projectId',
      'query',
      'sessionId',
      'text',
      'texts',
    ]);
    expect(sessionMemoryTool.name).toBe('session_memory');
    const registry = createToolRegistry();
    expect(registry.size).toBe(55);
    const registered = registry.get('session_memory');
    expect(registered?.profile).toBe('analysis');
    expect(registered?.effect).toBe('write');
  });
});

describe('session_memory handler', () => {
  it('refuses calls without a usable context', async () => {
    expect((await sessionMemoryHandler({ action: 'stats' })).isError).toBe(true);
    expect(
      (await sessionMemoryHandler({ action: 'stats' }, buildStore())).content[0]?.text,
    ).toContain('needs a tool context');
    const engine = new HybridSearchEngine(buildStore());
    engine.initialize();
    const noOpener = { store: buildStore(), getSearchEngine: () => engine };
    const result = await sessionMemoryHandler({ action: 'stats' }, noOpener);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('not available in this tool context');
  });

  it('reports an open failure and a missing action', async () => {
    const context = memoryContext({ memoryPath: ':memory:', cortexRoot: '/definitely-not-cortex' });
    const opened = await sessionMemoryHandler({ action: 'stats' }, context);
    expect(opened.isError).toBe(true);
    expect(opened.content[0]?.text).toContain('session memory could not be opened');
    const noAction = await sessionMemoryHandler({}, memoryContext());
    expect(noAction.isError).toBe(true);
    expect(noAction.content[0]?.text).toContain('action is required');

    const engine = new HybridSearchEngine(buildStore());
    engine.initialize();
    const plainFailure = await sessionMemoryHandler(
      { action: 'stats' },
      {
        store: buildStore(),
        getSearchEngine: () => engine,
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        getSessionMemory: () => Promise.reject('offline'),
      },
    );
    expect(plainFailure.isError).toBe(true);
    expect(plainFailure.content[0]?.text).toContain('offline');
  });

  it('records, recalls, lists, reads history, erases and reports stats', async () => {
    const context = memoryContext();
    const record = await sessionMemoryHandler(
      {
        action: 'record',
        kind: 'pr',
        sessionId: 'owner/repo#42',
        texts: ['PR changed parse_token casing'],
        text: 'reviewer asked for tests',
      },
      context,
    );
    expect(record.isError).toBeUndefined();
    expect(payload(record)).toMatchObject({
      action: 'record',
      kind: 'pr',
      sessionId: 'owner/repo#42',
      appended: 2,
      duplicates: 0,
      ordinals: [0, 1],
      implementation: 'cortex-compatible',
    });

    const chat = await sessionMemoryHandler(
      { action: 'record', sessionId: 'conv', text: 'where is parse_token parsed?' },
      context,
    );
    expect(payload(chat)).toMatchObject({ kind: 'chat', appended: 1 });

    const recalled = payload(
      await sessionMemoryHandler(
        { action: 'recall', query: 'parse_token', kind: 'pr', limit: 100 },
        context,
      ),
    );
    expect(recalled['count']).toBe(1);
    expect(recalled['matches']).toEqual([
      expect.objectContaining({ kind: 'pr', sessionId: 'owner/repo#42' }),
    ]);
    const matches = recalled['matches'] as Array<{ score: number }>;
    expect(matches[0]?.score).toBeGreaterThan(0);

    // Limit clamps to 20, and a non-positive limit clamps to 1.
    expect(
      payload(
        await sessionMemoryHandler({ action: 'recall', query: 'parse_token', limit: 0 }, context),
      )['count'],
    ).toBe(1);
    expect(payload(await sessionMemoryHandler({ action: 'recall' }, context))['query']).toBe('');

    const listed = payload(await sessionMemoryHandler({ action: 'list', kind: 'chat' }, context));
    expect(listed['sessions']).toEqual([{ kind: 'chat', sessionId: 'conv', turns: 1 }]);
    expect(payload(await sessionMemoryHandler({ action: 'list' }, context))['count']).toBe(2);

    const history = payload(
      await sessionMemoryHandler({ action: 'history', sessionId: 'conv', kind: 'chat' }, context),
    );
    expect(history['turns']).toEqual(['where is parse_token parsed?']);

    const forgotten = payload(
      await sessionMemoryHandler(
        { action: 'forget', texts: ['where is parse_token parsed?'] },
        context,
      ),
    );
    expect(forgotten).toMatchObject({ held: 1, erased: 1 });

    expect(payload(await sessionMemoryHandler({ action: 'stats' }, context))).toMatchObject({
      turns: 2,
      sessions: 1,
      implementation: 'cortex-compatible',
    });
  });

  it('validates each action before touching memory', async () => {
    const context = memoryContext();
    expect(
      (await sessionMemoryHandler({ action: 'record', text: 'x' }, context)).content[0]?.text,
    ).toContain('sessionId is required');
    expect(
      (
        await sessionMemoryHandler(
          { action: 'record', sessionId: 's', texts: 'not-array' },
          context,
        )
      ).content[0]?.text,
    ).toContain('texts must be an array of strings');
    expect(
      (await sessionMemoryHandler({ action: 'record', sessionId: 's', texts: [1] }, context))
        .content[0]?.text,
    ).toContain('texts must be an array of strings');
    expect(
      (await sessionMemoryHandler({ action: 'record', sessionId: 's' }, context)).content[0]?.text,
    ).toContain('text or texts is required');
    expect((await sessionMemoryHandler({ action: 'history' }, context)).content[0]?.text).toContain(
      'sessionId is required',
    );
    expect(
      (await sessionMemoryHandler({ action: 'forget', texts: [] }, context)).content[0]?.text,
    ).toContain('texts must be a non-empty array of strings');
    expect((await sessionMemoryHandler({ action: 'forget' }, context)).content[0]?.text).toContain(
      'texts must be a non-empty array of strings',
    );
    expect((await sessionMemoryHandler({ action: 'explode' }, context)).content[0]?.text).toContain(
      'unknown action',
    );
  });

  it('executes through the registry under a profile and refuses a read-only client', async () => {
    const registry = createToolRegistry();
    const context = memoryContext();
    const result = await registry.execute(
      'session_memory',
      { action: 'record', sessionId: 's', text: 'hello' },
      context,
      { profile: 'analysis' },
    );
    expect(result.isError).toBeUndefined();
    const denied = await registry.execute('session_memory', { action: 'stats' }, context, {
      profile: 'analysis',
      readOnly: true,
    });
    expect(denied.isError).toBe(true);
    expect(denied.metadata?.['denied']).toBe('read-only');
  });
});

describe('ToolContextImpl session memory wiring', () => {
  it('caches one memory per path and reopens after close', async () => {
    const context = memoryContext();
    const first = await context.getSessionMemory();
    expect(await context.getSessionMemory()).toBe(first);
    await context.closeSessionMemories();
    const second = await context.getSessionMemory();
    expect(second).not.toBe(first);
  });

  it('resolves the database under the named project root, the first root, or cwd', async () => {
    const named = tempDir();
    const first = tempDir();
    const cwdDir = tempDir();
    const store = buildStore();
    const context = new ToolContextImpl(store, { llm: null, cortexRoot: null });
    contexts.push(context);
    context.setProjectRoot('p1', named);
    const memory = await context.getSessionMemory('p1');
    expect(memory.implementation).toBe('cortex-compatible');
    expect(existsSync(join(named, '.code-analyzer', 'session-memory.sqlite'))).toBe(true);
    // An unnamed call falls back to the first indexed root, which is the same path and therefore the same instance.
    expect(await context.getSessionMemory('unknown-project')).toBe(memory);

    const other = new ToolContextImpl(buildStore(), { llm: null, cortexRoot: null });
    contexts.push(other);
    other.setProjectRoot('p1', first);
    await other.getSessionMemory();
    expect(existsSync(join(first, '.code-analyzer', 'session-memory.sqlite'))).toBe(true);

    const cwd = process.cwd();
    try {
      process.chdir(cwdDir);
      const bare = new ToolContextImpl(buildStore(), { llm: null, cortexRoot: null });
      contexts.push(bare);
      await bare.getSessionMemory();
      expect(existsSync(join(cwdDir, '.code-analyzer', 'session-memory.sqlite'))).toBe(true);
    } finally {
      process.chdir(cwd);
    }
  });

  it('forwards cortexRoot to the corpus opener', async () => {
    const context = memoryContext({ memoryPath: ':memory:', cortexRoot: '/not-a-cortex-checkout' });
    await expect(context.getSessionMemory()).rejects.toThrow(/no packages\/cortex-memory/);
    // The failed open is cleared from the cache and shutdown tolerates it.
    await context.closeSessionMemories();
  });
});

describe('ask_codebase cross-session memory', () => {
  it('recalls a prior session and records the new exchange', async () => {
    const context = memoryContext();
    const first = payload(
      await askCodebaseTool(
        { question: 'where is parse_token parsed?', generate: false, sessionId: 'session-a' },
        context,
      ),
    );
    expect(first['memory']).toEqual({
      sessionId: 'session-a',
      implementation: 'cortex-compatible',
      recalled: [],
      recorded: { appended: 2, duplicates: 0 },
    });

    const second = payload(
      await askCodebaseTool(
        { question: 'parse_token failure in auth', generate: false, sessionId: 'session-b' },
        context,
      ),
    );
    const memory = second['memory'] as {
      sessionId: string;
      recalled: Array<{ sessionId: string; text: string; score: number }>;
      recorded: { appended: number; duplicates: number } | null;
    };
    expect(memory.sessionId).toBe('session-b');
    expect(memory.recalled.length).toBeGreaterThan(0);
    expect(memory.recalled.some((turn) => turn.sessionId === 'session-a')).toBe(true);
    expect(memory.recalled[0]?.text).toContain('parse_token');
    expect(memory.recorded).toEqual({ appended: 2, duplicates: 0 });
  });

  it('honours recall: false and remember: false independently', async () => {
    const context = memoryContext();
    await askCodebaseTool(
      { question: 'where is parse_token parsed?', generate: false, sessionId: 'session-a' },
      context,
    );
    const noRecall = payload(
      await askCodebaseTool(
        { question: 'parse_token', generate: false, sessionId: 'session-b', recall: false },
        context,
      ),
    );
    expect((noRecall['memory'] as { recalled: unknown[] }).recalled).toEqual([]);
    expect((noRecall['memory'] as { recorded: unknown }).recorded).toEqual({
      appended: 2,
      duplicates: 0,
    });

    const noRemember = payload(
      await askCodebaseTool(
        { question: 'parse_token', generate: false, sessionId: 'session-c', remember: false },
        context,
      ),
    );
    expect((noRemember['memory'] as { recalled: unknown[] }).recalled.length).toBeGreaterThan(0);
    expect((noRemember['memory'] as { recorded: unknown }).recorded).toBeNull();
  });

  it('passes recalled history into the prompt and records the cited answer', async () => {
    const prompts: string[] = [];
    const context = memoryContext();
    await askCodebaseTool(
      { question: 'where is parse_token parsed?', generate: false, sessionId: 'session-a' },
      context,
    );
    const store = buildStore();
    const engine = new HybridSearchEngine(store);
    engine.initialize();
    const richContext = new ToolContextImpl(store, {
      llm: fakeProvider('parse_token is in app/auth.py [1]', prompts),
      memoryPath: ':memory:',
      cortexRoot: null,
    });
    contexts.push(richContext);
    // Seed the rich context's database through its own memory so the recall is real.
    const seeded = payload(
      await askCodebaseTool(
        { question: 'where is parse_token parsed?', generate: false, sessionId: 'session-a' },
        richContext,
      ),
    );
    expect(seeded['memory']).toBeDefined();
    const answered = payload(
      await askCodebaseTool(
        { question: 'where is parse_token parsed?', sessionId: 'session-b' },
        richContext,
      ),
    );
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('Prior conversation context');
    expect(prompts[0]).toContain('where is parse_token parsed?');
    expect(prompts[0]).toContain('app/auth.py');
    const memory = answered['memory'] as { recorded: { appended: number } };
    expect(memory.recorded.appended).toBe(2);
    const stored = await (await richContext.getSessionMemory()).history('session-b');
    expect(stored[1]).toContain('parse_token is in app/auth.py [1]');
    expect(stored[1]).toContain('Sources: app/auth.py');
  });

  it('reports why a requested session cannot be served', async () => {
    const bare = await askCodebaseTool(
      { question: 'parse_token', generate: false, sessionId: 's' },
      buildStore(),
    );
    expect(bare.isError).toBe(true);
    expect(bare.content[0]?.text).toContain('no session memory');

    const engine = new HybridSearchEngine(buildStore());
    engine.initialize();
    const semantic = () => Promise.resolve({ engine, backend: 'none', embed: null });
    const missing = await askCodebaseTool(
      { question: 'parse_token', generate: false, sessionId: 's' },
      { store: buildStore(), getSearchEngine: () => engine, getSemanticSearchEngine: semantic },
    );
    expect(missing.isError).toBe(true);
    expect(missing.content[0]?.text).toContain('has no session memory');

    const failingError = await askCodebaseTool(
      { question: 'parse_token', generate: false, sessionId: 's' },
      {
        store: buildStore(),
        getSearchEngine: () => engine,
        getSemanticSearchEngine: semantic,
        getSessionMemory: () => Promise.reject(new Error('disk full')),
      },
    );
    expect(failingError.content[0]?.text).toContain('disk full');

    const failingText = await askCodebaseTool(
      { question: 'parse_token', generate: false, sessionId: 's' },
      {
        store: buildStore(),
        getSearchEngine: () => engine,
        getSemanticSearchEngine: semantic,
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        getSessionMemory: () => Promise.reject('offline'),
      },
    );
    expect(failingText.content[0]?.text).toContain('offline');

    const passedProject: Array<string | undefined> = [];
    const context = memoryContext();
    const realOpen = context.getSessionMemory.bind(context);
    const spy = Object.assign(Object.create(context) as ToolContextImpl, {
      getSessionMemory: (projectId?: string) => {
        passedProject.push(projectId);
        return realOpen(projectId);
      },
    });
    await askCodebaseTool(
      { question: 'parse_token', generate: false, sessionId: 's', projectId: 'owner/one' },
      spy,
    );
    expect(passedProject).toEqual(['owner/one']);
  });

  it('leaves the response unchanged when no sessionId is supplied', async () => {
    const response = payload(
      await askCodebaseTool(
        { question: 'where is parse_token parsed?', generate: false },
        memoryContext(),
      ),
    );
    expect('memory' in response).toBe(false);
    expect(response['question']).toBe('where is parse_token parsed?');
  });
});
