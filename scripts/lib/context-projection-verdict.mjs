// @code-analyzer — The context-projection verdict, applied to the run the table §300 registered before it ran
//
// **What this module answers.** R-268 wired the context-economy projection into the review prompt behind an
// off-by-default switch and registered a three-band decision table before dispatching the `context_projection: on`
// arm (§300). This module pairs the shipped emitted record (`benchmarks/martian-field-defect-shapes.json`, the
// §297 accept point at F1 `0.3103`) with the projected arm's board record, reads the projection receipt totals from
// the arm's own harness record, and returns the band, the paired deltas and the refusal for any record that does not
// name the same corpus, prompt devices, lane set, scope or judge.
//
// **No model call, no new arithmetic of its own.** Precision, recall and F1 come from the board records; the saved
// bytes and tokens come from the harness's engine receipts; this module only subtracts and applies the table.

export const CONTEXT_PROJECTION_VERDICT_VERSION = 'martian-context-projection-verdict-v1';

/** The thresholds §300 wrote down before the dispatch, in F1 points (four decimals). */
export const CONTEXT_PROJECTION_VERDICT_TABLE = Object.freeze({
  acceptF1: 0.3103,
  rejectF1: 0.2965,
  baselineF1: 0.3103,
  baselineCandidates: 478,
  baselineTruePositives: 101,
});

const round4 = (value) => Math.round(Number(value) * 10000) / 10000;

function armsOf(record, label, requireCompetitor = true) {
  const ours = record?.rows?.find((row) => row?.isOurs === true) ?? null;
  const competitor = record?.rows?.find((row) => row?.isOurs === false) ?? null;
  if (ours === null || (requireCompetitor && competitor === null)) {
    throw new Error(
      requireCompetitor
        ? `${label}: the board record must carry one row per arm, one of them ours`
        : `${label}: the board record carries no row for our reviewer`,
    );
  }
  for (const field of ['candidates', 'tp', 'precision', 'recall', 'f1']) {
    if (typeof ours[field] !== 'number' || !Number.isFinite(ours[field]))
      throw new Error(`${label}: our row carries no finite ${field}`);
  }
  return { ours, competitor };
}

function assertSameProduct(baselineRecord, armRecord) {
  const baselineCorpus = baselineRecord?.corpus;
  const armCorpus = armRecord?.corpus;
  if (
    !Number.isInteger(baselineCorpus?.pullRequests) ||
    !Number.isInteger(baselineCorpus?.goldens) ||
    baselineCorpus.pullRequests !== armCorpus?.pullRequests ||
    baselineCorpus.goldens !== armCorpus?.goldens
  ) {
    throw new Error(
      `the two records do not share one corpus denominator: ${String(baselineRecord?.corpus?.goldens)} over ` +
        `${String(baselineRecord?.corpus?.pullRequests)} against ${String(armCorpus?.goldens)} over ` +
        `${String(armCorpus?.pullRequests)}`,
    );
  }
  for (const [label, record] of [
    ['baseline', baselineRecord],
    ['arm', armRecord],
  ]) {
    if (record?.configuration?.defectShapes !== 'on')
      throw new Error(`${label}: the defect-shape sweep is not on in this record`);
    if (record?.configuration?.laneSet !== 'shipped')
      throw new Error(
        `${label}: the lane set is ${String(record?.configuration?.laneSet)}, not shipped`,
      );
    if (record?.configuration?.scope !== 'pull-request')
      throw new Error(
        `${label}: the scope is ${String(record?.configuration?.scope)}, not pull-request`,
      );
  }
  const baselineProjection = baselineRecord?.configuration?.contextProjection;
  if (baselineProjection !== undefined && baselineProjection !== 'off')
    throw new Error(
      `the baseline record ran contextProjection: ${JSON.stringify(baselineProjection)}, not off`,
    );
  if (armRecord?.configuration?.contextProjection !== 'on')
    throw new Error('the arm record did not record contextProjection: on');
  const baselineJudge = baselineRecord?.judge;
  const armJudge = armRecord?.judge;
  if (baselineJudge?.model !== armJudge?.model)
    throw new Error(
      `the judge models differ: ${String(baselineJudge?.model)} against ${String(armJudge?.model)}`,
    );
}

function projectionOf(harnessRecord) {
  if (harnessRecord?.configuration?.contextProjection !== 'on')
    throw new Error('the harness record did not run contextProjection: on');
  const totals = harnessRecord?.contextProjection;
  if (totals === null || typeof totals !== 'object')
    throw new Error('the harness record carries no contextProjection receipt totals');
  for (const field of [
    'calls',
    'projected',
    'fallback',
    'originalBytes',
    'projectedBytes',
    'savedBytes',
    'originalTokens',
    'projectedTokens',
    'savedTokens',
  ]) {
    if (typeof totals[field] !== 'number' || !Number.isFinite(totals[field])) {
      throw new Error(`the projection receipt carries no finite ${field}`);
    }
  }
  if (typeof harnessRecord?.prsScored !== 'number' || harnessRecord.prsScored <= 0)
    throw new Error('the harness record carries no scored pull requests');
  if (totals.calls !== harnessRecord.prsScored)
    throw new Error(
      `the projection recorded ${String(totals.calls)} calls for ${String(harnessRecord.prsScored)} pull requests`,
    );
  if (totals.projected + totals.fallback !== totals.calls)
    throw new Error('projected and fallback receipts do not sum to the calls they describe');
  if (totals.savedBytes !== totals.originalBytes - totals.projectedBytes)
    throw new Error('the saved byte total does not equal original minus projected bytes');
  if (totals.savedTokens !== totals.originalTokens - totals.projectedTokens)
    throw new Error('the saved token total does not equal original minus projected tokens');
  return { ...totals, reasons: { ...(totals.reasons ?? {}) } };
}

/**
 * **The verdict over one paired set of records.**
 *
 * Refuses: a baseline that turned the projection on, an arm that did not, a baseline that is not the §297 shipped
 * point, a defect-shape sweep or lane set or scope that differs between the arms, a differing corpus or judge, and a
 * harness record whose projection totals do not add up or do not cover the scored pull requests. The arm may carry
 * only our row because §300 dispatched `competitor: off`; the baseline must carry both arms.
 */
export function contextProjectionVerdictOf({ baselineRecord, armRecord, harnessRecord }) {
  const baseline = armsOf(baselineRecord, 'baseline');
  // **The arm carries only our row when the dispatch ran `competitor: off`.** §300 registered exactly that arm: the
  // prompt device is ours, the competitor's recorded §297 row is unchanged by it, and the decision table reads only
  // our emitted F1 against the shipped point. Requiring a re-bought competitor row would refuse a complete measurement.
  const arm = armsOf(armRecord, 'arm', false);
  assertSameProduct(baselineRecord, armRecord);

  const table = CONTEXT_PROJECTION_VERDICT_TABLE;
  if (round4(baseline.ours.f1) !== table.baselineF1)
    throw new Error(
      `the baseline F1 is ${baseline.ours.f1.toFixed(4)}, not the registered shipped point ${table.baselineF1.toFixed(4)}`,
    );
  if (baseline.ours.candidates !== table.baselineCandidates)
    throw new Error(
      `the baseline emitted ${String(baseline.ours.candidates)} candidates, not the registered ` +
        `${String(table.baselineCandidates)}`,
    );
  if (baseline.ours.tp !== table.baselineTruePositives)
    throw new Error(
      `the baseline credited ${String(baseline.ours.tp)} true positives, not the registered ` +
        `${String(table.baselineTruePositives)}`,
    );

  const projection = projectionOf(harnessRecord);

  const delta = {
    f1: round4(arm.ours.f1 - baseline.ours.f1),
    precision: round4(arm.ours.precision - baseline.ours.precision),
    recall: round4(arm.ours.recall - baseline.ours.recall),
    candidates: arm.ours.candidates - baseline.ours.candidates,
    truePositives: arm.ours.tp - baseline.ours.tp,
  };

  const reasons = [];
  let verdict;
  let next;
  const saved = projection.savedTokens > 0 && projection.projected > 0;
  if (saved && arm.ours.f1 >= table.acceptF1) {
    verdict = 'accept';
    reasons.push(
      `the projection saved ${String(projection.savedBytes)} bytes (${String(projection.savedTokens)} approximate tokens) over ${String(projection.calls)} calls`,
      `emitted F1 ${arm.ours.f1.toFixed(4)} is not below the shipped point ${table.acceptF1.toFixed(4)}`,
    );
    next =
      'promote contextProjection to the shipped default in the next round after the same codegen, promoter and guard checks §298 ran';
  } else if (!saved || arm.ours.f1 <= table.rejectF1) {
    verdict = 'reject';
    if (!saved)
      reasons.push(
        `the projection saved ${String(projection.savedBytes)} bytes (${String(projection.savedTokens)} tokens) over ${String(projection.projected)} projected calls`,
      );
    if (arm.ours.f1 <= table.rejectF1)
      reasons.push(
        `emitted F1 ${arm.ours.f1.toFixed(4)} is at or below the rejection line ${table.rejectF1.toFixed(4)}`,
      );
    next =
      'keep the context projection off at the engine default, record the artifact and close the device';
  } else {
    verdict = 'inconclusive';
    reasons.push(
      `the projection saved ${String(projection.savedTokens)} tokens but emitted F1 ${arm.ours.f1.toFixed(4)} sits between the rejection line ${table.rejectF1.toFixed(4)} and the shipped point ${table.acceptF1.toFixed(4)}`,
    );
    next = 'no promotion; register a larger corpus before spending a second arm';
  }

  return {
    version: CONTEXT_PROJECTION_VERDICT_VERSION,
    measuredAt: armRecord.measuredAt ?? baselineRecord.measuredAt ?? null,
    device: { baseline: 'off', candidate: 'on' },
    corpus: {
      pullRequests: baselineRecord.corpus.pullRequests,
      goldens: baselineRecord.corpus.goldens,
    },
    judge: armRecord.judge ?? baselineRecord.judge ?? null,
    table: { ...table },
    runs: {
      baseline: baselineRecord.run ?? null,
      arm: armRecord.run ?? null,
    },
    arms: {
      shipped: baseline.ours,
      projected: arm.ours,
      competitor: { baseline: baseline.competitor, arm: arm.competitor },
    },
    delta,
    projection,
    decision: { verdict, reasons, next },
  };
}
