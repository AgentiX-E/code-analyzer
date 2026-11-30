/**
 * **Declaration for `mcr-model-stream.mjs` (R-186).**
 *
 * Adapts the published MCR-Bench deepseek-v3.2 model output to the R-184 decision-layer ablation instrument, so the
 * forgetting / misalignment device is priced on real model behaviour rather than on the closed annotation. Pure:
 * no I/O, no clock, no model.
 */

/** A defect card as the model reported it, already mapped to the instrument's state vocabulary. */
export interface ModelDefect {
  readonly defectId: string;
  readonly state: string;
  readonly previousState: string;
  readonly location: { readonly file: string; readonly lines: string };
}

/** One parsed model response round, grouped later by PR. */
export interface ModelRound {
  readonly taskId: string;
  readonly round: number;
  readonly defects: readonly ModelDefect[];
}

/** A PR with its rounds sorted by number — the shape `ablateTask` consumes. */
export interface ModelTask {
  readonly taskId: string;
  readonly rounds: readonly Array<{
    readonly round: number;
    readonly defects: ReadonlyArray<{
      readonly defectId: string;
      readonly state: string;
      readonly previousState: string;
    }>;
  }>;
}

/** The raw shape of one published `py_responses.jsonl` line. */
export interface ModelResponseLine {
  readonly task_id: string;
  readonly generated_results: {
    readonly task_id?: string;
    readonly round_id: number;
    readonly defects: ReadonlyArray<{
      readonly defect_id: string;
      readonly title?: string;
      readonly description?: string;
      readonly state_transition?: {
        readonly previous_state?: string;
        readonly current_state?: string;
      };
      readonly location?: { readonly file?: string; readonly lines?: string };
    }>;
  };
}

/** Strip `_roundN` from a task id; the ordinal lives in `round_id`. */
export function prKeyFromTaskId(taskId: string): string;

/** Parse one published response line; throws on a state outside New/Open/Resolved. */
export function parseModelRound(line: ModelResponseLine): ModelRound;

/** Group parsed rounds by PR, sort by round number, reject duplicate (PR, round) pairs. */
export function modelResponsesToTasks(
  rounds: ReadonlyArray<{
    readonly taskId: string;
    readonly round: number;
    readonly defects: ReadonlyArray<{
      readonly defectId: string;
      readonly state: string;
      readonly previousState?: string;
    }>;
  }>,
): ModelTask[];
