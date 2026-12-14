/**
 * **A ranking policy is only a candidate if it survives the cuts it was not chosen on.**
 *
 * R-263's pool curve showed the agreement order was `+0.0019` F1 ahead of the shipped order at its best cut and tied
 * with it at the shipped twelve-comment cap. Before any emission is bought for a ranking change, the same recorded
 * verdicts can be read split in half and leave-one-pull-request-out at every budget: a policy that wins its own halves
 * is a candidate, one that wins on a fold and loses on the held-out pull request is not. These cases pin the partition
 * of a tiny pool where agreement beats shipped at budget two and ties it once every row fits under the cap, the paired
 * per-pull-request counts, the leave-one-out choice, and the refusals.
 */
import { describe, expect, it } from 'vitest';

import {
  RANKING_HOLDOUT_VERSION,
  rankingHoldoutOf,
} from '../../../scripts/lib/ranking-holdout.mjs';

import type { JudgeMatrix, MatrixRow } from '../../../scripts/lib/judge-matrix.mjs';

const row = (overrides: Partial<MatrixRow> = {}): MatrixRow => ({
  i: 0,
  text: 'candidate',
  path: 'src/a.ts',
  line: 1,
  lane: 'security',
  severity: 'High',
  severityRank: 3,
  score: 0.8,
  evidence: {
    grounded: false,
    proposesChange: false,
    quotesDiff: false,
    namesSymbol: false,
    hedged: false,
    agreement: 1,
  },
  emitted: true,
  arrival: 0,
  pathCrowding: 0,
  matches: [],
  unanswered: 0,
  ...overrides,
});

function fixture(): JudgeMatrix {
  return {
    version: 'judge-matrix-v1',
    measuredAt: '2026-12-15',
    prs: {
      'https://github.com/o/r/pull/1': {
        goldens: 2,
        tools: {
          ours: {
            ranked: true,
            rows: [
              row({ i: 0, score: 0.9, arrival: 0, matches: [0] }),
              row({ i: 1, score: 0.8, arrival: 1, matches: [0] }),
              row({
                i: 2,
                score: 0.1,
                arrival: 2,
                matches: [1],
                evidence: {
                  grounded: false,
                  proposesChange: false,
                  quotesDiff: false,
                  namesSymbol: false,
                  hedged: false,
                  agreement: 5,
                },
              }),
            ],
          },
        },
      },
      'https://github.com/o/r/pull/2': {
        goldens: 1,
        tools: {
          ours: { ranked: true, rows: [row({ i: 0, matches: [0] })] },
        },
      },
    },
  };
}

describe('a ranking candidate is read out of sample before any emission is bought', () => {
  it('scores every policy at every budget on the whole pool, its halves and its parity split', () => {
    const holdout = rankingHoldoutOf(fixture(), { tool: 'ours', budgets: [2, 12] });
    expect(RANKING_HOLDOUT_VERSION).toBe('martian-ranking-holdout-v1');
    expect(holdout.policies.shipped.order).toContain('severity-rank desc');
    expect(holdout.policies.agreement.order).toContain('agreement desc');

    const atTwo = holdout.evaluations.find((entry) => entry.budget === 2);
    expect(atTwo?.full.shipped).toMatchObject({ truePositives: 2, emitted: 3, f1: 0.6667 });
    expect(atTwo?.full.agreement).toMatchObject({ truePositives: 3, emitted: 3 });
    expect(atTwo?.splits.first.shipped.truePositives).toBe(1);
    expect(atTwo?.splits.first.agreement.truePositives).toBe(2);
    expect(atTwo?.splits.second.shipped.truePositives).toBe(1);
    expect(atTwo?.splits.second.agreement.truePositives).toBe(1);

    const atCap = holdout.evaluations.find((entry) => entry.budget === 12);
    expect(atCap?.full.shipped.truePositives).toBe(3);
    expect(atCap?.full.agreement.truePositives).toBe(3);
  });

  it('counts paired per-pull-request true-positive differences against the shipped order', () => {
    const holdout = rankingHoldoutOf(fixture(), { tool: 'ours', budgets: [2, 12] });
    const atTwo = holdout.evaluations.find((entry) => entry.budget === 2);
    expect(atTwo?.pairedVsShipped.agreement).toEqual({
      wins: 1,
      losses: 0,
      ties: 1,
      netTruePositives: 1,
    });
    const atCap = holdout.evaluations.find((entry) => entry.budget === 12);
    expect(atCap?.pairedVsShipped.agreement).toEqual({
      wins: 0,
      losses: 0,
      ties: 2,
      netTruePositives: 0,
    });
  });

  it('chooses a policy on each leave-one-out fold and reads it on the held-out pull request', () => {
    const holdout = rankingHoldoutOf(fixture(), { tool: 'ours', budgets: [2, 12] });
    const atTwo = holdout.evaluations.find((entry) => entry.budget === 2);
    expect(atTwo?.leaveOneOut).toMatchObject({
      folds: 2,
      chosenByPolicy: { shipped: 1, agreement: 1 },
    });
    // **Held-out PR 2 trains on PR 1 alone, where agreement scores two goldens against shipped's one**, so agreement
    // reviews PR 2; held-out PR 1 trains on PR 2 alone, where all policies tie and the tie keeps shipped. Both held-out
    // pulls score one golden, so the chosen arm reads two - the same as always keeping shipped.
    expect(atTwo?.leaveOneOut.outOfSample.chosen).toMatchObject({
      truePositives: 2,
      emitted: 3,
    });
    expect(atTwo?.leaveOneOut.outOfSample.shipped).toMatchObject({
      truePositives: 2,
      emitted: 3,
    });
    expect(atTwo?.leaveOneOut.outOfSample.deltaF1).toBe(0);
  });

  it('records the verdict the recorded cuts support: the cap ties and the best cut is not stable', () => {
    const holdout = rankingHoldoutOf(fixture(), { tool: 'ours', budgets: [2, 12], cap: 12 });
    expect(holdout.verdict.capBudget).toBe(12);
    expect(holdout.verdict.capTied).toContain('shipped');
    expect(holdout.verdict.capTied).toContain('agreement');
    expect(holdout.verdict.bestCut.policy).toBe('agreement');
    expect(holdout.verdict.bestCut.budget).toBe(2);
    expect(holdout.verdict.bestCutStable).toBe(false);
    expect(holdout.verdict.recommendation).toBe('keep shipped order and the 12-comment cap');
  });

  it('refuses a matrix with no arm or no ranked rows to re-cut', () => {
    const matrix = fixture();
    expect(() => rankingHoldoutOf(matrix, { tool: 'missing' })).toThrow(/no arm/);
    const unranked = fixture();
    for (const pull of Object.values(unranked.prs)) {
      for (const arm of Object.values(pull.tools)) {
        for (const entry of arm.rows) {
          (entry as { severityRank?: number | null }).severityRank = null;
        }
      }
    }
    expect(() => rankingHoldoutOf(unranked, { tool: 'ours' })).toThrow(/ranked/);
  });
});
