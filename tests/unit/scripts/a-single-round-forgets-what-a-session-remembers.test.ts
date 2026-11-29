// @code-analyzer/intelligence — R-184: a decision-layer ablation on the real MCR-Bench corpus
//
// **The question this answers.** MCR-Bench (arXiv:2608.27442) attributes 25.1% of false negatives to cross-round
// forgetting and 32.5% of false positives to state-time misalignment. Those are measured on LLM output. The honest
// device-level question is narrower: on the *annotated* state cards, how much information does a reader lose by
// looking at the last round only, and how much of that loss does a state-aware session recover? This is an ablation
// of the decision layer, NOT an end-to-end LLM F1, and the artifact says so.
//
// Red first: every case below was written before `mcr-state-ablation.mjs` existed.

import { describe, expect, it } from 'vitest';

import {
  ablateTask,
  aggregateAblation,
  foldObligations,
  singleRoundReported,
  type AblationDefect,
  type AblationRound,
  type AblationTask,
  type AblationState,
} from '../../../scripts/lib/mcr-state-ablation.mjs';

const defect = (id: string, state: AblationState, previousState: string): AblationDefect => ({
  defectId: id,
  state,
  previousState,
});
const round = (n: number, ...defects: AblationDefect[]): AblationRound => ({
  round: n,
  defects,
});

describe('foldObligations — the ground truth a state-aware reader owes', () => {
  it('an empty history owes nothing and names no reactivation', () => {
    const f = foldObligations([]);
    expect(f.addressed).toEqual([]);
    expect(f.resolved).toEqual([]);
    expect(f.activeNow).toEqual([]);
    expect(f.forgotten).toEqual([]);
    expect(f.obligations).toEqual([]);
    expect(f.reactivated).toEqual([]);
    expect(f.totalCards).toBe(0);
  });

  it('one all-new round: every defect is an obligation and active now', () => {
    const f = foldObligations([
      round(1, defect('D1', 'New', 'NotPresent'), defect('D2', 'New', 'NotPresent')),
    ]);
    expect(f.addressed).toEqual(['D1', 'D2']);
    expect(f.resolved).toEqual([]);
    expect(f.activeNow).toEqual(['D1', 'D2']);
    expect(f.forgotten).toEqual([]);
    expect(f.obligations).toEqual(['D1', 'D2']);
  });

  it('a resolved defect leaves the obligation set and is never re-reported', () => {
    const f = foldObligations([
      round(1, defect('D1', 'New', 'NotPresent'), defect('D2', 'New', 'NotPresent')),
      round(2, defect('D1', 'Open', 'New'), defect('D2', 'Resolved', 'New')),
    ]);
    expect(f.resolved).toEqual(['D2']);
    expect(f.obligations).toEqual(['D1']);
    expect(f.forgotten).toEqual([]);
  });

  it('the forgetting shape: an open defect absent from the last round is still owed', () => {
    // This is huggingface__transformers-10086 in the real corpus: round 4 lists only DEFECT-1 resolved,
    // but DEFECT-3 was open at round 2 and never resolved.
    const f = foldObligations([
      round(1, defect('D1', 'New', 'NotPresent'), defect('D3', 'New', 'NotPresent')),
      round(2, defect('D1', 'Open', 'New'), defect('D3', 'Open', 'New')),
      round(4, defect('D1', 'Resolved', 'Open')),
    ]);
    expect(f.resolved).toEqual(['D1']);
    expect(f.activeNow).toEqual([]);
    expect(f.forgotten).toEqual(['D3']);
    expect(f.obligations).toEqual(['D3']);
  });

  it('a Reopened defect is reactivated: removed from resolved, owed again', () => {
    // Real shape: fastapi__fastapi-13526 round 3 has DEFECT-1/3/4 with previous_state=Resolved.
    const f = foldObligations([
      round(1, defect('D1', 'New', 'NotPresent')),
      round(2, defect('D1', 'Resolved', 'New')),
      round(3, defect('D1', 'Reopened', 'Resolved')),
    ]);
    expect(f.reactivated).toEqual(['D1']);
    expect(f.resolved).toEqual([]);
    expect(f.obligations).toEqual(['D1']);
    expect(f.activeNow).toEqual(['D1']);
  });

  it('a Reopened card with no prior resolution still enters the live set, just is not a reactivation', () => {
    // Defensive: a malformed corpus row must not lose an obligation. Reopened is live whether or not we can
    // prove a prior resolution; only the `reactivated` bookkeeping needs the resolved-set membership.
    const f = foldObligations([round(1, defect('D1', 'Reopened', 'NotPresent'))]);
    expect(f.reactivated).toEqual([]);
    expect(f.activeNow).toEqual(['D1']);
    expect(f.obligations).toEqual(['D1']);
  });

  it('out-of-order rounds are folded by round number, not input order', () => {
    const f = foldObligations([
      round(3, defect('D1', 'Resolved', 'Open')),
      round(1, defect('D1', 'New', 'NotPresent')),
    ]);
    expect(f.resolved).toEqual(['D1']);
    expect(f.obligations).toEqual([]);
  });

  it('duplicate defect ids in one round are counted once in obligations', () => {
    const f = foldObligations([
      round(1, defect('D1', 'New', 'NotPresent'), defect('D1', 'New', 'NotPresent')),
    ]);
    expect(f.obligations).toEqual(['D1']);
    expect(f.totalCards).toBe(2);
  });
});

describe('singleRoundReported — the naive reader that sees only the last round', () => {
  it('reports New/Open/Reopened in the last round and ignores Resolved', () => {
    expect(
      singleRoundReported([
        round(1, defect('D1', 'New', 'NotPresent')),
        round(
          2,
          defect('D1', 'Resolved', 'New'),
          defect('D2', 'New', 'NotPresent'),
          defect('D3', 'Open', 'New'),
        ),
      ]),
    ).toEqual(['D2', 'D3']);
  });

  it('an empty corpus and an empty last round report nothing', () => {
    expect(singleRoundReported([])).toEqual([]);
    expect(singleRoundReported([round(2, defect('D1', 'Resolved', 'Open'))])).toEqual([]);
  });
});

describe('ablateTask — quantify what the single round loses', () => {
  const task: AblationTask = {
    taskId: 'huggingface__transformers-10086',
    rounds: [
      round(1, defect('D1', 'New', 'NotPresent'), defect('D3', 'New', 'NotPresent')),
      round(2, defect('D1', 'Open', 'New'), defect('D3', 'Open', 'New')),
      round(4, defect('D1', 'Resolved', 'Open')),
    ],
  };

  it('names the forgotten obligation the single round cannot see', () => {
    const a = ablateTask(task);
    expect(a.obligations).toEqual(['D3']);
    expect(a.singleRoundReported).toEqual([]);
    expect(a.forgettingFN).toEqual(['D3']);
    expect(a.misalignmentFP).toEqual([]);
    expect(a.recall).toBe(0);
  });

  it('a session report recovers every obligation: sessionReport == obligations', () => {
    const a = ablateTask(task);
    expect(a.sessionReport).toEqual(a.obligations);
    expect(a.sessionRecall).toBe(1);
  });

  it('misalignment: a last-round card that is already resolved is a false positive for the naive reader', () => {
    const a = ablateTask({
      taskId: 'paired',
      rounds: [
        round(1, defect('D1', 'New', 'NotPresent')),
        round(2, defect('D1', 'Resolved', 'New'), defect('D1', 'New', 'Resolved')),
      ],
    });
    expect(a.misalignmentFP).toEqual(['D1']);
  });

  it('a fully closed task has no obligations and null recall', () => {
    const a = ablateTask({
      taskId: 'closed',
      rounds: [
        round(1, defect('D1', 'New', 'NotPresent')),
        round(2, defect('D1', 'Resolved', 'New')),
      ],
    });
    expect(a.obligations).toEqual([]);
    expect(a.recall).toBeNull();
    expect(a.sessionRecall).toBeNull();
  });
});

describe('aggregateAblation — corpus-level readback', () => {
  it('sums counts and reports forgetting and misalignment rates with a provenance note', () => {
    const tasks: AblationTask[] = [
      {
        taskId: 'p1',
        rounds: [
          round(1, defect('A', 'New', 'NotPresent'), defect('B', 'New', 'NotPresent')),
          round(2, defect('A', 'Open', 'New')),
        ],
      },
      {
        taskId: 'p2',
        rounds: [
          round(1, defect('C', 'New', 'NotPresent')),
          round(2, defect('C', 'Resolved', 'New')),
        ],
      },
    ];
    const agg = aggregateAblation(tasks, 'test-provenance');
    expect(agg.tasks).toBe(2);
    expect(agg.obligations).toBe(2); // A (open) + B (forgotten); C resolved
    expect(agg.forgettingFN).toBe(1); // B
    expect(agg.sessionRecovered).toBe(1);
    expect(agg.sessionRecall).toBe(1);
    expect(agg.forgettingRate).toBeCloseTo(0.5);
    expect(agg.provenance).toBe('test-provenance');
  });

  it('an empty corpus yields null rates, never NaN', () => {
    const agg = aggregateAblation([], 'empty');
    expect(agg.obligations).toBe(0);
    expect(agg.forgettingRate).toBeNull();
    expect(agg.sessionRecall).toBeNull();
  });
});
