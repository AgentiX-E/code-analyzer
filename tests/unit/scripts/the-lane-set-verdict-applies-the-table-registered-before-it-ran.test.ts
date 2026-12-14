/**
 * **The lane-set verdict applies the table §294 registered before the run, and refuses records that do not pair.**
 *
 * R-265 registered three bands - accept at `F1 ≥ 0.2840` with pool reach above `101`, reject at `F1 ≤ 0.2696` or no
 * gain with reach `≤ 101`, tie between - before dispatching `lane_set: wide` on the same fifty pull requests, the same
 * judge and the same twelve-comment cap as the shipped confirmation. This file pins the arithmetic over the records:
 * the paired delta, the band each boundary lands in, and the refusals that keep a mismatched pair (a wide record whose
 * lane set says shipped, a gap whose emitted rows disagree with the board record beside it) from producing a verdict.
 */
import { describe, expect, it } from 'vitest';

import { laneSetVerdictOf } from '../../../scripts/lib/lane-set-verdict.mjs';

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
  f05: 0.2075,
  f2: 0.3778,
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
  f05: 0.2044,
  f2: 0.3762,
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
      lane: 'behaviour',
      poolRows: 46,
      emittedRows: 35,
      poolReachable: 6,
      poolScored: 3,
      emittedScored: 2,
      exclusivePool: 3,
    },
  ],
  categories: [
    { category: 'bug', goldens: 94, both: 33, oursOnly: 20, competitorOnly: 22, neither: 19 },
  ],
  ...extra,
});

const baseline = () => record(ours(), theirs());

describe('the lane-set verdict applies the registered table to the paired records', () => {
  it('rejects the wide arm when its F1 falls past the rejection line and its pool narrows', () => {
    const wide = record(
      ours({
        candidates: 499,
        tp: 90,
        fp: 409,
        fn: 83,
        precision: 0.1804,
        recall: 0.5202,
        f1: 0.2679,
      }),
      theirs({ tp: 94, fp: 430, fn: 79, precision: 0.1794, recall: 0.5434, f1: 0.2697 }),
      { laneSet: 'wide' },
    );
    const wideGap = gap(
      coverage({
        poolRows: 708,
        emittedRows: 499,
        poolReachable: 98,
        emittedReachable: 90,
        poolScored: 98,
        emittedScored: 90,
        cappedOnly: 8,
      }),
    );
    const verdict = laneSetVerdictOf({
      baselineRecord: baseline(),
      wideRecord: wide,
      baselineGap: gap(coverage()),
      wideGap,
    });
    expect(verdict.version).toBe('martian-lane-set-verdict-v1');
    expect(verdict.device).toEqual({ baseline: 'shipped', candidate: 'wide' });
    expect(verdict.delta).toMatchObject({
      f1: -0.0075,
      candidates: -18,
      truePositives: -5,
      poolReachable: -3,
      emittedScored: -5,
    });
    expect(verdict.decision.verdict).toBe('reject');
    expect(verdict.decision.reasons.length).toBeGreaterThan(0);
    expect(verdict.lanes[0]?.['lane']).toBe('behaviour');
  });

  it('accepts the wide arm at the upper band and the wider pool', () => {
    const wide = record(
      ours({
        candidates: 517,
        tp: 98,
        fp: 419,
        fn: 75,
        precision: 0.1896,
        recall: 0.5665,
        f1: 0.2841,
      }),
      theirs(),
      { laneSet: 'wide' },
    );
    const verdict = laneSetVerdictOf({
      baselineRecord: baseline(),
      wideRecord: wide,
      baselineGap: gap(coverage()),
      wideGap: gap(coverage({ poolReachable: 103, emittedReachable: 100, emittedScored: 98 })),
    });
    expect(verdict.decision.verdict).toBe('accept');
  });

  it('keeps the band between the lines as a tie rather than dressing it as a win', () => {
    const wide = record(
      ours({
        candidates: 508,
        tp: 95,
        fp: 413,
        fn: 78,
        precision: 0.187,
        recall: 0.5491,
        f1: 0.279,
      }),
      theirs(),
      { laneSet: 'wide' },
    );
    const verdict = laneSetVerdictOf({
      baselineRecord: baseline(),
      wideRecord: wide,
      baselineGap: gap(coverage()),
      wideGap: gap(coverage({ emittedRows: 508, poolReachable: 101, emittedReachable: 98 })),
    });
    expect(verdict.decision.verdict).toBe('tie');
    expect(verdict.decision.reasons.length).toBeGreaterThan(0);
  });

  it('treats a wider pool without an F1 gain as a tie, and no gain with no wider pool as a rejection', () => {
    const flat = record(ours({ candidates: 517, tp: 95, fp: 422, fn: 78, f1: 0.2754 }), theirs(), {
      laneSet: 'wide',
    });
    const widerReach = laneSetVerdictOf({
      baselineRecord: baseline(),
      wideRecord: flat,
      baselineGap: gap(coverage()),
      wideGap: gap(coverage({ poolReachable: 103 })),
    });
    expect(widerReach.decision.verdict).toBe('tie');
    const sameReach = laneSetVerdictOf({
      baselineRecord: baseline(),
      wideRecord: flat,
      baselineGap: gap(coverage()),
      wideGap: gap(coverage()),
    });
    expect(sameReach.decision.verdict).toBe('reject');
  });

  it('refuses records that do not pair on lane set, denominator or emitted rows', () => {
    expect(() =>
      laneSetVerdictOf({
        baselineRecord: baseline(),
        wideRecord: record(ours(), theirs(), { laneSet: 'shipped' }),
        baselineGap: gap(coverage()),
        wideGap: gap(coverage()),
      }),
    ).toThrow(/lane set/u);
    expect(() =>
      laneSetVerdictOf({
        baselineRecord: baseline(),
        wideRecord: record(ours(), theirs(), { laneSet: 'wide' }),
        baselineGap: gap(coverage()),
        wideGap: gap(coverage({ emittedRows: 999 })),
      }),
    ).toThrow(/emitted rows/u);
    const wrongDenominator = { ...baseline(), corpus: { pullRequests: 50, goldens: 172 } };
    expect(() =>
      laneSetVerdictOf({
        baselineRecord: wrongDenominator,
        wideRecord: record(ours(), theirs(), { laneSet: 'wide' }),
        baselineGap: gap(coverage()),
        wideGap: gap(coverage()),
      }),
    ).toThrow(/denominator|goldens/u);
  });
});
