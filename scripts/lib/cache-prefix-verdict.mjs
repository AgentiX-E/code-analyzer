// @code-analyzer — The cache-aligned-contract verdict, applied to the run the table §302 registered before it ran
//
// **What this module answers.** R-269 registered a three-band decision table before dispatching the `cache_prefix: on`
// arm: the device leaves every rule, budget, sweep and schema intact but moves the per-pull-request file count and
// enumerated path list out of rule 2, so a lane's instruction block is one cacheable prefix across pull requests.
// This module pairs the shipped emitted record (`benchmarks/martian-field-defect-shapes.json`, the §297 accept point
// at F1 `0.3103`) with the cache-aligned arm's board record, reads the arm's own `generationSpend` totals from its
// harness record, and returns the band, the paired deltas and the refusal for any record that does not name the same
// corpus, prompt devices, lane set, scope or judge.
//
// **No model call, no new arithmetic of its own.** Precision, recall and F1 come from the board records; the cache
// split and the priced totals come from the ledger the harness wrote; this module only subtracts and applies the table.

export const CACHE_PREFIX_VERDICT_VERSION = 'martian-cache-prefix-verdict-v1';

/** The thresholds §302 wrote down before the dispatch, in F1 points (four decimals) and cached prompt tokens. */
export const CACHE_PREFIX_VERDICT_TABLE = Object.freeze({
  acceptF1: 0.3103,
  rejectF1: 0.2965,
  baselineF1: 0.3103,
  baselineCandidates: 478,
  baselineTruePositives: 101,
  baselineCacheHitTokens: 97792,
  baselineCostUsd: 0.57752,
  baselineCalls: 250,
  acceptCacheHitTokens: 400000,
  rejectCacheHitTokens: 200000,
});

const round4 = (value) => Math.round(Number(value) * 10000) / 10000;
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const round6 = (value) => Math.round(Number(value) * 1000000) / 1000000;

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
  if (armRecord?.configuration?.contextProjection !== 'off')
    throw new Error(
      `the arm record ran contextProjection: ${JSON.stringify(armRecord?.configuration?.contextProjection)}, not off`,
    );
  const baselineCache = baselineRecord?.configuration?.cachePrefix;
  if (baselineCache !== undefined && baselineCache !== 'off')
    throw new Error(
      `the baseline record ran cachePrefix: ${JSON.stringify(baselineCache)}, not off`,
    );
  if (armRecord?.configuration?.cachePrefix !== 'on')
    throw new Error('the arm record did not record cachePrefix: on');
  const baselineJudge = baselineRecord?.judge;
  const armJudge = armRecord?.judge;
  if (baselineJudge?.model !== armJudge?.model)
    throw new Error(
      `the judge models differ: ${String(baselineJudge?.model)} against ${String(armJudge?.model)}`,
    );
}

function spendOf(harnessRecord, corpus) {
  if (harnessRecord?.configuration?.cachePrefix !== 'on')
    throw new Error('the harness record did not run cachePrefix: on');
  if (harnessRecord?.configuration?.contextProjection !== 'off')
    throw new Error('the harness record did not run contextProjection: off');
  if (harnessRecord?.configuration?.defectShapes !== 'on')
    throw new Error('the harness record did not run the defect-shape sweep');
  if (harnessRecord?.configuration?.scope !== 'pull-request')
    throw new Error('the harness record did not run the pull-request scope');
  if (harnessRecord?.configuration?.laneSet !== 'shipped')
    throw new Error('the harness record did not run the shipped lane set');
  if (harnessRecord?.prsScored !== corpus.pullRequests)
    throw new Error(
      `the harness scored ${String(harnessRecord?.prsScored)} pull requests, not the corpus's ` +
        `${String(corpus.pullRequests)}`,
    );
  const spend = harnessRecord?.generationSpend;
  if (spend === null || typeof spend !== 'object')
    throw new Error('the harness record carries no generationSpend block');
  for (const field of [
    'calls',
    'promptTokens',
    'cacheHitTokens',
    'cacheMissTokens',
    'completionTokens',
    'costUsd',
    'cacheNeutralUsd',
  ]) {
    if (typeof spend[field] !== 'number' || !Number.isFinite(spend[field]))
      throw new Error(`the generation spend carries no finite ${field}`);
  }
  if (spend.calls <= 0 || spend.promptTokens <= 0)
    throw new Error('the generation spend records no calls or no prompt tokens');
  if (spend.cacheHitTokens + spend.cacheMissTokens !== spend.promptTokens)
    throw new Error(
      `the cache split does not add up: ${String(spend.cacheHitTokens)} hit + ` +
        `${String(spend.cacheMissTokens)} miss against ${String(spend.promptTokens)} prompt tokens`,
    );
  const byTag = Array.isArray(spend.byTag) ? spend.byTag : [];
  for (const row of byTag) {
    if (typeof row?.tag !== 'string')
      throw new Error('a generation-spend tag row carries no tag name');
    for (const field of [
      'calls',
      'promptTokens',
      'cacheHitTokens',
      'completionTokens',
      'costUsd',
    ]) {
      if (typeof row[field] !== 'number' || !Number.isFinite(row[field]))
        throw new Error(`the generation-spend row ${row.tag} carries no finite ${field}`);
    }
  }
  return {
    calls: spend.calls,
    failures: typeof spend.failures === 'number' ? spend.failures : 0,
    retries: typeof spend.retries === 'number' ? spend.retries : 0,
    unpricedCalls: typeof spend.unpricedCalls === 'number' ? spend.unpricedCalls : 0,
    promptTokens: spend.promptTokens,
    cacheHitTokens: spend.cacheHitTokens,
    cacheMissTokens: spend.cacheMissTokens,
    completionTokens: spend.completionTokens,
    costUsd: round6(spend.costUsd),
    cacheNeutralUsd: round6(spend.cacheNeutralUsd),
    cacheHitRatio:
      typeof spend.cacheHitRatio === 'number'
        ? spend.cacheHitRatio
        : round2(spend.cacheHitTokens / spend.promptTokens),
    byTag: byTag.map((row) => ({
      tag: row.tag,
      calls: row.calls,
      promptTokens: row.promptTokens,
      cacheHitTokens: row.cacheHitTokens,
      completionTokens: row.completionTokens,
      costUsd: round6(row.costUsd),
    })),
  };
}

/**
 * **The verdict over one paired set of records.**
 *
 * Refuses: a baseline that turned the cache-aligned contract on, an arm that did not, an arm that also ran the
 * context projection, a baseline that is not the §297 shipped point, a defect-shape sweep or lane set or scope that
 * differs between the arms, a differing corpus or judge, and a harness record whose generation spend is missing, does
 * not describe the same run, or whose cache split does not add up. The arm may carry only our row because §302
 * dispatched `competitor: off`; the baseline must carry both arms.
 */
export function cachePrefixVerdictOf({ baselineRecord, armRecord, harnessRecord }) {
  const baseline = armsOf(baselineRecord, 'baseline');
  // **The arm carries only our row when the dispatch ran `competitor: off`.** §302 registered exactly that arm: the
  // prompt device is ours, the competitor's recorded §297 row is unchanged by it, and the decision table reads only
  // our emitted F1 against the shipped point.
  const arm = armsOf(armRecord, 'arm', false);
  assertSameProduct(baselineRecord, armRecord);

  const table = CACHE_PREFIX_VERDICT_TABLE;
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

  const spend = spendOf(harnessRecord, baselineRecord.corpus);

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
  const cacheAccepted = spend.cacheHitTokens >= table.acceptCacheHitTokens;
  const cacheRejected = spend.cacheHitTokens < table.rejectCacheHitTokens;
  if (arm.ours.f1 <= table.rejectF1 || cacheRejected) {
    verdict = 'reject';
    if (cacheRejected)
      reasons.push(
        `the arm served ${String(spend.cacheHitTokens)} cached prompt tokens, below the rejection line ${String(table.rejectCacheHitTokens)}`,
      );
    if (arm.ours.f1 <= table.rejectF1)
      reasons.push(
        `emitted F1 ${arm.ours.f1.toFixed(4)} is at or below the rejection line ${table.rejectF1.toFixed(4)}`,
      );
    next = 'keep cachePrefix off at the engine default, record the artifact and close the device';
  } else if (cacheAccepted && arm.ours.f1 >= table.acceptF1) {
    verdict = 'accept';
    reasons.push(
      `the arm served ${String(spend.cacheHitTokens)} cached prompt tokens against the §297 baseline of ${String(table.baselineCacheHitTokens)} (${String(round2(spend.cacheHitTokens / table.baselineCacheHitTokens))}×)`,
      `emitted F1 ${arm.ours.f1.toFixed(4)} is not below the shipped point ${table.acceptF1.toFixed(4)}`,
    );
    next =
      'promote cachePrefix to the shipped default in the next round after adding it to the review-defaults knob, codegen and guard tests';
  } else {
    verdict = 'inconclusive';
    if (!cacheAccepted)
      reasons.push(
        `the arm served ${String(spend.cacheHitTokens)} cached prompt tokens, between the ${String(table.rejectCacheHitTokens)} rejection line and the ${String(table.acceptCacheHitTokens)} acceptance line`,
      );
    if (arm.ours.f1 < table.acceptF1 && arm.ours.f1 > table.rejectF1)
      reasons.push(
        `emitted F1 ${arm.ours.f1.toFixed(4)} sits between the rejection line ${table.rejectF1.toFixed(4)} and the shipped point ${table.acceptF1.toFixed(4)}`,
      );
    next =
      'no promotion; read which part of the prefix did not hit or which wording changed the answer and register the next device before spending again';
  }

  return {
    version: CACHE_PREFIX_VERDICT_VERSION,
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
      aligned: arm.ours,
      competitor: { baseline: baseline.competitor, arm: arm.competitor },
    },
    delta,
    cache: {
      baseline: {
        cachedTokens: table.baselineCacheHitTokens,
        costUsd: table.baselineCostUsd,
        calls: table.baselineCalls,
      },
      arm: spend,
      deltaCachedTokens: spend.cacheHitTokens - table.baselineCacheHitTokens,
      cachedTokensMultiple: round2(spend.cacheHitTokens / table.baselineCacheHitTokens),
      spendDeltaUsd: round6(spend.costUsd - table.baselineCostUsd),
    },
    decision: { verdict, reasons, next },
  };
}
