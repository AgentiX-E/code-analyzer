// @code-analyzer/intelligence — the pool a higher cap keeps contains the pool the shipped cap keeps
//
// **`sameSiteConcerns` has been 1 in every figure this repository has published**, and R-189 bought the one arm that
// raised it: at a cap of 3 the reviewer kept 597 second concerns, recall rose 6.19 points and precision fell 8.76, so
// the net +0.59 was below the instrument's resolution and the default stayed at 1. That verdict is correct and it is
// also **incomplete**, because it prices one point on a curve - the cut the run happened to ship - and the findings the
// higher cap kept were never separable from the ones it did not.
//
// **`sameSiteRank` is what makes them separable.** The merge is a deterministic greedy pass in severity-then-lane order,
// so the first thing said about a site is the same finding whatever the cap is. A run at a cap of 3 therefore carries
// **both arms inside one artifact**: filter to rank 0 and you have the shipped pool, byte for byte; take everything and
// you have the pool the cap paid for. That is a paired contrast with no generation noise in it at all - better than two
// dispatches, which vary the model's sampling as well as the device.
//
// These tests hold the two properties that make the claim true rather than approximately true: **the rank is written on
// every survivor**, and **the rank-0 rows of a higher cap are the cap-1 survivors**.

import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../../review/llm/llm-review-engine.js';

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

function diff(): GitDiff {
  return {
    filePath: 'src/DimensionValidators.cpp',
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

/** One finding, with the fields this file varies and the four the parser requires. */
function finding(overrides: Record<string, unknown>): Record<string, unknown> {
  return { severity: 'medium', category: 'bug', suggestion: null, ...overrides };
}

/**
 * **Three true things about one range, in three different sentences.**
 *
 * Ranges overlap and the words do not, which is the `rangeOnly` merge the report counts. At the shipped cap of 1 the
 * pass keeps the worst severity and absorbs the other two; at a cap of 3 it keeps all three, and **which three** is the
 * same three in both runs.
 */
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

async function poolAt(cap: number) {
  const engine = new LLMReviewEngine(new OneLaneProvider(THREE_AT_ONE_SITE), {
    lanes: ['security'],
    sameSiteConcerns: cap,
    // **The pool, not the comments.** Since R-241 the shipped defaults also fold a site's concerns into one comment, and
    // every case in this file is about how many *findings* a cap keeps - so the fold is stated as off rather than
    // inherited, and the counts below stay counts of the pool.
    foldSameSite: false,
  });
  const results = await engine.reviewDiff(diff());
  const kept = results.flatMap((result) => result.findings);
  return { kept, report: engine.lastDeduplication };
}

describe('the pool a higher cap keeps', () => {
  it('is one finding at a cap of one, the arm every figure before R-241 was measured under', async () => {
    const { kept, report } = await poolAt(1);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.sameSiteRank).toBe(0);
    // **The worst reading survives**, which is the severity-first sort the merge has always used.
    expect(kept[0]?.title).toBe('null check missing on the shape handle');
    expect(report?.sameSiteConcerns).toBe(1);
  });

  it('is three at a cap of three, ranked in the order the pass kept them', async () => {
    const { kept } = await poolAt(3);
    expect(kept.map((entry) => entry.sameSiteRank)).toEqual([0, 1, 2]);
    expect(kept.map((entry) => entry.title)).toEqual([
      'null check missing on the shape handle',
      'epsilon comparison ignores the y component',
      'the tolerance is a magic number',
    ]);
  });

  it('contains the cap-one pool, finding for finding, when filtered to rank 0', async () => {
    // **The property the whole device rests on.** If the rank-0 row of a cap-3 run were not the cap-1 survivor, then a
    // sweep over one artifact would be comparing two pools that differ in their *worst* reading as well as their size -
    // and the difference between the arms would no longer be the cap.
    const narrow = await poolAt(1);
    const wider = await poolAt(3);
    const firstOf = wider.kept.filter((entry) => entry.sameSiteRank === 0);
    expect(firstOf.map((entry) => entry.title)).toEqual(narrow.kept.map((entry) => entry.title));
    expect(firstOf.map((entry) => entry.startLine)).toEqual(
      narrow.kept.map((entry) => entry.startLine),
    );
    expect(firstOf.map((entry) => entry.severity)).toEqual(
      narrow.kept.map((entry) => entry.severity),
    );
  });

  it('stops at the cap rather than keeping every sentence at the site', async () => {
    // **A cap of 2 keeps two and absorbs the third**, which is what a number means. Without this the device would be
    // `secondConcern` under another name - a boolean dressed as a budget.
    const engine = new LLMReviewEngine(new OneLaneProvider(THREE_AT_ONE_SITE), {
      lanes: ['security'],
      sameSiteConcerns: 2,
      foldSameSite: false,
    });
    const results = await engine.reviewDiff(diff());
    const kept = results.flatMap((result) => result.findings);
    expect(kept.map((entry) => entry.sameSiteRank)).toEqual([0, 1]);
    expect(engine.lastDeduplication?.dropped).toBe(1);
  });

  it('writes the rank on a finding that shared its site with nobody', async () => {
    // **Zero rather than absent**, because a reader filtering on the field must not have to treat a missing value as
    // one: `undefined` would be a row whose provenance is unknown, and the artifact's every other row is 0.
    const engine = new LLMReviewEngine(
      new OneLaneProvider([
        finding({
          startLine: 11,
          endLine: 11,
          title: 'the handle is never released',
          description: 'the allocation outlives every owner',
        }),
      ]),
      { lanes: ['security'], sameSiteConcerns: 1, foldSameSite: false },
    );
    const results = await engine.reviewDiff(diff());
    const kept = results.flatMap((result) => result.findings);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.sameSiteRank).toBe(0);
  });
});
