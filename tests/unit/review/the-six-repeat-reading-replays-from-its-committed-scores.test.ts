// The ReviewBench six-repeat reading is committed as scoring inputs, not only as a summary.
//
// Run 51199741713 bought six reviewer repeats and a frozen-findings re-judge on the canonical three-PR slice. The
// summary JSON under benchmarks/reviewbench/51199741713/repeats.json is what the iteration report quotes; this suite
// re-reads the six committed scoring files and the two details sidecars through the same pure functions the workflow
// ran so the quoted spread is a function of the committed files.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  compareReviewBenchRejudge,
  summarizeReviewBenchRepeats,
} from '../../../packages/intelligence/src/review/reviewbench.js';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const DIR = join(ROOT, 'benchmarks', 'reviewbench', '51199741713');

function read(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, name), 'utf8')) as unknown;
}

type Stat = {
  values: number[];
  n: number;
  mean: number;
  min: number;
  max: number;
  range: number;
  sd: number;
};

const committed = read('repeats.json') as {
  repeats: number;
  judge: {
    matcherModel: string;
    classifierModel: string;
    hashes: Record<string, string>;
  };
  perRepeat: unknown[];
  aggregate: {
    macro: {
      grounded: { f1: Stat };
      augmented: { precision: Stat; recall: Stat; f1: Stat };
    };
    micro: { augmented: { f1: Stat } };
  };
  judgeRepeat: {
    first: string;
    second: string;
    comparison: Record<string, unknown>;
  };
};

const scoring = [1, 2, 3, 4, 5, 6].map(
  (repeat) =>
    read(`r${repeat}/scoring/results.json`) as {
      eval_config: {
        golden_hash: string;
        classifier_prompt_hash: string;
        matcher_prompt_hash: string;
        evaluated_prs_hash: string;
        classifier_model: string;
        matcher_model: string;
      };
    },
);

describe('the six-repeat reading replays from its committed scores', () => {
  it('rebuilds the committed summary from the six scoring files through the pure estimator', () => {
    const summary = summarizeReviewBenchRepeats(scoring);
    expect(summary).toMatchObject({
      repeats: 6,
      judge: committed.judge,
      perRepeat: committed.perRepeat,
      aggregate: committed.aggregate,
    });
  });

  it('finds one judge configuration across all six repeats', () => {
    const hashes = new Set(
      scoring.map((result) =>
        JSON.stringify([
          result.eval_config.golden_hash,
          result.eval_config.classifier_prompt_hash,
          result.eval_config.matcher_prompt_hash,
          result.eval_config.evaluated_prs_hash,
        ]),
      ),
    );
    expect(hashes.size).toBe(1);
    const first = scoring[0]!;
    expect(committed.judge.hashes).toEqual({
      goldenHash: first.eval_config.golden_hash,
      classifierPromptHash: first.eval_config.classifier_prompt_hash,
      matcherPromptHash: first.eval_config.matcher_prompt_hash,
      evaluatedPrsHash: first.eval_config.evaluated_prs_hash,
    });
    expect(committed.judge.classifierModel).toBe(first.eval_config.classifier_model);
    expect(committed.judge.matcherModel).toBe(first.eval_config.matcher_model);
  });

  it('replays the frozen re-judge as fourteen identical findings and no change', () => {
    const comparison = compareReviewBenchRejudge(
      read('r1/scoring/results.details.json'),
      read('r1-rejudge/scoring/results.details.json'),
    );
    expect(comparison).toEqual(committed.judgeRepeat.comparison);
    expect(comparison).toEqual({ prs: 3, findings: 14, identical: 14, changed: 0, changes: [] });
  });

  it('keeps the measured spread, the spend and the constant golden count', () => {
    const f1 = committed.aggregate.macro.augmented.f1;
    expect(f1.mean).toBeCloseTo(0.2741228847, 9);
    expect(f1.min).toBeCloseTo(0.16958216, 9);
    expect(f1.max).toBeCloseTo(0.414025684, 9);
    expect(f1.range).toBeCloseTo(0.244443524, 9);
    expect(f1.sd).toBeCloseTo(0.091481946, 9);
    expect(committed.aggregate.macro.grounded.f1.mean).toBeCloseTo(0.1221524717, 9);
    expect(committed.aggregate.micro.augmented.f1.mean).toBeCloseTo(0.2712885352, 9);
    expect(committed.aggregate.micro.augmented.f1.range).toBeCloseTo(0.2835420394, 9);
    const repeats = committed.perRepeat as {
      costUsd: number;
      goldenTp: number;
      candidates: number;
    }[];
    expect(repeats.reduce((sum, repeat) => sum + repeat.costUsd, 0)).toBeCloseTo(0.560259, 9);
    expect(repeats.every((repeat) => repeat.goldenTp === 28)).toBe(true);
    expect(repeats.map((repeat) => repeat.candidates)).toEqual([14, 16, 17, 16, 14, 16]);
  });
});
