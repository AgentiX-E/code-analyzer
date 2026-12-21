// @code-analyzer/verify — incremental verdict cache file (`code-analyzer/verify-cache/1`).
//
// A repeated verification may reuse a stored result only when the stored key equals the current
// (obligation, source, backend) key. The file is a plain JSON object mapping one identity (the
// spec's machine name) to a single entry, so a reviewer can read which run a result came from.
// Nothing here decides whether reuse is sound: the caller computes the key, and parsing refuses a
// foreign schema or a malformed entry instead of guessing at it.

import { cacheHit } from './incremental.js';

/** The only cache-file version this module accepts; a foreign shape is refused, not migrated. */
export const VERIFY_CACHE_SCHEMA = 'code-analyzer/verify-cache/1';

/** One stored run: the key it was produced under and the opaque result payload. */
export interface VerifyCacheEntry {
  readonly key: string;
  readonly result: unknown;
}

/** A parsed cache file. Immutable: every update returns a new value. */
export interface VerifyCache {
  readonly schema: typeof VERIFY_CACHE_SCHEMA;
  readonly entries: Readonly<Record<string, VerifyCacheEntry>>;
}

/** The cache an absent file stands for: valid, empty and reusable as a base for the first write. */
export const EMPTY_VERIFY_CACHE: VerifyCache = { schema: VERIFY_CACHE_SCHEMA, entries: {} };

/**
 * Parse cache-file bytes. Throws on malformed JSON, a foreign schema, a non-object `entries` map,
 * an entry that is not an object, or an entry without a non-empty string key and object result.
 */
export function parseVerifyCache(bytes: string): VerifyCache {
  const parsed: unknown = JSON.parse(bytes);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('verification cache must be a JSON object');
  }
  const record = parsed as Record<string, unknown>;
  if (record['schema'] !== VERIFY_CACHE_SCHEMA) {
    throw new Error(`unsupported verification cache schema ${JSON.stringify(record['schema'])}`);
  }
  const raw = record['entries'];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('verification cache entries must be a JSON object');
  }
  const entries: Record<string, VerifyCacheEntry> = {};
  for (const [identity, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`verification cache entry '${identity}' must be a JSON object`);
    }
    const entry = value as Record<string, unknown>;
    const key = entry['key'];
    const result = entry['result'];
    if (typeof key !== 'string' || key.length === 0) {
      throw new Error(`verification cache entry '${identity}' is missing its key`);
    }
    if (typeof result !== 'object' || result === null || Array.isArray(result)) {
      throw new Error(`verification cache entry '${identity}' is missing its result`);
    }
    entries[identity] = { key, result };
  }
  return { schema: VERIFY_CACHE_SCHEMA, entries };
}

/** Serialise a cache to the exact bytes the gate compares. Always ends with one newline. */
export function formatVerifyCache(cache: VerifyCache): string {
  return `${JSON.stringify({ schema: cache.schema, entries: cache.entries }, null, 2)}\n`;
}

/**
 * Look up a stored result for `identity`: returned only when the entry exists and its stored key
 * equals `key` (`cacheHit`). A missing identity or a stale key is a miss, never a partial reuse.
 */
export function lookupCached(cache: VerifyCache, identity: string, key: string): unknown {
  const entry = cache.entries[identity];
  if (entry === undefined || !cacheHit(entry.key, key)) return undefined;
  return entry.result;
}

/** Return a new cache with the entry for `identity` replaced by `{ key, result }`. */
export function storeCached(
  cache: VerifyCache,
  identity: string,
  key: string,
  result: unknown,
): VerifyCache {
  return {
    schema: VERIFY_CACHE_SCHEMA,
    entries: { ...cache.entries, [identity]: { key, result } },
  };
}
