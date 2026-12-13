// @code-analyzer — The rule was chosen on three records, so the record that confirms it has to be a dispatch
//
// **§271 shipped as `measured` with `confirmedOn: null`, and that field is the whole of what was owed.** A rule chosen
// between two measured groups and then confirmed on the same rows is a threshold fitted to them, so the confirmation is a
// dispatch: pull requests the three discovery records do not contain, at the shipped budget, same judge, same corpus.
//
// **The four sentences it is judged by were written before it ran.** They are §271's `admissibility` conditions, extracted
// into one function so a second copy cannot become a second rule, and they are about precision gain, F1 floor, the identity
// the exemption guarantees and the sign test - **not** about retention, which is the condition that measures a repair.
//
// **What this file adds is the state machine around them**, which is three lines and the only three that matter: a passing
// reading carries the run id in `confirmedOn`, a failing one carries `null`, and a reading that has neither is refused by
// the assertion rather than published.
//
// **R-253 added a second dispatch and did not add a second chance.** §273's forty-six rows produced eight movers and
// `p 0.0703`; §273.6 answered that with a larger slice, so the reading now names a list of held-out artifacts. **The verdict
// is the newest dispatch's alone** - the rule that one dispatch must clear its own ceiling predates both results - and the
// two are pooled only as a published sensitivity figure, which cannot fill `confirmedOn`.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import {
  CONFIRM_VERSION,
  LANE_RULE,
  assertGroundedConfirm,
  confirmGroundedLane,
} from './aacr-grounded-lane.mjs';

/**
 * **The dispatches this reading is about**, named by their artifacts rather than by dates, because a confirmation is a run.
 *
 * The first is `skip 150 / max 50` at `pull_request_budget: 12` and the second is `skip 50 / max 100` at the same budget -
 * two slices of one corpus, disjoint in rows, each scored against the same goldens by the same judge. **The pool's rows are
 * not disjoint from either**, and that is disclosed rather than smoothed over: what is held out is the *emission*, not the
 * answer key - the comments a dispatch asks the model for have never been written, which is the population a re-cut cannot
 * produce. `aacr-corpus-exhaustion.json` measures the strength of that claim instead of asserting it.
 */
export const HELD_OUT_PATHS = Object.freeze([
  'benchmarks/aacr-run-48980417269-heldout.json',
  'benchmarks/aacr-run-48992917578-heldout.json',
  // **The third look, bought after the second refused**, and the one that answered: 196 rows, 14 better against 2 worse at
  // `0.01667`, which is the ceiling §275.5 registered for exactly this cell. It is listed rather than replacing the second
  // because a family is its whole sequence - and because the construction refuses a dispatch appended after a verdict, so a
  // fourth look would be a new family and not a stronger version of this one.
  'benchmarks/aacr-run-49040378628-heldout.json',
]);

/** The newest dispatch, which is the one the verdict is about. Kept as a name because a single run is the common case. */
export const HELD_OUT_PATH = HELD_OUT_PATHS[HELD_OUT_PATHS.length - 1];

export { CONFIRM_VERSION, assertGroundedConfirm };

/** The confirmation, from the held-out artifacts and the rule §271 froze. */
export function groundedConfirm({ record, records, rule = LANE_RULE }) {
  if (records !== undefined) return confirmGroundedLane({ records, rule });
  return confirmGroundedLane({ record, rule });
}

function main() {
  const args = process.argv.slice(2);
  const wants = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? null : args[at + 1];
  };
  const heldOut = args.flatMap((token, at) => (token === '--held-out' ? [args[at + 1]] : []));
  const paths = heldOut.length === 0 ? [...HELD_OUT_PATHS] : heldOut;

  const reading = groundedConfirm({
    records: paths.map((path) => JSON.parse(readFileSync(path, 'utf8'))),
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
