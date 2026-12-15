// @code-analyzer/infra — SqliteMemoryStorage and SessionCorpus unit tests
//
// **The corpus contract is what makes a linked Cortex `Corpus` and the in-repo compatible one interchangeable.**
// These cases assert the row layout, the identity rules (replay idempotent, rewrite refused), erasure, and the
// failure modes a corrupted store must surface instead of quietly returning a short session.

import { describe, expect, it } from 'vitest';

import { CORPUS_SCHEMA, CorpusError, SessionCorpus, turnId } from '../memory/session-corpus.js';
import { SqliteMemoryStorage } from '../memory/sqlite-memory-storage.js';

function storage(now?: () => number): SqliteMemoryStorage {
  return new SqliteMemoryStorage({
    path: ':memory:',
    ...(now === undefined ? {} : { now }),
  });
}

describe('SqliteMemoryStorage', () => {
  it('round-trips a value and overwrites the same key', async () => {
    const store = storage();
    await store.put('t', 'a', { n: 1 });
    expect(await store.get<{ n: number }>('t', 'a')).toEqual({ n: 1 });
    await store.put('t', 'a', { n: 2 });
    expect(await store.get<{ n: number }>('t', 'a')).toEqual({ n: 2 });
    expect(await store.get('t', 'missing')).toBeUndefined();
    await store.close();
  });

  it('scopes tables and deletes keys', async () => {
    const store = storage();
    await store.put('t1', 'a', 1);
    await store.put('t2', 'a', 2);
    expect(await store.query<number>('t1')).toEqual([1]);
    expect(await store.query<number>('t2')).toEqual([2]);
    await store.del('t1', 'a');
    expect(await store.query<number>('t1')).toEqual([]);
    await store.close();
  });

  it('filters by key prefix case-sensitively and by unicode code points', async () => {
    const store = storage();
    await store.put('t', 'ID:a', 1);
    await store.put('t', 'id:b', 2);
    await store.put('t', '😀tail', 3);
    expect(await store.query<number>('t', { keyPrefix: 'ID:' })).toEqual([1]);
    expect(await store.query<number>('t', { keyPrefix: '😀' })).toEqual([3]);
    expect(await store.query<number>('t', { keyPrefix: '' })).toHaveLength(3);
    await store.close();
  });

  it('requires every requested tag and pages after tag filtering', async () => {
    const store = storage();
    await store.put('t', 'k1', 1, { tags: ['a', 'b'] });
    await store.put('t', 'k2', 2, { tags: ['a'] });
    await store.put('t', 'k3', 3, { tags: ['a', 'b'] });
    expect(await store.query<number>('t', { tags: ['a', 'b'] })).toEqual([1, 3]);
    expect(await store.query<number>('t', { tags: [] })).toEqual([1, 2, 3]);
    expect(await store.query<number>('t', { tags: ['a'], offset: 1, limit: 1 })).toEqual([2]);
    await store.close();
  });

  it('refuses malformed stored tags rather than hiding the row', async () => {
    const store = storage();
    await store.put('t', 'k', 1, { tags: [7 as unknown as string] });
    await expect(store.query<number>('t')).rejects.toThrow(/not a string array/);
    await store.close();
  });

  it('expires rows lazily against the injected clock', async () => {
    let now = 1_000;
    const store = storage(() => now);
    await store.put('t', 'live', 'x', { ttlMs: 100 });
    now = 1_050;
    expect(await store.get<string>('t', 'live')).toBe('x');
    now = 1_100;
    expect(await store.get<string>('t', 'live')).toBeUndefined();
    expect(await store.query<string>('t')).toEqual([]);
    await store.close();
  });

  it('commits a transaction and rolls back one that throws', async () => {
    const store = storage();
    await store.transaction(async (tx) => {
      await tx.put('t', 'committed', 1);
    });
    expect(await store.get<number>('t', 'committed')).toBe(1);
    await expect(
      store.transaction(async (tx) => {
        await tx.put('t', 'rolled-back', 2);
        await tx.del('t', 'committed');
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    expect(await store.get<number>('t', 'committed')).toBe(1);
    expect(await store.get('t', 'rolled-back')).toBeUndefined();
    await store.close();
  });

  it('closes idempotently', async () => {
    const store = storage();
    await store.close();
    await store.close();
  });
});

describe('SessionCorpus', () => {
  it('answers an empty append without touching the store', async () => {
    const corpus = new SessionCorpus({ store: storage() });
    expect(await corpus.append([])).toEqual({ appended: 0, duplicates: 0 });
    expect(await corpus.size()).toBe(0);
  });

  it('orders turns by session arrival and then ordinal', async () => {
    const corpus = new SessionCorpus({ store: storage(), now: 42 });
    const report = await corpus.append([
      { sessionId: 's2', ordinal: 0, text: 'second session' },
      { sessionId: 's1', ordinal: 1, text: 's1 second' },
      { sessionId: 's1', ordinal: 0, text: 's1 first' },
    ]);
    expect(report).toEqual({ appended: 3, duplicates: 0 });
    const turns = await corpus.turns();
    expect(turns.map((turn) => turn.id)).toEqual([
      turnId('s2', 0),
      turnId('s1', 0),
      turnId('s1', 1),
    ]);
    expect(turns[0]?.at).toBe(42);
    expect(turns[0]?.v).toBe(CORPUS_SCHEMA);
    expect(await corpus.context()).toEqual(['second session', 's1 first', 's1 second']);
    expect(await corpus.sessions()).toEqual([['second session'], ['s1 first', 's1 second']]);
    expect(await corpus.session('s1')).toEqual(['s1 first', 's1 second']);
    expect(await corpus.session('missing')).toBeUndefined();
    expect(await corpus.size()).toBe(3);
    expect((await corpus.turn(turnId('s1', 1)))?.text).toBe('s1 second');
    expect(await corpus.turn('missing/000000')).toBeUndefined();
  });

  it('accepts an explicit timestamp and a clock function', async () => {
    let now = 10;
    const corpus = new SessionCorpus({ store: storage(), now: () => now });
    await corpus.append([{ sessionId: 's', ordinal: 0, text: 'a', at: 5 }]);
    now = 20;
    await corpus.append([{ sessionId: 's', ordinal: 1, text: 'b' }]);
    const turns = await corpus.turns();
    expect(turns.map((turn) => turn.at)).toEqual([5, 20]);
  });

  it('counts a replay as a duplicate and refuses a rewrite', async () => {
    const corpus = new SessionCorpus({ store: storage() });
    await corpus.append([{ sessionId: 's', ordinal: 0, text: 'same' }]);
    expect(await corpus.append([{ sessionId: 's', ordinal: 0, text: 'same' }])).toEqual({
      appended: 0,
      duplicates: 1,
    });
    await expect(
      corpus.append([{ sessionId: 's', ordinal: 0, text: 'different' }]),
    ).rejects.toMatchObject({ name: 'CorpusError', code: 'rewrite' });
    await expect(
      corpus.append([
        { sessionId: 's', ordinal: 1, text: 'x' },
        { sessionId: 's', ordinal: 1, text: 'y' },
      ]),
    ).rejects.toMatchObject({ code: 'rewrite' });
    await expect(
      corpus.append([
        { sessionId: 's', ordinal: 1, text: 'x' },
        { sessionId: 's', ordinal: 1, text: 'x' },
      ]),
    ).resolves.toEqual({ appended: 1, duplicates: 1 });
  });

  it('refuses an unnamed session and a non-integer or negative ordinal', async () => {
    const corpus = new SessionCorpus({ store: storage() });
    await expect(corpus.append([{ sessionId: '', ordinal: 0, text: 'x' }])).rejects.toMatchObject({
      code: 'input',
    });
    await expect(corpus.append([{ sessionId: 's', ordinal: -1, text: 'x' }])).rejects.toMatchObject(
      { code: 'input' },
    );
    await expect(
      corpus.append([{ sessionId: 's', ordinal: 1.5, text: 'x' }]),
    ).rejects.toMatchObject({ code: 'input' });
    expect(new CorpusError('input', 'x').name).toBe('CorpusError');
  });

  it('refuses an unknown schema version and an orphaned or missing row', async () => {
    const store = storage();
    const corpus = new SessionCorpus({ store });
    await store.put('corpus.turn', 'future/000000', {
      v: 2,
      id: 'future/000000',
      sessionId: 'future',
      ordinal: 0,
      text: 'x',
      at: 1,
    });
    await expect(corpus.turn('future/000000')).rejects.toMatchObject({ code: 'schema' });
    await expect(corpus.turns()).rejects.toMatchObject({ code: 'schema' });

    const orphanStore = storage();
    const orphan = new SessionCorpus({ store: orphanStore });
    await orphanStore.put('corpus.turn', 'orphan/000000', {
      v: 1,
      id: 'orphan/000000',
      sessionId: 'orphan',
      ordinal: 0,
      text: 'x',
      at: 1,
    });
    await expect(orphan.turns()).rejects.toMatchObject({ code: 'schema' });

    const missingStore = storage();
    const missing = new SessionCorpus({ store: missingStore });
    await missingStore.put('corpus.session', 'broken', {
      sessionId: 'broken',
      seq: 0,
      ordinals: [0],
    });
    await expect(missing.session('broken')).rejects.toMatchObject({ code: 'schema' });
  });

  it('erases by exact text, keeping non-erased ordinals and dropping empty sessions', async () => {
    const store = storage();
    const corpus = new SessionCorpus({ store });
    await corpus.append([
      { sessionId: 's1', ordinal: 0, text: 'keep' },
      { sessionId: 's1', ordinal: 1, text: 'erase' },
      { sessionId: 's1', ordinal: 2, text: 'erase' },
      { sessionId: 's2', ordinal: 0, text: 'erase' },
      { sessionId: 's3', ordinal: 0, text: 'untouched' },
    ]);
    expect(await corpus.held([])).toBe(0);
    expect(await corpus.held(['erase'])).toBe(3);
    expect(await corpus.forget(['absent'])).toBe(0);
    expect(await corpus.forget(['erase'])).toBe(3);
    expect(await corpus.session('s1')).toEqual(['keep']);
    expect(await corpus.session('s2')).toBeUndefined();
    expect(await corpus.session('s3')).toEqual(['untouched']);
    expect(await corpus.turns()).toHaveLength(2);
    // The head counter is never rewound: a session appended after an erasure still sorts after survivors.
    await corpus.append([{ sessionId: 's4', ordinal: 0, text: 'later' }]);
    expect((await corpus.turns()).map((turn) => turn.sessionId)).toEqual(['s1', 's3', 's4']);
  });
});
