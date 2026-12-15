// @code-analyzer/infra — a `MemoryStorage` on Node's built-in SQLite
//
// **Why `node:sqlite` and not the optional `better-sqlite3`.** The graph store already treats `better-sqlite3` as an
// optional dependency so a fresh install works without a native build. Session memory is a core path - an MCP tool
// writes to it on every answered question - so it cannot sit behind an optional addon that may be absent. Node 22
// ships `DatabaseSync`, and the repository's engine floor is already Node 22.
//
// **The schema is Cortex's `kv` schema, byte for byte**, including lazy expiry and the `substr(key, 1, ?) = ?`
// prefix comparison. `LIKE` would treat `_` and `%` in a key prefix as wildcards and fold ASCII case, which is not a
// prefix filter; the same reasoning is recorded in Cortex's `sql.ts`. A linked Cortex `Corpus` and the in-repo
// compatible one therefore see identical rows.

import { DatabaseSync } from 'node:sqlite';

import type {
  MemoryPutOptions,
  MemoryQueryPredicate,
  MemoryStorage,
  MemoryStorageTransaction,
} from './storage.js';
import type { StatementSync } from 'node:sqlite';

/** One bound parameter: what SQLite accepts from this module. */
type SqlValue = string | number | null;

/** One result row as the engine returns it. */
interface KvRow {
  readonly value: string;
  readonly tags: string;
}

const KV_SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (
  table_name TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  expires_at INTEGER,
  PRIMARY KEY (table_name, key)
);
CREATE INDEX IF NOT EXISTS kv_tags ON kv(table_name, tags);
CREATE INDEX IF NOT EXISTS kv_expiry ON kv(table_name, expires_at);
`;

const KV_PUT = `INSERT INTO kv (table_name, key, value, tags, expires_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(table_name, key) DO UPDATE SET
  value = excluded.value,
  tags = excluded.tags,
  expires_at = excluded.expires_at`;

const KV_GET = `SELECT value FROM kv WHERE table_name = ? AND key = ?`;

const KV_DEL = `DELETE FROM kv WHERE table_name = ? AND key = ?`;

const KV_PURGE = `DELETE FROM kv WHERE table_name = ? AND expires_at IS NOT NULL AND expires_at <= ?`;

/** Options for {@link SqliteMemoryStorage}. */
export interface SqliteMemoryStorageOptions {
  /** A database path, or `:memory:` for a store that dies with the process. */
  path: string;
  /** Clock used for TTL expiry decisions. **Injected so TTL tests never sleep.** */
  now?: () => number;
}

/** Parse stored tags. A malformed array throws rather than hiding a row from tag queries. */
function parseTags(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some((tag) => typeof tag !== 'string')) {
    throw new TypeError(`stored tags are not a string array: ${raw}`);
  }
  return parsed as string[];
}

/** Whether a row carries every requested tag. */
function matchesAllTags(
  tags: readonly string[],
  requested: readonly string[] | undefined,
): boolean {
  if (requested === undefined || requested.length === 0) return true;
  return requested.every((tag) => tags.includes(tag));
}

/**
 * Apply the predicate the way Cortex's `selectPage` does: tags first, then offset and limit in JavaScript.
 *
 * **Pagination after filtering is the whole point**: applying `LIMIT` in SQL first would page over rows the tag
 * predicate then discards, so `offset: 10, limit: 10` would return fewer than ten rows.
 */
function selectPage<T>(rows: readonly KvRow[], predicate: MemoryQueryPredicate): T[] {
  const values = rows
    .filter((row) => matchesAllTags(parseTags(row.tags), predicate.tags))
    .map((row) => JSON.parse(row.value) as T);
  const offset = predicate.offset ?? 0;
  const limit = predicate.limit ?? values.length;
  return values.slice(offset, offset + limit);
}

/** A table-oriented key/value store backed by Node's built-in SQLite. */
export class SqliteMemoryStorage implements MemoryStorage {
  private readonly db: DatabaseSync;
  private readonly clock: () => number;
  /** Prepared once: a batch append issues one statement per turn, and preparing it every time dominated ingestion. */
  private readonly purgeStmt: StatementSync;
  private readonly putStmt: StatementSync;
  private readonly getStmt: StatementSync;
  private readonly delStmt: StatementSync;
  private closed = false;

  constructor(options: SqliteMemoryStorageOptions) {
    this.db = new DatabaseSync(options.path);
    this.clock = options.now ?? (() => Date.now());
    this.db.exec(KV_SCHEMA);
    this.purgeStmt = this.db.prepare(KV_PURGE);
    this.putStmt = this.db.prepare(KV_PUT);
    this.getStmt = this.db.prepare(KV_GET);
    this.delStmt = this.db.prepare(KV_DEL);
  }

  /** Remove expired rows from one table. Called on every read and write of that table. */
  private purge(table: string): void {
    this.purgeStmt.run(table, this.clock());
  }

  async put(table: string, key: string, value: unknown, opts?: MemoryPutOptions): Promise<void> {
    this.purge(table);
    const tags = JSON.stringify(opts?.tags ?? []);
    const expiresAt = opts?.ttlMs === undefined ? null : this.clock() + opts.ttlMs;
    const params: SqlValue[] = [table, key, JSON.stringify(value), tags, expiresAt];
    this.putStmt.run(...params);
  }

  async get<T>(table: string, key: string): Promise<T | undefined> {
    this.purge(table);
    const row = this.getStmt.get(table, key) as { value: string } | undefined;
    if (row === undefined) return undefined;
    return JSON.parse(row.value) as T;
  }

  async del(table: string, key: string): Promise<void> {
    this.purge(table);
    this.delStmt.run(table, key);
  }

  async query<T>(table: string, predicate: MemoryQueryPredicate = {}): Promise<T[]> {
    this.purge(table);
    const conditions = ['table_name = ?'];
    const params: SqlValue[] = [table];
    const prefix = predicate.keyPrefix;
    if (prefix !== undefined && prefix !== '') {
      // Code points rather than UTF-16 code units: SQLite's `substr` counts characters, and an emoji prefix would
      // otherwise never match (the same defect Cortex's `kvQuery` records).
      conditions.push('substr(key, 1, ?) = ?');
      params.push([...prefix].length, prefix);
    }
    const rows = this.db
      .prepare(`SELECT value, tags FROM kv WHERE ${conditions.join(' AND ')}`)
      .all(...params) as unknown as KvRow[];
    return selectPage<T>(rows, predicate);
  }

  async transaction<T>(fn: (tx: MemoryStorageTransaction) => Promise<T>): Promise<T> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn({
        put: (table, key, value, opts) => this.put(table, key, value, opts),
        get: (table, key) => this.get(table, key),
        del: (table, key) => this.del(table, key),
      });
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
