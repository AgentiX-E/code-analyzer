// @code-analyzer/infra — local linking and SessionMemory unit tests
//
// **Linking is proved against a real TypeScript checkout**, not a stub: a temporary directory holds
// `packages/cortex-memory/src/corpus.ts` importing a sibling through a `.js` specifier (the form Cortex's sources
// use), and `openSessionCorpus` must load it through the registered hooks, strip the types, and construct its
// `Corpus` class with the caller's store. The variable counts as linked only when the hook resolves the package
// specifier and the relative `.js` import inside the loaded file.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  CORTEX_LINK_PACKAGES,
  isCortexCheckout,
  openSessionCorpus,
  registerCortexLink,
} from '../memory/cortex-link.js';
import { SessionMemory, parseSessionKey, sessionKey, tokenize } from '../memory/session-memory.js';
import { SqliteMemoryStorage } from '../memory/sqlite-memory-storage.js';

const ROOT = mkdtempSync(join(tmpdir(), 'cortex-link-fixture-'));
writeFileSync(join(ROOT, 'package.json'), JSON.stringify({ name: 'fixture' }));
mkdirSync(join(ROOT, 'packages', 'cortex-core', 'src', 'ontology'), { recursive: true });
writeFileSync(join(ROOT, 'packages', 'cortex-core', 'src', 'index.ts'), 'export const CORE = 1;\n');
writeFileSync(
  join(ROOT, 'packages', 'cortex-core', 'src', 'ontology', 'index.ts'),
  'export type Marker = string;\nexport const ONTOLOGY: Marker = "ok";\n',
);
writeFileSync(
  join(ROOT, 'packages', 'cortex-core', 'src', 'ontology', 'terms.ts'),
  'export const TERM = 1;\n',
);
mkdirSync(join(ROOT, 'packages', 'cortex-memory', 'src'), { recursive: true });
writeFileSync(
  join(ROOT, 'packages', 'cortex-memory', 'src', 'helper.ts'),
  'export function decorate(input: string): string {\n  return `linked:${input}`;\n}\n',
);
writeFileSync(
  join(ROOT, 'packages', 'cortex-memory', 'src', 'corpus.ts'),
  [
    "import { decorate } from './helper.js';",
    'export class Corpus {',
    '  readonly marker: string = decorate("corpus");',
    '  readonly options: { store: unknown; table?: string; now?: number | (() => number) };',
    '  constructor(options: { store: unknown; table?: string; now?: number | (() => number) }) {',
    '    this.options = options;',
    '  }',
    '}',
    '',
  ].join('\n'),
);
writeFileSync(
  join(ROOT, 'packages', 'cortex-memory', 'src', 'index.ts'),
  'export const MEMORY = 1;\n',
);
mkdirSync(join(ROOT, 'packages', 'cortex-storage', 'src'), { recursive: true });
writeFileSync(
  join(ROOT, 'packages', 'cortex-storage', 'src', 'index.ts'),
  'export const STORAGE = 1;\n',
);

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe('cortex local linking', () => {
  it('recognises a checkout by its corpus source and rejects a directory without one', () => {
    expect(isCortexCheckout(ROOT)).toBe(true);
    expect(isCortexCheckout(tmpdir())).toBe(false);
    expect(CORTEX_LINK_PACKAGES['@agentix-e/cortex-memory/corpus']).toBe(
      'packages/cortex-memory/src/corpus.ts',
    );
    expect(() => registerCortexLink(tmpdir())).toThrow(
      /no packages\/cortex-memory\/src\/corpus.ts/,
    );
  });

  it('registers once per root and loads the linked TypeScript Corpus', async () => {
    registerCortexLink(ROOT);
    registerCortexLink(ROOT);
    const store = new SqliteMemoryStorage({ path: ':memory:' });
    const now = (): number => 7;
    const opened = await openSessionCorpus({ store, root: ROOT, table: 'linked', now });
    expect(opened.implementation).toBe('cortex-link');
    expect(opened.root).toBe(ROOT);
    const bare = await openSessionCorpus({ store, root: ROOT });
    expect(
      (bare.corpus as unknown as { options: { table?: string; now?: unknown } }).options,
    ).toEqual({ store });
    const corpus = opened.corpus as unknown as {
      marker: string;
      options: { store: unknown; table?: string; now?: unknown };
    };
    expect(corpus.marker).toBe('linked:corpus');
    expect(corpus.options.store).toBe(store);
    expect(corpus.options.table).toBe('linked');
    expect(corpus.options.now).toBe(now);
    await store.close();
  });

  it('reads CORTEX_LINK when no root option is given, and treats empty/null as unlinked', async () => {
    const saved = process.env['CORTEX_LINK'];
    try {
      delete process.env['CORTEX_LINK'];
      const store = new SqliteMemoryStorage({ path: ':memory:' });
      const unlinked = await openSessionCorpus({ store });
      expect(unlinked.implementation).toBe('cortex-compatible');
      expect(unlinked.root).toBeNull();
      expect((await openSessionCorpus({ store, root: '' })).implementation).toBe(
        'cortex-compatible',
      );
      expect((await openSessionCorpus({ store, root: null })).implementation).toBe(
        'cortex-compatible',
      );
      process.env['CORTEX_LINK'] = ROOT;
      expect((await openSessionCorpus({ store })).implementation).toBe('cortex-link');
      await store.close();
    } finally {
      if (saved === undefined) delete process.env['CORTEX_LINK'];
      else process.env['CORTEX_LINK'] = saved;
    }
  });

  it('refuses a CORTEX_LINK path that is not a checkout', async () => {
    const store = new SqliteMemoryStorage({ path: ':memory:' });
    await expect(openSessionCorpus({ store, root: tmpdir() })).rejects.toThrow(
      /no packages\/cortex-memory\/src\/corpus\.ts/,
    );
    await store.close();
  });
});

describe('SessionMemory', () => {
  it('splits provenance from stored session keys and tokenizes identifiers', () => {
    expect(parseSessionKey('pr:owner/repo#42')).toEqual({ kind: 'pr', sessionId: 'owner/repo#42' });
    expect(parseSessionKey('plain')).toEqual({ kind: 'chat', sessionId: 'plain' });
    expect(sessionKey('code', 'app')).toBe('code:app');
    expect(tokenize('parseToken parse_token: foo-bar!')).toEqual([
      'parse',
      'token',
      'parse',
      'token',
      'foo',
      'bar',
    ]);
    expect(tokenize('...')).toEqual([]);
    expect(tokenize('令牌解析 parseToken 中文')).toEqual([
      '令牌',
      '牌解',
      '解析',
      'parse',
      'token',
      '中文',
    ]);
    expect(tokenize('单 a')).toEqual(['单', 'a']);
  });

  it('forwards a clock function and table prefix to the corpus', async () => {
    const memory = await SessionMemory.open({
      path: ':memory:',
      cortexRoot: null,
      table: 'custom',
      now: () => 55,
    });
    await memory.remember('chat', 's', ['a']);
    expect(await memory.recall('a')).toHaveLength(1);
    await memory.close();
  });

  it('opens an in-memory compatible corpus and reports its implementation', async () => {
    const saved = process.env['CORTEX_LINK'];
    delete process.env['CORTEX_LINK'];
    const envDefault = await SessionMemory.open({ path: ':memory:' });
    expect(envDefault.implementation).toBe('cortex-compatible');
    await envDefault.close();
    if (saved !== undefined) process.env['CORTEX_LINK'] = saved;
    const memory = await SessionMemory.open({ path: ':memory:', cortexRoot: null });
    expect(memory.implementation).toBe('cortex-compatible');
    expect(memory.cortexRoot).toBeNull();
    expect(await memory.stats()).toEqual({
      turns: 0,
      sessions: 0,
      implementation: 'cortex-compatible',
    });
    expect(await memory.remember('chat', 's', [])).toEqual({
      appended: 0,
      duplicates: 0,
      ordinals: [],
      implementation: 'cortex-compatible',
    });
    await memory.close();
  });

  it('persists across reopen on a file path and creates parent directories', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'session-memory-'));
    const path = join(dir, 'nested', 'memory.sqlite');
    try {
      const first = await SessionMemory.open({ path, cortexRoot: null, now: 123 });
      const report = await first.remember('chat', 'conv-1', ['User: hello', 'Assistant: hi']);
      expect(report).toMatchObject({ appended: 2, duplicates: 0, ordinals: [0, 1] });
      expect(await first.history('conv-1')).toEqual(['User: hello', 'Assistant: hi']);
      await first.close();

      const second = await SessionMemory.open({ path, cortexRoot: null });
      expect(await second.history('conv-1')).toEqual(['User: hello', 'Assistant: hi']);
      expect((await second.recall('hello')).map((turn) => turn.text)).toEqual(['User: hello']);
      await second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('appends after the highest stored ordinal for each kind and session', async () => {
    const memory = await SessionMemory.open({ path: ':memory:', cortexRoot: null });
    await memory.remember('chat', 's1', ['one']);
    const second = await memory.remember('chat', 's1', ['two', 'three']);
    expect(second.ordinals).toEqual([1, 2]);
    const pr = await memory.remember('pr', 's1', ['changed parseToken']);
    expect(pr.ordinals).toEqual([0]);
    expect(await memory.history('s1')).toEqual(['one', 'two', 'three']);
    expect(await memory.history('s1', 'pr')).toEqual(['changed parseToken']);
    expect(await memory.history('missing')).toEqual([]);
    await memory.close();
  });

  it('recalls by BM25 relevance, breaking ties toward the more recent turn, with kind and session filters', async () => {
    const memory = await SessionMemory.open({ path: ':memory:', cortexRoot: null });
    expect(await memory.recall('anything')).toEqual([]);
    await memory.remember('chat', 'a', ['parse token failed in auth']);
    await memory.remember('chat', 'b', ['parse token retried']);
    await memory.remember('pr', 'a', ['parse token refactor pull request']);
    const ranked = await memory.recall('parse token');
    // **BM25's length normalisation puts the shorter turn first**; the two five-token turns then tie and the later
    // session sequence wins (`pr:a` arrives after `chat:a`).
    expect(ranked.map((turn) => `${turn.kind}:${turn.sessionId}`)).toEqual([
      'chat:b',
      'pr:a',
      'chat:a',
    ]);
    expect(ranked[0]?.score).toBeGreaterThan(0);
    expect(ranked[2]?.score).toBeLessThan(ranked[0]?.score ?? 0);

    const partial = await memory.recall('parse token auth');
    expect(partial[0]?.text).toBe('parse token failed in auth');
    expect(partial[0]?.score).toBeGreaterThan(partial[1]?.score ?? 0);

    const narrowed = await memory.recall('parse token', { kind: 'chat' });
    expect(narrowed.every((turn) => turn.kind === 'chat')).toBe(true);
    expect(narrowed).toHaveLength(2);

    const excluded = await memory.recall('parse token', { excludeSession: 'a' });
    // `excludeSession` filters the chat transcript being continued; pull-request notes are separate sessions.
    expect(new Set(excluded.map((turn) => `${turn.kind}:${turn.sessionId}`))).toEqual(
      new Set(['pr:a', 'chat:b']),
    );

    const recent = await memory.recall('', { limit: 2 });
    expect(recent).toHaveLength(2);
    expect(recent[0]?.text).toBe('parse token refactor pull request');
    expect(await memory.recall('', { kind: 'pr' })).toEqual([
      expect.objectContaining({ kind: 'pr', sessionId: 'a' }),
    ]);

    expect(await memory.recall('nonexistentterm')).toEqual([]);
    await memory.close();
  });

  it('ranks a rarer query term above a common one and breaks ties by ordinal inside a session', async () => {
    const memory = await SessionMemory.open({ path: ':memory:', cortexRoot: null });
    await memory.remember('chat', 'common', ['common token']);
    await memory.remember('chat', 'common-two', ['common other']);
    await memory.remember('chat', 'rare', ['rare other']);
    const weighted = await memory.recall('common rare');
    expect(weighted.map((turn) => turn.sessionId)).toEqual(['rare', 'common-two', 'common']);

    await memory.remember('chat', 'same', ['alpha beta', 'beta alpha']);
    const tied = await memory.recall('alpha', { kind: 'chat', excludeSession: 'common' });
    expect(tied[0]).toMatchObject({ sessionId: 'same', ordinal: 1, text: 'beta alpha' });

    const erased = await memory.forget(['alpha beta', 'beta alpha']);
    expect(erased).toBe(2);
    expect(await memory.recall('alpha')).toEqual([]);
    const appended = await memory.remember('chat', 'same', ['gamma']);
    expect(appended.ordinals).toEqual([0]);
    await memory.close();
  });

  it('lists sessions in arrival order with counts and kind filtering', async () => {
    const memory = await SessionMemory.open({ path: ':memory:', cortexRoot: null });
    await memory.remember('chat', 'first', ['a', 'b']);
    await memory.remember('pr', 'second', ['c']);
    expect(await memory.listSessions()).toEqual([
      { kind: 'chat', sessionId: 'first', turns: 2 },
      { kind: 'pr', sessionId: 'second', turns: 1 },
    ]);
    expect(await memory.listSessions('pr')).toEqual([
      { kind: 'pr', sessionId: 'second', turns: 1 },
    ]);
    expect((await memory.stats()).sessions).toBe(2);
    await memory.close();
  });

  it('reports held turns and erases them by exact text', async () => {
    const memory = await SessionMemory.open({ path: ':memory:', cortexRoot: null });
    await memory.remember('chat', 's', ['secret line', 'public line']);
    expect(await memory.held(['secret line'])).toBe(1);
    expect(await memory.forget(['secret line'])).toBe(1);
    expect(await memory.history('s')).toEqual(['public line']);
    expect(await memory.stats()).toEqual({
      turns: 1,
      sessions: 1,
      implementation: 'cortex-compatible',
    });
    await memory.close();
  });
});
