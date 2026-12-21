// @code-analyzer/verify — R-304 cache-file contract: parse refuses malformed or foreign files, a
// lookup is a hit only on an exact key match, and storing returns a new cache without mutating the
// old one. Written before the CLI surface so every branch of the file format is pinned here.

import { describe, expect, it } from 'vitest';

import {
  EMPTY_VERIFY_CACHE,
  formatVerifyCache,
  lookupCached,
  parseVerifyCache,
  storeCached,
  VERIFY_CACHE_SCHEMA,
} from '../index.js';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const RESULT = { report: '# machine\nPROVED', hasDefect: false };

function cacheWith(entries: Record<string, unknown>): string {
  return JSON.stringify({ schema: VERIFY_CACHE_SCHEMA, entries });
}

describe('R-304 verify cache file', () => {
  it('round-trips an empty cache and a stored entry byte for byte', () => {
    expect(EMPTY_VERIFY_CACHE).toEqual({ schema: VERIFY_CACHE_SCHEMA, entries: {} });
    expect(parseVerifyCache(formatVerifyCache(EMPTY_VERIFY_CACHE))).toEqual(EMPTY_VERIFY_CACHE);

    const stored = storeCached(EMPTY_VERIFY_CACHE, 'payment-flow', KEY_A, RESULT);
    const formatted = formatVerifyCache(stored);
    expect(formatted.endsWith('\n')).toBe(true);
    expect(parseVerifyCache(formatted)).toEqual(stored);
    expect(formatted).toContain('"schema": "code-analyzer/verify-cache/1"');
  });

  it('refuses malformed JSON, non-objects, a foreign schema and bad entries', () => {
    expect(() => parseVerifyCache('{ not json')).toThrow(/JSON/);
    expect(() => parseVerifyCache('[]')).toThrow('must be a JSON object');
    expect(() => parseVerifyCache('42')).toThrow('must be a JSON object');
    expect(() => parseVerifyCache(JSON.stringify({ schema: 'other/1', entries: {} }))).toThrow(
      'unsupported verification cache schema "other/1"',
    );
    expect(() => parseVerifyCache(JSON.stringify({ entries: {} }))).toThrow(
      'unsupported verification cache schema undefined',
    );
    expect(() => parseVerifyCache(JSON.stringify({ schema: VERIFY_CACHE_SCHEMA }))).toThrow(
      'entries must be a JSON object',
    );
    expect(() =>
      parseVerifyCache(JSON.stringify({ schema: VERIFY_CACHE_SCHEMA, entries: [] })),
    ).toThrow('entries must be a JSON object');
    expect(() => parseVerifyCache(cacheWith({ flow: 'text' }))).toThrow(
      "entry 'flow' must be a JSON object",
    );
    expect(() => parseVerifyCache(cacheWith({ flow: null }))).toThrow(
      "entry 'flow' must be a JSON object",
    );
    expect(() => parseVerifyCache(cacheWith({ flow: [] }))).toThrow(
      "entry 'flow' must be a JSON object",
    );
    expect(() => parseVerifyCache(cacheWith({ flow: { result: RESULT } }))).toThrow(
      "entry 'flow' is missing its key",
    );
    expect(() => parseVerifyCache(cacheWith({ flow: { key: '', result: RESULT } }))).toThrow(
      "entry 'flow' is missing its key",
    );
    expect(() => parseVerifyCache(cacheWith({ flow: { key: 7, result: RESULT } }))).toThrow(
      "entry 'flow' is missing its key",
    );
    expect(() => parseVerifyCache(cacheWith({ flow: { key: KEY_A } }))).toThrow(
      "entry 'flow' is missing its result",
    );
    expect(() => parseVerifyCache(cacheWith({ flow: { key: KEY_A, result: 'text' } }))).toThrow(
      "entry 'flow' is missing its result",
    );
    expect(() => parseVerifyCache(cacheWith({ flow: { key: KEY_A, result: [] } }))).toThrow(
      "entry 'flow' is missing its result",
    );
  });

  it('returns a stored result only on an exact key match and misses on an unknown identity', () => {
    const cache = storeCached(EMPTY_VERIFY_CACHE, 'payment-flow', KEY_A, RESULT);
    expect(lookupCached(cache, 'payment-flow', KEY_A)).toBe(RESULT);
    expect(lookupCached(cache, 'payment-flow', KEY_B)).toBeUndefined();
    expect(lookupCached(cache, 'other-machine', KEY_A)).toBeUndefined();
  });

  it('stores a new entry without mutating the previous cache', () => {
    const first = storeCached(EMPTY_VERIFY_CACHE, 'payment-flow', KEY_A, RESULT);
    const second = storeCached(first, 'other-machine', KEY_B, { report: 'x', hasDefect: false });
    const replaced = storeCached(second, 'payment-flow', KEY_B, { report: 'y', hasDefect: false });
    expect(Object.keys(first.entries)).toEqual(['payment-flow']);
    expect(Object.keys(second.entries)).toEqual(['payment-flow', 'other-machine']);
    expect(replaced.entries['payment-flow']).toEqual({
      key: KEY_B,
      result: { report: 'y', hasDefect: false },
    });
    expect(second.entries['payment-flow']).toEqual({ key: KEY_A, result: RESULT });
    expect(first.entries['payment-flow']).toEqual({ key: KEY_A, result: RESULT });
  });
});
