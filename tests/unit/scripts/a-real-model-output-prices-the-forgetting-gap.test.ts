// @code-analyzer/intelligence — R-186: price the cross-turn device on REAL model output, not annotated cards.
//
// **Why this is a different instrument from R-184.** The py.jsonl annotation is a closed lifecycle (407/407 defects
// end Resolved, endObligations 0), so `ablateTask` on annotated cards reads a forgetting rate of zero by construction
// — there is no information in it. The paper's 25.1% forgetting FN / 32.5% misalignment FP are measured on MODEL
// output. This suite drives the SAME decision-layer instrument with the real published deepseek-v3.2 responses
// (410 rounds, 98 PRs), whose state sequence is NOT closed. That is the first non-vacuous price of the device.
//
// **No circular reasoning.** The device input is the model's own `state_transition.current_state` prediction; the
// instrument never reads the annotation to decide what is owed. The annotation is not used here at all.
//
// Red first: every case below was written before `mcr-model-stream.mjs` existed.

import { describe, expect, it } from 'vitest';

import { aggregateAblation, ablateTask } from '../../../scripts/lib/mcr-state-ablation.mjs';
import {
  modelResponsesToTasks,
  parseModelRound,
  prKeyFromTaskId,
  type ModelDefect,
  type ModelRound,
} from '../../../scripts/lib/mcr-model-stream.mjs';

const defect = (id: string, current: string, previous: string, file = 'src/a.py'): ModelDefect => ({
  defectId: id,
  state: current,
  previousState: previous,
  location: { file, lines: '1' },
});
const modelRound = (taskId: string, round: number, ...defects: ModelDefect[]): ModelRound => ({
  taskId,
  round,
  defects,
});

describe('prKeyFromTaskId — the PR key behind the round suffix', () => {
  it('strips a _roundN suffix and leaves an unsuffixed id alone', () => {
    expect(prKeyFromTaskId('p_round12')).toBe('p');
    expect(prKeyFromTaskId('p')).toBe('p');
  });

  it('a nullish id becomes an empty string', () => {
    expect(prKeyFromTaskId(undefined as never)).toBe('');
  });
});

describe('parseModelRound — one published response line to a device-ready round', () => {
  it('maps state_transition.current_state to the defect state, keeping previous_state', () => {
    const r = parseModelRound({
      task_id: 'p_round2',
      generated_results: {
        task_id: 'p_round2',
        round_id: 2,
        defects: [
          {
            defect_id: 'DEFECT-1',
            title: 't',
            description: 'd',
            state_transition: { previous_state: 'New', current_state: 'Open' },
            location: { file: 'a.py', lines: '9' },
          },
        ],
      },
    });
    expect(r.taskId).toBe('p_round2');
    expect(r.round).toBe(2);
    expect(r.defects).toEqual([
      { ...defect('DEFECT-1', 'Open', 'New', 'a.py'), location: { file: 'a.py', lines: '9' } },
    ]);
  });

  it('round_id wins over the task_id suffix, which the corpus sometimes skips', () => {
    // py.jsonl has round1, round2, round4 (round3 skipped) — the number in task_id is not the ordinal.
    const r = parseModelRound({
      task_id: 'p_round4',
      generated_results: {
        task_id: 'p_round4',
        round_id: 4,
        defects: [],
      },
    });
    expect(r.round).toBe(4);
  });

  it('a line with no generated_results is refused', () => {
    expect(() => parseModelRound({ task_id: 'p_round1' } as never)).toThrow(/generated_results/);
  });

  it('a non-integer or zero round_id is refused', () => {
    expect(() =>
      parseModelRound({
        task_id: 'p_round1',
        generated_results: { task_id: 'p_round1', round_id: 0, defects: [] },
      }),
    ).toThrow(/round_id/);
    expect(() =>
      parseModelRound({
        task_id: 'p_round1',
        generated_results: { task_id: 'p_round1', round_id: Number.NaN, defects: [] },
      }),
    ).toThrow(/round_id/);
  });

  it('absent previous_state / location are defaulted, not crashed', () => {
    const r = parseModelRound({
      task_id: 'p_round1',
      generated_results: {
        task_id: 'p_round1',
        round_id: 1,
        defects: [{ defect_id: 'D', state_transition: { current_state: 'New' } }],
      },
    } as never);
    expect(r.defects[0]).toEqual({
      defectId: 'D',
      state: 'New',
      previousState: 'NotPresent',
      location: { file: '', lines: '' },
    });
  });

  it('a missing task_id is defaulted to an empty string', () => {
    const r = parseModelRound({
      generated_results: { round_id: 1, defects: [] },
    } as never);
    expect(r.taskId).toBe('');
  });

  it('a missing defects array is read as empty, not a crash', () => {
    const r = parseModelRound({
      task_id: 'p_round1',
      generated_results: { task_id: 'p_round1', round_id: 1 },
    } as never);
    expect(r.defects).toEqual([]);
  });

  it('a malformed state is refused rather than silently mapped to New', () => {
    expect(() =>
      parseModelRound({
        task_id: 'p_round1',
        generated_results: {
          task_id: 'p_round1',
          round_id: 1,
          defects: [
            {
              defect_id: 'D',
              state_transition: { previous_state: 'NotPresent', current_state: 'Bogus' },
            },
          ],
        },
      }),
    ).toThrow(/current_state/);
  });
});

describe('modelResponsesToTasks — group the real stream by PR', () => {
  it('groups rounds by PR and sorts by round number, not input order', () => {
    const tasks = modelResponsesToTasks([
      modelRound('p_round4', 4, defect('D', 'Resolved', 'Open')),
      modelRound('p_round1', 1, defect('D', 'New', 'NotPresent')),
      modelRound('p_round2', 2, defect('D', 'Open', 'New')),
    ]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.taskId).toBe('p');
    expect(tasks[0]!.rounds.map((r) => r.round)).toEqual([1, 2, 4]);
  });

  it('keeps different PRs separate', () => {
    const tasks = modelResponsesToTasks([
      modelRound('q_round1', 1, defect('D', 'New', 'NotPresent')),
      modelRound('p_round1', 1, defect('D', 'New', 'NotPresent')),
    ]);
    expect(tasks.map((t) => t.taskId)).toEqual(['p', 'q']);
  });

  it('a defect without previousState is defaulted to NotPresent', () => {
    const tasks = modelResponsesToTasks([
      {
        taskId: 'p_round1',
        round: 1,
        defects: [{ defectId: 'D', state: 'New', previousState: undefined as never }],
      },
    ]);
    expect(tasks[0]!.rounds[0]!.defects[0]!.previousState).toBe('NotPresent');
  });

  it('a duplicated (PR, round) pair is refused so a re-download cannot double-count', () => {
    expect(() =>
      modelResponsesToTasks([
        modelRound('p_round1', 1, defect('D', 'New', 'NotPresent')),
        modelRound('p_round1', 1, defect('D', 'New', 'NotPresent')),
      ]),
    ).toThrow(/duplicate round/);
  });
});

describe('the real deepseek-v3.2 stream is non-vacuous', () => {
  it('a closed defect is no obligation; an open-then-gone defect is owed and recovered by the session', () => {
    const closed = ablateTask({
      taskId: 'p',
      rounds: [
        { round: 1, defects: [{ defectId: 'D1', state: 'New', previousState: 'NotPresent' }] },
        { round: 2, defects: [{ defectId: 'D1', state: 'Open', previousState: 'New' }] },
        { round: 4, defects: [{ defectId: 'D1', state: 'Resolved', previousState: 'Open' }] },
      ],
    });
    expect(closed.obligations).toEqual([]); // D1 ended Resolved — the closed-lifecycle shape
    expect(closed.recall).toBeNull();

    // The non-vacuous shape: D2 was open at round 2 then vanished without a Resolved card.
    const forgotten = ablateTask({
      taskId: 'q',
      rounds: [
        {
          round: 1,
          defects: [
            { defectId: 'D1', state: 'New', previousState: 'NotPresent' },
            { defectId: 'D2', state: 'New', previousState: 'NotPresent' },
          ],
        },
        {
          round: 2,
          defects: [
            { defectId: 'D1', state: 'Open', previousState: 'New' },
            { defectId: 'D2', state: 'Open', previousState: 'New' },
          ],
        },
        { round: 4, defects: [{ defectId: 'D1', state: 'Resolved', previousState: 'Open' }] },
      ],
    });
    expect(forgotten.obligations).toEqual(['D2']);
    expect(forgotten.forgettingFN).toEqual(['D2']);
    expect(forgotten.sessionRecall).toBe(1);
  });

  it('aggregate over model-shaped tasks yields a strictly positive forgetting rate', () => {
    // A model stream where D2 is open at round 2 then disappears — the 25.1% shape.
    const tasks = [
      {
        taskId: 'p',
        rounds: [
          {
            round: 1,
            defects: [
              { defectId: 'D1', state: 'New' as const, previousState: 'NotPresent' },
              { defectId: 'D2', state: 'New' as const, previousState: 'NotPresent' },
            ],
          },
          {
            round: 2,
            defects: [
              { defectId: 'D1', state: 'Open' as const, previousState: 'New' },
              { defectId: 'D2', state: 'Open' as const, previousState: 'New' },
            ],
          },
          {
            round: 3,
            defects: [{ defectId: 'D1', state: 'Resolved' as const, previousState: 'Open' }],
          },
        ],
      },
    ];
    const agg = aggregateAblation(tasks, 'model-stream-test');
    expect(agg.forgettingFN).toBe(1); // D2
    expect(agg.forgettingRate).toBeGreaterThan(0);
    expect(agg.sessionRecovered).toBe(1);
    expect(agg.sessionRecall).toBe(1);
  });
});
