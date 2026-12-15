/**
 * **The context-projection verdict applies the table §300 registered before the run and refuses records that do not pair.**
 *
 * R-268 registered three bands — accept at `savedTokens > 0` with at least one projected receipt and emitted F1 at or
 * above the shipped `0.3103`, reject at no saving or emitted F1 at or below `0.2965`, inconclusive between — before
 * dispatching `context_projection: on` on the same fifty pull requests, five shipped lanes, defect-shape sweep, scope
 * and judge as the §297 shipped point. This file pins the arithmetic and the refusals that keep a mismatched pair from
 * producing a verdict.
 */
import { describe, expect, it } from 'vitest';

import {
  CONTEXT_PROJECTION_VERDICT_TABLE,
  contextProjectionVerdictOf,
} from '../../../scripts/lib/context-projection-verdict.mjs';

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
    ...configuration,
  },
  run: { id: '1', artifact: '2' },
  rows: [their, our],
});

const baseline = () => record(shippedOurs(), shippedTheirs());
const arm = (
  ourOverrides: Record<string, unknown> = {},
  theirOverrides: Record<string, unknown> = {},
) =>
  record(shippedOurs({ ...ourOverrides }), shippedTheirs(theirOverrides), {
    contextProjection: 'on',
  });

const totals = (overrides: Record<string, unknown> = {}) => ({
  calls: 50,
  projected: 47,
  fallback: 3,
  originalBytes: 10000,
  projectedBytes: 8000,
  savedBytes: 2000,
  originalTokens: 2500,
  projectedTokens: 2000,
  savedTokens: 500,
  reasons: { projected: 47, 'not-smaller-bytes': 3 },
  ...overrides,
});

const harness = (
  overrides: Record<string, unknown> = {},
  configuration: Record<string, unknown> = {},
) => ({
  prsScored: 50,
  configuration: { contextProjection: 'on', ...configuration },
  contextProjection: totals(overrides),
});

describe('the context-projection verdict applies the registered table to the paired records', () => {
  it('accepts a saving arm whose emitted point is not below the shipped point', () => {
    const verdict = contextProjectionVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm(),
      harnessRecord: harness(),
    });
    expect(verdict.decision.verdict).toBe('accept');
    expect(verdict.decision.reasons.join(' ')).toContain('2000 bytes');
    expect(verdict.decision.next).toContain('promote contextProjection');
    expect(verdict.table).toEqual(CONTEXT_PROJECTION_VERDICT_TABLE);
    expect(verdict.projection).toEqual(totals());
  });

  it('accepts at exactly the shipped F1 threshold and rejects a regression past the registered line', () => {
    const equal = contextProjectionVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm({ f1: 0.3103 }),
      harnessRecord: harness(),
    });
    expect(equal.decision.verdict).toBe('accept');

    const regressed = contextProjectionVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm({ f1: 0.2965 }),
      harnessRecord: harness(),
    });
    expect(regressed.decision.verdict).toBe('reject');
    expect(regressed.decision.reasons.join(' ')).toContain('0.2965');
  });

  it('rejects an arm that saves nothing even when its F1 is above the shipped point', () => {
    const noSave = contextProjectionVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm({ f1: 0.32 }),
      harnessRecord: harness({
        projected: 0,
        fallback: 50,
        projectedBytes: 10000,
        savedBytes: 0,
        projectedTokens: 2500,
        savedTokens: 0,
      }),
    });
    expect(noSave.decision.verdict).toBe('reject');
    expect(noSave.decision.reasons.join(' ')).toContain('0 bytes');
  });

  it('accepts the registered competitor-off arm, which carries only our row', () => {
    const singleArm = arm();
    singleArm.rows = [shippedOurs()];
    const verdict = contextProjectionVerdictOf({
      baselineRecord: baseline(),
      armRecord: singleArm,
      harnessRecord: harness(),
    });
    expect(verdict.decision.verdict).toBe('accept');
    expect(verdict.arms.competitor.arm).toBeNull();
    expect(verdict.arms.competitor.baseline.tool).toBe('open-code-review-deepseek');
  });

  it('calls an F1 between the bands inconclusive rather than promoting it', () => {
    const verdict = contextProjectionVerdictOf({
      baselineRecord: baseline(),
      armRecord: arm({ f1: 0.303 }),
      harnessRecord: harness(),
    });
    expect(verdict.decision.verdict).toBe('inconclusive');
    expect(verdict.decision.next).toContain('no promotion');
  });
});

describe('the context-projection verdict refuses records that do not pair', () => {
  it('refuses an arm record that carries no row for our reviewer', () => {
    const noOurs = arm();
    noOurs.rows = [shippedTheirs()];
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: noOurs,
        harnessRecord: harness(),
      }),
    ).toThrow(/carries no row for our reviewer/u);
  });

  it('refuses a baseline that ran the projection or an arm that did not', () => {
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: record(shippedOurs(), shippedTheirs(), { contextProjection: 'on' }),
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/baseline record ran contextProjection/u);
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: record(shippedOurs(), shippedTheirs(), { contextProjection: 'off' }),
        harnessRecord: harness(),
      }),
    ).toThrow(/did not record contextProjection: on/u);
  });

  it('refuses a baseline that is not the registered §297 shipped point', () => {
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: record(shippedOurs({ f1: 0.2754 }), shippedTheirs()),
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/not the registered shipped point/u);
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: record(shippedOurs({ candidates: 517 }), shippedTheirs()),
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/not the registered 478/u);
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: record(shippedOurs({ tp: 95 }), shippedTheirs()),
        armRecord: arm(),
        harnessRecord: harness(),
      }),
    ).toThrow(/not the registered 101/u);
  });

  it('refuses a corpus, judge, sweep, lane set or scope that differs between the arms', () => {
    const otherCorpus = arm();
    otherCorpus.corpus = { pullRequests: 12, goldens: 40 };
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: otherCorpus,
        harnessRecord: harness(),
      }),
    ).toThrow(/share one corpus denominator/u);

    const otherJudge = arm();
    otherJudge.judge = { ...otherJudge.judge, model: 'another-model' };
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: otherJudge,
        harnessRecord: harness(),
      }),
    ).toThrow(/judge models differ/u);

    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: record(shippedOurs(), shippedTheirs(), {
          contextProjection: 'on',
          defectShapes: 'off',
        }),
        harnessRecord: harness(),
      }),
    ).toThrow(/defect-shape sweep is not on/u);

    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: record(shippedOurs(), shippedTheirs(), {
          contextProjection: 'on',
          laneSet: 'wide',
        }),
        harnessRecord: harness(),
      }),
    ).toThrow(/lane set/u);

    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: record(shippedOurs(), shippedTheirs(), {
          contextProjection: 'on',
          scope: 'file',
        }),
        harnessRecord: harness(),
      }),
    ).toThrow(/scope/u);
  });

  it('refuses a harness record whose projection totals do not cover or add up', () => {
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({}, { contextProjection: 'off' }),
      }),
    ).toThrow(/harness record did not run contextProjection: on/u);
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: {
          prsScored: 50,
          configuration: { contextProjection: 'on' },
          contextProjection: null,
        },
      }),
    ).toThrow(/no contextProjection receipt totals/u);
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({ calls: 49 }),
      }),
    ).toThrow(/49 calls for 50 pull requests/u);
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({ fallback: 4 }),
      }),
    ).toThrow(/do not sum to the calls/u);
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({ savedBytes: 1999 }),
      }),
    ).toThrow(/saved byte total/u);
    expect(() =>
      contextProjectionVerdictOf({
        baselineRecord: baseline(),
        armRecord: arm(),
        harnessRecord: harness({ savedTokens: 499 }),
      }),
    ).toThrow(/saved token total/u);
  });
});
