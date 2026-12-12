// @code-analyzer — A cut is a direction, and this record says it is not a size
//
// **The campaign's cheapest instrument is a column sum over verdicts it already paid for.** §266 priced eighty cuts of one
// run's findings; §268 applied the promotion rule to that table and refused the best of them - `budget:20` at `+0.0074`
// against a bar of `0.0281`. §268.3 then wrote down the one thing the instrument cannot do, in the sentence that kept the
// refusal honest: *a re-cut prices an emission a run already bought, while a dispatch at `budget:20` asks the model for
// different comments, and nothing here prices that.* **That sentence was a hypothesis and it had never been measured.**
//
// **It has been measured, because the dispatch already happened.** Run `48485564269` reviewed fifty pull requests at
// `pull_request_budget: 12`; run `48566655545` reviewed **the same fifty** at `20`, with the same judge, the same corpus
// slice and the same 452 goldens. Nothing was bought for this file: both artifacts are committed, and the question is
// arithmetic over them.
//
// **Three numbers, and the third is the finding:**
//
// 1. **The two dispatches agree when cut the same way.** A's list cut at twelve scores `0.4039`; B's list cut at twelve
//    scores `0.4038`. **Two independent runs of one reviewer on one corpus, 0.0001 apart** - so the comparison the rest of
//    this file makes is between emissions and not between days.
// 2. **The cut's own answer.** Cutting A's list at twenty instead of twelve prices the step at **`+0.0249`**: the 56
//    comments it adds are credited 21 times, a marginal precision of `0.375` against a break-even of `0.202`.
// 3. **The dispatch's answer.** Asking the reviewer for twenty and cutting B's list at twenty scores **`+0.0080`** over
//    B's own twelve-cut: 49 more comments, credited 14 times, marginal precision `0.286`.
//
// **So a cut over-predicts the dispatch by 3.1×, and the mechanism is visible in the marginal precisions rather than
// inferred.** A cut adds the reviewer's own *surplus* - the comments it wrote and the budget withheld, already ranked
// highest - while a dispatch at a larger budget produces *new text* for the same slots, and the new text is weaker. **A
// cut is therefore an upper bound on the device it prices, not an estimate of it.** That is the same class of mistake as
// §252.3's union credit read as a policy, and the same repair: name what the arithmetic is, and stop reading it as what
// it is not.
//
// **What it does not overturn.** The refusal in §268 stands, and it now stands on a measurement rather than on a
// projection: `0.0080 < 0.0281`, short by `0.0201`. **A bound that was already below the bar is still below the bar when
// the truth turns out to be lower still** - which is the one direction in which an upper bound can be trusted.
//
// **What it does overturn is any table that reads a projected delta as a size.** The pool's own projection for the same
// step, on 161 rows, is `+0.0074`; the slice projection on these 50 rows is `+0.0249`. **The same step, two samples, a
// factor of 3.4 between the two answers** - so a projected delta's magnitude is a property of the rows it was computed on
// and says nothing about what a dispatch will score. Every projected figure carries the same label from here on.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import {
  pointOf,
  rate,
  readRecord,
  restrict,
  sharedRows,
  shippedSteps,
  signTest,
} from './lib/aacr-record.mjs';

/** The two dispatches, and the reason both are named: the step is the difference between them. */
export const ARMS = Object.freeze({
  twelve: 'benchmarks/aacr-run-48485564269-fold.json',
  twenty: 'benchmarks/aacr-run-48566655545-fold-b20.json',
});

/** The operating point whose sweep carries the same step projected on a larger row set. */
export const OPERATING_POINT_PATH = 'benchmarks/aacr-pool-operating-point.json';

/** The rule that decides whether the measured step may replace the shipped configuration. */
export const RULE_PATH = 'packages/intelligence/config/promotion-rule.json';

export const READING_VERSION = 'aacr-dispatch-check-v1';

/** The one step being priced, spelled once. */
export const STEP = Object.freeze({ from: 12, to: 20 });

/** Each finding's row of the matrix, read the way the operating point reads it. */
const creditOf = (finding) => finding?.matchedGoldens ?? [];

/**
 * **Which rows a step moved, and how lopsided the split is.**
 *
 * The unit is the pull request, because the pooled figure is one draw from a distribution whose unit is the row. A step
 * that moves nineteen rows up and three down is not described by its pooled delta; the sign test is what a reader of
 * "19 against 3" is actually asking for.
 */
function movedRows(low, high, rows) {
  let better = 0;
  let worse = 0;
  let unchanged = 0;
  for (const row of rows) {
    const delta =
      pointOf(restrict(high, [row]), shippedSteps(STEP.to)).f1 -
      pointOf(restrict(low, [row]), shippedSteps(STEP.from)).f1;
    if (delta > 1e-9) better += 1;
    else if (delta < -1e-9) worse += 1;
    else unchanged += 1;
  }
  return { better, worse, unchanged, p: rate(signTest(better, worse)) };
}

/**
 * **The step, priced twice on the same fifty rows: once as a cut, once as a dispatch.**
 *
 * Every point is computed from a record's own findings and its own counts, and the two arms are restricted to their
 * shared rows before anything is compared - **a figure from a row set the other arm does not hold is not a paired
 * figure**, and pairing is the whole of the comparison.
 */
export function dispatchCheck({ twelve, twenty, operatingPoint, rule }) {
  const left = readRecord(twelve, { name: 'the twelve dispatch' });
  const right = readRecord(twenty, { name: 'the twenty dispatch' });
  const rows = sharedRows(left, right);
  if (rows.length === 0)
    throw new Error('the two dispatches hold no row in common, so nothing is paired');

  const a = restrict(left, rows);
  const b = restrict(right, rows);
  if (a.totalGoldens !== b.totalGoldens)
    throw new Error(
      `the two arms hold ${String(a.totalGoldens)} and ${String(b.totalGoldens)} goldens on the same rows, so they are reading two corpora`,
    );

  const arms = {};
  for (const [arm, record] of [
    ['cutTwelve', a],
    ['cutTwenty', a],
    ['dispatchTwelve', b],
    ['dispatchTwenty', b],
  ]) {
    const budget = arm.endsWith('Twelve') ? STEP.from : STEP.to;
    arms[arm] = { budget, ...pointOf(record, shippedSteps(budget)) };
  }

  const cutDelta = rate(arms.cutTwenty.f1 - arms.cutTwelve.f1);
  const dispatchDelta = rate(arms.dispatchTwenty.f1 - arms.dispatchTwelve.f1);
  // **`score` names the field `truePositives`**, and a helper that read `tp` would have divided `undefined` by a count
  // and published `null` for the one number this file is about - which is what the first draft did, caught by the
  // assertion that the cut's marginal precision is above the dispatch's.
  const added = (high, low) => ({
    comments: high.emitted - low.emitted,
    credited: high.truePositives - low.truePositives,
    marginalPrecision: rate(
      (high.truePositives - low.truePositives) / Math.max(1, high.emitted - low.emitted),
    ),
    breakEven: rate(low.f1 / 2),
  });

  const bar = Number(rule?.minimumDelta);
  if (!Number.isFinite(bar) || bar < 0)
    throw new Error('the promotion rule has no minimumDelta, so no measured step can clear it');

  // **The pool's own projection for the same step**, read from the sweep rather than recomputed, and labelled with the row
  // set it was computed on - because the point of quoting it is that its magnitude is a property of that row set.
  const sweep = Array.isArray(operatingPoint?.sweep) ? operatingPoint.sweep : [];
  const pooled = sweep.find((entry) => entry?.cut === 'drop:test+drop-path:test+budget:20');
  const pooledBase = sweep.find((entry) => entry?.cut === 'drop:test+drop-path:test+budget:12');

  return {
    version: READING_VERSION,
    rows: { pullRequests: rows.length, goldens: a.totalGoldens },
    judge: { left: left.judge ?? null, right: right.judge ?? null },
    arms,
    step: {
      from: STEP.from,
      to: STEP.to,
      cut: { delta: cutDelta, ...added(arms.cutTwenty, arms.cutTwelve) },
      dispatch: { delta: dispatchDelta, ...added(arms.dispatchTwenty, arms.dispatchTwelve) },
      overprediction: rate(cutDelta / Math.max(dispatchDelta, 1e-9)),
    },
    perRow: {
      // **The cut, on one emission**: the same fifty rows, the same findings, two budgets.
      cut: movedRows(a, a, rows),
      // **The dispatch, on two emissions**: the twelve-run's cut at twelve against the twenty-run's cut at twenty.
      dispatch: movedRows(a, b, rows),
    },
    pooledProjection:
      pooled === undefined || pooledBase === undefined
        ? null
        : {
            rowSet: Number(operatingPoint?.rowSet?.pullRequests ?? 0),
            delta: rate(Number(pooled.f1) - Number(pooledBase.f1)),
          },
    rule: {
      version: Number(rule?.version ?? 0),
      minimumDelta: rate(bar),
      measured: dispatchDelta,
      admissible: dispatchDelta >= rate(bar),
      shortfall: rate(Math.max(0, bar - dispatchDelta)),
    },
  };
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * The claim this file publishes is a comparison of two deltas, so the assertions are about the comparison: that the arms
 * are paired, that each point is its own counts, that the cut is above the dispatch, and that the verdict is the rule's
 * arithmetic rather than a sentence about it. **A file that said "a cut over-predicts" while its own numbers said
 * otherwise would be the §266 defect with the sign reversed**, and the check that catches it is the fourth one below.
 */
export function assertDispatchCheck(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this instrument's version`,
    );
  const { rows, arms, step, rule } = reading;
  if (rows.pullRequests < 30)
    throw new Error('fewer than thirty paired rows is below the rule’s own minimum sample');

  for (const [name, point] of Object.entries(arms)) {
    const expected = (2 * point.truePositives) / Math.max(point.emitted + rows.goldens, 1);
    if (Math.abs(point.f1 - expected) > 0.000_05)
      throw new Error(`${name} publishes an F1 its own counts deny`);
    if (point.truePositives > point.emitted)
      throw new Error(`${name} credits more goldens than comments`);
  }

  // **The comparability the whole file rests on.** Two dispatches cut the same way have to agree, or the step being priced
  // is confounded with the run it was measured on.
  const drift = Math.abs(arms.cutTwelve.f1 - arms.dispatchTwelve.f1);
  if (drift > 0.005)
    throw new Error(
      `the two dispatches cut at twelve score ${String(arms.cutTwelve.f1)} and ${String(arms.dispatchTwelve.f1)}, ` +
        `which is ${drift.toFixed(4)} apart - too far to call the arms comparable`,
    );

  if (step.cut.delta <= 0)
    throw new Error('the cut prices the step at nothing, so there is no bound to publish');
  if (step.dispatch.delta < 0)
    throw new Error(
      'the dispatch scores the step below zero, so this record would be arguing for no device',
    );
  if (!(step.cut.delta > step.dispatch.delta))
    throw new Error(
      `the cut prices the step at ${String(step.cut.delta)} and the dispatch at ${String(step.dispatch.delta)}: ` +
        'the file claims the cut is an upper bound and its own numbers deny it',
    );
  if (!(step.cut.marginalPrecision > step.dispatch.marginalPrecision))
    throw new Error(
      'the cut and the dispatch have the same marginal precision, so the mechanism the prose names is not in the data',
    );

  if (rule.measured !== step.dispatch.delta)
    throw new Error('the verdict quotes a delta the dispatch did not measure');
  if (rule.admissible !== rule.measured >= rule.minimumDelta)
    throw new Error('the verdict is not the rule applied to the measured delta');
  if (rule.shortfall !== rate(Math.max(0, rule.minimumDelta - rule.measured)))
    throw new Error('the shortfall is not the bar minus the measured delta');

  return (
    `dispatch check green: ${String(rows.pullRequests)} paired rows / ${String(rows.goldens)} goldens; ` +
    `cut ${step.cut.delta >= 0 ? '+' : ''}${step.cut.delta.toFixed(4)} (marginal ${step.cut.marginalPrecision.toFixed(3)}), ` +
    `dispatch +${step.dispatch.delta.toFixed(4)} (marginal ${step.dispatch.marginalPrecision.toFixed(3)}), ` +
    `over-prediction ${step.overprediction.toFixed(1)}x; the measured step is ${rule.admissible ? 'admissible' : 'refused'} ` +
    `against a bar of ${rule.minimumDelta.toFixed(4)}`
  );
}

/** Read the reading back and compare it to a fresh one, byte for byte after the round trip. */
function main() {
  const args = process.argv.slice(2);
  // **`wants` takes the flag and returns the path beside it**, because a helper that compared the *index* to a string
  // returns false for every flag and silently writes nothing - which is what the first draft did: three green runs and no
  // artifact, and the `--check` step would have failed on a file that had never been created.
  const wants = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? null : (args[at + 1] ?? null);
  };

  const reading = dispatchCheck({
    twelve: JSON.parse(readFileSync(ARMS.twelve, 'utf8')),
    twenty: JSON.parse(readFileSync(ARMS.twenty, 'utf8')),
    operatingPoint: JSON.parse(readFileSync(OPERATING_POINT_PATH, 'utf8')),
    rule: JSON.parse(readFileSync(RULE_PATH, 'utf8')),
  });

  const out = wants('--out');
  if (out !== null) writeFileSync(out, `${JSON.stringify(reading, null, 2)}\n`);
  const check = wants('--check');
  if (check !== null && readFileSync(check, 'utf8') !== `${JSON.stringify(reading, null, 2)}\n`)
    throw new Error(`the bytes of ${check} are not this run's`);
  const assert = wants('--assert');
  if (assert !== null) assertDispatchCheck(JSON.parse(readFileSync(assert, 'utf8')));
  process.stdout.write(`${assertDispatchCheck(reading)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
