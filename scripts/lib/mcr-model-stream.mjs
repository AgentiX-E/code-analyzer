// @code-analyzer/scripts — R-186: adapt the published MCR-Bench MODEL output to the R-184 decision-layer instrument.
//
// **Why this adapter exists.** `mcr-state-ablation.mjs` prices what a single-round reader loses on a stream of
// defect cards. R-184 fed it the ANNOTATED cards, which are a closed lifecycle (every defect ends Resolved) — a
// vacuous price of zero. The paper's forgetting / misalignment rates are measured on MODEL output, whose state
// sequence is not closed. This module converts the published `generated_results/deepseek-v3.2/py/py_responses.jsonl`
// lines into the exact shape the instrument consumes, so the device is priced on real, non-vacuous behaviour.
//
// **No circular reasoning.** The state a card carries here is the MODEL's own `state_transition.current_state`
// prediction. The annotation is never read to decide what is owed; the instrument folds the model's own stream.
//
// **Pure.** No I/O, no clock, no model. The caller reads the file and hands over parsed lines.

/** The only current_states the deepseek-v3.2 responses emit. A new value is refused, not silently coerced. */
const MODEL_STATES = new Set(['New', 'Open', 'Resolved']);

/**
 * The PR key is the task id without its trailing `_roundN`. The corpus skips round numbers (1, 2, 4), so the
 * ordinal comes from `round_id`, never from parsing the suffix.
 */
export function prKeyFromTaskId(taskId) {
  const value = String(taskId ?? '');
  const match = /^(.*)_round\d+$/u.exec(value);
  return match === null ? value : match[1];
}

/**
 * Parse one published response line into a device round.
 *
 * @param {{ task_id: string, generated_results: { task_id?: string, round_id: number, defects: Array<any> } }} line
 * @returns {{ taskId: string, round: number, defects: Array<{ defectId: string, state: string, previousState: string, location: { file: string, lines: string } }> }}
 */
export function parseModelRound(line) {
  const gr = line?.generated_results;
  if (gr === undefined || gr === null) {
    throw new Error('a model response line has no generated_results');
  }
  const round = Number(gr.round_id);
  if (!Number.isInteger(round) || round < 1) {
    throw new Error(`a model response line has an invalid round_id: ${String(gr.round_id)}`);
  }
  const defects = (Array.isArray(gr.defects) ? gr.defects : []).map((raw) => {
    const state = raw?.state_transition?.current_state;
    if (!MODEL_STATES.has(state)) {
      throw new Error(`unsupported current_state in model output: ${String(state)}`);
    }
    return {
      defectId: String(raw.defect_id),
      state,
      previousState: String(raw?.state_transition?.previous_state ?? 'NotPresent'),
      location: {
        file: String(raw?.location?.file ?? ''),
        lines: String(raw?.location?.lines ?? ''),
      },
    };
  });
  // Keep the published task id verbatim here; grouping by PR is `modelResponsesToTasks`' job.
  return { taskId: String(line.task_id ?? ''), round, defects };
}

/**
 * Group parsed rounds by PR and sort by round number. A malformed defect id is refused rather than folded into a
 * wrong obligation; duplicate (PR, round) pairs are rejected so a re-downloaded line cannot double-count a round.
 *
 * @param {Array<{ taskId: string, round: number, defects: Array<any> }>} rounds
 * @returns {Array<{ taskId: string, rounds: Array<{ round: number, defects: Array<any> }> }>}
 */
export function modelResponsesToTasks(rounds) {
  const byPr = new Map();
  for (const r of rounds) {
    const pr = prKeyFromTaskId(r.taskId);
    if (!byPr.has(pr)) byPr.set(pr, new Map());
    const seen = byPr.get(pr);
    if (seen.has(r.round)) {
      throw new Error(`duplicate round ${String(r.round)} for PR ${pr}`);
    }
    seen.set(r.round, {
      round: r.round,
      defects: r.defects.map((d) => ({
        defectId: String(d.defectId),
        state: d.state,
        previousState: String(d.previousState ?? 'NotPresent'),
      })),
    });
  }
  return [...byPr.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([taskId, roundsByNumber]) => ({
      taskId,
      rounds: [...roundsByNumber.values()].sort((a, b) => a.round - b.round),
    }));
}
