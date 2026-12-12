// @code-analyzer — The rule was chosen on three records, so the record that confirms it has to be a dispatch
//
// **§271 shipped as `measured` with `confirmedOn: null`, and that field is the whole of what was owed.** A rule chosen
// between two measured groups and then confirmed on the same rows is a threshold fitted to them, so the confirmation is a
// dispatch: fifty pull requests the three discovery records do not contain, at the shipped budget, same judge, same corpus.
//
// **The four sentences it is judged by were written before it ran.** They are §271's `admissibility` conditions, extracted
// into one function so a second copy cannot become a second rule, and they are about precision gain, F1 floor, the identity
// the exemption guarantees and the sign test - **not** about retention, which is the condition that measures a repair.
//
// **What this file adds is the state machine around them**, which is three lines and the only three that matter: a passing
// reading carries the run id in `confirmedOn`, a failing one carries `null`, and a reading that has neither is refused by
// the assertion rather than published.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import {
  CONFIRM_VERSION,
  LANE_RULE,
  assertGroundedConfirm,
  confirmGroundedLane,
} from './aacr-grounded-lane.mjs';

/**
 * **The dispatch this reading is about**, named by its artifact rather than by a date, because a confirmation is one run.
 *
 * The slice is `skip 150 / max 50` at `pull_request_budget: 12`: fifty pull requests of the same corpus that neither of the
 * two replication runs contains, scored against the same goldens by the same judge. **The pool's rows are not disjoint
 * from it**, and that is disclosed rather than smoothed over: what is held out is the *emission*, not the answer key - the
 * comments this dispatch asks the model for have never been written, which is the population a re-cut cannot produce.
 */
export const HELD_OUT_PATH = 'benchmarks/aacr-run-48980417269-heldout.json';

export { CONFIRM_VERSION, assertGroundedConfirm };

/** The confirmation, from one held-out artifact and the rule §271 froze. */
export function groundedConfirm({ record, rule = LANE_RULE }) {
  return confirmGroundedLane({ record, rule });
}

function main() {
  const args = process.argv.slice(2);
  const wants = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? null : args[at + 1];
  };

  const reading = groundedConfirm({
    record: JSON.parse(readFileSync(HELD_OUT_PATH, 'utf8')),
  });

  const out = wants('--out');
  if (out !== null) writeFileSync(out, `${JSON.stringify(reading, null, 2)}\n`);
  const check = wants('--check');
  if (check !== null && readFileSync(check, 'utf8') !== `${JSON.stringify(reading, null, 2)}\n`)
    throw new Error(`the bytes of ${check} are not this run's`);
  const assert = wants('--assert');
  if (assert !== null) assertGroundedConfirm(JSON.parse(readFileSync(assert, 'utf8')));
  process.stdout.write(`${assertGroundedConfirm(reading)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
