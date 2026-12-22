// A repeated-run summary reports the mean and the range, and a re-judge names every finding that moved (R-291)
//
// **The user story.** *One run of a slice at temperature 0.1 is one sample.* R-290 measured the same 3-PR slice three
// times and got augmented macro precision/recall 0.5/0.203704, 0.111111/0.133333 and 0.333333/0.120370 — one finding
// was judged TP once and FP twice. This module turns N judge result files into per-repeat metrics, a mean/min/max/sd
// summary, a check that one judge configuration scored every repeat, and a per-finding comparison for the frozen
// re-judge that separates judge variance from reviewer variance.

import { describe, expect, it } from 'vitest';

import {
  ReviewBenchProtocolError,
  compareReviewBenchRejudge,
  parseReviewBenchTemperature,
  summarizeReviewBenchRepeats,
} from '../../../packages/intelligence/src/review/reviewbench.js';

function overall(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    grounded_precision: 0.5,
    grounded_recall: 0.2,
    augmented_precision: 0.6,
    augmented_recall: 0.3,
    novel_tp_count: 2,
    novel_tp_yield: 0.5,
    candidate_count: 10,
    golden_tp_count: 28,
    matched_count: 4,
    matched_tp_count: 2,
    unmatched_count: 6,
    unmatched_tp_count: 2,
    unmatched_fp_count: 4,
    golden_covered_count: 2,
    ...overrides,
  };
}

/** One judge results.json with the fields the summary reads and nothing else. */
function results(options: {
  macro?: Record<string, unknown>;
  micro?: Record<string, unknown>;
  cost?: number;
  time?: number;
  hash?: string;
}): Record<string, unknown> {
  return {
    macro: { overall: overall(options.macro) },
    micro: { overall: overall(options.micro ?? options.macro) },
    candidate_usage: { total: { cost_usd: options.cost ?? 0.2, time_in_ms: options.time ?? 1000 } },
    eval_config: {
      golden_hash: 'golden-hash',
      classifier_model: 'deepseek/deepseek-v4-flash',
      classifier_prompt_hash: 'classifier-hash',
      matcher_model: 'deepseek/deepseek-v4-flash',
      matcher_prompt_hash: 'matcher-hash',
      evaluated_prs_hash: options.hash ?? 'prs-hash',
    },
  };
}

describe('a repeat summary keeps every sample and states their spread', () => {
  it('computes each repeat, its F1, and the mean, range and sample standard deviation', () => {
    const summary = summarizeReviewBenchRepeats([
      results({
        macro: { augmented_precision: 0.6, augmented_recall: 0.3 },
        micro: { augmented_precision: 0.4, augmented_recall: 0.2 },
        cost: 0.21,
        time: 900,
      }),
      results({
        macro: { augmented_precision: 0.3, augmented_recall: 0.2 },
        micro: { augmented_precision: 0.3, augmented_recall: 0.2 },
        cost: 0.31,
        time: 1200,
      }),
      results({
        macro: { augmented_precision: 0.0, augmented_recall: 0.0 },
        micro: { augmented_precision: 0.0, augmented_recall: 0.0 },
        cost: 0.11,
        time: 600,
      }),
    ]);

    expect(summary.repeats).toBe(3);
    expect(summary.perRepeat.map((repeat) => repeat.repeat)).toEqual([1, 2, 3]);

    // F1 is the harmonic mean of precision and recall: 2PR / (P + R)
    const first = summary.perRepeat[0]!;
    expect(first.macro.augmented.precision).toBeCloseTo(0.6, 12);
    expect(first.macro.augmented.recall).toBeCloseTo(0.3, 12);
    expect(first.macro.augmented.f1).toBeCloseTo((2 * 0.6 * 0.3) / 0.9, 12);
    expect(first.micro.augmented.precision).toBeCloseTo(0.4, 12);
    expect(first.matchedTp).toBe(2);
    expect(first.matchedFp).toBe(2);
    expect(first.novelTp).toBe(2);
    expect(first.novelFp).toBe(4);
    expect(first.costUsd).toBe(0.21);
    expect(first.timeMs).toBe(900);

    const f1 = summary.aggregate.macro.augmented.f1;
    expect(f1.values).toHaveLength(3);
    expect(f1.mean).toBeCloseTo((0.4 + 0.24 + 0) / 3, 12);
    expect(f1.min).toBe(0);
    expect(f1.max).toBeCloseTo(0.4, 12);
    expect(f1.range).toBeCloseTo(0.4, 12);
    // sample standard deviation (n - 1), not the population's
    const mean = f1.mean as number;
    const variance =
      f1.values.reduce<number>((sum, value) => sum + ((value as number) - mean) ** 2, 0) / 2;
    expect(f1.sd).toBeCloseTo(Math.sqrt(variance), 12);
    expect(summary.aggregate.macro.grounded.precision.mean).toBeCloseTo(0.5, 12);
    expect(summary.aggregate.costUsd).toEqual({
      values: [0.21, 0.31, 0.11],
      n: 3,
      mean: 0.21,
      min: 0.11,
      max: 0.31,
      range: 0.2,
      sd: 0.1,
    });
    expect(summary.judge).toEqual({
      matcherModel: 'deepseek/deepseek-v4-flash',
      classifierModel: 'deepseek/deepseek-v4-flash',
      hashes: {
        goldenHash: 'golden-hash',
        classifierPromptHash: 'classifier-hash',
        matcherPromptHash: 'matcher-hash',
        evaluatedPrsHash: 'prs-hash',
      },
    });
  });

  it('keeps an undefined precision undefined rather than turning it into zero', () => {
    const summary = summarizeReviewBenchRepeats([
      results({
        macro: {
          grounded_precision: null,
          grounded_recall: 0,
          augmented_precision: null,
          augmented_recall: 0,
          candidate_count: 0,
        },
      }),
      results({
        macro: { grounded_precision: 0.5, grounded_recall: 0.25 },
      }),
    ]);
    const precision = summary.aggregate.macro.grounded.precision;
    expect(precision.values).toEqual([null, 0.5]);
    expect(precision.n).toBe(1);
    expect(precision.mean).toBe(0.5);
    expect(summary.perRepeat[0]?.macro.grounded.f1).toBeNull();
    expect(summary.perRepeat[1]?.macro.grounded.f1).toBeCloseTo((2 * 0.5 * 0.25) / 0.75, 12);
  });

  it('refuses a repeat scored under another judge or another slice', () => {
    expect(() =>
      summarizeReviewBenchRepeats([results({}), results({ hash: 'other-prs-hash' })]),
    ).toThrow(/(judge configuration|evaluated_prs_hash|one configuration)/i);
  });

  it('refuses an unreadable result rather than printing empty statistics', () => {
    expect(() => summarizeReviewBenchRepeats([])).toThrow(ReviewBenchProtocolError);
    expect(() => summarizeReviewBenchRepeats([{}])).toThrow(ReviewBenchProtocolError);
    expect(() =>
      summarizeReviewBenchRepeats([results({ macro: { augmented_precision: 'half' } })]),
    ).toThrow(ReviewBenchProtocolError);
    expect(() =>
      summarizeReviewBenchRepeats([results({ macro: { matched_tp_count: 5, matched_count: 4 } })]),
    ).toThrow(ReviewBenchProtocolError);
  });
});

describe('a temperature is parsed strictly, never clamped', () => {
  it('reads an absent or blank value as unpinned', () => {
    expect(parseReviewBenchTemperature(undefined)).toBeUndefined();
    expect(parseReviewBenchTemperature('  ')).toBeUndefined();
  });

  it('reads every value in the wire range unchanged', () => {
    expect(parseReviewBenchTemperature('0')).toBe(0);
    expect(parseReviewBenchTemperature('0.1')).toBe(0.1);
    expect(parseReviewBenchTemperature('2')).toBe(2);
  });

  it('refuses a malformed or out-of-range value with the variable named', () => {
    for (const bad of ['hot', '-0.01', '2.01', 'NaN', 'Infinity']) {
      expect(() => parseReviewBenchTemperature(bad)).toThrow(/REVIEWBENCH_TEMPERATURE/);
      expect(() => parseReviewBenchTemperature(bad)).toThrow(ReviewBenchProtocolError);
    }
  });
});

describe('a re-judge of frozen findings names every classification that moved', () => {
  const detail = (status: string, golden?: number): Record<string, unknown> => ({
    file: 'src/a.ts',
    start_line: 10,
    end_line: 10,
    message: 'the same sentence, frozen',
    status,
    ...(golden === undefined ? {} : { matched_golden_index: golden }),
  });
  const sidecar = (findings: unknown[]): unknown => [
    { pr_key: 'acme_project_1-aaaaaaaa', candidate_findings: findings },
  ];

  it('counts identical and changed classifications over the same finding list', () => {
    const first = sidecar([detail('matched_tp', 2), detail('novel_tp'), detail('matched_fp', 3)]);
    const second = sidecar([detail('matched_tp', 2), detail('novel_fp'), detail('matched_fp', 4)]);
    const comparison = compareReviewBenchRejudge(first, second);
    expect(comparison.prs).toBe(1);
    expect(comparison.findings).toBe(3);
    expect(comparison.identical).toBe(1);
    expect(comparison.changed).toBe(2);
    expect(comparison.changes).toEqual([
      {
        prKey: 'acme_project_1-aaaaaaaa',
        index: 1,
        file: 'src/a.ts',
        startLine: 10,
        first: 'novel_tp',
        second: 'novel_fp',
      },
      {
        prKey: 'acme_project_1-aaaaaaaa',
        index: 2,
        file: 'src/a.ts',
        startLine: 10,
        first: 'matched_fp@3',
        second: 'matched_fp@4',
      },
    ]);
  });

  it('refuses two sidecars that are not the same frozen findings', () => {
    const first = sidecar([detail('novel_tp')]);
    const otherMessage = sidecar([{ ...detail('novel_tp'), message: 'a different sentence' }]);
    const otherLength = sidecar([detail('novel_tp'), detail('novel_tp')]);
    const otherPr = [
      { pr_key: 'acme_project_2-bbbbbbbb', candidate_findings: [detail('novel_tp')] },
    ];
    expect(() => compareReviewBenchRejudge(first, otherMessage)).toThrow(ReviewBenchProtocolError);
    expect(() => compareReviewBenchRejudge(first, otherLength)).toThrow(ReviewBenchProtocolError);
    expect(() => compareReviewBenchRejudge(first, otherPr)).toThrow(ReviewBenchProtocolError);
  });
});

describe('a six-repeat extension keeps all six samples in the dispersion', () => {
  it('reports six repeats, the sample standard deviation over five degrees of freedom and the full range', () => {
    const precisions = [0.6, 0.5, 0.4, 0.3, 0.2, 0.1];
    const summary = summarizeReviewBenchRepeats(
      precisions.map((augmented_precision) =>
        results({ macro: { augmented_precision, augmented_recall: 0.2 } }),
      ),
    );
    expect(summary.repeats).toBe(6);
    expect(summary.perRepeat.map((repeat) => repeat.repeat)).toEqual([1, 2, 3, 4, 5, 6]);
    const f1 = summary.aggregate.macro.augmented.f1;
    const expected = precisions.map((precision) => (2 * precision * 0.2) / (precision + 0.2));
    const expectedMean = expected.reduce((sum, value) => sum + value, 0) / expected.length;
    const variance =
      expected.reduce<number>((sum, value) => sum + (value - expectedMean) ** 2, 0) / 5;
    expect(f1.values).toHaveLength(6);
    expect(f1.mean).toBeCloseTo(expectedMean, 12);
    expect(f1.min).toBeCloseTo(expected[5]!, 12);
    expect(f1.max).toBeCloseTo(expected[0]!, 12);
    expect(f1.range).toBeCloseTo(expected[0]! - expected[5]!, 12);
    expect(f1.sd).toBeCloseTo(Math.sqrt(variance), 12);
  });
});
