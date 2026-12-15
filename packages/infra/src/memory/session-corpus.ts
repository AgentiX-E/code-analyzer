// @code-analyzer/infra — an append-only session corpus on the Cortex `Corpus` contract
//
// **The transcript a cross-session answer needs.** Every answered question is two turns - what was asked and what was
// answered - and the next question may be asked in a new process days later. The rows therefore have to be durable,
// ordered and impossible to edit in place; a transcript that can be rewritten makes any later recall unreproducible.
//
// **Same identity and same tables as `@agentix-e/cortex-memory`'s `Corpus`**: schema version 1, id
// `${sessionId}/${ordinal padded to 6}`, tables `<table>.turn`, `<table>.session`, `<table>.meta`, replay idempotent,
// rewrite refused. Until Cortex is published this class is the default implementation; when `CORTEX_LINK` is set,
// `openSessionCorpus` swaps in Cortex's own `Corpus` over the same `Storage`, and the parity test asserts both write
// the same rows. That is what makes the swap a linking decision rather than a second feature.

import type { MemoryStorage } from './storage.js';

/** Schema version read on every row and refused when unknown. */
export const CORPUS_SCHEMA = 1;

/** One stored turn. */
export interface StoredTurn {
  readonly v: typeof CORPUS_SCHEMA;
  readonly id: string;
  readonly sessionId: string;
  readonly ordinal: number;
  readonly text: string;
  readonly at: number;
}

/** One offered turn. */
export interface CorpusTurn {
  readonly sessionId: string;
  readonly ordinal: number;
  readonly text: string;
  readonly at?: number;
}

/** What an append did. `appended + duplicates` equals the number offered. */
export interface AppendReport {
  readonly appended: number;
  readonly duplicates: number;
}

/** One row of the `(sessionId, ordinal)` index. */
export interface CorpusSessionRow {
  readonly sessionId: string;
  readonly seq: number;
  readonly ordinals: readonly number[];
}

/** Counter of sessions that have ever existed. Never rewound, so sequence numbers are never reused. */
interface CorpusHead {
  readonly sessions: number;
}

/** What went wrong, by kind. */
export type CorpusErrorCode = 'input' | 'rewrite' | 'schema';

export class CorpusError extends Error {
  readonly code: CorpusErrorCode;

  constructor(code: CorpusErrorCode, message: string) {
    super(message);
    this.name = 'CorpusError';
    this.code = code;
  }
}

/** The key of a turn: ordinal padded so lexicographic key order equals ordinal order. */
export function turnId(sessionId: string, ordinal: number): string {
  return `${sessionId}/${String(ordinal).padStart(6, '0')}`;
}

/** Options for {@link SessionCorpus}. */
export interface SessionCorpusOptions {
  readonly store: MemoryStorage;
  readonly table?: string;
  readonly now?: number | (() => number);
}

/** The structural contract both the compatible corpus and Cortex's linked `Corpus` satisfy. */
export interface CorpusLike {
  append(turns: readonly CorpusTurn[]): Promise<AppendReport>;
  turns(): Promise<StoredTurn[]>;
  context(): Promise<string[]>;
  sessions(): Promise<string[][]>;
  session(sessionId: string): Promise<string[] | undefined>;
  turn(id: string): Promise<StoredTurn | undefined>;
  size(): Promise<number>;
  forget(texts: readonly string[]): Promise<number>;
  held(texts: readonly string[]): Promise<number>;
}

/** An append-only corpus of turns: replay is idempotent, rewriting history is refused. */
export class SessionCorpus implements CorpusLike {
  readonly #store: MemoryStorage;
  readonly #clock: () => number;
  readonly #turns: string;
  readonly #sessions: string;
  readonly #meta: string;

  constructor(options: SessionCorpusOptions) {
    this.#store = options.store;
    const table = options.table ?? 'corpus';
    this.#turns = `${table}.turn`;
    this.#sessions = `${table}.session`;
    this.#meta = `${table}.meta`;
    const now = options.now;
    this.#clock = typeof now === 'function' ? now : () => now ?? Date.now();
  }

  async append(turns: readonly CorpusTurn[]): Promise<AppendReport> {
    if (turns.length === 0) return { appended: 0, duplicates: 0 };
    const at = this.#clock();
    const prepared = turns.map((turn) => this.#prepare(turn, at));
    const seen = new Map<string, string>();
    for (const turn of prepared) {
      const previous = seen.get(turn.id);
      if (previous !== undefined && previous !== turn.text) throw this.#rewrite(turn, previous);
      seen.set(turn.id, turn.text);
    }

    return this.#store.transaction(async (tx) => {
      const head = (await tx.get<CorpusHead>(this.#meta, 'head')) ?? { sessions: 0 };
      let sessions = head.sessions;
      let appended = 0;
      let duplicates = 0;
      const touched = new Map<string, { seq: number; ordinals: number[] }>();

      for (const turn of prepared) {
        const existing = await tx.get<StoredTurn>(this.#turns, turn.id);
        if (existing !== undefined) {
          this.#assertRow(existing, turn.id);
          if (existing.text !== turn.text) throw this.#rewrite(turn, existing.text);
          duplicates += 1;
          continue;
        }
        await tx.put(this.#turns, turn.id, turn);
        let row = touched.get(turn.sessionId);
        if (row === undefined) {
          const stored = await tx.get<CorpusSessionRow>(this.#sessions, turn.sessionId);
          row =
            stored === undefined
              ? { seq: sessions++, ordinals: [] }
              : { seq: stored.seq, ordinals: [...stored.ordinals] };
          touched.set(turn.sessionId, row);
        }
        row.ordinals.push(turn.ordinal);
        appended += 1;
      }

      for (const [sessionId, row] of touched) {
        await tx.put(this.#sessions, sessionId, {
          sessionId,
          seq: row.seq,
          ordinals: row.ordinals,
        });
      }
      await tx.put(this.#meta, 'head', { sessions });
      return { appended, duplicates };
    });
  }

  async turns(): Promise<StoredTurn[]> {
    return (await this.#placed()).turns;
  }

  async context(): Promise<string[]> {
    const flat: string[] = [];
    for (const session of await this.sessions()) flat.push(...session);
    return flat;
  }

  async sessions(): Promise<string[][]> {
    const grouped = new Map<string, string[]>();
    for (const turn of await this.turns()) {
      const existing = grouped.get(turn.sessionId);
      if (existing === undefined) grouped.set(turn.sessionId, [turn.text]);
      else existing.push(turn.text);
    }
    return [...grouped.values()];
  }

  async session(sessionId: string): Promise<string[] | undefined> {
    const row = await this.#store.get<CorpusSessionRow>(this.#sessions, sessionId);
    if (row === undefined) return undefined;
    const ordinals = [...row.ordinals].sort((left, right) => left - right);
    const texts: string[] = [];
    for (const ordinal of ordinals) {
      const id = turnId(sessionId, ordinal);
      const turn = await this.#store.get<StoredTurn>(this.#turns, id);
      if (turn === undefined) {
        throw new CorpusError(
          'schema',
          `session ${JSON.stringify(sessionId)} indexes ordinal ${String(ordinal)} but ${id} is absent`,
        );
      }
      this.#assertRow(turn, id);
      texts.push(turn.text);
    }
    return texts;
  }

  async turn(id: string): Promise<StoredTurn | undefined> {
    const turn = await this.#store.get<StoredTurn>(this.#turns, id);
    if (turn !== undefined) this.#assertRow(turn, id);
    return turn;
  }

  async size(): Promise<number> {
    return (await this.#store.query<StoredTurn>(this.#turns)).length;
  }

  async forget(texts: readonly string[]): Promise<number> {
    const { doomed, index } = await this.#matching(texts);
    if (doomed.length === 0) return 0;
    const perSession = new Map<string, Set<number>>();
    for (const turn of doomed) {
      const erased = perSession.get(turn.sessionId);
      if (erased === undefined) perSession.set(turn.sessionId, new Set([turn.ordinal]));
      else erased.add(turn.ordinal);
    }
    await this.#store.transaction(async (tx) => {
      for (const turn of doomed) await tx.del(this.#turns, turn.id);
      for (const [sessionId, row] of index) {
        const erased = perSession.get(sessionId);
        if (erased === undefined) continue;
        const ordinals = row.ordinals.filter((ordinal) => !erased.has(ordinal));
        if (ordinals.length === 0) await tx.del(this.#sessions, sessionId);
        else await tx.put(this.#sessions, sessionId, { sessionId, seq: row.seq, ordinals });
      }
    });
    return doomed.length;
  }

  async held(texts: readonly string[]): Promise<number> {
    return (await this.#matching(texts)).doomed.length;
  }

  async #matching(texts: readonly string[]): Promise<{
    doomed: StoredTurn[];
    index: Map<string, CorpusSessionRow>;
  }> {
    if (texts.length === 0) return { doomed: [], index: new Map() };
    const wanted = new Set(texts);
    const { turns, index } = await this.#placed();
    return { doomed: turns.filter((turn) => wanted.has(turn.text)), index };
  }

  async #placed(): Promise<{
    turns: StoredTurn[];
    index: Map<string, CorpusSessionRow>;
  }> {
    const [rows, sessions] = await Promise.all([
      this.#store.query<StoredTurn>(this.#turns),
      this.#store.query<CorpusSessionRow>(this.#sessions),
    ]);
    const index = new Map<string, CorpusSessionRow>();
    for (const session of sessions) index.set(session.sessionId, session);
    const placed = rows.map((row) => {
      this.#assertRow(row, row.id);
      return { row, seq: this.#seqIn(index, row) };
    });
    placed.sort((left, right) =>
      left.seq === right.seq ? left.row.ordinal - right.row.ordinal : left.seq - right.seq,
    );
    return { turns: placed.map((entry) => entry.row), index };
  }

  #prepare(turn: CorpusTurn, at: number): StoredTurn {
    if (turn.sessionId === '') {
      throw new CorpusError('input', 'a turn needs a non-empty sessionId');
    }
    if (!Number.isInteger(turn.ordinal) || turn.ordinal < 0) {
      throw new CorpusError(
        'input',
        `ordinal must be a non-negative integer, got ${String(turn.ordinal)}`,
      );
    }
    return {
      v: CORPUS_SCHEMA,
      id: turnId(turn.sessionId, turn.ordinal),
      sessionId: turn.sessionId,
      ordinal: turn.ordinal,
      text: turn.text,
      at: turn.at ?? at,
    };
  }

  #seqIn(index: ReadonlyMap<string, CorpusSessionRow>, turn: StoredTurn): number {
    const row = index.get(turn.sessionId);
    if (row === undefined) {
      throw new CorpusError(
        'schema',
        `turn ${turn.id} names session ${JSON.stringify(turn.sessionId)}, which has no index row`,
      );
    }
    return row.seq;
  }

  #assertRow(row: StoredTurn, id: string): void {
    if (row.v !== CORPUS_SCHEMA) {
      throw new CorpusError(
        'schema',
        `turn ${id} is schema version ${String(row.v)} and this build reads version ${String(CORPUS_SCHEMA)}`,
      );
    }
  }

  #rewrite(turn: StoredTurn, held: string): CorpusError {
    return new CorpusError(
      'rewrite',
      `turn ${turn.id} already holds different text (${String(held.length)} chars, offered ${String(
        turn.text.length,
      )})`,
    );
  }
}
