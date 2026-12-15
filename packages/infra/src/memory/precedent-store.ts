// @code-analyzer/infra — durable storage for learned review precedents
//
// **Why SQLite and not a JSON file.** A precedent is written when a pull request thread is resolved and read when the
// next pull request touches the same shape of code; the store has to survive process restarts, answer by repository
// and let two concurrent tool calls write without clobbering each other. Node 22's `DatabaseSync` provides that
// without an optional native addon, the same reasoning that puts session memory on `node:sqlite`.
//
// **The row is the precedent, field for field.** No derived column is stored: keywords are a JSON string array and the
// nullable coordinates stay `NULL` rather than sentinel numbers, so a read round-trips the exact object that
// `extractReviewPrecedent` produced.

import { DatabaseSync } from 'node:sqlite';

import type { PrecedentOutcome, ReviewPrecedent } from '@code-analyzer/shared';
import type { StatementSync } from 'node:sqlite';

const PRECEDENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS review_precedents (
  id TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  pr_number INTEGER NOT NULL,
  source_author TEXT NOT NULL,
  commenter TEXT NOT NULL,
  path TEXT NOT NULL,
  start_line INTEGER,
  end_line INTEGER,
  symbol TEXT,
  category TEXT NOT NULL,
  standard TEXT NOT NULL,
  direction TEXT NOT NULL,
  comment TEXT NOT NULL,
  pattern TEXT,
  keywords TEXT NOT NULL,
  outcome TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS review_precedents_repo ON review_precedents(repo, outcome);
`;

const PRECEDENT_UPSERT = `INSERT INTO review_precedents (
  id, repo, pr_number, source_author, commenter, path, start_line, end_line, symbol, category,
  standard, direction, comment, pattern, keywords, outcome, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  repo = excluded.repo,
  pr_number = excluded.pr_number,
  source_author = excluded.source_author,
  commenter = excluded.commenter,
  path = excluded.path,
  start_line = excluded.start_line,
  end_line = excluded.end_line,
  symbol = excluded.symbol,
  category = excluded.category,
  standard = excluded.standard,
  direction = excluded.direction,
  comment = excluded.comment,
  pattern = excluded.pattern,
  keywords = excluded.keywords,
  outcome = excluded.outcome,
  created_at = excluded.created_at`;

const PRECEDENT_COLUMNS =
  'id, repo, pr_number, source_author, commenter, path, start_line, end_line, symbol, category, ' +
  'standard, direction, comment, pattern, keywords, outcome, created_at';

interface PrecedentRow {
  readonly id: string;
  readonly repo: string;
  readonly pr_number: number;
  readonly source_author: string;
  readonly commenter: string;
  readonly path: string;
  readonly start_line: number | null;
  readonly end_line: number | null;
  readonly symbol: string | null;
  readonly category: string;
  readonly standard: string;
  readonly direction: string;
  readonly comment: string;
  readonly pattern: string | null;
  readonly keywords: string;
  readonly outcome: string;
  readonly created_at: string;
}

/** Filters accepted by {@link ReviewPrecedentStore.list}. */
export interface PrecedentListFilter {
  readonly repo?: string;
  readonly outcome?: PrecedentOutcome;
}

/** Counts across the stored precedents. */
export interface PrecedentStoreStats {
  readonly total: number;
  readonly byOutcome: Readonly<Record<string, number>>;
  readonly byCategory: Readonly<Record<string, number>>;
}

function parseKeywords(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== 'string')) {
    throw new TypeError(`stored precedent keywords are not a string array: ${raw}`);
  }
  return parsed as string[];
}

function fromRow(row: PrecedentRow): ReviewPrecedent {
  return {
    id: row.id,
    repo: row.repo,
    prNumber: row.pr_number,
    sourceAuthor: row.source_author,
    commenter: row.commenter,
    path: row.path,
    startLine: row.start_line,
    endLine: row.end_line,
    symbol: row.symbol,
    category: row.category,
    standard: row.standard,
    direction: row.direction,
    comment: row.comment,
    pattern: row.pattern,
    keywords: parseKeywords(row.keywords),
    outcome: row.outcome as PrecedentOutcome,
    createdAt: row.created_at,
  };
}

function sortedCounts(
  rows: readonly { readonly key: string; readonly count: number }[],
): Record<string, number> {
  return Object.fromEntries(
    [...rows].sort((a, b) => a.key.localeCompare(b.key)).map((row) => [row.key, row.count]),
  );
}

/** SQLite-backed catalogue of learned review precedents. */
export class ReviewPrecedentStore {
  private readonly db: DatabaseSync;
  private readonly upsertStmt: StatementSync;
  private closed = false;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(PRECEDENT_SCHEMA);
    this.upsertStmt = this.db.prepare(PRECEDENT_UPSERT);
  }

  /** Insert a precedent or replace the row with the same id. */
  upsert(precedent: ReviewPrecedent): void {
    this.upsertStmt.run(
      precedent.id,
      precedent.repo,
      precedent.prNumber,
      precedent.sourceAuthor,
      precedent.commenter,
      precedent.path,
      precedent.startLine,
      precedent.endLine,
      precedent.symbol,
      precedent.category,
      precedent.standard,
      precedent.direction,
      precedent.comment,
      precedent.pattern,
      JSON.stringify(precedent.keywords),
      precedent.outcome,
      precedent.createdAt,
    );
  }

  /** Insert a batch of precedents and return how many rows were written. */
  upsertMany(precedents: readonly ReviewPrecedent[]): number {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const precedent of precedents) this.upsert(precedent);
      this.db.exec('COMMIT');
      return precedents.length;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Read one precedent by id, or `null` when no row has that id. */
  get(id: string): ReviewPrecedent | null {
    const row = this.db
      .prepare(`SELECT ${PRECEDENT_COLUMNS} FROM review_precedents WHERE id = ?`)
      .get(id) as unknown as PrecedentRow | undefined;
    return row === undefined ? null : fromRow(row);
  }

  /** List precedents, optionally narrowed by repository and outcome, in stable id order. */
  list(filter: PrecedentListFilter = {}): ReviewPrecedent[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (filter.repo !== undefined) {
      conditions.push('repo = ?');
      params.push(filter.repo);
    }
    if (filter.outcome !== undefined) {
      conditions.push('outcome = ?');
      params.push(filter.outcome);
    }
    const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT ${PRECEDENT_COLUMNS} FROM review_precedents${where} ORDER BY id`)
      .all(...params) as unknown as PrecedentRow[];
    return rows.map(fromRow);
  }

  /** Total, outcome split and category split across all stored precedents. */
  stats(): PrecedentStoreStats {
    const totalRow = this.db
      .prepare('SELECT COUNT(*) AS count FROM review_precedents')
      .get() as unknown as { count: number };
    const outcomes = this.db
      .prepare('SELECT outcome AS key, COUNT(*) AS count FROM review_precedents GROUP BY outcome')
      .all() as unknown as { key: string; count: number }[];
    const categories = this.db
      .prepare('SELECT category AS key, COUNT(*) AS count FROM review_precedents GROUP BY category')
      .all() as unknown as { key: string; count: number }[];
    return {
      total: totalRow.count,
      byOutcome: sortedCounts(outcomes),
      byCategory: sortedCounts(categories),
    };
  }

  /** Close the database handle. Idempotent. */
  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
