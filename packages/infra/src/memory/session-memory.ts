// @code-analyzer/infra — cross-session memory over the session corpus
//
// **What a question needs that the graph does not hold.** The code graph answers "where is this defined". It does not
// answer "what did we decide about this last week", "which pull request changed this", or "what is the reviewer in
// this thread asking for". Those live in turns: a past chat, a recorded pull-request summary, an ingested code note.
// This module stores them in the corpus with provenance encoded in the session key and recalls the turns relevant to
// a new question by deterministic BM25 over a cached inverted index.
//
// **No model is involved in recall.** A memory that only finds what a model guessed it would find is neither
// measurable nor reproducible; the ranking is Okapi BM25 (k1 = 1.2, b = 0.75) over tokens the corpus already holds,
// so a benchmark can replay it. The index is built once per memory instance, updated as turns are appended, and
// invalidated on erase; recall touches only the postings of the query's terms rather than every stored turn. The
// model, when present, receives the recalled turns as context beside the code blocks.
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

/**
 * How text becomes index and query terms. `identifier` is the product default: camelCase identifiers split so a
 * prose query reaches a turn that quoted `parseToken` (R-271). `literal` keeps the whole lowercase identifier,
 * matching the official recall-eval tokenizer family; Step C measures whether that family wins on tool-heavy sets.
 */
export type RecallTokenization = 'identifier' | 'literal' | 'hybrid';

/**
 * How equal BM25 scores are ordered. `recency` is the product default: the latest session, then the latest turn,
 * because a conversation is still about the last thing said. `stable` orders by first insertion, matching an FTS5
 * rowid tie-break; Step C measures whether the recency nudge costs more than it gains.
 */
export type RecallTieBreak = 'recency' | 'stable';

/** The two isolated query-side knobs Step C sweeps, held constant across ingest and query of one memory. */
export interface RecallPolicy {
  readonly tokenization: RecallTokenization;
  readonly tieBreak: RecallTieBreak;
}

/** The product floor: the exact configuration R-275 measured at 441/676 found@8. Never changed by a sweep. */
export const DEFAULT_RECALL_POLICY: RecallPolicy = {
  tokenization: 'identifier',
  tieBreak: 'recency',
};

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
  /**
   * The two isolated query-side knobs, held constant across ingest and query. Defaults to
   * {@link DEFAULT_RECALL_POLICY}, the exact configuration the R-275 floor was measured at. A sweep opens one memory
   * per arm so the tokenizer that built the postings is the same one that tokenises the question.
   */
  readonly policy?: RecallPolicy;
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

/** BM25 term-frequency saturation and length-normalisation constants, matching SQLite FTS5's defaults. */
const BM25_K1 = 1.2;
const BM25_B = 0.75;

/** A run of CJK ideographs or kana: languages written without spaces between words. */
const CJK_RUN = /([\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+)/u;

/**
 * Split text into lowercase tokens, splitting camelCase and punctuation.
 *
 * **Identifiers are the vocabulary of this corpus**: `parse_token` and `parseToken` must both match `parse` and
 * `token`, or a question typed in prose would not reach a turn that quoted a function name. **CJK runs become
 * overlapping character bigrams** (the rule the recall-eval baseline uses): a Chinese sentence has no spaces, so
 * treating it as one token would make every question miss every message that shares half its characters.
 */
export function tokenize(text: string, tokenization: RecallTokenization = 'identifier'): string[] {
  // Step C measured `literal` winning on tool-heavy transcripts and `identifier` winning on chat controls — a wash
  // at the aggregate. `hybrid` is their deduplicated union: both split parts and the whole identifier are indexed,
  // so a question phrased either way reaches the turn. Order is deterministic (identifier first) to replay exactly.
  if (tokenization === 'hybrid') {
    return [...new Set([...tokenize(text, 'identifier'), ...tokenize(text, 'literal')])];
  }
  // Split camelCase BEFORE lowercasing: the boundary regex needs the original capitals. `identifier` inserts the
  // boundary so prose reaches an identifier; `literal` keeps the whole word, matching the official tokenizer.
  // CJK bigramming is common to both families.
  const spaced = (
    tokenization === 'identifier' ? text.replace(/([a-z0-9])([A-Z])/g, '$1 $2') : text
  ).toLowerCase();
  const tokens: string[] = [];
  const pieces = spaced.split(CJK_RUN);
  for (let index = 0; index < pieces.length; index += 2) {
    const plain = pieces[index] as string;
    for (const token of plain.match(/[\p{L}\p{N}]+/gu) ?? []) tokens.push(token);
    const cjk = pieces[index + 1];
    if (cjk === undefined) continue;
    if (cjk.length === 1) {
      tokens.push(cjk);
    } else {
      for (let offset = 0; offset < cjk.length - 1; offset += 1) {
        tokens.push(cjk.slice(offset, offset + 2));
      }
    }
  }
  return tokens;
}

/** One turn as the recall index holds it, with provenance already split. */
interface IndexedTurn {
  readonly key: string;
  readonly kind: MemoryKind;
  readonly sessionId: string;
  readonly ordinal: number;
  readonly text: string;
  /** Session order: first-seen sequence, matching the corpus row order. */
  readonly seq: number;
}

/** The cached lexical index over the corpus. Rebuilt after an erase. */
interface MemorySnapshot {
  readonly turns: IndexedTurn[];
  /** Term → flat `[turnIndex, termFrequency, …]` postings. */
  readonly postings: Map<string, number[]>;
  readonly lengths: number[];
  readonly maxOrdinal: Map<string, number>;
  readonly seqByKey: Map<string, number>;
  nextSeq: number;
  totalTokens: number;
}

/** The cross-session memory a question surface reads and writes. */
export class SessionMemory {
  readonly #corpus: CorpusLike;
  readonly #store: SqliteMemoryStorage;
  readonly #opened: OpenedCorpus;
  readonly #policy: RecallPolicy;
  #snapshot: MemorySnapshot | null = null;

  private constructor(opened: OpenedCorpus, store: SqliteMemoryStorage, policy: RecallPolicy) {
    this.#opened = opened;
    this.#corpus = opened.corpus;
    this.#store = store;
    this.#policy = policy;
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
    return new SessionMemory(opened, store, options.policy ?? DEFAULT_RECALL_POLICY);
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
    const snapshot = await this.#ensureSnapshot();
    const key = sessionKey(kind, sessionId);
    const highest = snapshot.maxOrdinal.get(key) ?? -1;
    const ordinals: number[] = [];
    for (let offset = 1; offset <= texts.length; offset += 1) ordinals.push(highest + offset);
    const report = await this.#corpus.append(
      texts.map((text, index) => ({
        sessionId: key,
        ordinal: ordinals[index] as number,
        text,
      })),
    );
    let seq = snapshot.seqByKey.get(key);
    if (seq === undefined) {
      seq = snapshot.nextSeq;
      snapshot.nextSeq += 1;
      snapshot.seqByKey.set(key, seq);
    }
    let highestOrdinal = highest;
    for (let index = 0; index < report.appended; index += 1) {
      const ordinal = ordinals[index] as number;
      this.#indexTurn(snapshot, {
        key,
        kind,
        sessionId,
        ordinal,
        text: texts[index] as string,
        seq,
      });
      highestOrdinal = ordinal;
    }
    snapshot.maxOrdinal.set(key, highestOrdinal);
    return {
      appended: report.appended,
      duplicates: report.duplicates,
      ordinals,
      implementation: this.implementation,
    };
  }

  /** Build the index once from the corpus, or return the live one. */
  async #ensureSnapshot(): Promise<MemorySnapshot> {
    if (this.#snapshot !== null) return this.#snapshot;
    const snapshot: MemorySnapshot = {
      turns: [],
      postings: new Map(),
      lengths: [],
      maxOrdinal: new Map(),
      seqByKey: new Map(),
      nextSeq: 0,
      totalTokens: 0,
    };
    for (const turn of await this.#corpus.turns()) {
      let seq = snapshot.seqByKey.get(turn.sessionId);
      if (seq === undefined) {
        seq = snapshot.nextSeq;
        snapshot.nextSeq += 1;
        snapshot.seqByKey.set(turn.sessionId, seq);
      }
      const { kind, sessionId } = parseSessionKey(turn.sessionId);
      this.#indexTurn(snapshot, {
        key: turn.sessionId,
        kind,
        sessionId,
        ordinal: turn.ordinal,
        text: turn.text,
        seq,
      });
      // Corpus order is session sequence then ascending ordinal, so the last turn seen is the highest.
      snapshot.maxOrdinal.set(turn.sessionId, turn.ordinal);
    }
    this.#snapshot = snapshot;
    return snapshot;
  }

  /** Add one turn's tokens to the postings and length statistics. */
  #indexTurn(snapshot: MemorySnapshot, turn: IndexedTurn): void {
    const tokens = tokenize(turn.text, this.#policy.tokenization);
    const termFrequency = new Map<string, number>();
    for (const token of tokens) {
      termFrequency.set(token, (termFrequency.get(token) ?? 0) + 1);
    }
    const turnIndex = snapshot.turns.length;
    snapshot.turns.push(turn);
    snapshot.lengths.push(tokens.length);
    snapshot.totalTokens += tokens.length;
    for (const [token, tf] of termFrequency) {
      const posting = snapshot.postings.get(token);
      if (posting === undefined) snapshot.postings.set(token, [turnIndex, tf]);
      else posting.push(turnIndex, tf);
    }
  }

  /**
   * Recall the turns most relevant to `query`, best first.
   *
   * **BM25 ranks the candidates, and a tie is broken toward the more recent turn** - session sequence, then ordinal -
   * because when two turns match a query equally the last thing said is the one a conversation is still about. An
   * empty query recalls the most recent turns rather than nothing, which is what "what did we talk about" asks for.
   */
  async recall(
    query: string,
    options: { kind?: MemoryKind; limit?: number; excludeSession?: string } = {},
  ): Promise<RecalledTurn[]> {
    const snapshot = await this.#ensureSnapshot();
    const limit = options.limit ?? 5;
    const eligible = (turn: IndexedTurn): boolean => {
      if (options.kind !== undefined && turn.kind !== options.kind) return false;
      if (
        options.excludeSession !== undefined &&
        turn.kind === 'chat' &&
        turn.sessionId === options.excludeSession
      ) {
        return false;
      }
      return true;
    };
    const queryTokens = [...new Set(tokenize(query, this.#policy.tokenization))];
    if (queryTokens.length === 0) {
      const recent: RecalledTurn[] = [];
      for (let index = snapshot.turns.length - 1; index >= 0 && recent.length < limit; index -= 1) {
        const turn = snapshot.turns[index] as IndexedTurn;
        if (!eligible(turn)) continue;
        recent.push({
          kind: turn.kind,
          sessionId: turn.sessionId,
          ordinal: turn.ordinal,
          text: turn.text,
          score: 1,
        });
      }
      return recent;
    }
    const docCount = snapshot.turns.length;
    if (docCount === 0) return [];
    const averageLength = snapshot.totalTokens / docCount;
    const scores = new Map<number, number>();
    for (const token of queryTokens) {
      const posting = snapshot.postings.get(token);
      if (posting === undefined) continue;
      const documentFrequency = posting.length / 2;
      const idf = Math.log(1 + (docCount - documentFrequency + 0.5) / (documentFrequency + 0.5));
      for (let offset = 0; offset < posting.length; offset += 2) {
        const turnIndex = posting[offset] as number;
        const termFrequency = posting[offset + 1] as number;
        const turn = snapshot.turns[turnIndex] as IndexedTurn;
        if (!eligible(turn)) continue;
        const length = snapshot.lengths[turnIndex] as number;
        const saturation = termFrequency * (BM25_K1 + 1);
        const normalisation =
          termFrequency + BM25_K1 * (1 - BM25_B + (BM25_B * length) / averageLength);
        scores.set(turnIndex, (scores.get(turnIndex) ?? 0) + (idf * saturation) / normalisation);
      }
    }
    const recency = this.#policy.tieBreak === 'recency';
    return [...scores.entries()]
      .sort((left, right) => {
        if (left[1] !== right[1]) return right[1] - left[1];
        const leftTurn = snapshot.turns[left[0]] as IndexedTurn;
        const rightTurn = snapshot.turns[right[0]] as IndexedTurn;
        if (leftTurn.seq !== rightTurn.seq) {
          return recency ? rightTurn.seq - leftTurn.seq : leftTurn.seq - rightTurn.seq;
        }
        return recency
          ? rightTurn.ordinal - leftTurn.ordinal
          : leftTurn.ordinal - rightTurn.ordinal;
      })
      .slice(0, limit)
      .map(([turnIndex, score]) => {
        const turn = snapshot.turns[turnIndex] as IndexedTurn;
        return {
          kind: turn.kind,
          sessionId: turn.sessionId,
          ordinal: turn.ordinal,
          text: turn.text,
          score,
        };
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
    this.#snapshot = null;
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
