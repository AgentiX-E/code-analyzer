// @code-analyzer/intelligence — n independent reviews, one synthesis call, and a cut that cannot be worse than the rule
//
// **R-180 replicates SWR-Bench's multi-review aggregation** (arXiv:2509.01494): `n` independent draft reviews are
// concatenated and ONE further LLM call synthesises them, dropping redundancy, contradiction and unsupported points.
// The paper reports recall 13.91% -> 30.44% (Gemini-2.5-Flash, n=10) - a detection gain, which is the one gap this
// campaign still has (§182.2). We already ship the two-reviewer union (§56) and multi-lane agreement (§69); what is
// missing is the synthesis call that decides which of the concatenated points survives.
//
// **Three guards make it measurable, exactly as §56's merge does.**
//   1. **Selection, not rewriting.** The model names refs to keep, never how to phrase one, so a kept finding carries
//      the verdict it was already judged with and the device can be priced on artifacts that exist.
//   2. **It never sees an answer key.** The prompt carries reviews and a budget; the word `golden` occurs in this file
//      in prose only and in the prompt zero times.
//   3. **It cannot be worse than the deterministic cut.** A list that fits the budget buys no call; an answer that does
//      not parse, keeps nothing, or names only imaginary refs falls back to `synthesizeByRule` with the reason recorded.

import { describe, expect, it } from 'vitest';

import {
  SYNTHESIS_BUDGET_PER_PULL_REQUEST,
  parseSynthesisAnswer,
  synthesizeByRule,
  synthesizeReviews,
  synthesisPrompt,
  type SynthesisCandidate,
} from '../../review/synthesize-reviews.js';

import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
} from '../../review/llm/provider.js';

class ScriptedProvider implements LLMProvider {
  readonly name = 'Scripted';
  readonly model = 'scripted-1';
  readonly prompts: string[] = [];
  readonly tags: string[] = [];

  constructor(private readonly answer: string) {}

  async complete(prompt: string, options?: CompletionOptions): Promise<CompletionResult> {
    this.prompts.push(prompt);
    this.tags.push(options?.tag ?? '');
    return {
      content: this.answer,
      model: this.model,
      usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 },
      createdAt: '2026-11-28T00:00:00.000Z',
      finishReason: 'stop',
    };
  }

  async completeWithTools(): Promise<CompletionResult> {
    throw new Error('synthesis is one completion, not a tool loop');
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }
}

const candidate = (
  ref: string,
  review: number,
  overrides: Partial<SynthesisCandidate> = {},
): SynthesisCandidate => ({
  ref,
  review,
  path: 'src/index.ts',
  line: 10,
  category: 'bug',
  score: 0.5,
  text: `review ${String(review)} says something about ${ref}`,
  ...overrides,
});

// Six independent reviews, with one duplicate and one contradiction, as the six lanes would emit.
const reviews = [
  candidate('a1', 0, { score: 0.9, text: 'the parsed error value is discarded before the branch' }),
  candidate('a2', 1, { score: 0.6, text: 'the new branch does not handle the failed rename' }),
  candidate('a3', 2, {
    score: 0.55,
    text: 'the parsed error value is thrown away',
    path: 'src/index.ts',
    line: 11,
  }),
  candidate('a4', 3, {
    score: 0.4,
    text: 'the flag is cleared on success only',
    category: 'maintainability',
  }),
  candidate('a5', 4, { score: 0.3, text: 'this is fine, no change needed' }),
];

describe('the synthesis call', () => {
  it('is a documented budget the harness can buy, not a magic number in a prompt', () => {
    expect(SYNTHESIS_BUDGET_PER_PULL_REQUEST).toBe(12);
  });

  it('names the n reviews, the overlap, and the three drop reasons, and forbids rewriting', () => {
    const prompt = synthesisPrompt(reviews, 5);
    expect(prompt).toMatch(/independent reviews/i);
    expect(prompt).toMatch(/concatenated/i);
    expect(prompt).toMatch(/at most 5/i);
    expect(prompt).toMatch(/duplicate/i);
    expect(prompt).toMatch(/contradic/i);
    expect(prompt).toMatch(/not supported|unsupported/i);
    expect(prompt).toMatch(/do not rewrite/i);
    expect(prompt.toLowerCase()).not.toMatch(/golden/);
    // Every candidate carries its review number, so the call can see it came from n independent reviewers.
    expect(prompt).toMatch(/\[a1\]/);
    expect(prompt).toMatch(/review 0/);
    expect(prompt).toMatch(/review 4/);
  });

  it('parses the keep list and the drop reasons, whatever wrapper the model used', () => {
    const answer =
      'Here is the synthesis:\n{"keep":["a1","a2"],"drop":[{"ref":"a3","reason":"duplicate","of":"a1"},{"ref":"a5","reason":"invalid"}]}\nDone.';
    const parsed = parseSynthesisAnswer(answer);
    expect(parsed).not.toBeNull();
    expect(parsed!.keep).toEqual(['a1', 'a2']);
    expect(parsed!.drop).toEqual([
      { ref: 'a3', reason: 'duplicate', of: 'a1' },
      { ref: 'a5', reason: 'invalid' },
    ]);
  });

  it('refuses an answer with no keep list rather than treating it as an empty synthesis', () => {
    expect(parseSynthesisAnswer('no json here')).toBeNull();
    expect(parseSynthesisAnswer('{"drop":[]}')).toBeNull();
    expect(parseSynthesisAnswer('{"keep":"a1"}')).toBeNull();
  });

  it('buys no call when the concatenated list already fits the budget', async () => {
    const provider = new ScriptedProvider('{"keep":[],"drop":[]}');
    const outcome = await synthesizeReviews({
      candidates: reviews.slice(0, 2),
      provider,
      budget: 12,
    });
    expect(outcome.decidedBy).toBe('budget');
    expect(outcome.calls).toBe(0);
    expect(provider.prompts).toHaveLength(0);
    expect(outcome.kept).toHaveLength(2);
  });

  it('spends exactly one call and keeps the model answer when it parses', async () => {
    const provider = new ScriptedProvider(
      '{"keep":["a1","a2","a4"],"drop":[{"ref":"a3","reason":"duplicate","of":"a1"},{"ref":"a5","reason":"invalid"}]}',
    );
    const outcome = await synthesizeReviews({ candidates: reviews, provider, budget: 4 });
    expect(outcome.calls).toBe(1);
    expect(provider.prompts).toHaveLength(1);
    expect(outcome.decidedBy).toBe('model');
    expect(outcome.kept.map((entry) => entry.ref)).toEqual(['a1', 'a2', 'a4']);
    expect(outcome.dropped.find((entry) => entry.ref === 'a3')?.reason).toBe('duplicate');
    expect(outcome.dropped.find((entry) => entry.ref === 'a3')?.of).toBe('a1');
    expect(outcome.dropped.find((entry) => entry.ref === 'a5')?.reason).toBe('invalid');
    // The tag makes the one call attributable in the ledger.
    expect(provider.tags[0]).toBe('review:synthesis');
  });

  it('reports which reviews contributed, so a synthesis of one list cannot be called a synthesis of n', async () => {
    const provider = new ScriptedProvider('{"keep":["a1","a2"],"drop":[]}');
    const outcome = await synthesizeReviews({ candidates: reviews, provider, budget: 4 });
    expect([...outcome.reviews].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('falls back to the deterministic cut on an unparseable answer, with the reason', async () => {
    const provider = new ScriptedProvider('I refuse to answer');
    const outcome = await synthesizeReviews({ candidates: reviews, provider, budget: 3 });
    expect(outcome.decidedBy).toBe('fallback');
    expect(outcome.calls).toBe(1);
    expect(outcome.detail).toMatch(/unparseable/i);
    expect(outcome.kept).toHaveLength(3);
    // The rule is score order, so the three highest scores survive.
    expect(outcome.kept.map((entry) => entry.ref)).toEqual(['a1', 'a2', 'a3']);
  });

  it('falls back on an empty keep list and on a list of only imaginary refs', async () => {
    const empty = await synthesizeReviews({
      candidates: reviews,
      provider: new ScriptedProvider('{"keep":[],"drop":[]}'),
      budget: 3,
    });
    expect(empty.decidedBy).toBe('fallback');
    expect(empty.detail).toMatch(/empty keep/i);

    const imaginary = await synthesizeReviews({
      candidates: reviews,
      provider: new ScriptedProvider('{"keep":["zz1","zz2"],"drop":[]}'),
      budget: 3,
    });
    expect(imaginary.decidedBy).toBe('fallback');
    expect(imaginary.detail).toMatch(/unknown ref/i);
  });

  it('re-sorts and re-cuts an over-generous answer rather than trusting its order', async () => {
    const provider = new ScriptedProvider('{"keep":["a5","a4","a3","a2","a1"],"drop":[]}');
    const outcome = await synthesizeReviews({ candidates: reviews, provider, budget: 2 });
    expect(outcome.decidedBy).toBe('model');
    expect(outcome.kept.map((entry) => entry.ref)).toEqual(['a1', 'a2']);
    expect(outcome.dropped).toEqual(
      expect.arrayContaining([expect.objectContaining({ ref: 'a5', reason: 'over-budget' })]),
    );
  });

  it('is never worse than the rule: synthesizeByRule cuts score order at the budget', () => {
    const outcome = synthesizeByRule(reviews, 2);
    expect(outcome.decidedBy).toBe('budget');
    expect(outcome.calls).toBe(0);
    expect(outcome.kept.map((entry) => entry.ref)).toEqual(['a1', 'a2']);
    expect(outcome.dropped).toHaveLength(3);
    expect(outcome.dropped.every((entry) => entry.reason === 'over-budget')).toBe(true);
  });

  // The following cases cover the type-guard and fallback edges a real model reply can produce. Each one keeps the
  // device honest: a malformed field is dropped, not stringified into a fake ref, and a default budget is the shipped
  // twelve rather than a number smuggled into the prompt.
  it('refuses a JSON null and keeps only string keep refs', () => {
    expect(parseSynthesisAnswer('prefix {"keep":["a1"]} null suffix')).not.toBeNull();
    expect(parseSynthesisAnswer('null')).toBeNull();
    const parsed = parseSynthesisAnswer('{"keep":["a1", 7, null, {"ref":"x"}],"drop":[]}');
    expect(parsed!.keep).toEqual(['a1']);
  });

  it('drops malformed drop entries instead of stringifying an object into a ref', () => {
    const parsed = parseSynthesisAnswer(
      '{"keep":["a1"],"drop":[null, 7, {"ref":5,"reason":9,"of":true},{"ref":"a3","reason":"invalid","of":42},{"ref":"a4","reason":"whatever"}]}',
    );
    // null and the number are filtered by the object guard; the object with a numeric ref is filtered after mapping;
    // `of` is only kept when it is a string, so a boolean or number `of` is omitted.
    expect(parsed!.drop).toEqual([
      { ref: 'a3', reason: 'invalid' },
      { ref: 'a4', reason: 'whatever' },
    ]);
  });

  it('uses the shipped twelve as the budget when the caller names none', async () => {
    // Thirteen candidates exceed the default twelve, so the call is bought with the shipped budget and the answer is
    // cut at twelve - a number that came from the policy rather than from the prompt.
    const many = [
      ...reviews,
      ...Array.from({ length: 8 }, (_, i) => candidate(`b${String(i)}`, 5)),
    ];
    const provider = new ScriptedProvider(
      `{"keep":["${many.map((entry) => entry.ref).join('","')}"],"drop":[]}`,
    );
    const outcome = await synthesizeReviews({ candidates: many, provider });
    expect(outcome.decidedBy).toBe('model');
    expect(outcome.calls).toBe(1);
    expect(outcome.kept).toHaveLength(12);
    expect(provider.prompts[0]).toMatch(/at most 12/i);
  });

  it('de-duplicates repeated keep refs and states an unrecognised drop reason honestly', async () => {
    const provider = new ScriptedProvider(
      '{"keep":["a1","a1","a2","a3"],"drop":[{"ref":"a4","reason":"contradicted","of":"a1"},{"ref":"a5","reason":"unsupported"}]}',
    );
    const outcome = await synthesizeReviews({ candidates: reviews, provider, budget: 4 });
    expect(outcome.decidedBy).toBe('model');
    // The repeated "a1" names one candidate, not two: de-duplication keeps a1, a2, a3 and cuts at four.
    expect(outcome.kept.map((entry) => entry.ref)).toEqual(['a1', 'a2', 'a3']);
    expect(outcome.dropped.find((entry) => entry.ref === 'a4')?.reason).toBe('contradicted');
    // An unrecognised reason is not invented into one of the three criteria; it is stated as not-kept.
    expect(outcome.dropped.find((entry) => entry.ref === 'a5')?.reason).toBe('not-kept');
  });
});
