/**
 * **The pool in front of the cap is what a rank change reads.**
 *
 * R-262 paid for this distinction: the product ranks before the twelve-comment cap, so a ranking change alters which
 * comments are emitted and a curve over only the emitted rows can only reorder survivors. These cases pin the contract
 * of a pool matrix - every pre-cap candidate carries its verdicts plus `emitted`, and the shipped point is rebuilt from
 * the emitted subset while curves and ceilings may re-cut the whole pool.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  byAgreementRankKey,
  byCrowdedRankKey,
  candidateRowOf,
  curveOf,
  laneBreakdown,
  shippedOf,
} from '../../../scripts/lib/judge-matrix.mjs';

import type { MatrixArmView, MatrixRow } from '../../../scripts/lib/judge-matrix.mjs';

const poolRow = (overrides: Partial<MatrixRow> = {}): MatrixRow => ({
  i: 0,
  text: 'comment',
  path: 'src/a.ts',
  line: 1,
  lane: 'correctness',
  severity: 'High',
  severityRank: 3,
  score: 0.8,
  evidence: {
    grounded: true,
    proposesChange: true,
    quotesDiff: false,
    namesSymbol: true,
    hedged: false,
    agreement: 1,
  },
  matches: [],
  unanswered: 0,
  emitted: true,
  arrival: 0,
  pathCrowding: 0,
  ...overrides,
});

describe('a candidate row carries the pool keys without inventing them', () => {
  it('keeps emitted, arrival and crowding when the row has them', () => {
    const row = candidateRowOf({
      text: 'a',
      path: 'src/a.ts',
      line: 2,
      lane: 'security',
      severity: 'Critical',
      severityRank: 4,
      score: 0.9,
      evidence: { grounded: true, agreement: 3 },
      emitted: false,
      arrival: 7,
      pathCrowding: 2,
    });
    expect(row).toMatchObject({
      emitted: false,
      arrival: 7,
      pathCrowding: 2,
      severityRank: 4,
      score: 0.9,
    });
  });

  it('treats an older row with no emitted flag as emitted', () => {
    expect(candidateRowOf({ text: 'a' }).emitted).toBe(true);
  });
});

describe('the shipped point is the emitted subset, and the ceiling is the whole pool', () => {
  const arm: MatrixArmView = {
    tool: 'ours',
    goldens: 3,
    pullRequests: [
      {
        pr: 'p1',
        goldens: 3,
        ranked: true,
        rows: [
          poolRow({ i: 0, matches: [0], emitted: true }),
          poolRow({ i: 1, matches: [1], emitted: true }),
          poolRow({ i: 2, matches: [2], emitted: false }),
          poolRow({ i: 3, matches: [2], emitted: false }),
        ],
      },
    ],
  };

  it('rebuilds the shipped point from emitted rows only', () => {
    const shipped = shippedOf(arm);
    expect(shipped.emitted).toBe(2);
    expect(shipped.truePositives).toBe(2);
  });

  it('cuts a curve from the pool, so budget three can reach the dropped golden', () => {
    const curve = curveOf(arm, [2, 3, 4]);
    expect(curve.map((point) => point.emitted)).toEqual([2, 3, 4]);
    expect(curve.map((point) => point.truePositives)).toEqual([2, 3, 3]);
  });

  it('counts only emitted rows in the lane breakdown', () => {
    expect(laneBreakdown(arm)).toEqual([{ lane: 'correctness', emitted: 2, carrying: 2 }]);
  });
});

describe('the recorded policy keys re-cut a pool', () => {
  it('reproduces the shipped order from recorded crowding and arrival', () => {
    const arm: MatrixArmView = {
      tool: 'ours',
      goldens: 1,
      pullRequests: [
        {
          pr: 'p1',
          goldens: 1,
          ranked: true,
          rows: [
            poolRow({
              i: 0,
              path: 'a.ts',
              severityRank: 3,
              pathCrowding: 0,
              score: 0.9,
              arrival: 3,
            }),
            poolRow({
              i: 1,
              path: 'a.ts',
              severityRank: 3,
              pathCrowding: 1,
              score: 0.8,
              arrival: 1,
            }),
            poolRow({
              i: 2,
              path: 'b.ts',
              severityRank: 3,
              pathCrowding: 0,
              score: 0.7,
              arrival: 0,
            }),
          ],
        },
      ],
    };
    const reCut = byCrowdedRankKey(arm);
    expect(reCut.pullRequests[0]?.rows.map((row) => row.i)).toEqual([0, 2, 1]);
  });

  it('puts corroborated findings first under the agreement policy and recomputes crowding', () => {
    const arm: MatrixArmView = {
      tool: 'ours',
      goldens: 1,
      pullRequests: [
        {
          pr: 'p1',
          goldens: 1,
          ranked: true,
          rows: [
            poolRow({
              i: 0,
              path: 'a.ts',
              severityRank: 3,
              score: 0.9,
              arrival: 4,
              evidence: {
                grounded: true,
                proposesChange: true,
                quotesDiff: false,
                namesSymbol: true,
                hedged: false,
                agreement: 1,
              },
              emitted: true,
              pathCrowding: 0,
            }),
            poolRow({
              i: 1,
              path: 'a.ts',
              severityRank: 3,
              score: 0.9,
              arrival: 3,
              evidence: {
                grounded: true,
                proposesChange: true,
                quotesDiff: false,
                namesSymbol: true,
                hedged: false,
                agreement: 3,
              },
              emitted: false,
              pathCrowding: 0,
            }),
            poolRow({
              i: 2,
              path: 'a.ts',
              severityRank: 3,
              score: 0.8,
              arrival: 2,
              evidence: {
                grounded: true,
                proposesChange: true,
                quotesDiff: false,
                namesSymbol: true,
                hedged: false,
                agreement: 3,
              },
              emitted: false,
              pathCrowding: 1,
            }),
            poolRow({
              i: 3,
              path: 'c.ts',
              severityRank: 4,
              score: 0.1,
              arrival: 1,
              evidence: {
                grounded: true,
                proposesChange: true,
                quotesDiff: false,
                namesSymbol: true,
                hedged: false,
                agreement: 1,
              },
              emitted: false,
              pathCrowding: 0,
            }),
            poolRow({
              i: 4,
              path: 'b.ts',
              severityRank: 3,
              score: 0.5,
              arrival: 5,
              evidence: {
                grounded: true,
                proposesChange: true,
                quotesDiff: false,
                namesSymbol: true,
                hedged: false,
                agreement: 3,
              },
              emitted: false,
              pathCrowding: 0,
            }),
          ],
        },
      ],
    };
    const reCut = byAgreementRankKey(arm);
    // Critical first; among high, agreement 3 before agreement 1; inside agreement 3 the uncrowded fresh file b.ts
    // (score 0.5) precedes the second comment on a.ts (score 0.8), which is the crowding key doing its job.
    expect(reCut.pullRequests[0]?.rows.map((row) => row.i)).toEqual([3, 1, 4, 2, 0]);
  });
});

describe('the harness records the pool and the workflow lets the judge buy it', () => {
  const harness = readFileSync('.github/scripts/run-martian-harness.mjs', 'utf8');
  const field = readFileSync('.github/scripts/field-comparison.mjs', 'utf8');
  const workflow = readFileSync('.github/workflows/martian-harness.yml', 'utf8');

  it('reads the engine’s pre-cap list and writes it with the emitted flag and rank keys', () => {
    expect(harness).toContain('engine.lastRanked');
    // R-314 / §337: the emitted flag follows what the gate-first arm posted, not what survived the engine's cap -
    // a corroborated candidate ranked below the cap can be posted once the profile is applied before the budget.
    expect(harness).toContain('emitted: posted.has(f)');
    expect(harness).not.toContain('emittedBeforeCap.has(entry.finding)');
    expect(harness).toContain("emissionOrder: 'gate-before-budget'");
    expect(harness).toContain('arrival: entry.index');
    expect(harness).toContain('pathCrowding: entry.pathCrowding');
    expect(harness).toContain('score: entry.score.score');
    expect(harness).toContain('grounded: entry.score.features.grounded');
    expect(harness).toContain("join(modelDir, 'precap.json')");
  });

  it('judges the pool only when the dispatch asks for it and writes separate pool records', () => {
    expect(field).toContain("process.env['MARTIAN_PRECAP']");
    expect(field).toContain('fromPool');
    expect(field).toContain("join('benchmarks', 'martian-pool-matrix.json')");
    expect(field).toContain("join('benchmarks', 'martian-pool-comparison.json')");
    expect(workflow).toContain("MARTIAN_PRECAP: ${{ inputs.precap || 'off' }}");
    expect(workflow).toContain("options: ['off', 'on']");
    expect(workflow).toContain('precap-${model}.json');
  });
});
