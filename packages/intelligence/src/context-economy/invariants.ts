// @code-analyzer/intelligence — the eight context-economy invariants this layer enforces
//
// **Borrowed design.** TokenWise 2.0.0's `docs/architecture.md` ("Invariants (tested)") lists eight properties that a
// context projection must hold and pins them with a versioned conformance corpus. R-267 implements the projection,
// checkpoint, recall and learned-rule halves here for code-analyzer's own contexts; each row names where it is held so
// a reader can check the claim rather than trust the list.

export interface ContextEconomyInvariant {
  readonly id: number;
  readonly name: string;
  readonly statement: string;
  readonly enforcedBy: string;
}

export const CONTEXT_ECONOMY_INVARIANTS: readonly ContextEconomyInvariant[] = Object.freeze([
  Object.freeze({
    id: 1,
    name: 'conformance-bytes',
    statement: 'Byte-identical projections to the versioned conformance corpus.',
    enforcedBy:
      'conformance/context-economy/corpus.json + expected.v1.json, checked by scripts/context-economy-conformance.ts and CI',
  }),
  Object.freeze({
    id: 2,
    name: 'passthrough',
    statement:
      'Empty or non-projectable payloads pass through untouched; exit codes, signals and binary output are never rewritten.',
    enforcedBy:
      'projectContext empty-input fallback; the layer is string-in/string-out and callers never route binary through it',
  }),
  Object.freeze({
    id: 3,
    name: 'never-larger',
    statement: 'A projection is never larger than the original in bytes or tokens.',
    enforcedBy:
      'projectContext byte and approximate-token guards; admitCheckpoint strict size guard',
  }),
  Object.freeze({
    id: 4,
    name: 'copied-spans',
    statement: 'Every copied span of a projection matches the original byte for byte.',
    enforcedBy:
      'copiedSpansMatch over UTF-8 byte offsets, checked by projectContext before adoption',
  }),
  Object.freeze({
    id: 5,
    name: 'conservative-fallback',
    statement: 'Disabled, observe and failure paths deliver the original byte-for-byte.',
    enforcedBy:
      'projectContext mode gates and every refusal returning the original instance with a reason',
  }),
  Object.freeze({
    id: 6,
    name: 'recall-exact',
    statement:
      'Recall returns exactly the text the model read, or within the limit a substring of the saved original around the query.',
    enforcedBy: 'recallOf; exact when the saved text fits, byte-bounded substring otherwise',
  }),
  Object.freeze({
    id: 7,
    name: 'checkpoint-smaller',
    statement:
      'A compaction checkpoint is adopted only when smaller than the span it replaces, otherwise unused.',
    enforcedBy: 'admitCheckpoint strict byte and token guard',
  }),
  Object.freeze({
    id: 8,
    name: 'learned-rule-monotonic',
    statement:
      'A learned rule never raises any recorded observation cost and must save on deterministic held-back observations.',
    enforcedBy:
      'admitRuleProposal: per-observation non-increase, total saving floor, deterministic held-back tail',
  }),
]);
