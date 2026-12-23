/**
 * **The fold confirmation's 1.06 / 1.12 point miss is decomposed, not narrated.** (R-329, §377)
 *
 * The §374 union prediction read all 0.4244 / Core 0.4316; the §375 confirmation judged the folded text itself and
 * read 0.4138 / 0.4204 on 175 comments. This suite holds the committed gap reading to the artifacts it was computed
 * from: the miss is denominator (171 → 175 comments) against credit (73 → 72 true positives), the confirmed run is 31
 * of 50 pull requests away from the frozen matrix the prediction folded (path Jaccard 0.6476), and the judge credits
 * folded comments at 0.6038 against 0.4262 for single-concern ones. Synthetic matrices exercise the refusals.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  READING_VERSION,
  assertGap,
  foldFlagsFrom,
  gapReading,
} from '../../../scripts/martian-fold-gap.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, 'benchmarks', path), 'utf8'));

const GAP = read('martian-fold-gap.json');
const PREDICTION = read('martian-agent-fold.json');
const MATRIX = read('martian-pool-matrix-agent-fold.json');
const PREDICTION_MATRIX = read('martian-pool-matrix-agent.json');
const FLAGS = read('martian-fold-flags-agent-fold.json');

const rate = (value: number) => Math.round(value * 10_000) / 10_000;

describe('the committed gap reading', () => {
  it('reads the confirmed row from the committed matrix as 175 comments and 72 plus 70 true positives', () => {
    expect(GAP.version).toBe(READING_VERSION);
    expect(GAP.confirmed).toMatchObject({
      comments: 175,
      truePositives: 72,
      falsePositives: 103,
      falseNegatives: 101,
      goldens: 173,
      f1: 0.4138,
      coreComments: 175,
      coreTruePositives: 70,
      coreGoldens: 158,
      coreF1: 0.4204,
    });
  });

  it('quotes the prediction it is measured against and the signed miss', () => {
    expect(GAP.predicted).toMatchObject({
      comments: 171,
      truePositives: 73,
      f1: 0.4244,
      coreF1: 0.4316,
    });
    expect(GAP.gap).toEqual({
      f1: -0.0106,
      coreF1: -0.0112,
      comments: 4,
      truePositives: -1,
      coreTruePositives: -1,
    });
  });

  it('decomposes the miss into denominator and credit with the interaction named', () => {
    expect(GAP.decomposition.commentsOnly).toEqual({
      comments: 175,
      truePositives: 73,
      f1: 0.4195,
      delta: -0.0049,
    });
    expect(GAP.decomposition.creditOnly).toEqual({
      comments: 171,
      truePositives: 72,
      f1: 0.4186,
      delta: -0.0058,
    });
    expect(GAP.decomposition.interaction).toBe(0.0001);
    expect(
      rate(
        GAP.decomposition.commentsOnly.delta +
          GAP.decomposition.creditOnly.delta +
          GAP.decomposition.interaction,
      ),
    ).toBe(GAP.gap.f1);
  });

  it('measures the regeneration distance from the frozen prediction matrix as 31 of 50 pull requests', () => {
    expect(GAP.regeneration).toMatchObject({
      sameCount: 19,
      differentCount: 31,
      meanAbsDelta: 0.92,
      maxAbsDelta: 5,
      sharedPaths: 136,
      unionPaths: 210,
      pathJaccard: 0.6476,
      commentsOnPredictedPaths: 136,
      shareOnPredictedPaths: 0.7771,
    });
    expect(GAP.regeneration.rows).toHaveLength(50);
  });

  it('splits the judge credit rate by concern count: 32 of 53 folded against 52 of 122 single', () => {
    expect(GAP.folds).toMatchObject({
      sites: 53,
      concerns: 131,
      removed: 78,
      folded: { comments: 53, credited: 32, sumMatches: 35, truePositives: 32, creditRate: 0.6038 },
      single: {
        comments: 122,
        credited: 52,
        sumMatches: 57,
        truePositives: 43,
        creditRate: 0.4262,
      },
    });
  });

  it('recomputes the committed record from the prediction, the matrices, the flags and the corpus', () => {
    const reading = gapReading({
      prediction: PREDICTION,
      matrix: MATRIX,
      sourceMatrix: PREDICTION_MATRIX,
      flags: FLAGS,
      categories: goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments')),
    });
    expect(reading).toEqual(GAP);
    expect(assertGap(reading)).toContain('fold gap green');
  });
});

const SYNTHETIC = {
  prediction: {
    version: 'martian-agent-fold-v1',
    windows: [
      {
        window: 'file',
        comments: 2,
        truePositives: 2,
        goldens: 2,
        precision: 1,
        recall: 1,
        f1: 1,
        coreComments: 2,
        coreTruePositives: 1,
        coreGoldens: 1,
        corePrecision: 1,
        coreRecall: 1,
        coreF1: 0.6667,
      },
    ],
  },
  sourceMatrix: {
    prs: {
      'p#1': {
        tools: {
          'agentix-e': {
            rows: [
              { path: 'a.ts', line: 1, emitted: true, matches: [0] },
              { path: 'b.ts', line: 2, emitted: true, matches: [1] },
            ],
          },
        },
      },
    },
  },
  matrix: {
    prs: {
      'p#1': {
        tools: {
          'agentix-e': {
            rows: [
              { path: 'a.ts', line: 1, emitted: true, matches: [0] },
              { path: 'a.ts', line: 3, emitted: true, matches: [1] },
              { path: 'b.ts', line: 2, emitted: true, matches: [] },
            ],
          },
        },
      },
    },
  },
  flags: {
    version: 'martian-fold-flags-v1',
    measuredAt: '',
    run: '1',
    rule: 'synthetic',
    totals: { comments: 3, foldedSites: 1, foldedConcerns: 2, foldedRemoved: 1 },
    prs: { 'p#1': [2, 1, 1] },
  },
  categories: { 'p#1': ['bug', 'style'] },
};

describe('the gap reading on synthetic verdicts', () => {
  it('reads confirmed, predicted, gap, decomposition, regeneration and the split', () => {
    const reading = gapReading(SYNTHETIC);
    expect(reading.confirmed).toMatchObject({
      comments: 3,
      truePositives: 2,
      goldens: 2,
      f1: 0.8,
      coreTruePositives: 1,
      coreGoldens: 1,
      coreF1: 0.5,
    });
    expect(reading.predicted).toMatchObject({ comments: 2, truePositives: 2, f1: 1 });
    expect(reading.gap).toEqual({
      f1: -0.2,
      coreF1: -0.1667,
      comments: 1,
      truePositives: 0,
      coreTruePositives: 0,
    });
    expect(reading.decomposition).toEqual({
      commentsOnly: { comments: 3, truePositives: 2, f1: 0.8, delta: -0.2 },
      creditOnly: { comments: 2, truePositives: 2, f1: 1, delta: 0 },
      interaction: 0,
    });
    expect(reading.regeneration).toMatchObject({
      sameCount: 0,
      differentCount: 1,
      pathJaccard: 1,
      commentsOnPredictedPaths: 3,
      shareOnPredictedPaths: 1,
    });
    expect(reading.folds).toMatchObject({
      sites: 1,
      concerns: 2,
      removed: 1,
      folded: { comments: 1, credited: 1, creditRate: 1, truePositives: 1 },
      single: { comments: 2, credited: 1, creditRate: 0.5, truePositives: 1 },
    });
    expect(assertGap(reading)).toContain('fold gap green');
  });
});

function broken() {
  return structuredClone(gapReading(SYNTHETIC)) as unknown as {
    version: string;
    gap: { f1: number };
    decomposition: { interaction: number };
    regeneration: { differentCount: number; unionPaths: number };
    folds: { single: { comments: number }; removed: number };
    floors: { all: number; core: number };
    confirmed: { coreF1: number };
  };
}

describe('the gap reading refuses a record whose arithmetic does not add up', () => {
  const cases: Array<[string, (record: ReturnType<typeof broken>) => void, string]> = [
    ['an unknown version', (r) => (r.version = 'other'), 'unknown reading version'],
    [
      'a gap that is not the two readings',
      (r) => (r.gap.f1 += 0.01),
      'the gap is not the confirmed F1',
    ],
    [
      'a decomposition that does not sum',
      (r) => (r.decomposition.interaction += 0.01),
      'does not sum',
    ],
    [
      'counts that do not cover the pull requests',
      (r) => (r.regeneration.differentCount += 1),
      'cover every pull request',
    ],
    [
      'a path overlap that is not shared over union',
      (r) => (r.regeneration.unionPaths += 1),
      'path overlap',
    ],
    [
      'a split that does not cover the comments',
      (r) => (r.folds.single.comments -= 1),
      'concern split',
    ],
    ['fold counts that do not add up', (r) => (r.folds.removed += 1), 'do not add up'],
    ['a floor verdict the F1 denies', (r) => (r.floors.core = 0.7), 'claims a floor verdict'],
    [
      'a Core F1 that is not its own counts',
      (r) => (r.confirmed.coreF1 = 0.51),
      'Core F1 is not its own',
    ],
  ];
  for (const [name, mutate, message] of cases)
    it(`refuses ${name}`, () => {
      const record = broken();
      mutate(record);
      expect(() => assertGap(record)).toThrow(message);
    });
});

describe('fold flags are read from the run comment bodies', () => {
  const benchmarkData = {
    'p#1': {
      reviews: [
        { tool: 'other', review_comments: [{ body: 'x' }] },
        {
          tool: 'agentix-e',
          review_comments: [
            { body: 'one concern' },
            { body: 'anchor\n\nAlso at line 3: second\n\nAlso at lines 5-7: third' },
            { body: 'single' },
          ],
        },
      ],
    },
  };

  it('counts one plus the fold paragraphs as the concerns of each posted comment', () => {
    const flags = foldFlagsFrom({ benchmarkData, matrix: SYNTHETIC.matrix, run: '1' });
    expect(flags.prs['p#1']).toEqual([1, 3, 1]);
    expect(flags.totals).toEqual({
      comments: 3,
      foldedSites: 1,
      foldedConcerns: 3,
      foldedRemoved: 2,
    });
    expect(flags.run).toBe('1');
  });

  it('refuses benchmark data with no reviews or no agentix-e review', () => {
    expect(() => foldFlagsFrom({ benchmarkData: {}, matrix: SYNTHETIC.matrix, run: '1' })).toThrow(
      'holds no reviews',
    );
    expect(() =>
      foldFlagsFrom({
        benchmarkData: { 'p#1': { reviews: [{ tool: 'other', review_comments: [] }] } },
        matrix: SYNTHETIC.matrix,
        run: '1',
      }),
    ).toThrow('holds no agentix-e review');
  });

  it('refuses comment bodies whose count disagrees with the emitted matrix rows', () => {
    expect(() =>
      foldFlagsFrom({
        benchmarkData: { 'p#1': { reviews: [{ tool: 'agentix-e', review_comments: [] }] } },
        matrix: SYNTHETIC.matrix,
        run: '1',
      }),
    ).toThrow('review comments and 3 matrix rows');
  });
});
