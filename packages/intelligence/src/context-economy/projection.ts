// @code-analyzer/intelligence — context-economy projection with byte-level invariants
//
// **Why this module exists.** R-267 read the 2026-12-15 design note against TokenWise 2.0.0 (`HKUDS/TokenWise`, MIT;
// formerly `HKUDS/FastCode`) and found a layer the repository did not have: its retrieval and QA context assembly are
// bounded by characters, but nothing states or enforces that a *projection* of context — a compacted log, a skeleton
// view, a command output handed to a model — is never larger than the original, copies only spans that match byte for
// byte, and falls back to the original on every disabled, observe or failing path.
//
// **Borrowed design, not borrowed code.** TokenWise's `docs/architecture.md` lists eight tested invariants and a
// versioned `conformance/economy` corpus. This module implements the projection half of that contract in TypeScript for
// code-analyzer's own contexts, with the byte accounting made explicit: offsets are UTF-8 byte offsets, because a
// character-count guard lets a CJK or emoji span grow the delivered payload.
//
// **Every failure is the original.** A compressor that throws, grows the payload, drops below the minimum saved token
// estimate, returns invalid offsets or lies about where its copied spans came from yields the original string
// unchanged, with a receipt that names the reason. A caller can therefore adopt a projection without trusting it, and
// a conformance run can assert the fallback rate rather than the compressor's good intentions.

/** The receipt shape; a version bump is a change to the contract downstream pages and conformance expectations read. */
export const PROJECTION_VERSION = 'context-projection-v1';

export type ProjectionMode = 'disabled' | 'observe' | 'enforce';

export type ProjectionReason =
  | 'projected'
  | 'mode-disabled'
  | 'mode-observe'
  | 'empty-input'
  | 'compress-error'
  | 'not-smaller-bytes'
  | 'below-minimum-saved'
  | 'spans-mismatch'
  | 'invalid-spans'
  | 'checkpoint-admitted'
  | 'checkpoint-not-smaller';

/**
 * One copied span, in UTF-8 bytes: `[from, to)` of the projected text equals `[sourceFrom, sourceTo)` of the original.
 *
 * **Bytes rather than characters is the whole reason this type is checkable.** JavaScript offsets count UTF-16 code
 * units, so a compressor that splices by `String#length` and a checker that compares by `Buffer#length` can disagree
 * on any non-ASCII payload while both look internally consistent.
 */
export interface CopiedSpan {
  readonly from: number;
  readonly to: number;
  readonly sourceFrom: number;
  readonly sourceTo: number;
}

export interface Compression {
  readonly text: string;
  readonly spans: readonly CopiedSpan[];
}

export type Compressor = (original: string) => Compression;

export interface ProjectionOptions {
  readonly mode?: ProjectionMode;
  /**
   * The minimum approximate tokens a projection must save to be adopted (default `1`). TokenWise's admit rule uses
   * the same floor: a projection that saves nothing is a second representation of the same size.
   */
  readonly minimumSavedTokens?: number;
}

export interface ProjectionReceipt {
  readonly version: typeof PROJECTION_VERSION;
  readonly mode: ProjectionMode;
  readonly outcome: 'projected' | 'original';
  readonly reason: ProjectionReason;
  readonly originalBytes: number;
  readonly projectedBytes: number;
  readonly originalTokens: number;
  readonly projectedTokens: number;
  readonly savedBytes: number;
  readonly savedTokens: number;
  readonly spansChecked: number;
}

export interface ProjectionResult {
  readonly text: string;
  readonly receipt: ProjectionReceipt;
}

/** UTF-8 byte length of a string. The guard and the receipt both count bytes, never code units. */
export function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * **An approximation, not a tokenizer.** `bytes / 4` is the same order-of-magnitude proxy the design note uses; it is
 * honest about being an estimate and is only ever compared against itself on two versions of one payload, so the
 * monotonic guard does not need a vendor tokenizer and stays deterministic across machines.
 */
export function approximateTokens(text: string): number {
  return Math.ceil(utf8Bytes(text) / 4);
}

/** True when all offsets are in-range integers and every claimed copied span matches the original byte for byte. */
export function copiedSpansMatch(
  original: string,
  projected: string,
  spans: readonly CopiedSpan[],
): boolean {
  const source = Buffer.from(original, 'utf8');
  const output = Buffer.from(projected, 'utf8');
  for (const span of spans) {
    const { from, to, sourceFrom, sourceTo } = span;
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      !Number.isInteger(sourceFrom) ||
      !Number.isInteger(sourceTo) ||
      from < 0 ||
      sourceFrom < 0 ||
      to < from ||
      sourceTo < sourceFrom ||
      to > output.length ||
      sourceTo > source.length
    ) {
      return false;
    }
    if (to - from !== sourceTo - sourceFrom) return false;
    if (!output.subarray(from, to).equals(source.subarray(sourceFrom, sourceTo))) return false;
  }
  return true;
}

function spansInRange(original: string, projected: string, spans: readonly CopiedSpan[]): boolean {
  const sourceBytes = utf8Bytes(original);
  const outputBytes = utf8Bytes(projected);
  return spans.every(
    (span) =>
      Number.isInteger(span.from) &&
      Number.isInteger(span.to) &&
      Number.isInteger(span.sourceFrom) &&
      Number.isInteger(span.sourceTo) &&
      span.from >= 0 &&
      span.sourceFrom >= 0 &&
      span.to >= span.from &&
      span.sourceTo >= span.sourceFrom &&
      span.to <= outputBytes &&
      span.sourceTo <= sourceBytes &&
      span.to - span.from === span.sourceTo - span.sourceFrom,
  );
}

function receiptOf(
  mode: ProjectionMode,
  outcome: 'projected' | 'original',
  reason: ProjectionReason,
  original: string,
  delivered: string,
  spansChecked: number,
): ProjectionReceipt {
  const originalBytes = utf8Bytes(original);
  const projectedBytes = utf8Bytes(delivered);
  const originalTokens = approximateTokens(original);
  const projectedTokens = approximateTokens(delivered);
  return {
    version: PROJECTION_VERSION,
    mode,
    outcome,
    reason,
    originalBytes,
    projectedBytes,
    originalTokens,
    projectedTokens,
    savedBytes: originalBytes - projectedBytes,
    savedTokens: originalTokens - projectedTokens,
    spansChecked,
  };
}

function validateOptions(options: ProjectionOptions): {
  mode: ProjectionMode;
  minimumSavedTokens: number;
} {
  const mode = options.mode ?? 'enforce';
  if (mode !== 'disabled' && mode !== 'observe' && mode !== 'enforce') {
    throw new RangeError(`unknown projection mode: ${String(mode)}`);
  }
  const minimumSavedTokens = options.minimumSavedTokens ?? 1;
  if (!Number.isInteger(minimumSavedTokens) || minimumSavedTokens < 0) {
    throw new RangeError(
      `minimumSavedTokens must be a non-negative integer, not ${String(minimumSavedTokens)}`,
    );
  }
  return { mode, minimumSavedTokens };
}

/**
 * **Project one context payload under the invariants, or return the original.**
 *
 * The checks run in the order a reader would want them reported: mode, empty input, compressor failure, size in bytes,
 * size in approximate tokens, minimum saving, span validity, span fidelity. Any refusal returns `original` itself
 * (the same string instance) so a caller cannot accidentally ship a half-projected value.
 */
export function projectContext(
  original: string,
  compress: Compressor,
  options: ProjectionOptions = {},
): ProjectionResult {
  const { mode, minimumSavedTokens } = validateOptions(options);
  const fallback = (reason: ProjectionReason): ProjectionResult => ({
    text: original,
    receipt: receiptOf(mode, 'original', reason, original, original, 0),
  });

  // **Invariant 5**: disabled and observe paths deliver the original byte-for-byte.
  if (mode !== 'enforce') return fallback(mode === 'disabled' ? 'mode-disabled' : 'mode-observe');
  // **Invariant 2 (text half)**: an empty payload has nothing to project and is returned untouched.
  if (original.length === 0) return fallback('empty-input');

  let compression: Compression;
  try {
    compression = compress(original);
  } catch {
    return fallback('compress-error');
  }
  if (
    compression === null ||
    typeof compression !== 'object' ||
    typeof compression.text !== 'string' ||
    !Array.isArray(compression.spans)
  ) {
    return fallback('compress-error');
  }

  const originalBytes = utf8Bytes(original);
  const projectedBytes = utf8Bytes(compression.text);
  // **Invariant 3**: a projection is never larger than the original in bytes or tokens; adoption also requires it to
  // be strictly smaller, because an equal-size copy is not a saving and would only add a receipt to maintain.
  if (projectedBytes >= originalBytes) return fallback('not-smaller-bytes');
  // **Invariant 3, token half, by construction.** `approximateTokens` is `ceil(bytes / 4)`, a monotone function of
  // byte length, so a strictly smaller byte payload can never carry more approximate tokens. The receipt records both
  // counts, and the conformance corpus asserts the pair; there is no second branch that could disagree with this one.
  if (approximateTokens(original) - approximateTokens(compression.text) < minimumSavedTokens) {
    return fallback('below-minimum-saved');
  }

  const spans = compression.spans;
  if (!spansInRange(original, compression.text, spans)) return fallback('invalid-spans');
  // **Invariant 4**: every copied span matches the original byte for byte. A mismatch is a lie about provenance, even
  // when the projected payload is shorter.
  if (!copiedSpansMatch(original, compression.text, spans)) return fallback('spans-mismatch');

  return {
    text: compression.text,
    receipt: receiptOf(mode, 'projected', 'projected', original, compression.text, spans.length),
  };
}

/**
 * **Invariant 7**: a compaction checkpoint is adopted only when it is strictly smaller than the span it replaces, in
 * both bytes and approximate tokens. Anything else uses the original span, because a checkpoint that grows the payload
 * is a loss dressed as a summary.
 */
export function admitCheckpoint(original: string, checkpoint: string): ProjectionResult {
  const fallback = (): ProjectionResult => ({
    text: original,
    receipt: receiptOf('enforce', 'original', 'checkpoint-not-smaller', original, original, 0),
  });
  if (checkpoint.length === 0) return fallback();
  if (utf8Bytes(checkpoint) >= utf8Bytes(original)) return fallback();
  if (approximateTokens(checkpoint) >= approximateTokens(original)) return fallback();
  return {
    text: checkpoint,
    receipt: receiptOf('enforce', 'projected', 'checkpoint-admitted', original, checkpoint, 0),
  };
}

export interface RecallResult {
  readonly text: string;
  /** True when the whole saved text fit inside the byte limit, so recall is exact. */
  readonly exact: boolean;
  readonly truncated: boolean;
  readonly bytes: number;
}

/**
 * **Invariant 6**: recall returns the text the model read, or a substring of the saved original around the query.
 *
 * Within the limit the saved text is returned exactly. Beyond it the largest prefix-sized window around the first
 * query occurrence that still fits the byte budget is returned — always a substring of the saved text, never a
 * paraphrase, and never over the limit by a UTF-8 boundary.
 */
export function recallOf(
  saved: string,
  options: { readonly query?: string; readonly limitBytes?: number } = {},
): RecallResult {
  const limitBytes = options.limitBytes ?? 8192;
  if (!Number.isInteger(limitBytes) || limitBytes < 1) {
    throw new RangeError(`limitBytes must be a positive integer, not ${String(limitBytes)}`);
  }
  const savedBytes = utf8Bytes(saved);
  if (savedBytes <= limitBytes) {
    return { text: saved, exact: true, truncated: false, bytes: savedBytes };
  }
  const query = options.query ?? '';
  const found = query.length > 0 ? saved.indexOf(query) : 0;
  const anchor = found >= 0 ? found : 0;
  let start = Math.max(0, anchor - Math.floor(limitBytes / 2));
  // Advance the start by code points if it landed inside a surrogate pair.
  if (start > 0 && start < saved.length) {
    const code = saved.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) start += 1;
  }
  let end = saved.length;
  while (end > start) {
    const candidate = saved.slice(start, end);
    if (utf8Bytes(candidate) <= limitBytes) {
      return { text: candidate, exact: false, truncated: true, bytes: utf8Bytes(candidate) };
    }
    // Drop a character (or a surrogate pair from the end) until the window fits.
    end -= 1;
    if (end > start && end < saved.length) {
      const low = saved.charCodeAt(end);
      if (low >= 0xdc00 && low <= 0xdfff) end -= 1;
    }
  }
  return { text: '', exact: false, truncated: true, bytes: 0 };
}

export interface RuleObservation {
  readonly id: string;
  readonly baselineCost: number;
  readonly proposedCost: number;
}

export type RuleProposalReason =
  | 'admitted'
  | 'invalid-costs'
  | 'insufficient-observations'
  | 'cost-increased'
  | 'no-saving'
  | 'held-back-not-improved';

export interface RuleProposalVerdict {
  readonly admitted: boolean;
  readonly reason: RuleProposalReason;
  readonly observations: number;
  readonly heldBack: number;
  readonly trained: number;
  readonly baselineTotal: number;
  readonly proposedTotal: number;
  readonly saving: number;
  readonly heldBackSaving: number;
}

/**
 * **Invariant 8, the learning half**: a rule proposal is admitted only when it never raises any recorded observation's
 * cost, saves at least the minimum in total, and saves on the deterministic held-back tail (at least 30% by default).
 *
 * **The split is by position rather than random** so two evaluations of the same observation list agree on which
 * observations were never trained on; a random split would make admission depend on a seed a caller forgot to record.
 */
export function admitRuleProposal(
  observations: readonly RuleObservation[],
  options: { readonly holdBackRatio?: number; readonly minimumSaving?: number } = {},
): RuleProposalVerdict {
  const holdBackRatio = options.holdBackRatio ?? 0.3;
  const minimumSaving = options.minimumSaving ?? 1;
  if (
    !Number.isFinite(holdBackRatio) ||
    holdBackRatio <= 0 ||
    holdBackRatio >= 1 ||
    !Number.isInteger(minimumSaving) ||
    minimumSaving < 0
  ) {
    throw new RangeError('holdBackRatio must be in (0,1) and minimumSaving a non-negative integer');
  }
  const n = observations.length;
  const invalid = observations.some(
    (entry) =>
      !Number.isFinite(entry.baselineCost) ||
      !Number.isFinite(entry.proposedCost) ||
      entry.baselineCost < 0 ||
      entry.proposedCost < 0,
  );
  if (invalid || n === 0) {
    return {
      admitted: false,
      reason: 'invalid-costs',
      observations: n,
      heldBack: 0,
      trained: n,
      baselineTotal: 0,
      proposedTotal: 0,
      saving: 0,
      heldBackSaving: 0,
    };
  }
  if (n < 2) {
    const baselineTotal = observations.reduce((sum, entry) => sum + entry.baselineCost, 0);
    const proposedTotal = observations.reduce((sum, entry) => sum + entry.proposedCost, 0);
    return {
      admitted: false,
      reason: 'insufficient-observations',
      observations: n,
      heldBack: 0,
      trained: n,
      baselineTotal,
      proposedTotal,
      saving: baselineTotal - proposedTotal,
      heldBackSaving: 0,
    };
  }
  let heldBack = Math.max(1, Math.ceil(n * holdBackRatio));
  if (heldBack >= n) heldBack = n - 1;
  const trained = n - heldBack;
  const baselineTotal = observations.reduce((sum, entry) => sum + entry.baselineCost, 0);
  const proposedTotal = observations.reduce((sum, entry) => sum + entry.proposedCost, 0);
  const saving = baselineTotal - proposedTotal;
  const heldBackSaving = observations
    .slice(trained)
    .reduce((sum, entry) => sum + (entry.baselineCost - entry.proposedCost), 0);
  const base = {
    observations: n,
    heldBack,
    trained,
    baselineTotal,
    proposedTotal,
    saving,
    heldBackSaving,
  };
  if (observations.some((entry) => entry.proposedCost > entry.baselineCost)) {
    return { ...base, admitted: false, reason: 'cost-increased' };
  }
  if (saving < minimumSaving) return { ...base, admitted: false, reason: 'no-saving' };
  if (heldBackSaving <= 0) return { ...base, admitted: false, reason: 'held-back-not-improved' };
  return { ...base, admitted: true, reason: 'admitted' };
}
