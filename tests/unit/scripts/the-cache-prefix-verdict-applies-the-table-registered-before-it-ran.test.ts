/**
 * **The cache-aligned-contract verdict applies the table §302 registered before the run and refuses records that do not pair.**
 *
 * R-269 registered three bands — accept at `cacheHitTokens >= 400,000` with at least `4×` the §297 baseline's cached
 * prompt tokens and emitted F1 at or above the shipped `0.3103`, reject at emitted F1 at or below `0.2965` or fewer
 * than `200,000` cached tokens, inconclusive between — before dispatching `cache_prefix: on` on the same fifty pull
 * requests, five shipped lanes, defect-shape sweep, scope and judge as the §297 shipped point. This file pins the
 * arithmetic and the refusals that keep a mismatched pair from producing a verdict.
 */
import { describe, expect, it } from 'vitest';

import {
  CACHE_PREFIX_VERDICT_TABLE,
  cachePrefixVerdictOf,
} from '../../../scripts/lib/cache-prefix-verdict.mjs';

const shippedOurs = (overrides: Record<string, unknown> = {}) => ({
  tool: 'agentix-e',
  isOurs: true,
  candidates: 478,
  tp: 101,
  fp: 377,
  fn: 72,
  precision: 0.2113,
  recall: 0.5838,
  f1: 0.3103,
  f05: 0.2422,
  f2: 0.4316,
  ...overrides,
});
const shippedTheirs = (overrides: Record<string, unknown> = {}) => ({
  tool: 'open-code-review-deepseek',
  isOurs: false,
  candidates: 524,
  tp: 91,
  fp: 433,
  fn: 82,
  precision: 0.1737,
  recall: 0.526,
  f1: 0.2611,
  ...overrides,
});
const record = (
  our: Record<string, unknown>,
  their: Record<string, unknown>,
  configuration: Record<string, unknown> = {},
) => ({
  measuredAt: '2026-12-15',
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
    defectShapes: 'on',
    contextProjection: 'off',
    ...configuration,
  },
  run: { id: '1', artifact: '2' },
  rows: [their, our],
});

const baseline = () => record(shippedOurs(), shippedTheirs(), { contextProjection: undefined });
const arm = (
  ourOverrides: Record<string, unknown> = {},
  theirOverrides: Record<string, unknown> = {},
  configuration: Record<string, unknown> = {},
) =>
  record(shippedOurs({ ...ourOverrides }), shippedTheirs(theirOverrides), {
    cachePrefix: 'on',
    ...configuration,
  });

const spend = (overrides: Record<string, unknown> = {}) => ({
  calls: 250,
  failures: 0,
  retries: 0,
  unpricedCalls: 0,
  promptTokens: 1000000,
  cacheHitTokens: 500000,
  cacheMissTokens: 500000,
  completionTokens: 150000,
  costUsd: 0.45,
  cacheNeutralUsd: 0.55,
  cacheHitRatio: 0.5,
  byTag: [
    {
      tag: 'review:security',
      calls: 50,
      promptTokens: 200000,
      cacheHitTokens: 100000,
      completionTokens: 30000,
      costUsd: 0.09,
    },
  ],
  ...overrides,
});

const harness = (
  overrides: Record<string, unknown> = {},
  configuration: Record<string, unknown> = {},
) => ({
  prsScored: 50,
  configuration: {
    cachePrefix: 'on',
    contextProjection: 'off',
    defectShapes: 'on',
    scope: 'pull-request',
    laneSet: 'shipped',
    ...configuration,
  },
  generationSpend: spend(overrides),
});

describe('the cache-prefix verdict applies the registered table to the paired records', () => {
  it('accepts a cache-aligned arm whose emitted point is not below the shipped point', () => {
    const verdict = cachePrefixVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm(),
      harnessRecord: harness(),
    });
    expect(verdict.decision.verdict).toBe('accept');
    expect(verdict.decision.reasons.join(' ')).toContain('500000 cached prompt tokens');
    expect(verdict.decision.next).toContain('promote cachePrefix');
    expect(verdict.table).toEqual(CACHE_PREFIX_VERDICT_TABLE);
    expect(verdict.cache.arm.cacheHitTokens).toBe(500000);
    expect(verdict.cache.deltaCachedTokens).toBe(402208);
    expect(verdict.cache.cachedTokensMultiple).toBe(5.11);
    expect(verdict.cache.spendDeltaUsd).toBe(-0.12752);
  });

  it('accepts at exactly the thresholds and rejects a regression past the registered line', () => {
    const edge = cachePrefixVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm({ f1: 0.3103 }),
      harnessRecord: harness({ cacheHitTokens: 400000, cacheMissTokens: 600000 }),
    });
    expect(edge.decision.verdict).toBe('accept');

    const regressed = cachePrefixVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm({ f1: 0.2965 }),
      harnessRecord: harness(),
    });
    expect(regressed.decision.verdict).toBe('reject');
    expect(regressed.decision.reasons.join(' ')).toContain('rejection line 0.2965');
  });

  it('rejects an arm that did not restore the reusable prefix even when its F1 holds', () => {
    const cold = cachePrefixVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm(),
      harnessRecord: harness({ cacheHitTokens: 199999, cacheMissTokens: 800001 }),
    });
    expect(cold.decision.verdict).toBe('reject');
    expect(cold.decision.reasons.join(' ')).toContain('below the rejection line 200000');
    expect(cold.decision.next).toContain('keep cachePrefix off');
  });

  it('calls an arm between the bands inconclusive rather than promoting it', () => {
    const f1Band = cachePrefixVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm({ f1: 0.303 }),
      harnessRecord: harness(),
    });
    expect(f1Band.decision.verdict).toBe('inconclusive');
    expect(f1Band.decision.reasons.join(' ')).toContain('between the rejection line');

    const cacheBand = cachePrefixVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm(),
      harnessRecord: harness({ cacheHitTokens: 300000, cacheMissTokens: 700000 }),
    });
    expect(cacheBand.decision.verdict).toBe('inconclusive');
    expect(cacheBand.decision.reasons.join(' ')).toContain('between the 200000 rejection line');
  });

  it('accepts the registered competitor-off arm, which carries only our row', () => {
    const singleArm = arm();
    singleArm.rows = [shippedOurs()];
    const verdict = cachePrefixVerdictOf({
      baselineRecord: baseline(),
      armRecord: singleArm,
      harnessRecord: harness(),
    });
    expect(verdict.decision.verdict).toBe('accept');
    expect(verdict.arms.competitor.arm).toBeNull();
    expect(verdict.arms.competitor.baseline.tool).toBe('open-code-review-deepseek');
  });

  it('refuses an arm record that carries no row for our reviewer', () => {
    const noOurs = arm();
    noOurs.rows = [shippedTheirs()];
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: noOurs,
        harnessRecord: harness(),
      }),
    ).toThrow(/carries no row for our reviewer/u);
  });

  it('refuses a baseline that ran the device or an arm that did not', () => {
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: record(shippedOurs(), shippedTheirs(), { cachePrefix: 'on' }),
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/baseline record ran cachePrefix/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm({}, {}, { cachePrefix: undefined }),
        harnessRecord: harness(),
      }),
    ).toThrow(/did not record cachePrefix: on/u);
  });

  it('refuses an arm that also ran the context projection', () => {
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm({}, {}, { contextProjection: 'on' }),
        harnessRecord: harness(),
      }),
    ).toThrow(/not off/u);
  });

  it('refuses a baseline that is not the registered shipped point', () => {
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: record(shippedOurs({ f1: 0.31 }), shippedTheirs(), {
          contextProjection: undefined,
        }),
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/not the registered shipped point/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: record(shippedOurs({ candidates: 477 }), shippedTheirs(), {
          contextProjection: undefined,
        }),
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/not the registered 478/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: record(shippedOurs({ tp: 100 }), shippedTheirs(), {
          contextProjection: undefined,
        }),
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/not the registered 101/u);
  });

  it('refuses records that differ in corpus, judge, sweep, lane set or scope', () => {
    const wrongCorpus = baseline();
    wrongCorpus.corpus = { pullRequests: 51, goldens: 173 };
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: wrongCorpus,
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/do not share one corpus denominator/u);

    const wrongJudge = baseline();
    wrongJudge.judge = { ...wrongJudge.judge, model: 'other' };
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: wrongJudge,
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/judge models differ/u);

    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm({}, {}, { defectShapes: 'off' }),
        harnessRecord: harness(),
      }),
    ).toThrow(/defect-shape sweep is not on/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm({}, {}, { laneSet: 'wide' }),
        harnessRecord: harness(),
      }),
    ).toThrow(/not shipped/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm({}, {}, { scope: 'file' }),
        harnessRecord: harness(),
      }),
    ).toThrow(/not pull-request/u);
  });

  it('refuses a harness record that does not describe the arm or does not add up', () => {
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({}, { cachePrefix: 'off' }),
      }),
    ).toThrow(/did not run cachePrefix: on/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({}, { contextProjection: 'on' }),
      }),
    ).toThrow(/did not run contextProjection: off/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({}, { defectShapes: 'off' }),
      }),
    ).toThrow(/defect-shape sweep/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({}, { scope: 'file' }),
      }),
    ).toThrow(/pull-request scope/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({}, { laneSet: 'wide' }),
      }),
    ).toThrow(/shipped lane set/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: { ...harness(), prsScored: 49 },
      }),
    ).toThrow(/scored 49 pull requests/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: { ...harness(), generationSpend: null },
      }),
    ).toThrow(/no generationSpend block/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({ cacheHitTokens: 400000 }),
      }),
    ).toThrow(/cache split does not add up/u);
    expect(() =>
      cachePrefixVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({ byTag: [{ calls: 1 }] }),
      }),
    ).toThrow(/carries no tag name/u);
  });
});
