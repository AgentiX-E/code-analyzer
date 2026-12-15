/**
 * **The defect-shape verdict applies the table §296 registered before the run, and refuses records that do not pair.**
 *
 * R-266 registered three bands - accept at `F1 ≥ 0.2840` with pool reach above `101`, reject at `F1 ≤ 0.2696` or no
 * gain with reach `≤ 101`, tie between - before dispatching `defect_shapes: on` on the same fifty pull requests, the
 * same judge, the same shipped five lanes and the same twelve-comment cap as the shipped confirmation. This file pins
 * the arithmetic over the records and the refusals that keep a mismatched pair from producing a verdict.
 */
import { describe, expect, it } from 'vitest';

import { defectShapeVerdictOf } from '../../../scripts/lib/defect-shape-verdict.mjs';

const ours = (overrides: Record<string, unknown> = {}) => ({
  tool: 'agentix-e',
  isOurs: true,
  candidates: 517,
  tp: 95,
  fp: 422,
  fn: 78,
  precision: 0.1838,
  recall: 0.5491,
  f1: 0.2754,
  f05: 0.212,
  f2: 0.3929,
  ...overrides,
});
const theirs = (overrides: Record<string, unknown> = {}) => ({
  tool: 'open-code-review-deepseek',
  isOurs: false,
  candidates: 524,
  tp: 93,
  fp: 431,
  fn: 80,
  precision: 0.1775,
  recall: 0.5376,
  f1: 0.2669,
  f05: 0.2049,
  f2: 0.3824,
  ...overrides,
});
const record = (
  our: Record<string, unknown>,
  their: Record<string, unknown>,
  configuration: Record<string, unknown> = {},
): any => ({
  corpus: { pullRequests: 50, goldens: 173 },
  judge: {
    model: 'deepseek-chat',
    endpoint: 'https://api.deepseek.com/v1',
    prompt: 'step3_judge_comments',
  },
  configuration: {
    remarks: 'off',
    source: 'recorded',
    breadth: 'shared',
    scope: 'pull-request',
    laneSet: 'shipped',
    ...configuration,
  },
  rows: [their, our],
});
const coverage = (overrides: Record<string, unknown> = {}) => ({
  poolRows: 676,
  emittedRows: 517,
  poolReachable: 101,
  emittedReachable: 98,
  poolScored: 98,
  emittedScored: 95,
  cappedOnly: 3,
  ...overrides,
});
const gap = (cov: Record<string, unknown>, extra: Record<string, unknown> = {}): any => ({
  version: 'martian-generation-gap-v1',
  corpus: { pullRequests: 50, goldens: 173 },
  coverage: {
    ours: cov,
    competitor: {
      poolRows: 524,
      emittedRows: 524,
      poolReachable: 93,
      emittedReachable: 93,
      poolScored: 93,
      emittedScored: 93,
      cappedOnly: 0,
    },
    partition: { both: 64, oursOnly: 37, competitorOnly: 29, neither: 43 },
  },
  lanes: [
    {
      lane: 'security',
      poolRows: 202,
      emittedRows: 174,
      poolReachable: 64,
      poolScored: 56,
      emittedScored: 53,
      exclusivePool: 46,
    },
  ],
  categories: [
    { category: 'bug', goldens: 94, both: 36, oursOnly: 21, competitorOnly: 18, neither: 19 },
  ],
  ...extra,
});

const baseline = () => record(ours(), theirs());
const sweep = (ourOverrides: Record<string, unknown> = {}, theirOverrides = {}) =>
  record(ours(ourOverrides), theirs(theirOverrides), { defectShapes: 'on' });

describe('the defect-shape verdict applies the registered table to the paired records', () => {
  it('rejects the sweep when F1 falls past the rejection line and the pool narrows', () => {
    const verdict = defectShapeVerdictOf({
      baselineRecord: baseline(),
      sweepRecord: sweep({
        candidates: 499,
        tp: 90,
        fp: 409,
        fn: 83,
        precision: 0.1804,
        recall: 0.5202,
        f1: 0.2679,
      }),
      baselineGap: gap(coverage()),
      sweepGap: gap(
        coverage({
          emittedRows: 499,
          poolReachable: 98,
          emittedReachable: 90,
          poolScored: 98,
          emittedScored: 90,
          cappedOnly: 8,
        }),
      ),
    });
    expect(verdict.version).toBe('martian-defect-shape-verdict-v1');
    expect(verdict.device).toEqual({ baseline: 'off', candidate: 'on' });
    expect(verdict.delta).toMatchObject({
      f1: -0.0075,
      candidates: -18,
      truePositives: -5,
      poolReachable: -3,
      emittedScored: -5,
    });
    expect(verdict.decision.verdict).toBe('reject');
    expect(verdict.decision.reasons.length).toBeGreaterThan(0);
    expect(verdict.lanes[0]?.['lane']).toBe('security');
  });

  it('accepts the sweep at the upper band and the wider pool', () => {
    const verdict = defectShapeVerdictOf({
      baselineRecord: baseline(),
      sweepRecord: sweep({
        candidates: 517,
        tp: 98,
        fp: 419,
        fn: 75,
        precision: 0.1896,
        recall: 0.5665,
        f1: 0.2841,
      }),
      baselineGap: gap(coverage()),
      sweepGap: gap(coverage({ poolReachable: 103, emittedReachable: 100, emittedScored: 98 })),
    });
    expect(verdict.decision.verdict).toBe('accept');
    expect(verdict.decision.next).toContain('promote the defect-shape sweep');
  });

  it('keeps the band between the lines as a tie rather than dressing it as a win', () => {
    const verdict = defectShapeVerdictOf({
      baselineRecord: baseline(),
      sweepRecord: sweep({
        candidates: 508,
        tp: 95,
        fp: 413,
        fn: 78,
        precision: 0.187,
        recall: 0.5491,
        f1: 0.279,
      }),
      baselineGap: gap(coverage()),
      sweepGap: gap(coverage({ emittedRows: 508, poolReachable: 101, emittedReachable: 98 })),
    });
    expect(verdict.decision.verdict).toBe('tie');
    expect(verdict.decision.reasons.length).toBeGreaterThan(0);
  });

  it('treats a wider pool without an F1 gain as a tie, and no gain with no wider pool as a rejection', () => {
    const flat = sweep({ candidates: 517, tp: 95, fp: 422, fn: 78, f1: 0.2754 });
    const widerReach = defectShapeVerdictOf({
      baselineRecord: baseline(),
      sweepRecord: flat,
      baselineGap: gap(coverage()),
      sweepGap: gap(coverage({ poolReachable: 103 })),
    });
    expect(widerReach.decision.verdict).toBe('tie');
    const sameReach = defectShapeVerdictOf({
      baselineRecord: baseline(),
      sweepRecord: flat,
      baselineGap: gap(coverage()),
      sweepGap: gap(coverage()),
    });
    expect(sameReach.decision.verdict).toBe('reject');
  });

  it('refuses records that do not pair on prompt device, lane set, scope, denominator or emitted rows', () => {
    expect(() =>
      defectShapeVerdictOf({
        baselineRecord: record(ours(), theirs(), { defectShapes: 'on' }),
        sweepRecord: sweep(),
        baselineGap: gap(coverage()),
        sweepGap: gap(coverage()),
      }),
    ).toThrow(/baseline record turned the defect-shape sweep on/u);
    expect(() =>
      defectShapeVerdictOf({
        baselineRecord: baseline(),
        sweepRecord: record(ours(), theirs(), { defectShapes: 'off' }),
        baselineGap: gap(coverage()),
        sweepGap: gap(coverage()),
      }),
    ).toThrow(/did not record defectShapes: on/u);
    expect(() =>
      defectShapeVerdictOf({
        baselineRecord: baseline(),
        sweepRecord: record(ours(), theirs(), { defectShapes: 'on', laneSet: 'wide' }),
        baselineGap: gap(coverage()),
        sweepGap: gap(coverage()),
      }),
    ).toThrow(/lane set/u);
    expect(() =>
      defectShapeVerdictOf({
        baselineRecord: baseline(),
        sweepRecord: record(ours(), theirs(), { defectShapes: 'on', scope: 'file' }),
        baselineGap: gap(coverage()),
        sweepGap: gap(coverage()),
      }),
    ).toThrow(/scope/u);
    expect(() =>
      defectShapeVerdictOf({
        baselineRecord: baseline(),
        sweepRecord: sweep(),
        baselineGap: gap(coverage()),
        sweepGap: gap(coverage({ emittedRows: 999 })),
      }),
    ).toThrow(/emitted rows/u);
    const wrongDenominator = { ...baseline(), corpus: { pullRequests: 50, goldens: 172 } };
    expect(() =>
      defectShapeVerdictOf({
        baselineRecord: wrongDenominator,
        sweepRecord: sweep(),
        baselineGap: gap(coverage()),
        sweepGap: gap(coverage()),
      }),
    ).toThrow(/denominator/u);
  });
});
