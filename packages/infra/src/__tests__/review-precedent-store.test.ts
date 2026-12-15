// Durable precedent storage: rows round-trip, filters narrow, a failed batch rolls back, and a corrupted keyword cell
// fails loudly rather than being read as an empty list.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import { ReviewPrecedentStore } from '../memory/precedent-store.js';

import type { ReviewPrecedent } from '@code-analyzer/shared';

const dirs: string[] = [];
const stores: ReviewPrecedentStore[] = [];

afterEach(() => {
  while (stores.length > 0) stores.pop()!.close();
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function dbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'precedent-store-'));
  dirs.push(dir);
  return join(dir, 'precedents.sqlite');
}

function open(path = dbPath()): ReviewPrecedentStore {
  const store = new ReviewPrecedentStore(path);
  stores.push(store);
  return store;
}

function precedent(overrides: Partial<ReviewPrecedent> = {}): ReviewPrecedent {
  return {
    id: 'p1',
    repo: 'calcom/cal.com',
    prNumber: 8087,
    sourceAuthor: 'emrysal',
    commenter: 'ron-x5labs',
    path: 'packages/app-store/vital/lib/reschedule.ts',
    startLine: 125,
    endLine: 125,
    symbol: 'forEach',
    category: 'async-fire-and-forget',
    standard: 'forEach(async) is fire-and-forget.',
    direction: 'Replace with await Promise.all(...).',
    comment: '**[Blocking] forEach(async) is fire-and-forget.**',
    pattern: String.raw`\.forEach\(\s*async\b`,
    keywords: ['async', 'await', 'foreach', 'promise'],
    outcome: 'accepted',
    createdAt: '2026-08-21T20:38:56Z',
    ...overrides,
  };
}

describe('ReviewPrecedentStore', () => {
  it('round-trips every field, including null coordinates and a missing symbol', () => {
    const store = open();
    const value = precedent({
      id: 'general',
      startLine: null,
      endLine: null,
      symbol: null,
      pattern: null,
      keywords: [],
      outcome: 'resolved',
    });
    store.upsert(value);
    expect(store.get('general')).toEqual(value);
    expect(store.get('missing')).toBeNull();
  });

  it('replaces a row with the same id and writes a batch atomically', () => {
    const store = open();
    store.upsert(precedent());
    store.upsert(precedent({ standard: 'Updated standard.', outcome: 'closed' }));
    expect(store.list()).toHaveLength(1);
    expect(store.get('p1')!.standard).toBe('Updated standard.');
    const written = store.upsertMany([
      precedent({ id: 'p2' }),
      precedent({ id: 'p3', repo: 'acme/other' }),
    ]);
    expect(written).toBe(2);
    expect(store.list()).toHaveLength(3);
  });

  it('rolls back the whole batch when a row cannot be serialised', () => {
    const store = open();
    const broken = {
      ...precedent({ id: 'broken' }),
      keywords: [BigInt(1)],
    } as unknown as ReviewPrecedent;
    expect(() => store.upsertMany([precedent({ id: 'first' }), broken])).toThrow(TypeError);
    expect(store.list()).toEqual([]);
  });

  it('filters by repository, outcome and both together in stable id order', () => {
    const store = open();
    store.upsertMany([
      precedent({ id: 'b', outcome: 'accepted' }),
      precedent({ id: 'a', outcome: 'accepted' }),
      precedent({ id: 'c', outcome: 'closed' }),
      precedent({ id: 'd', repo: 'acme/other', outcome: 'accepted' }),
    ]);
    expect(store.list({ repo: 'calcom/cal.com' }).map((entry) => entry.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(store.list({ outcome: 'accepted' }).map((entry) => entry.id)).toEqual(['a', 'b', 'd']);
    expect(
      store.list({ repo: 'calcom/cal.com', outcome: 'closed' }).map((entry) => entry.id),
    ).toEqual(['c']);
  });

  it('reports total, outcome and category counts on an empty and a populated store', () => {
    const store = open();
    expect(store.stats()).toEqual({ total: 0, byOutcome: {}, byCategory: {} });
    store.upsertMany([
      precedent({ id: 'a', outcome: 'accepted' }),
      precedent({ id: 'b', outcome: 'closed' }),
      precedent({ id: 'c', category: 'swallowed-error', outcome: 'accepted' }),
    ]);
    expect(store.stats()).toEqual({
      total: 3,
      byOutcome: { accepted: 2, closed: 1 },
      byCategory: { 'async-fire-and-forget': 2, 'swallowed-error': 1 },
    });
  });

  it('throws when stored keywords are not a string array', () => {
    const path = dbPath();
    const store = open(path);
    store.upsert(precedent());
    const raw = new DatabaseSync(path);
    raw
      .prepare('UPDATE review_precedents SET keywords = ? WHERE id = ?')
      .run('"not-an-array"', 'p1');
    raw.close();
    expect(() => store.get('p1')).toThrow(/not a string array/);
  });

  it('closes idempotently', () => {
    const store = open();
    store.close();
    expect(() => store.close()).not.toThrow();
  });
});
