// A cut is a direction and not a size: the instrument that says so, and the refusals it has to survive.
//
// **The finding under test.** §268 refused a promotion by projecting a cut of one emission (`+0.0074` against a bar of
// `0.0281`). Two committed dispatches on the same fifty pull requests - one at budget 12, one at 20 - make that projection
// checkable, and the check says a cut **over-predicts** the dispatch: `+0.0249` projected, `+0.0080` measured, 3.1x.
//
// **What these cases are for.** The claim is a comparison of two deltas, so every case here is about the comparison
// surviving an edit that would make the file say something its numbers no longer support: arms that are not paired, a cut
// that is not above the dispatch, a verdict that is not the rule.

import { describe, expect, it } from 'vitest';

import { assertDispatchCheck, dispatchCheck } from '../../../scripts/aacr-dispatch-check.mjs';

interface Row {
  readonly pr: string;
  readonly path?: string;
  readonly category?: string;
  readonly score?: number;
  readonly matchedGoldens?: readonly number[];
}

/** An arm: `pullRequests` rows, `perPull` comments each, and the indices of those comments the judge credited. */
function arm(options: {
  readonly rows: number;
  readonly perPull: number;
  readonly credited: (at: number, row: number) => boolean;
  readonly goldensPerRow?: number;
  readonly runId: string;
  readonly budget: number;
}): Record<string, unknown> {
  const { rows, perPull, credited, goldensPerRow = 1, runId, budget } = options;
  const goldensByPull: Record<string, number> = {};
  const rankedFindings: Row[] = [];
  for (let row = 0; row < rows; row += 1) {
    const pr = `https://example.test/pull/${String(row)}`;
    goldensByPull[pr] = goldensPerRow;
    for (let at = 0; at < perPull; at += 1) {
      rankedFindings.push({
        pr,
        path: 'src/a.ts',
        category: 'bug',
        // **Descending**, so rank and index are the same number and a budget of twelve keeps the first twelve.
        score: (perPull - at) / perPull,
        // **Two claimants and two goldens, with a different golden each** - one golden can be credited to one comment, so a
        // fixture where both claimants name index 0 would price the second comment at nothing however it was ranked.
        matchedGoldens: credited(at, row) ? [at === 0 ? 0 : 1] : [],
      });
    }
  }
  return {
    goldensByPull,
    rankedFindings,
    judge: { model: 'synthetic', prompt: 'a-test' },
    provenance: { runId },
    pullRequestArm: { budgetPerPullRequest: budget },
  };
}

/** The rule the repository has written down, at the resolution it is written at. */
const RULE = { version: 1, minimumDelta: 0.0281 };

/** A bar low enough that the measured step clears it, which is what makes the verdict a decision rather than a word. */
const LENIENT = { version: 1, minimumDelta: 0.001 };

/**
 * **Arm A credits its last comment on every row; arm B credits its last comment on five rows only.**
 *
 * So the cut of A's own list at twenty finds thirty credits it did not have at twelve, while a dispatch at twenty finds
 * five - which is the shape the instrument exists to tell apart.
 */
function fixture(): { twelve: Record<string, unknown>; twenty: Record<string, unknown> } {
  return {
    twelve: arm({
      rows: 30,
      perPull: 14,
      credited: (at) => at === 0 || at === 13,
      // **Two goldens per row**, because one golden can be credited to one comment: with a single golden the second
      // claimant would add a comment and no credit, and a budget of twenty would look like a loss by construction.
      goldensPerRow: 2,
      runId: 'a',
      budget: 12,
    }),
    twenty: arm({
      rows: 30,
      perPull: 14,
      credited: (at, row) => at === 0 || (at === 13 && row < 5),
      goldensPerRow: 2,
      runId: 'b',
      budget: 20,
    }),
  };
}

const operatingPoint = {
  rowSet: { pullRequests: 161, goldens: 1343 },
  sweep: [
    { cut: 'drop:test+drop-path:test+budget:12', f1: 0.4031 },
    { cut: 'drop:test+drop-path:test+budget:20', f1: 0.4105 },
  ],
};

function reading() {
  const { twelve, twenty } = fixture();
  return dispatchCheck({ twelve, twenty, operatingPoint, rule: RULE });
}

describe('the step, priced twice on the same rows', () => {
  it('runs the two arms through one record loader and reports paired rows and goldens', () => {
    const result = reading();
    expect(result.rows.pullRequests).toBe(30);
    expect(result.rows.goldens).toBe(60);
    expect(result.version).toBe('aacr-dispatch-check-v1');
  });

  it('scores the four points from their own counts, at the budgets their names claim', () => {
    const { arms } = reading();
    expect(arms.cutTwelve.budget).toBe(12);
    expect(arms.cutTwenty.budget).toBe(20);
    // Twelve comments on each of thirty rows, one credited each: `2·30/(360+60)`.
    expect(arms.cutTwelve.emitted).toBe(360);
    expect(arms.cutTwelve.truePositives).toBe(30);
    expect(arms.cutTwelve.f1).toBeCloseTo(60 / 420, 10);
    // Twenty ... but only fourteen exist, so a budget of twenty keeps all fourteen and credits both claimants.
    expect(arms.cutTwenty.emitted).toBe(420);
    expect(arms.cutTwenty.truePositives).toBe(60);
    expect(arms.cutTwenty.f1).toBeCloseTo(120 / 480, 10);
  });

  it('says the cut is above the dispatch, and states the marginal precision behind each', () => {
    const { step } = reading();
    expect(step.cut.delta).toBeCloseTo(120 / 480 - 60 / 420, 4);
    expect(step.dispatch.delta).toBeCloseTo(70 / 480 - 60 / 420, 4);
    // **The mechanism, in two numbers**: the cut's added comments are credited half the time, the dispatch's one in twelve.
    expect(step.cut.marginalPrecision).toBeCloseTo(30 / 60, 4);
    expect(step.dispatch.marginalPrecision).toBeCloseTo(5 / 60, 4);
    expect(step.overprediction).toBeGreaterThan(1);
  });

  it('quotes the pool projection with the row set it was computed on', () => {
    const { pooledProjection } = reading();
    expect(pooledProjection).toEqual({ rowSet: 161, delta: 0.0074 });
  });

  it('takes no projection when the operating point carries no sweep for the step', () => {
    const { twelve, twenty } = fixture();
    const result = dispatchCheck({
      twelve,
      twenty,
      operatingPoint: { rowSet: { pullRequests: 161 }, sweep: [] },
      rule: RULE,
    });
    expect(result.pooledProjection).toBeNull();
  });

  it('refuses the step under the rule it is measured against, and states the shortfall', () => {
    const { rule } = reading();
    expect(rule.admissible).toBe(false);
    expect(rule.measured).toBeCloseTo(70 / 480 - 60 / 420, 4);
    expect(rule.shortfall).toBeCloseTo(0.0281 - (70 / 480 - 60 / 420), 4);
  });
});

describe('the identities a reading has to survive', () => {
  it('passes its own assertions on a reading it produced', () => {
    expect(assertDispatchCheck(reading())).toMatch(
      /dispatch check green: 30 paired rows \/ 60 goldens/u,
    );
  });

  it('accepts the step once the bar is low enough for it', () => {
    const { twelve, twenty } = fixture();
    const result = dispatchCheck({ twelve, twenty, operatingPoint, rule: LENIENT });
    expect(result.rule.admissible).toBe(true);
    expect(() => assertDispatchCheck(result)).not.toThrow();
  });

  it('refuses two arms that are not on the same corpus', () => {
    const { twelve, twenty } = fixture();
    const goldens = { ...(twenty['goldensByPull'] as Record<string, number>) };
    const first = Object.keys(goldens)[0];
    // **One row's count is enough**, because the check is on the denominator and not on the findings: two arms whose
    // goldens disagree are two corpora and their deltas are not paired.
    if (first !== undefined) goldens[first] = 5;
    expect(() =>
      dispatchCheck({
        twelve,
        twenty: { ...twenty, goldensByPull: goldens },
        operatingPoint,
        rule: RULE,
      }),
    ).toThrow(/two corpora/u);
  });

  it('refuses two dispatches whose twelve-cuts disagree by more than a resolution', () => {
    const { twelve } = fixture();
    // The second arm credits two comments per row at twelve, so its twelve-cut is a different reviewer's.
    const twenty = arm({
      rows: 30,
      perPull: 14,
      credited: (at) => at === 0 || at === 1 || at === 13,
      goldensPerRow: 2,
      runId: 'b',
      budget: 20,
    });
    // **The drift is an assertion about a reading**, not a constructor's refusal: the constructor's job is the arithmetic
    // and the assertions' job is whether the arithmetic is about one thing.
    expect(() =>
      assertDispatchCheck(dispatchCheck({ twelve, twenty, operatingPoint, rule: RULE })),
    ).toThrow(/comparable/u);
  });

  it('refuses a cut that prices the step at nothing', () => {
    // An arm that never wrote more than twelve comments on a row, offered as both arms: the budget of twenty has nothing
    // to add, so the step is not a bound on anything and the file has no finding to publish.
    const flat = arm({
      rows: 30,
      perPull: 12,
      credited: (at) => at === 0,
      runId: 'a',
      budget: 12,
    });
    expect(() =>
      assertDispatchCheck(
        dispatchCheck({ twelve: flat, twenty: flat, operatingPoint, rule: RULE }),
      ),
    ).toThrow(/prices the step at nothing/u);
  });

  it('refuses a record with no row set at all', () => {
    expect(() =>
      dispatchCheck({ twelve: { rankedFindings: [] }, twenty: {}, operatingPoint, rule: RULE }),
    ).toThrow(/not a record of verdicts/u);
  });

  it('refuses a finding whose pull request has no golden count', () => {
    const { twelve } = fixture();
    const ranked = (twelve['rankedFindings'] as Row[]).map((finding, at) =>
      at === 0 ? { ...finding, pr: 'https://example.test/pull/absent' } : finding,
    );
    expect(() =>
      dispatchCheck({
        twelve: { ...twelve, rankedFindings: ranked },
        twenty: twelve,
        operatingPoint,
        rule: RULE,
      }),
    ).toThrow(/denominator would exclude it/u);
  });

  it('refuses a reading whose verdict is not the rule applied to the measured delta', () => {
    const result = reading();
    expect(() =>
      assertDispatchCheck({
        ...result,
        rule: { ...result.rule, admissible: true },
      }),
    ).toThrow(/not the rule applied to the measured delta/u);
  });

  it('refuses a reading that publishes an F1 its counts deny', () => {
    const result = reading();
    expect(() =>
      assertDispatchCheck({
        ...result,
        arms: { ...result.arms, cutTwelve: { ...result.arms.cutTwelve, f1: 0.9 } },
      }),
    ).toThrow(/F1 its own counts deny/u);
  });

  it('refuses a reading that calls a delta the dispatch did not measure', () => {
    const result = reading();
    expect(() =>
      assertDispatchCheck({ ...result, rule: { ...result.rule, measured: 0.1, shortfall: 0 } }),
    ).toThrow(/delta the dispatch did not measure/u);
  });

  it('refuses a reading of the wrong version, and one with too few rows to be a sample', () => {
    const result = reading();
    expect(() => assertDispatchCheck({ ...result, version: 'v0' })).toThrow(
      /not this instrument's version/u,
    );
    expect(() =>
      assertDispatchCheck({ ...result, rows: { pullRequests: 12, goldens: 30 } }),
    ).toThrow(/below the rule/u);
  });
});
