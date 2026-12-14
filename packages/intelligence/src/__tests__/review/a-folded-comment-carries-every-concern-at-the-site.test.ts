// @code-analyzer/intelligence — a folded comment carries every concern at the site, at the price of one comment
//
// **The measurement this file is the floor under.** R-234 read the cap-3 pool as a supply device and found the fold worth
// 313 comments for 188 goldens where the same candidates posted separately cost 439 for 145 - an upper bound, because it
// assumed a judge re-reading a merged comment credits every concern the comment contains. **This file does not test the
// judge; it tests the half that must be true before a judge is asked**: that the reviewer can emit one comment whose
// text carries all the concerns at a site, that the fold is inert on every arm already published, and that it buys back
// budget rather than spending it.
//
// **The contrast the fold is priced on is a boundary change and nothing else.** The primary finding's severity, category
// and agreement are untouched and the extras are the same extras the cap kept; only the text and the number of comments
// move. A fold that also re-ranked the pool would have made the run's difference a difference of two devices.

import { describe, expect, it } from 'vitest';

import { foldConcerns } from '../../review/llm/fold-same-site.js';
import { LLMReviewEngine } from '../../review/llm/llm-review-engine.js';

import type { LLMFinding } from '../../review/llm/prompts.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
} from '../../review/llm/provider.js';
import type { GitDiff } from '@code-analyzer/shared';

/** A provider whose security lane returns a fixed list and whose every other lane returns nothing. */
class OneLaneProvider implements LLMProvider {
  readonly name = 'Scripted';
  readonly model = 'scripted-1';

  constructor(private readonly findings: ReadonlyArray<Record<string, unknown>>) {}

  async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    if (prompt.includes('expert security reviewer')) {
      return this.result(JSON.stringify({ findings: this.findings }));
    }
    return this.result('{"findings":[]}');
  }

  async completeWithTools(): Promise<CompletionResult> {
    throw new Error('no tools here');
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }

  private result(content: string): CompletionResult {
    return {
      content,
      model: this.model,
      createdAt: new Date().toISOString(),
      finishReason: 'stop',
    };
  }
}

function diff(filePath = 'src/DimensionValidators.cpp'): GitDiff {
  return {
    filePath,
    oldPath: null,
    status: 'modified',
    language: 'cpp',
    hunks: [],
    ranges: [{ startLine: 8, endLine: 14, startColumn: 0, endColumn: 0 }],
    addedLines: [11, 12, 13],
    removedLines: [],
    oldHash: '0000000',
    newHash: '1111111',
  } as unknown as GitDiff;
}

function finding(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    path: 'src/DimensionValidators.cpp',
    severity: 'medium',
    category: 'bug',
    suggestion: null,
    ...overrides,
  };
}

/** One file whose hunk covers every line the findings below sit on, as `git diff` writes it. */
const SECTION = {
  path: 'src/DimensionValidators.cpp',
  diffText: [
    'diff --git a/src/DimensionValidators.cpp b/src/DimensionValidators.cpp',
    '+++ b/src/DimensionValidators.cpp',
    '@@ -8,26 +8,30 @@',
    ' const tol = 1e-6;',
    '+const shape = handle->shape();',
    '+const eps = 1e-6;',
    '+for (int i = 0; i <= n; ++i) {',
  ].join('\n'),
};

/** Three true things about one range, in three different sentences, as the cap-3 arm already keeps them. */
const THREE_AT_ONE_SITE = [
  finding({
    startLine: 11,
    endLine: 13,
    severity: 'critical',
    title: 'null check missing on the shape handle',
    description: 'the handle is dereferenced before it is tested',
  }),
  finding({
    startLine: 12,
    endLine: 12,
    severity: 'high',
    title: 'epsilon comparison ignores the y component',
    description: 'a vertical edge is reported as horizontal',
  }),
  finding({
    startLine: 11,
    endLine: 11,
    severity: 'medium',
    title: 'the tolerance is a magic number',
    description: 'the same literal appears in three validators',
  }),
];

/** Two sites, three concerns each, in one file: the shape a per-site budget is supposed to serve. */
const TWO_SITES = [
  ...THREE_AT_ONE_SITE,
  finding({
    startLine: 30,
    endLine: 32,
    severity: 'high',
    title: 'the loop bound is one past the end',
    description: 'the last element is read twice and the first never',
  }),
  finding({
    startLine: 31,
    endLine: 31,
    severity: 'medium',
    title: 'the accumulator is not reset',
    description: 'a second call adds to the first result',
  }),
  finding({
    startLine: 30,
    endLine: 30,
    severity: 'low',
    title: 'the index type is signed',
    description: 'a negative index would be accepted',
  }),
];

async function review(
  findings: ReadonlyArray<Record<string, unknown>>,
  options: { fold?: boolean; cap?: number; budget?: number } = {},
) {
  const engine = new LLMReviewEngine(new OneLaneProvider(findings), {
    lanes: ['security'],
    sameSiteConcerns: options.cap ?? 3,
    ...(options.fold === undefined ? {} : { foldSameSite: options.fold }),
  });
  // **The budget lives on the pull-request arm**, which is the arm a review of a change is actually spent on: the file
  // arm has no budget and a fold measured only there would be a fold nothing was ever cut from.
  const results =
    options.budget === undefined
      ? await engine.reviewDiff(diff())
      : await engine.reviewPullRequest([SECTION], {
          maxFindingsPerPullRequest: options.budget,
        });
  return { kept: results.flatMap((result) => result.findings), engine };
}

function asFinding(overrides: Partial<LLMFinding> = {}): LLMFinding {
  return {
    startLine: 11,
    endLine: 11,
    severity: 'medium',
    category: 'bug',
    title: 'a title',
    description: 'a description',
    suggestion: null,
    sameSiteRank: 0,
    ...overrides,
  };
}

describe('the text a fold composes', () => {
  it('numbers every concern, primary first, and keeps the primary as the headline', () => {
    const folded = foldConcerns(asFinding({ title: 'first' }), [
      asFinding({ title: 'second', description: 'the second thing' }),
      asFinding({ title: 'third', description: 'the third thing' }),
    ]);
    expect(folded.title.startsWith('first')).toBe(true);
    expect(folded.description).toContain('1. first');
    expect(folded.description).toContain('2. second');
    expect(folded.description).toContain('3. third');
    // **The order is the order the pass kept them**, not an alphabetical one: a reader and a judge both see the worst
    // reading first, because the merge sorts by severity before it fills a site.
    expect(folded.description.indexOf('first')).toBeLessThan(folded.description.indexOf('second'));
    expect(folded.foldedConcerns).toBe(3);
  });

  it('takes the worst severity, because one comment cannot be two severities', () => {
    const folded = foldConcerns(asFinding({ severity: 'medium', title: 'first' }), [
      asFinding({ severity: 'critical', title: 'second', description: 'the other thing' }),
      asFinding({ severity: 'low', title: 'third', description: 'the third thing' }),
    ]);
    expect(folded.severity).toBe('critical');
  });

  it('keeps the primary category and rank, so the fold is a boundary change and not a re-classification', () => {
    const folded = foldConcerns(asFinding({ category: 'bug', sameSiteRank: 0, agreement: 2 }), [
      asFinding({ category: 'style', sameSiteRank: 1, agreement: 5 }),
    ]);
    expect(folded.category).toBe('bug');
    expect(folded.sameSiteRank).toBe(0);
    // **Agreement is the primary's**, not the sum: agreement is what the ranker reads, and a fold that lifted it would
    // move the finding up the list - which is a second device, measured in a different run.
    expect(folded.agreement).toBe(2);
  });

  it('carries the first available suggestion, because a folded comment should still propose a change', () => {
    const folded = foldConcerns(asFinding({ suggestion: null, title: 'first' }), [
      asFinding({ suggestion: null, title: 'second', description: 'the other thing' }),
      asFinding({ suggestion: 'bounds-check the index', title: 'third', description: 'a third' }),
    ]);
    expect(folded.suggestion).toBe('bounds-check the index');
  });

  it('carries a concern that is only a title or only a sentence, which is what a terse lane emits', () => {
    // **A lane that writes a title and no sentence is a lane whose finding is still a finding**, and a fold that
    // dropped the empty half rather than printing "title — " is the difference between a list and a malformed one.
    const titled = foldConcerns(asFinding({ title: 'only a title', description: '   ' }), [
      asFinding({ title: 'second', description: 'the second thing' }),
    ]);
    expect(titled.description).toContain('1. only a title\n');
    const untitled = foldConcerns(asFinding({ title: '  ', description: 'only a sentence' }), [
      asFinding({ title: 'second', description: 'the second thing' }),
    ]);
    expect(untitled.description).toContain('1. only a sentence\n');
  });

  it('does not repeat a sentence two lanes already agreed on', () => {
    const shared = 'the handle is dereferenced before it is tested';
    const folded = foldConcerns(
      asFinding({ title: 'the handle is unchecked', description: shared }),
      [asFinding({ title: 'the handle is unchecked', description: shared })],
    );
    expect(folded.description.split(shared)).toHaveLength(2);
    expect(folded.foldedConcerns).toBe(1);
  });
});

describe('the reviewer that emits one comment per site', () => {
  it('is one comment at a site the cap kept three concerns for, and the comment names all three', async () => {
    const { kept } = await review(THREE_AT_ONE_SITE, { fold: true });
    expect(kept).toHaveLength(1);
    expect(kept[0]?.foldedConcerns).toBe(3);
    expect(kept[0]?.sameSiteRank).toBe(0);
    for (const sentence of [
      'the handle is dereferenced before it is tested',
      'a vertical edge is reported as horizontal',
      'the same literal appears in three validators',
    ]) {
      expect(kept[0]?.description).toContain(sentence);
    }
    expect(kept[0]?.severity).toBe('critical');
  });

  it('leaves the three-comment arm exactly as it was when the fold is off', async () => {
    // **The control, and the reason the knob exists**: every published figure was measured on this side, so the fold
    // cannot be the default until a run has priced it.
    const { kept } = await review(THREE_AT_ONE_SITE, { fold: false });
    expect(kept.map((entry) => entry.sameSiteRank)).toEqual([0, 1, 2]);
    expect(kept.every((entry) => entry.foldedConcerns === undefined)).toBe(true);
  });

  it('is inert at the shipped cap of one, finding for finding', async () => {
    const folded = await review(THREE_AT_ONE_SITE, { fold: true, cap: 1 });
    const shipped = await review(THREE_AT_ONE_SITE, { fold: false, cap: 1 });
    expect(folded.kept).toHaveLength(1);
    expect(folded.kept[0]?.title).toBe(shipped.kept[0]?.title);
    expect(folded.kept[0]?.description).toBe(shipped.kept[0]?.description);
    expect(folded.kept[0]?.foldedConcerns).toBe(1);
  });

  it('reports what it folded, so a run can say the device ran rather than assume it', async () => {
    const { engine } = await review(THREE_AT_ONE_SITE, { fold: true });
    expect(engine.lastDeduplication?.folded).toEqual({ sites: 1, concerns: 3, removed: 2 });
  });

  it('spends one budget slot per site rather than one per concern', async () => {
    // **The product claim in one assertion.** Two sites, three concerns each, two slots: without the fold the budget is
    // spent twice on whichever site ranks first and the second site is never reported, which is the shape the corpus
    // punishes - 452 goldens over 50 pull requests means a pull request is worth about nine comments, not twelve.
    const folded = await review(TWO_SITES, { fold: true, budget: 2 });
    expect(folded.kept).toHaveLength(2);
    // **One comment at each site rather than two at one**, which is the slot the budget was paying for twice.
    const lines = folded.kept.map((entry) => entry.startLine).sort((a, b) => a - b);
    expect(lines).toEqual([11, 30]);
    expect(folded.kept.every((entry) => entry.foldedConcerns === 3)).toBe(true);
    // **The control, on the same candidates and the same budget**: without the fold both slots go to the site that ranks
    // first and the second site is never reported. That is the loss the fold buys back, and it is a comparison inside
    // one artifact rather than between two runs.
    //
    // **The assertion is that both slots land inside the first site, not that they land on line 11 twice.** Which concern
    // inside a site the ranker prefers is a separate question - severity now leads, so the second slot goes to the second
    // worst concern at that site rather than to the one that arrived second - and pinning the line would make this control
    // fail every time the ranking changes, which is not the property it is defending.
    const separate = await review(TWO_SITES, { fold: false, budget: 2 });
    expect(separate.kept).toHaveLength(2);
    expect(separate.kept.every((entry) => entry.startLine >= 11 && entry.startLine <= 13)).toBe(
      true,
    );
  });

  it('is deterministic, because a comment that changes between two readings of one diff is not evidence', async () => {
    const first = await review(THREE_AT_ONE_SITE, { fold: true });
    const second = await review(THREE_AT_ONE_SITE, { fold: true });
    expect(first.kept[0]?.description).toBe(second.kept[0]?.description);
  });
});
