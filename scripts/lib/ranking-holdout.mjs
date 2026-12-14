// @code-analyzer — Which ranking policy the recorded pool would choose out of sample, before any emission is bought
//
// **What this module asks.** R-263's pool curve priced every recorded ranking policy over the same pre-cap pool and
// found `agreement` ahead of the shipped order by `0.0019` at its best cut and tied with it at the shipped
// twelve-comment cap. A lead that small can be a property of the same rows it was chosen on. This module reads the
// recorded verdicts only: every policy at every budget over the whole pool, the two halves and the parity split, paired
// per-pull-request true-positive differences against the shipped order, and leave-one-pull-request-out selection where
// the policy is chosen on 49 pull requests and scored on the one held out.
//
// **No model call, no new verdicts.** The per-pull-request point at a budget comes from `curveOf` (the same maximum
// matching and f1 arithmetic as every published figure), and an aggregate over any subset is the same f1 over the sum of
// that subset's true positives, emitted count and goldens - which is why the arithmetic is exact and not a resampling.

import {
  armOf,
  byAgreementRankKey,
  byCrowdedRankKey,
  byLegacyRankKey,
  curveOf,
  orderedBy,
} from './judge-matrix.mjs';

export const RANKING_HOLDOUT_VERSION = 'martian-ranking-holdout-v1';

const DEFAULT_BUDGETS = [3, 4, 5, 6, 7, 8, 12];
const POLICY_ORDER = ['shipped', 'crowded', 'agreement', 'legacy'];
const POLICY_LABELS = {
  shipped: 'as recorded (severity-rank desc, path-crowding asc, score desc, arrival)',
  crowded: 'severity-rank desc, path-crowding asc, score desc, arrival',
  agreement: 'severity-rank desc, agreement desc, path-crowding asc, score desc, arrival',
  legacy: 'score desc, agreement desc, severity-rank desc, arrival',
};

const round4 = (value) => Math.round(Number(value) * 10000) / 10000;

function pointFrom(tp, emitted, goldens) {
  return {
    truePositives: tp,
    emitted,
    precision: round4(emitted === 0 ? 0 : tp / emitted),
    recall: round4(goldens === 0 ? 0 : tp / goldens),
    f1: round4(emitted + goldens === 0 ? 0 : (2 * tp) / (emitted + goldens)),
  };
}

/**
 * **The holdout record over one matrix.**
 *
 * `perPullRequest[policy][budget][prIndex]` is the single-pull-request point from `curveOf`; every aggregate below is
 * the f1 of the summed counts, which equals `curveOf` over the same subset because budgets are per pull request and
 * pull requests are independent. Ties in leave-one-out selection keep the earlier policy in `POLICY_ORDER`, so the
 * shipped order is displaced only by a strictly better fold score.
 */
export function rankingHoldoutOf(matrix, options = {}) {
  const tool = options.tool ?? 'agentix-e';
  const budgets = options.budgets ?? DEFAULT_BUDGETS;
  const cap = options.cap ?? 12;
  const arm = armOf(matrix, tool);
  if (arm === null) throw new Error(`the matrix has no arm named ${String(tool)}`);
  if (
    !arm.pullRequests.some((pull) => pull.rows.some((row) => typeof row.severityRank === 'number'))
  ) {
    throw new Error(`the arm ${tool} is not ranked, so there is no order to re-cut`);
  }

  const policyArms = {
    shipped: arm,
    crowded: byCrowdedRankKey(arm),
    agreement: byAgreementRankKey(arm),
    legacy: orderedBy(arm, byLegacyRankKey),
  };
  const pullRequests = arm.pullRequests;
  const count = pullRequests.length;
  const goldensOf = pullRequests.map((pull) => pull.goldens);
  const totalGoldens = goldensOf.reduce((sum, goldens) => sum + goldens, 0);

  // **Per pull request, per policy, per budget**: one `curveOf` call over the single pull request yields every budget
  // at once, and the maximum matching is the same one the full corpus uses.
  const perPullRequest = {};
  for (const policy of POLICY_ORDER) {
    perPullRequest[policy] = {};
    for (const budget of budgets) perPullRequest[policy][budget] = [];
    for (const pull of policyArms[policy].pullRequests) {
      const single = {
        ...policyArms[policy],
        goldens: pull.goldens,
        pullRequests: [pull],
      };
      const points = curveOf(single, budgets);
      for (const point of points) perPullRequest[policy][point.budget].push(point);
    }
  }

  const aggregate = (policy, indices, budget) => {
    let truePositives = 0;
    let emitted = 0;
    let goldens = 0;
    for (const index of indices) {
      const point = perPullRequest[policy][budget][index];
      truePositives += point.truePositives;
      emitted += point.emitted;
      goldens += goldensOf[index];
    }
    return pointFrom(truePositives, emitted, goldens);
  };

  const all = Array.from({ length: count }, (_, index) => index);
  const half = Math.floor(count / 2);
  const splits = {
    first: all.slice(0, half),
    second: all.slice(half),
    odd: all.filter((index) => index % 2 === 0),
    even: all.filter((index) => index % 2 === 1),
  };

  const evaluations = budgets.map((budget) => {
    const full = {};
    for (const policy of POLICY_ORDER) full[policy] = aggregate(policy, all, budget);
    const splitPoints = {};
    for (const [name, indices] of Object.entries(splits)) {
      splitPoints[name] = {};
      for (const policy of POLICY_ORDER)
        splitPoints[name][policy] = aggregate(policy, indices, budget);
    }

    const pairedVsShipped = {};
    for (const policy of POLICY_ORDER) {
      if (policy === 'shipped') continue;
      let wins = 0;
      let losses = 0;
      let ties = 0;
      let netTruePositives = 0;
      for (let index = 0; index < count; index += 1) {
        const candidate = perPullRequest[policy][budget][index].truePositives;
        const baseline = perPullRequest.shipped[budget][index].truePositives;
        if (candidate > baseline) wins += 1;
        else if (candidate < baseline) losses += 1;
        else ties += 1;
        netTruePositives += candidate - baseline;
      }
      pairedVsShipped[policy] = { wins, losses, ties, netTruePositives };
    }

    const chosenByPolicy = {};
    let chosenTp = 0;
    let chosenEmitted = 0;
    let shippedTp = 0;
    let shippedEmitted = 0;
    for (let heldOut = 0; heldOut < count; heldOut += 1) {
      const train = all.filter((index) => index !== heldOut);
      let choice = POLICY_ORDER[0];
      let best = -1;
      for (const policy of POLICY_ORDER) {
        const f1 = aggregate(policy, train, budget).f1;
        if (f1 > best) {
          best = f1;
          choice = policy;
        }
      }
      chosenByPolicy[choice] = (chosenByPolicy[choice] ?? 0) + 1;
      chosenTp += perPullRequest[choice][budget][heldOut].truePositives;
      chosenEmitted += perPullRequest[choice][budget][heldOut].emitted;
      shippedTp += perPullRequest.shipped[budget][heldOut].truePositives;
      shippedEmitted += perPullRequest.shipped[budget][heldOut].emitted;
    }
    const chosenPoint = pointFrom(chosenTp, chosenEmitted, totalGoldens);
    const shippedPoint = pointFrom(shippedTp, shippedEmitted, totalGoldens);

    return {
      budget,
      full,
      splits: splitPoints,
      pairedVsShipped,
      leaveOneOut: {
        folds: count,
        chosenByPolicy: Object.fromEntries(
          POLICY_ORDER.filter((policy) => chosenByPolicy[policy] !== undefined).map((policy) => [
            policy,
            chosenByPolicy[policy],
          ]),
        ),
        outOfSample: {
          chosen: chosenPoint,
          shipped: shippedPoint,
          deltaF1: round4(chosenPoint.f1 - shippedPoint.f1),
        },
      },
    };
  });

  const capEvaluation = evaluations.find((entry) => entry.budget === cap) ?? null;
  const shippedAtCap = capEvaluation?.full.shipped ?? null;
  const capTied = capEvaluation
    ? POLICY_ORDER.filter(
        (policy) =>
          capEvaluation.full[policy].truePositives === shippedAtCap.truePositives &&
          capEvaluation.full[policy].emitted === shippedAtCap.emitted,
      )
    : [];

  const bestShippedCut = evaluations.reduce(
    (best, entry) =>
      entry.full.shipped.f1 > best.f1 ? { budget: entry.budget, f1: entry.full.shipped.f1 } : best,
    { budget: budgets[0], f1: -1 },
  );
  let bestCut = { policy: 'shipped', budget: budgets[0], f1: -1 };
  for (const entry of evaluations) {
    for (const policy of POLICY_ORDER) {
      const f1 = entry.full[policy].f1;
      if (f1 > bestCut.f1) bestCut = { policy, budget: entry.budget, f1 };
    }
  }
  const bestEvaluation = evaluations.find((entry) => entry.budget === bestCut.budget);
  const bestCutStable = Object.values(bestEvaluation.splits).every(
    (split) => split[bestCut.policy].f1 > split.shipped.f1,
  );
  const bestCutGain = round4(bestCut.f1 - bestShippedCut.f1);
  const recommendation =
    capTied.includes(bestCut.policy) || !bestCutStable
      ? `keep shipped order and the ${String(cap)}-comment cap`
      : 'register a paid emission for the leading policy';

  return {
    version: RANKING_HOLDOUT_VERSION,
    tool,
    budgets,
    policies: Object.fromEntries(
      POLICY_ORDER.map((policy) => [policy, { order: POLICY_LABELS[policy] }]),
    ),
    corpus: { pullRequests: count, goldens: totalGoldens },
    evaluations,
    verdict: {
      capBudget: cap,
      capTied,
      shippedBestCut: bestShippedCut,
      bestCut,
      bestCutGainAgainstShippedBestCut: bestCutGain,
      bestCutStable,
      recommendation,
    },
  };
}
