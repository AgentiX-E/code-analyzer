// The precision device is real, replicated, and still not a default: the instrument, and the rule that refuses it.
//
// **The finding under test.** Our one losing cell against the competitor is precision (`0.4853` against `0.4883`). A
// `require-grounded` step closes it on three records - `+1.69`, `+1.77`, `+2.07` points - with F1 inside `±0.004` and 29
// rows better against 6 worse. **And 80% of what it removes on the pool is `architecture` review**, which is why the
// published verdict is a refusal rather than a ship.
//
// **What these cases are for.** A rule that always refuses is a preference wearing a rule's clothes, so one case below
// builds a spread population and requires `shippable: true`. The rest are the identities: a verdict that is not the
// conjunction of its conditions, a removal count that does not explain the comment count, a record that is not a record.

import { describe, expect, it } from 'vitest';

import {
  GATE_RULE,
  assertGroundedGate,
  gateOn,
  gatedFindings,
  grounded,
  groundedGate,
} from '../../../scripts/aacr-grounded-gate.mjs';

interface Finding {
  readonly pr: string;
  readonly path: string;
  readonly category: string;
  readonly lane: string;
  readonly severity: string;
  readonly score: number;
  readonly features: { readonly grounded: boolean };
  readonly matchedGoldens: readonly number[];
}

/**
 * **Thirty rows, three comments each, one golden a row.**
 *
 * The third comment is the one a grounding requirement removes: **it is ungrounded, it is the lowest-scoring, and it is
 * credited by nobody** - which is the population the device is aimed at, stated as a fixture rather than as an average.
 */
function findings(options: { readonly lane?: string } = {}): Finding[] {
  const lane = options.lane ?? 'architecture';
  const out: Finding[] = [];
  for (let row = 0; row < 30; row += 1) {
    const pr = `https://example.test/pull/${String(row)}`;
    out.push(
      {
        pr,
        path: 'src/a.ts',
        category: 'bug',
        lane: 'security',
        severity: 'high',
        score: 3,
        features: { grounded: true },
        matchedGoldens: [0],
      },
      {
        pr,
        path: 'src/a.ts',
        category: 'bug',
        lane: 'security',
        severity: 'medium',
        score: 2,
        features: { grounded: true },
        matchedGoldens: [],
      },
      {
        pr,
        path: 'src/a.ts',
        category: 'bug',
        lane,
        severity: 'high',
        score: 1,
        features: { grounded: false },
        matchedGoldens: [],
      },
    );
  }
  return out;
}

/** The pool shape: counts at the top level. */
function pool(options: { readonly lane?: string } = {}): Record<string, unknown> {
  const rows = findings(options);
  const goldensByPull: Record<string, number> = {};
  for (const finding of rows) goldensByPull[finding.pr] = 1;
  return { goldensByPull, rankedFindings: rows, judge: { model: 'synthetic' } };
}

/** The baseline is only a row set here: it names which rows the comparison uses. */
function baseline(options: { readonly lane?: string } = {}): Record<string, unknown> {
  const pulls: Record<string, unknown> = {};
  for (const finding of findings(options)) pulls[finding.pr] = { goldens: 1 };
  return { pulls };
}

/** The run shape: counts inside `coverage`, and a budget the artifact publishes. */
function run(
  options: { readonly lane?: string; readonly budget?: number } = {},
): Record<string, unknown> {
  const rows = findings(options);
  const byPullRequest = [...new Set(rows.map((finding) => finding.pr))].map((pr) => ({
    pr,
    goldens: 1,
  }));
  return {
    coverage: { byPullRequest },
    rankedFindings: rows,
    judge: { model: 'synthetic' },
    provenance: { runId: `run-${String(options.budget ?? 12)}` },
    pullRequestArm: { budgetPerPullRequest: options.budget ?? 12 },
  };
}

function reading(options: { readonly lane?: string } = {}) {
  return groundedGate({
    pool: pool(options),
    baseline: baseline(options),
    replications: [run(options), run({ ...options, budget: 20 })],
  });
}

describe('what a grounding requirement does to one record', () => {
  it('removes the comments about lines the change did not touch and names the population', () => {
    const record = gateOn(
      {
        name: 'a record',
        version: 'v1',
        runId: 'x',
        budget: 12,
        judge: null,
        findings: findings(),
        goldens: new Map(
          [...new Set(findings().map((finding) => finding.pr))].map((pr) => [pr, 1]),
        ),
        rows: [...new Set(findings().map((finding) => finding.pr))],
        totalGoldens: 30,
      },
      GATE_RULE,
    );
    // **Ninety comments in, sixty out, thirty removed**, and the point is that the thirty carry one credit between them -
    // which is zero here, because the fixture's ungrounded comment is credited by nobody.
    expect(record.base.emitted).toBe(90);
    expect(record.removed).toHaveLength(30);
    expect(record.gated.emitted).toBe(60);
    expect(record.gated.truePositives).toBe(30);
    expect(record.delta.precision).toBeCloseTo(0.5 - 1 / 3, 4);
    expect(record.delta.f1).toBeCloseTo(60 / 90 - 60 / 120, 4);
  });

  it('orders the gate before the budget so the slot is not spent on a comment it then drops', () => {
    // **One row, the ungrounded comment ranked highest** - which is the only arrangement in which the order matters: a
    // budget of two that runs first spends a slot on the comment the gate then removes.
    const row = [
      { pr: 'p', path: 'src/a.ts', category: 'bug', score: 9, features: { grounded: false } },
      { pr: 'p', path: 'src/a.ts', category: 'bug', score: 8, features: { grounded: true } },
      { pr: 'p', path: 'src/a.ts', category: 'bug', score: 7, features: { grounded: true } },
    ] as unknown as Finding[];
    const gatedFirst = gatedFindings(row, [{ kind: 'budget', k: 2 }], {
      order: 'gate-then-budget',
    });
    const cappedFirst = gatedFindings(row, [{ kind: 'budget', k: 2 }], {
      order: 'budget-then-gate',
    });
    expect(gatedFirst.findings).toHaveLength(2);
    expect(cappedFirst.findings).toHaveLength(1);
  });
});

describe('the device on three records', () => {
  it('measures every record it was given and reports one row of it per record', () => {
    const result = reading();
    expect(result.records.map((record) => record.name)).toEqual([
      'pool',
      'replication-1',
      'replication-2',
    ]);
    for (const record of result.records) {
      expect(record.base.emitted).toBe(90);
      expect(record.gated.emitted).toBe(60);
      expect(record.delta.precision).toBeGreaterThan(0);
      expect(record.removed.comments).toBe(30);
      // **No claimant and no lost credit**: the removed comment is credited by nobody, so the device costs nothing here.
      expect(record.removed.claimants).toBe(0);
      expect(record.removed.creditsLost).toBe(0);
    }
  });

  it('gates each record at the budget its own artifact publishes', () => {
    const result = reading();
    expect(result.records[1]?.budget).toBe(12);
    expect(result.records[2]?.budget).toBe(20);
  });

  it('counts the rows a device moved and tests the split', () => {
    const { pooled } = reading();
    expect(pooled.better).toBe(90);
    expect(pooled.worse).toBe(0);
    expect(pooled.p).toBeLessThan(0.001);
  });

  it('refuses the device as a default when what it removes is one lane', () => {
    const { decision, rule } = reading({ lane: 'architecture' });
    expect(rule).toEqual(GATE_RULE);
    expect(decision.shippable).toBe(false);
    expect(decision.because).toEqual(['the removed population is not one lane']);
    const share = decision.conditions.at(-1);
    expect(share?.passes).toBe(false);
    expect(share?.value.every((value) => value === 1)).toBe(true);
  });

  it('ships it when the population it removes is spread, because a rule that always refuses is not a rule', () => {
    const { decision } = reading({ lane: 'security' });
    expect(decision.shippable).toBe(true);
    expect(decision.because).toEqual([]);
  });
});

describe('the identities a verdict has to survive', () => {
  it('passes its own assertions on the reading it produced', () => {
    expect(assertGroundedGate(reading())).toMatch(/grounded gate green: 3 records/u);
    expect(assertGroundedGate(reading())).toMatch(/refused as a default/u);
  });

  it('refuses a verdict that is not the conjunction of its conditions', () => {
    const result = reading({ lane: 'architecture' });
    expect(() =>
      assertGroundedGate({ ...result, decision: { ...result.decision, shippable: true } }),
    ).toThrow(/not the conjunction/u);
  });

  it('refuses a condition reported as passing when the records say it failed', () => {
    const result = reading({ lane: 'architecture' });
    const conditions = result.decision.conditions.map((condition) =>
      condition.name === 'the removed population is not one lane'
        ? { ...condition, passes: true }
        : condition,
    );
    expect(() =>
      assertGroundedGate({ ...result, decision: { ...result.decision, conditions } }),
    ).toThrow(/the records say/u);
  });

  it('refuses a record whose removals do not explain its own comment count', () => {
    const result = reading();
    const records = result.records.map((record, at) =>
      at === 0 ? { ...record, removed: { ...record.removed, comments: 29 } } : record,
    );
    expect(() => assertGroundedGate({ ...result, records })).toThrow(/fewer/u);
  });

  it('refuses a pooled sign test that is not the sum of the records', () => {
    const result = reading();
    expect(() =>
      assertGroundedGate({ ...result, pooled: { ...result.pooled, better: 1 } }),
    ).toThrow(/not the sum of the records/u);
  });

  it('refuses a per-row split that does not add up to the row count', () => {
    const result = reading();
    const records = result.records.map((record, at) =>
      at === 0 ? { ...record, perRow: { ...record.perRow, unchanged: 99 } } : record,
    );
    expect(() => assertGroundedGate({ ...result, records })).toThrow(/not its row count/u);
  });

  it('refuses fewer than three records, which is an anecdote and not a replication', () => {
    const result = reading();
    expect(() => assertGroundedGate({ ...result, records: result.records.slice(0, 2) })).toThrow(
      /not a replication/u,
    );
  });

  it('refuses a reading of the wrong version', () => {
    expect(() => assertGroundedGate({ ...reading(), version: 'v0' })).toThrow(
      /not this instrument's version/u,
    );
  });
});

describe('the predicate the step and the instrument share', () => {
  it('reads the field in both shapes it has ever had, and treats absent as false', () => {
    expect(grounded({ features: { grounded: true } })).toBe(true);
    expect(grounded({ grounded: true })).toBe(true);
    expect(grounded({ features: { grounded: false } })).toBe(false);
    expect(grounded({})).toBe(false);
    expect(grounded(null)).toBe(false);
  });
});
