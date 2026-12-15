// @code-analyzer — The defect-shape sweep verdict, applied to the two runs the registered table names
//
// **What this module answers.** R-266 registered `defect_shapes: on` (the shared `DEFECT-SHAPE SWEEP` paragraph inside
// the five shipped lanes) against a three-band decision table before dispatching it (§296). This module pairs the
// shipped confirmation record (`benchmarks/martian-field-shipped-pool.json`, run 49340307370) with the swept record
// (`benchmarks/martian-field-defect-shapes.json`), pairs the two generation-gap records measured over the same golden
// corpus, and returns the band, the deltas and the refusal for any pair that does not share one denominator, one prompt
// device, one lane set or one emitted row count.
//
// **No model call, no new arithmetic of its own.** `poolReachable`, `emittedScored` and the partition come from the
// gap records; precision, recall and F1 come from the board records; this module only subtracts and applies the table.

export const DEFECT_SHAPE_VERDICT_VERSION = 'martian-defect-shape-verdict-v1';

/** The thresholds §296 wrote down before the dispatch, in F1 points (four decimals). */
export const DEFECT_SHAPE_VERDICT_TABLE = Object.freeze({
  acceptF1: 0.284,
  rejectF1: 0.2696,
  baselineF1: 0.2754,
  baselinePoolReach: 101,
});

const round4 = (value) => Math.round(Number(value) * 10000) / 10000;

function armsOf(record, label) {
  const ours = record?.rows?.find((row) => row?.isOurs === true) ?? null;
  const competitor = record?.rows?.find((row) => row?.isOurs === false) ?? null;
  if (ours === null || competitor === null) {
    throw new Error(`${label}: the board record must carry one row per arm, one of them ours`);
  }
  for (const field of ['candidates', 'tp', 'precision', 'recall', 'f1']) {
    if (typeof ours[field] !== 'number' || !Number.isFinite(ours[field])) {
      throw new Error(`${label}: our row carries no finite ${field}`);
    }
  }
  return { ours, competitor };
}

function laneSetOf(record) {
  const value = record?.configuration?.laneSet;
  return typeof value === 'string' && value !== '' ? value : 'shipped';
}

/**
 * **Which side of the prompt switch a record ran, with `undefined` meaning the record predates the switch.**
 *
 * A record written before R-266 carries no `defectShapes` key and ran the shipped prompt, so it is accepted as the
 * baseline; a record that wrote any value other than `off` or `on` is refused rather than guessed at.
 */
function defectShapesOf(record, label) {
  const value = record?.configuration?.defectShapes;
  if (value === undefined) return undefined;
  if (value === 'on' || value === 'off') return value;
  throw new Error(`${label}: defectShapes is ${JSON.stringify(value)}, not on/off`);
}

function assertSameCorpus(records) {
  const [, first] = records[0] ?? [];
  const pullRequests = first?.corpus?.pullRequests;
  const goldens = first?.corpus?.goldens;
  if (!Number.isInteger(pullRequests) || !Number.isInteger(goldens)) {
    throw new Error('the baseline record carries no corpus denominator');
  }
  for (const [label, record] of records) {
    if (record?.corpus?.pullRequests !== pullRequests || record?.corpus?.goldens !== goldens) {
      throw new Error(
        `${label}: goldens ${String(record?.corpus?.goldens)} over ${String(record?.corpus?.pullRequests)} ` +
          `pull requests do not share the baseline denominator ${String(goldens)} over ${String(pullRequests)}`,
      );
    }
  }
}

function coverageOf(gap, label) {
  const ours = gap?.coverage?.ours;
  const partition = gap?.coverage?.partition;
  if (ours === undefined || partition === undefined) {
    throw new Error(`${label}: the generation-gap record carries no coverage`);
  }
  return { ours, partition };
}

/**
 * **The verdict over one paired set of records.**
 *
 * Refuses, in order: a baseline that turned the sweep on, a candidate that did not, a lane set other than `shipped` on
 * either arm, a scope other than `pull-request`, a corpus denominator that differs between any two records, and a gap
 * whose emitted row count disagrees with the board record beside it - each is a way two different products could be
 * compared as one.
 */
export function defectShapeVerdictOf({ baselineRecord, sweepRecord, baselineGap, sweepGap }) {
  const baseline = armsOf(baselineRecord, 'baseline');
  const sweep = armsOf(sweepRecord, 'sweep');
  if (defectShapesOf(baselineRecord, 'baseline') === 'on')
    throw new Error('the baseline record turned the defect-shape sweep on');
  if (defectShapesOf(sweepRecord, 'sweep') !== 'on')
    throw new Error('the sweep record did not record defectShapes: on');
  for (const [label, record] of [
    ['baseline', baselineRecord],
    ['sweep', sweepRecord],
  ]) {
    if (laneSetOf(record) !== 'shipped')
      throw new Error(`${label}: the lane set is ${laneSetOf(record)}, not shipped`);
    if (record?.configuration?.scope !== 'pull-request')
      throw new Error(
        `${label}: the scope is ${String(record?.configuration?.scope)}, not pull-request`,
      );
  }

  assertSameCorpus([
    ['baseline record', baselineRecord],
    ['sweep record', sweepRecord],
    ['baseline gap', baselineGap],
    ['sweep gap', sweepGap],
  ]);

  const baseCoverage = coverageOf(baselineGap, 'baseline gap');
  const sweepCoverage = coverageOf(sweepGap, 'sweep gap');
  for (const [label, row, coverage] of [
    ['baseline', baseline.ours, baseCoverage.ours],
    ['sweep', sweep.ours, sweepCoverage.ours],
  ]) {
    if (coverage.emittedRows !== row.candidates) {
      throw new Error(
        `${label}: the gap records ${String(coverage.emittedRows)} emitted rows and the board record ` +
          `${String(row.candidates)} candidates, so the two describe different emissions`,
      );
    }
  }

  const delta = {
    f1: round4(sweep.ours.f1 - baseline.ours.f1),
    precision: round4(sweep.ours.precision - baseline.ours.precision),
    recall: round4(sweep.ours.recall - baseline.ours.recall),
    candidates: sweep.ours.candidates - baseline.ours.candidates,
    truePositives: sweep.ours.tp - baseline.ours.tp,
    poolReachable: sweepCoverage.ours.poolReachable - baseCoverage.ours.poolReachable,
    poolScored: sweepCoverage.ours.poolScored - baseCoverage.ours.poolScored,
    emittedScored: sweepCoverage.ours.emittedScored - baseCoverage.ours.emittedScored,
  };

  const table = DEFECT_SHAPE_VERDICT_TABLE;
  const reasons = [];
  let verdict;
  let next;
  if (
    sweep.ours.f1 >= table.acceptF1 &&
    sweepCoverage.ours.poolReachable > table.baselinePoolReach
  ) {
    verdict = 'accept';
    reasons.push(
      `emitted F1 ${sweep.ours.f1.toFixed(4)} clears the accepted line ${table.acceptF1.toFixed(4)}`,
      `pool reach ${String(sweepCoverage.ours.poolReachable)} is wider than the baseline ` +
        `${String(baseCoverage.ours.poolReachable)}`,
    );
    next =
      'promote the defect-shape sweep to the shipped prompt after the same guard, and attribute the gain by category and lane';
  } else if (
    sweep.ours.f1 <= table.rejectF1 ||
    (sweep.ours.f1 <= table.baselineF1 &&
      sweepCoverage.ours.poolReachable <= table.baselinePoolReach)
  ) {
    verdict = 'reject';
    if (sweep.ours.f1 <= table.rejectF1)
      reasons.push(
        `emitted F1 ${sweep.ours.f1.toFixed(4)} is at or below the rejection line ${table.rejectF1.toFixed(4)}`,
      );
    if (
      sweep.ours.f1 <= table.baselineF1 &&
      sweepCoverage.ours.poolReachable <= table.baselinePoolReach
    )
      reasons.push(
        `F1 does not improve on the baseline ${table.baselineF1.toFixed(4)} and pool reach ` +
          `${String(sweepCoverage.ours.poolReachable)} does not widen past ${String(table.baselinePoolReach)}`,
      );
    next =
      'the prompt sweep is not the generation answer; the next device changes the candidate budget or the corpus rather than adding wording to the same five calls';
  } else {
    verdict = 'tie';
    reasons.push(
      `emitted F1 ${sweep.ours.f1.toFixed(4)} sits between the rejection line ${table.rejectF1.toFixed(4)} and the accepted line ${table.acceptF1.toFixed(4)}`,
    );
    next =
      'no default change; read which shapes were still missed from the new generation gap and register one narrower sweep or a one-slot lane swap';
  }

  return {
    version: DEFECT_SHAPE_VERDICT_VERSION,
    measuredAt: sweepRecord.measuredAt ?? baselineRecord.measuredAt ?? null,
    device: { baseline: 'off', candidate: 'on' },
    corpus: {
      pullRequests: baselineRecord.corpus.pullRequests,
      goldens: baselineRecord.corpus.goldens,
    },
    judge: sweepRecord.judge ?? baselineRecord.judge ?? null,
    table: { ...table },
    runs: {
      baseline: baselineRecord.run ?? null,
      sweep: sweepRecord.run ?? null,
    },
    arms: {
      shipped: baseline.ours,
      sweep: sweep.ours,
      competitor: { baseline: baseline.competitor, sweep: sweep.competitor },
    },
    delta,
    coverage: {
      shipped: baseCoverage.ours,
      sweep: sweepCoverage.ours,
      partition: { shipped: baseCoverage.partition, sweep: sweepCoverage.partition },
    },
    lanes: Array.isArray(sweepGap.lanes) ? sweepGap.lanes : [],
    categories: Array.isArray(sweepGap.categories) ? sweepGap.categories : [],
    decision: { verdict, reasons, next },
  };
}
