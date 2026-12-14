// @code-analyzer — The lane-set verdict, applied to the two runs the registered table names
//
// **What this module answers.** R-265 registered `lane_set: wide` (the shipped five lanes plus `behaviour`) against a
// three-band decision table before dispatching it (§294). This module pairs the shipped confirmation record
// (`benchmarks/martian-field-shipped-pool.json`, run 49340307370) with the wide record
// (`benchmarks/martian-field-wide-lanes.json`, run 49411263334), pairs the two generation-gap records measured over
// the same golden corpus, and returns the band, the deltas and the refusal for any pair that does not share one
// denominator, one lane-set attribution or one emitted row count.
//
// **No model call, no new arithmetic of its own.** `poolReachable`, `emittedScored` and the partition come from the
// gap records; precision, recall and F1 come from the board records; this module only subtracts and applies the table.

export const LANE_SET_VERDICT_VERSION = 'martian-lane-set-verdict-v1';

/** The thresholds §294 wrote down before the dispatch, in F1 points (four decimals). */
export const LANE_SET_VERDICT_TABLE = Object.freeze({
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
 * Refuses, in order: a baseline whose lane set is not `shipped`, a wide arm whose lane set is not `wide`, a corpus
 * denominator that differs between any two records, and a gap whose emitted row count disagrees with the board record
 * beside it - each is a way two runs of different products could be compared as one.
 */
export function laneSetVerdictOf({ baselineRecord, wideRecord, baselineGap, wideGap }) {
  const baseline = armsOf(baselineRecord, 'baseline');
  const wide = armsOf(wideRecord, 'wide');
  const baselineLaneSet = laneSetOf(baselineRecord);
  const wideLaneSet = laneSetOf(wideRecord);
  if (baselineLaneSet !== 'shipped')
    throw new Error(`the baseline record's lane set is ${baselineLaneSet}, not shipped`);
  if (wideLaneSet !== 'wide')
    throw new Error(`the wide record's lane set is ${wideLaneSet}, not wide`);

  assertSameCorpus([
    ['baseline record', baselineRecord],
    ['wide record', wideRecord],
    ['baseline gap', baselineGap],
    ['wide gap', wideGap],
  ]);

  const baseCoverage = coverageOf(baselineGap, 'baseline gap');
  const wideCoverage = coverageOf(wideGap, 'wide gap');
  for (const [label, row, coverage] of [
    ['baseline', baseline.ours, baseCoverage.ours],
    ['wide', wide.ours, wideCoverage.ours],
  ]) {
    if (coverage.emittedRows !== row.candidates) {
      throw new Error(
        `${label}: the gap records ${String(coverage.emittedRows)} emitted rows and the board record ` +
          `${String(row.candidates)} candidates, so the two describe different emissions`,
      );
    }
  }

  const delta = {
    f1: round4(wide.ours.f1 - baseline.ours.f1),
    precision: round4(wide.ours.precision - baseline.ours.precision),
    recall: round4(wide.ours.recall - baseline.ours.recall),
    candidates: wide.ours.candidates - baseline.ours.candidates,
    truePositives: wide.ours.tp - baseline.ours.tp,
    poolReachable: wideCoverage.ours.poolReachable - baseCoverage.ours.poolReachable,
    poolScored: wideCoverage.ours.poolScored - baseCoverage.ours.poolScored,
    emittedScored: wideCoverage.ours.emittedScored - baseCoverage.ours.emittedScored,
  };

  const table = LANE_SET_VERDICT_TABLE;
  const reasons = [];
  let verdict;
  let next;
  if (wide.ours.f1 >= table.acceptF1 && wideCoverage.ours.poolReachable > table.baselinePoolReach) {
    verdict = 'accept';
    reasons.push(
      `emitted F1 ${wide.ours.f1.toFixed(4)} clears the accepted line ${table.acceptF1.toFixed(4)}`,
      `pool reach ${String(wideCoverage.ours.poolReachable)} is wider than the baseline ${String(baseCoverage.ours.poolReachable)}`,
    );
    next = 'promote wide after the same guard, and attribute the gain per lane';
  } else if (
    wide.ours.f1 <= table.rejectF1 ||
    (wide.ours.f1 <= table.baselineF1 && wideCoverage.ours.poolReachable <= table.baselinePoolReach)
  ) {
    verdict = 'reject';
    if (wide.ours.f1 <= table.rejectF1)
      reasons.push(
        `emitted F1 ${wide.ours.f1.toFixed(4)} is at or below the rejection line ${table.rejectF1.toFixed(4)}`,
      );
    if (
      wide.ours.f1 <= table.baselineF1 &&
      wideCoverage.ours.poolReachable <= table.baselinePoolReach
    )
      reasons.push(
        `F1 does not improve on the baseline ${table.baselineF1.toFixed(4)} and pool reach ` +
          `${String(wideCoverage.ours.poolReachable)} does not widen past ${String(table.baselinePoolReach)}`,
      );
    next =
      'wide is not the generation answer; target the missed bug shapes inside the shipped lanes rather than adding a sixth call';
  } else {
    verdict = 'tie';
    reasons.push(
      `emitted F1 ${wide.ours.f1.toFixed(4)} sits between the rejection line ${table.rejectF1.toFixed(4)} and the accepted line ${table.acceptF1.toFixed(4)}`,
    );
    next =
      'no default change; read behaviour-exclusive goldens from the generation gap and decide whether a one-slot swap is the next registered device';
  }

  return {
    version: LANE_SET_VERDICT_VERSION,
    measuredAt: wideRecord.measuredAt ?? baselineRecord.measuredAt ?? null,
    device: { baseline: baselineLaneSet, candidate: wideLaneSet },
    corpus: {
      pullRequests: baselineRecord.corpus.pullRequests,
      goldens: baselineRecord.corpus.goldens,
    },
    judge: wideRecord.judge ?? baselineRecord.judge ?? null,
    table: { ...table },
    runs: {
      baseline: baselineRecord.run ?? null,
      wide: wideRecord.run ?? null,
    },
    arms: {
      shipped: baseline.ours,
      wide: wide.ours,
      competitor: { baseline: baseline.competitor, wide: wide.competitor },
    },
    delta,
    coverage: {
      shipped: baseCoverage.ours,
      wide: wideCoverage.ours,
      partition: { shipped: baseCoverage.partition, wide: wideCoverage.partition },
    },
    lanes: Array.isArray(wideGap.lanes) ? wideGap.lanes : [],
    categories: Array.isArray(wideGap.categories) ? wideGap.categories : [],
    decision: { verdict, reasons, next },
  };
}
