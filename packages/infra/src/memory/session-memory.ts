// @code-analyzer/infra — cross-session memory over the session corpus
//
// **What a question needs that the graph does not hold.** The code graph answers "where is this defined". It does not
// answer "what did we decide about this last week", "which pull request changed this", or "what is the reviewer in
// this thread asking for". Those live in turns: a past chat, a recorded pull-request summary, an ingested code note.
// This module stores them in the corpus with provenance encoded in the session key and recalls the turns relevant to
// a new question by deterministic lexical overlap.
//
// **No model is involved in recall.** A memory that only finds what a model guessed it would find is neither
// measurable nor reproducible; the score is token overlap over the corpus, so a test can compute it by hand and a
// benchmark can replay it. The model, when present, receives the recalled turns as context beside the code blocks.
//
// **Provenance is in the session key**, `${kind}:${sessionId}` (for example `pr:owner/repo#42` or `chat:session-1`).
// Cortex's corpus rows carry no field beside text, session and ordinal, and adding a second schema would break the
// parity that lets linked Cortex's `Corpus` and the compatible one share rows. Parsing the prefix instead keeps the
// row format exactly the contract's.

import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { openSessionCorpus } from './cortex-link.js';
import { SqliteMemoryStorage } from './sqlite-memory-storage.js';

import type { CorpusImplementation, OpenedCorpus } from './cortex-link.js';
import type { CorpusLike } from './session-corpus.js';

/** What a turn came from. **The three sources the product promises to remember from.** */
export type MemoryKind = 'chat' | 'pr' | 'code';

/** One recalled turn, with the provenance a reader needs to open the source. */
export interface RecalledTurn {
  readonly kind: MemoryKind;
  readonly sessionId: string;
  readonly ordinal: number;
  readonly text: string;
  readonly score: number;
}

/** One session as `listSessions` reports it. */
export interface SessionSummary {
  readonly kind: MemoryKind;
  readonly sessionId: string;
  readonly turns: number;
}

/** What `remember` did. */
export interface RememberReport {
  readonly appended: number;
  readonly duplicates: number;
  readonly ordinals: readonly number[];
  readonly implementation: CorpusImplementation;
}

/** Options for {@link SessionMemory.open}. */
export interface SessionMemoryOptions {
  /** SQLite path, or `:memory:`. Parent directories are created for a file path. */
  readonly path: string;
  /** Table prefix, default `corpus`. Two memories can share a database by naming different prefixes. */
  readonly table?: string;
  /** Overrides `CORTEX_LINK`. **Absent reads the environment; explicit `null` disables linking.** */
  readonly cortexRoot?: string | null;
  /** Clock for corpus turn timestamps and storage TTL. */
  readonly now?: number | (() => number);
}

/** Split a stored session key into kind and caller-facing session id. */
export function parseSessionKey(key: string): { kind: MemoryKind; sessionId: string } {
  const match = /^(chat|pr|code):([\s\S]*)$/.exec(key);
  if (match === null) return { kind: 'chat', sessionId: key };
  return { kind: match[1] as MemoryKind, sessionId: match[2] as string };
}

/** The key a turn is stored under. **Provenance travels with every session id this module writes.** */
export function sessionKey(kind: MemoryKind, sessionId: string): string {
  return `${kind}:${sessionId}`;
}

/**
 * Split text into lowercase alphanumeric tokens, splitting camelCase and punctuation.
 *
 * **Identifiers are the vocabulary of this corpus**: `parse_token` and `parseToken` must both match `parse` and
 * `token`, or a question typed in prose would not reach a turn that quoted a function name.
 */
export function tokenize(text: string): string[] {
  const spaced = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return spaced.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Score one turn against the query's non-empty distinct tokens: fraction present, 0..1. */
function scoreTurn(queryTokens: readonly string[], text: string): number {
  const turnTokens = new Set(tokenize(text));
  let matched = 0;
  for (const token of queryTokens) if (turnTokens.has(token)) matched += 1;
  return matched / queryTokens.length;
}

/** The cross-session memory a question surface reads and writes. */
export class SessionMemory {
  readonly #corpus: CorpusLike;
  readonly #store: SqliteMemoryStorage;
  readonly #opened: OpenedCorpus;

  private constructor(opened: OpenedCorpus, store: SqliteMemoryStorage) {
    this.#opened = opened;
    this.#corpus = opened.corpus;
    this.#store = store;
  }

  /** Open a durable (or in-memory) session memory. */
  static async open(options: SessionMemoryOptions): Promise<SessionMemory> {
    if (options.path !== ':memory:') {
      const parent = dirname(options.path);
      if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
    }
    const store = new SqliteMemoryStorage({
      path: options.path,
      ...(typeof options.now === 'function' ? { now: options.now } : {}),
    });
    const opened = await openSessionCorpus({
      store,
      ...(options.cortexRoot === undefined ? {} : { root: options.cortexRoot }),
      ...(options.table === undefined ? {} : { table: options.table }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
    return new SessionMemory(opened, store);
  }

  /** Which implementation is answering: the linked Cortex corpus or the compatible one. */
  get implementation(): CorpusImplementation {
    return this.#opened.implementation;
  }

  /** The Cortex checkout linked, or `null`. */
  get cortexRoot(): string | null {
    return this.#opened.root;
  }

  /** Append turns to one session, assigning the next free ordinals (one past the highest stored ordinal). */
  async remember(
    kind: MemoryKind,
    sessionId: string,
    texts: readonly string[],
  ): Promise<RememberReport> {
    if (texts.length === 0) {
      return { appended: 0, duplicates: 0, ordinals: [], implementation: this.implementation };
    }
    const key = sessionKey(kind, sessionId);
    const ordinals = await this.#nextOrdinals(key, texts.length);
    const report = await this.#corpus.append(
      texts.map((text, index) => ({
        sessionId: key,
        ordinal: ordinals[index] as number,
        text,
      })),
    );
    return {
      appended: report.appended,
      duplicates: report.duplicates,
      ordinals,
      implementation: this.implementation,
    };
  }

  /** The next ordinals for a session: one past its highest stored ordinal, or from zero. */
  async #nextOrdinals(key: string, count: number): Promise<number[]> {
    const stored = (await this.#corpus.turns())
      .filter((turn) => turn.sessionId === key)
      .map((turn) => turn.ordinal);
    const highest = stored.length === 0 ? -1 : Math.max(...stored);
    const ordinals: number[] = [];
    for (let offset = 1; offset <= count; offset += 1) ordinals.push(highest + offset);
    return ordinals;
  }

  /**
   * Recall the turns most relevant to `query`, best first.
   *
   * **A tie is broken toward the more recent turn** - corpus order reversed - because when two turns match a query
   * equally the last thing said is the one a conversation is still about. An empty query recalls the most recent
   * turns rather than nothing, which is what "what did we talk about" asks for.
   */
  async recall(
    query: string,
    options: { kind?: MemoryKind; limit?: number; excludeSession?: string } = {},
  ): Promise<RecalledTurn[]> {
    const limit = options.limit ?? 5;
    const queryTokens = [...new Set(tokenize(query))];
    const turns = await this.#corpus.turns();
    const scored: Array<{ turn: (typeof turns)[number]; score: number; order: number }> = [];
    for (let order = 0; order < turns.length; order += 1) {
      const turn = turns[order]!;
      const { kind, sessionId } = parseSessionKey(turn.sessionId);
      if (options.kind !== undefined && kind !== options.kind) continue;
      if (
        options.excludeSession !== undefined &&
        kind === 'chat' &&
        sessionId === options.excludeSession
      ) {
        continue;
      }
      const score = queryTokens.length === 0 ? 1 : scoreTurn(queryTokens, turn.text);
      if (score <= 0) continue;
      scored.push({ turn, score, order });
    }
    scored.sort((left, right) =>
      left.score === right.score ? right.order - left.order : right.score - left.score,
    );
    return scored.slice(0, limit).map(({ turn, score }) => {
      const { kind, sessionId } = parseSessionKey(turn.sessionId);
      return { kind, sessionId, ordinal: turn.ordinal, text: turn.text, score };
    });
  }

  /** Every session in arrival order, grouped with its kind and turn count. */
  async listSessions(kind?: MemoryKind): Promise<SessionSummary[]> {
    const ordered: Array<{ key: string; kind: MemoryKind; sessionId: string; turns: number }> = [];
    const byKey = new Map<
      string,
      { key: string; kind: MemoryKind; sessionId: string; turns: number }
    >();
    for (const turn of await this.#corpus.turns()) {
      let entry = byKey.get(turn.sessionId);
      if (entry === undefined) {
        const parsed = parseSessionKey(turn.sessionId);
        entry = { key: turn.sessionId, kind: parsed.kind, sessionId: parsed.sessionId, turns: 0 };
        byKey.set(turn.sessionId, entry);
        ordered.push(entry);
      }
      entry.turns += 1;
    }
    return ordered
      .filter((entry) => kind === undefined || entry.kind === kind)
      .map(({ kind: entryKind, sessionId, turns }) => ({
        kind: entryKind,
        sessionId,
        turns,
      }));
  }

  /** One session's turns in ordinal order. */
  async history(sessionId: string, kind: MemoryKind = 'chat'): Promise<string[]> {
    return (await this.#corpus.session(sessionKey(kind, sessionId))) ?? [];
  }

  /** Erase turns whose exact text is listed. **The count is the number of erased rows.** */
  async forget(texts: readonly string[]): Promise<number> {
    return this.#corpus.forget(texts);
  }

  /** How many stored turns hold one of these texts. */
  async held(texts: readonly string[]): Promise<number> {
    return this.#corpus.held(texts);
  }

  /** Counts for a reader: turns, sessions and which implementation holds them. */
  async stats(): Promise<{
    turns: number;
    sessions: number;
    implementation: CorpusImplementation;
  }> {
    const turns = await this.#corpus.size();
    const sessions = (await this.listSessions()).length;
    return { turns, sessions, implementation: this.implementation };
  }

  /** Close the underlying store. **Idempotent.** */
  async close(): Promise<void> {
    await this.#store.close();
  }
}
