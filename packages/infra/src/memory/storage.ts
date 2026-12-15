// @code-analyzer/infra — the storage contract a session corpus is written through
//
// **Structurally the Cortex `Storage` port**, restated here rather than imported so this package keeps no dependency
// on an unreleased workspace. When `CORTEX_LINK` points at a Cortex checkout the same object is handed to Cortex's
// own `Corpus`, which is why the shape is the contract and not a convenience: one adapter, two memories that must
// read the same rows.

/** Optional row decoration: a time-to-live and semantic tags matched by query predicates. */
export interface MemoryPutOptions {
  /** Milliseconds after which the row is lazily removed from its table on the next access. */
  ttlMs?: number;
  /** Tags a query predicate can require (AND semantics). */
  tags?: string[];
}

/** Narrowing applied to a table scan. **Tags are matched before pagination** so pages never shrink. */
export interface MemoryQueryPredicate {
  /** Exact tag match, all required. */
  tags?: string[];
  /** Key prefix, compared case-sensitively on code points. */
  keyPrefix?: string;
  /** Upper bound on returned rows. */
  limit?: number;
  /** Rows to skip after tag filtering. */
  offset?: number;
}

/** The subset of operations available inside a transaction. **No query, no nested transaction.** */
export interface MemoryStorageTransaction {
  put(table: string, key: string, value: unknown, opts?: MemoryPutOptions): Promise<void>;
  get<T>(table: string, key: string): Promise<T | undefined>;
  del(table: string, key: string): Promise<void>;
}

/** A table-oriented key/value store: the only persistence a memory corpus needs. */
export interface MemoryStorage {
  put(table: string, key: string, value: unknown, opts?: MemoryPutOptions): Promise<void>;
  get<T>(table: string, key: string): Promise<T | undefined>;
  del(table: string, key: string): Promise<void>;
  query<T>(table: string, predicate?: MemoryQueryPredicate): Promise<T[]>;
  transaction<T>(fn: (tx: MemoryStorageTransaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
