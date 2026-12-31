// @code-analyzer/intelligence — n independent reviews, one synthesis call, and a cut no worse than the rule
//
// **R-180 replicates SWR-Bench's multi-review aggregation** (arXiv:2509.01494). The paper concatenates `n` independent
// draft reviews and spends ONE further LLM call to synthesise them - dropping redundancy, contradiction and unsupported
// points - and reports recall rising 13.91% -> 30.44% (Gemini-2.5-Flash, n=10). That is a detection gain, which is the
// one gap this campaign still has (§182.2). We already ship the two-reviewer union (§56) and multi-lane agreement (§69);
// the missing device is the synthesis call that decides which of the concatenated points survives.
//
// **Three decisions make it measurable and safe**, mirroring §56's merge:
//
//   1. **It selects; it does not rewrite.** The model is asked which refs to keep and why to drop the rest, never how
//      to phrase a finding. A kept finding carries the verdict it was already judged with, so the device can be priced
//      on artifacts that exist, and a run that changed wording cannot be compared with one that did not.
//   2. **It never sees an answer key.** The prompt carries the reviews' sentences, their review index and the budget.
//      The word `golden` appears in this file in prose only, and in the prompt zero times (a test asserts it).
//   3. **It cannot be worse than the deterministic cut.** A list already within budget buys no call; an answer that
//      does not parse, keeps nothing, or names only imaginary refs falls back to `synthesizeByRule` - the measured rule
//      - and the outcome says which of the three paths decided, so a figure is never attributed to a model that declined.
//
// **Why `reviews` travels with the outcome.** R-29's own defect was a merge whose input had been emptied upstream while
// its artifact still reported a union. A synthesis of one list is a sort, not n reviews; the set of review indices that
// actually contributed travels with the outcome so the artifact can refuse to call a one-review cut a synthesis.

import { classifyRefusal, recordRefusal } from './llm/validation.js';

import type { LLMProvider } from './llm/provider.js';
import type { Telemetry } from '@code-analyzer/core';

/** One candidate finding, as the synthesis sees it. **`ref` is the caller's key and the only thing the answer may name. */
export interface SynthesisCandidate {
  readonly ref: string;
  /** Which of the `n` independent reviews produced it, so overlap and disagreement are visible to the call. */
  readonly review: number;
  readonly path: string;
  readonly line: number;
  readonly category: string;
  readonly score: number;
  readonly text: string;
}

/** Why a candidate is not in the synthesised list. */
export type SynthesisDropReason =
  'duplicate' | 'contradicted' | 'invalid' | 'over-budget' | 'unknown-ref' | 'not-kept';

export interface SynthesisDropped {
  readonly ref: string;
  readonly reason: SynthesisDropReason;
  /** Set when `reason` is `duplicate` or `contradicted`: the kept candidate this one rests on. */
  readonly of?: string;
}

export interface SynthesisOutcome {
  readonly kept: SynthesisCandidate[];
  readonly dropped: SynthesisDropped[];
  /**
   * **Which of the three paths decided**, so a figure about a synthesis can be attributed to a model or to arithmetic.
   */
  readonly decidedBy: 'budget' | 'model' | 'fallback';
  readonly detail: string;
  /** Completions bought by this synthesis. **Zero is the common case**, and a bill that assumed one would be wrong. */
  readonly calls: number;
  /** The distinct review indices that contributed candidates, so a one-review input cannot be called a synthesis of n. */
  readonly reviews: readonly number[];
}

const reviewsOf = (candidates: readonly SynthesisCandidate[]): number[] =>
  [...new Set(candidates.map((entry) => entry.review))].sort((a, b) => a - b);

/** Twelve per pull request, the operating point §54 prices and the policy the product ships. */
export const SYNTHESIS_BUDGET_PER_PULL_REQUEST = 12;

/**
 * **The order a synthesis reduces to when no model decides**, and the order an over-generous answer is cut down in.
 * Score first, then the caller's order. The score is the one §69 already computed, so the fallback is the cut the
 * harness would have applied had the device not been bought.
 */
const compare = (left: SynthesisCandidate, right: SynthesisCandidate): number =>
  right.score - left.score;

/** The deterministic cut: score order, truncated at the budget. Never buys a call. */
export function synthesizeByRule(
  candidates: readonly SynthesisCandidate[],
  budget: number,
): SynthesisOutcome {
  const ordered = [...candidates].sort(compare);
  const kept = ordered.slice(0, Math.max(0, budget));
  const keptRefs = new Set(kept.map((entry) => entry.ref));
  return {
    reviews: reviewsOf(candidates),
    kept,
    dropped: ordered
      .filter((entry) => !keptRefs.has(entry.ref))
      .map((entry) => ({ ref: entry.ref, reason: 'over-budget' as const })),
    decidedBy: 'budget',
    detail: '',
    calls: 0,
  };
}

/**
 * **The synthesis task, in the model's words.**
 *
 * The overlap is stated (a model told only "synthesise these" returns them concatenated), the three drop criteria are
 * about the reader's use of a point rather than which review produced it, rewriting is forbidden, and the budget is
 * stated with the count so an over-generous answer is recognisable. No answer key is present.
 */
export function synthesisPrompt(candidates: readonly SynthesisCandidate[], budget: number): string {
  const lines = candidates.map((entry) => {
    const text = entry.text.replace(/\s+/gu, ' ').trim().slice(0, 240);
    return `[${entry.ref}] review ${String(entry.review)} · ${entry.path}:${String(entry.line)} · ${entry.category} · score ${entry.score.toFixed(2)} · ${text}`;
  });
  const n = reviewsOf(candidates).length;
  return [
    `You are synthesising ${String(n)} independent reviews of one pull request into a single list of review comments to post.`,
    '',
    `The ${String(n)} reviews were produced independently and then concatenated. They overlap: two points that raise`,
    'the same issue about the same code are duplicates even when the wording differs. Two points that assert',
    'opposite things about the same code contradict each other, and at most one can be kept. A point that is not',
    'supported by the code in front of you is invalid.',
    '',
    `Keep at most ${String(budget)} candidates.`,
    '',
    'Drop a candidate when it duplicates a kept one, contradicts a kept one, or is not supported by the code. Keep a',
    'candidate that names a distinct consequence a maintainer would act on, especially one no other review raised.',
    '',
    'Do not rewrite, merge or improve a sentence. This list decides which comments are posted, not how they read.',
    '',
    'Answer with JSON only, no prose:',
    '{"keep": ["<ref>", ...], "drop": [{"ref": "<ref>", "reason": "duplicate|contradicted|invalid", "of": "<kept ref>"}]}',
    '',
    'Concatenated independent reviews:',
    ...lines,
  ].join('\n');
}

export interface SynthesisAnswer {
  readonly keep: string[];
  readonly drop: ReadonlyArray<{
    readonly ref: string;
    readonly reason: string;
    readonly of?: string;
  }>;
}

/**
 * **The answer, whatever the model wrapped it in.** A wrapper is not a refusal; a missing keep list is.
 */
export function parseSynthesisAnswer(answer: string): SynthesisAnswer | null {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const keep = record['keep'];
  if (!Array.isArray(keep)) return null;
  const dropRaw = record['drop'];
  const drop = Array.isArray(dropRaw)
    ? dropRaw
        .filter(
          (entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null,
        )
        .map((entry) => ({
          ref: typeof entry['ref'] === 'string' ? entry['ref'] : '',
          reason: typeof entry['reason'] === 'string' ? entry['reason'] : '',
          ...(typeof entry['of'] === 'string' ? { of: entry['of'] } : {}),
        }))
        .filter((entry) => entry.ref !== '')
    : [];
  return { keep: keep.filter((entry): entry is string => typeof entry === 'string'), drop };
}

export interface SynthesisRequest {
  readonly candidates: readonly SynthesisCandidate[];
  readonly provider: LLMProvider;
  readonly budget?: number;
  readonly tag?: string;
  readonly telemetry?: Telemetry | undefined;
}

/**
 * **The synthesis, with the fallback made explicit.**
 *
 * Guard order is the order of the costs: an empty or within-budget list buys nothing; then one completion. An answer is
 * refused rather than repaired when it is unparseable, keeps nothing, or names only imaginary refs, each with its own
 * `detail`, so a fallback rate that cannot say which failure produced it is a number that hides its own cause.
 */
export async function synthesizeReviews(request: SynthesisRequest): Promise<SynthesisOutcome> {
  const budget = request.budget ?? SYNTHESIS_BUDGET_PER_PULL_REQUEST;
  const candidates = [...request.candidates];
  if (candidates.length <= budget) {
    return synthesizeByRule(candidates, budget);
  }

  const answer = await request.provider.complete(synthesisPrompt(candidates, budget), {
    temperature: 0,
    maxTokens: 800,
    tag: request.tag ?? 'review:synthesis',
  });
  const parsed = parseSynthesisAnswer(answer.content);
  const fallback = (detail: string): SynthesisOutcome => ({
    ...synthesizeByRule(candidates, budget),
    decidedBy: 'fallback',
    detail,
    calls: 1,
  });
  if (parsed === null) {
    recordRefusal(request.telemetry, 'review.synthesize', 'json', classifyRefusal(answer.content));
    return fallback('unparseable answer: no JSON object with a keep list');
  }

  const byRef = new Map(candidates.map((entry) => [entry.ref, entry]));
  const kept: SynthesisCandidate[] = [];
  const named = new Set<string>();
  for (const ref of parsed.keep) {
    if (named.has(ref)) continue;
    named.add(ref);
    const found = byRef.get(ref);
    if (found !== undefined) kept.push(found);
  }
  if (kept.length === 0)
    return fallback(
      named.size === 0
        ? 'empty keep list: the answer named no candidate this pull request has'
        : 'unknown refs: the answer named no candidate this pull request has',
    );

  // The model's list is re-sorted by the already-computed score and cut at the budget, because a synthesis that keeps
  // twenty candidates answered a different question than the one it was asked.
  kept.sort(compare);
  const withinBudget = kept.slice(0, Math.max(0, budget));
  const keptRefs = new Set(withinBudget.map((entry) => entry.ref));
  const dropped: SynthesisDropped[] = [];
  const reasonByRef = new Map(parsed.drop.map((entry) => [entry.ref, entry]));
  for (const entry of candidates) {
    if (keptRefs.has(entry.ref)) continue;
    if (named.has(entry.ref)) {
      dropped.push({ ref: entry.ref, reason: 'over-budget' });
      continue;
    }
    const declared = reasonByRef.get(entry.ref);
    if (declared !== undefined) {
      const reason: SynthesisDropReason =
        declared.reason === 'duplicate' ||
        declared.reason === 'contradicted' ||
        declared.reason === 'invalid'
          ? declared.reason
          : 'not-kept';
      dropped.push({
        ref: entry.ref,
        reason,
        ...(declared.of !== undefined ? { of: declared.of } : {}),
      });
    } else {
      dropped.push({ ref: entry.ref, reason: 'not-kept' });
    }
  }
  return {
    reviews: reviewsOf(candidates),
    kept: withinBudget,
    dropped,
    decidedBy: 'model',
    detail: '',
    calls: 1,
  };
}
