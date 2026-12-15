#!/usr/bin/env node
/**
 * **What a ranking change is worth at the real cap, priced from the pre-cap pool a run already paid for.**
 *
 * ```
 * node scripts/martian-pool-curve.mjs benchmarks/martian-pool-matrix.json \
 *   --comparison benchmarks/martian-pool-comparison.json \
 *   --json benchmarks/martian-pool-curve.json
 * ```
 *
 * **Why this exists beside `martian-selection-curve.mjs`.** R-262 showed the earlier curve was a statement about a fixed
 * row set: the product ranks before the twelve-comment cap, so a new key changes which comments are emitted. The harness
 * now records every candidate the lanes produced before the slice, and a dispatch with `precap: on` judges all of them
 * with one judge. This script reads that pool record, verifies it reproduces the published emitted point, and then draws
 * the curves a ranking question actually asks: shipped order, breadth order, the corroboration order, and the ceiling
 * over the whole pool at every budget - plus what raising the cap itself would buy.
 *
 * **It fails closed on the two things that make such a table meaningless**: a matrix that does not reproduce the published
 * emitted `tp`, and a matrix whose pairs do not equal the table's own bill. Both are exit 1 with the numbers beside them.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  MATRIX_VERSION,
  armOf,
  auditMatrix,
  byAgreementRankKey,
  byCrowdedRankKey,
  byLegacyRankKey,
  ceilingOf,
  curveOf,
  orderedBy,
  shippedOf,
} from './lib/judge-matrix.mjs';

function parseArgs(argv) {
  const options = {
    matrix: null,
    comparison: null,
    json: null,
    check: false,
    tool: 'agentix-e',
    budgets: [],
  };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === '--comparison') options.comparison = argv[(at += 1)];
    else if (arg === '--json') options.json = argv[(at += 1)];
    else if (arg === '--tool') options.tool = argv[(at += 1)];
    else if (arg === '--check') options.check = true;
    else if (arg === '--budgets')
      options.budgets = argv[(at += 1)]
        .split(',')
        .map(Number)
        .filter((value) => Number.isInteger(value) && value > 0);
    else options.matrix = arg;
  }
  if (options.matrix === null) options.matrix = 'benchmarks/martian-pool-matrix.json';
  if (options.budgets.length === 0)
    options.budgets = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32];
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (!existsSync(options.matrix)) {
  process.stderr.write(
    `${options.matrix} does not exist; the pool curve reads a pool matrix a judge pass wrote.\n`,
  );
  process.exit(2);
}
const matrix = JSON.parse(readFileSync(options.matrix, 'utf8'));
const audited = auditMatrix(matrix);
const arm = armOf(matrix, options.tool);
if (arm === null) {
  process.stderr.write(`${options.matrix} carries no arm named ${String(options.tool)}\n`);
  process.exit(2);
}

const comparison = (() => {
  if (options.comparison === null) return null;
  if (!existsSync(options.comparison)) {
    process.stderr.write(
      `${options.comparison} does not exist, so there is no published point to reproduce\n`,
    );
    process.exit(2);
  }
  return JSON.parse(readFileSync(options.comparison, 'utf8'));
})();

const round4 = (value) => Math.round(Number(value ?? 0) * 10000) / 10000;
const bestPointOf = (curve) =>
  curve.reduce((left, right) => (right.f1 > left.f1 ? right : left), curve[0]);
const pointAt = (curve, budget) => curve.find((point) => point.budget === budget) ?? null;
const orderOf = (candidate) =>
  candidate.pullRequests.map((pull) => pull.rows.map((row) => String(row.i ?? row.text ?? '')));

const shipped = shippedOf(arm);
const emittedCount = arm.pullRequests.reduce(
  (sum, pull) => sum + pull.rows.filter((row) => row.emitted !== false).length,
  0,
);
const poolCount = arm.pullRequests.reduce((sum, pull) => sum + pull.rows.length, 0);
const cappedPullRequests = arm.pullRequests.filter((pull) =>
  pull.rows.some((row) => row.emitted === false),
).length;

const published = comparison?.rows?.find((row) => row.tool === options.tool) ?? null;
if (comparison !== null) {
  if (published === null) {
    process.stderr.write(
      `${options.comparison} carries no published row for ${String(options.tool)}\n`,
    );
    process.exit(1);
  }
  if (published.tp !== shipped.truePositives) {
    process.stderr.write(
      `${options.comparison} says ${String(published.tp)} tp and ${options.matrix} prices ` +
        `${String(shipped.truePositives)} on the emitted subset, so the two files describe different emissions\n`,
    );
    process.exit(1);
  }
  const declaredPairs = comparison?.matrix?.pairs ?? null;
  if (declaredPairs !== null && declaredPairs !== audited.judgedPairs) {
    process.stderr.write(
      `${options.comparison} says the run paid for ${String(declaredPairs)} pairs and ${options.matrix} prices ` +
        `${String(audited.judgedPairs)} (Σ rows × goldens), so the two files describe different dispatches\n`,
    );
    process.exit(1);
  }
}

const shippedCurve = curveOf(arm, options.budgets);
const ceiling = ceilingOf(arm, options.budgets);
const crowdedArm = byCrowdedRankKey(arm);
const agreementArm = byAgreementRankKey(arm);
const legacyArm = orderedBy(arm, byLegacyRankKey);
const shippedAt12 = pointAt(shippedCurve, 12);
const shippedOrderReproduced = JSON.stringify(orderOf(arm)) === JSON.stringify(orderOf(crowdedArm));
if (!shippedOrderReproduced) {
  process.stderr.write(
    `${options.matrix} records rank keys that do not reproduce its shipped order, so a re-cut over it would price ` +
      'a different ranking than the one the arm emitted\n',
  );
  process.exit(1);
}

const policyOf = (policyArm, order, available) => {
  const curve = curveOf(policyArm, options.budgets);
  const best = bestPointOf(curve);
  const at12 = pointAt(curve, 12);
  return {
    order,
    available,
    curve,
    bestCut: { budget: best.budget, f1: best.f1 },
    atBudget12: at12,
    atBestCut: best,
    gainAtBudget12: round4((at12?.f1 ?? 0) - (shippedAt12?.f1 ?? 0)),
    gainAtBestCutAgainstShipped: round4(best.f1 - shipped.f1),
  };
};

const crowdedAvailable = arm.pullRequests.some((pull) =>
  pull.rows.some((row) => typeof row.severityRank === 'number'),
);
const agreementAvailable = arm.pullRequests.some((pull) =>
  pull.rows.some(
    (row) => typeof row.severityRank === 'number' && typeof row.evidence?.agreement === 'number',
  ),
);
const legacyAvailable = arm.pullRequests.some((pull) =>
  pull.rows.some((row) => typeof row.score === 'number'),
);

const arms = {
  shipped: {
    ...policyOf(arm, 'as recorded (the emitted subset is the prefix of this pool)', true),
    shipped,
    matchesShippedAtBudget12:
      shippedAt12 !== null &&
      shippedAt12.truePositives === shipped.truePositives &&
      shippedAt12.emitted === shipped.emitted,
  },
  crowded: policyOf(
    crowdedArm,
    'severity-rank desc, path-crowding asc, score desc, arrival',
    crowdedAvailable,
  ),
  agreement: policyOf(
    agreementArm,
    'severity-rank desc, agreement desc, path-crowding asc, score desc, arrival',
    agreementAvailable,
  ),
  legacy: policyOf(
    legacyArm,
    'score desc, agreement desc, severity-rank desc, arrival',
    legacyAvailable,
  ),
};

const reachable = ceilingOf(arm, [
  Math.max(1, ...arm.pullRequests.map((pull) => pull.rows.length)),
])[0];

const record = {
  version: 'martian-pool-curve-v1',
  measuredAt: matrix.measuredAt ?? new Date().toISOString().slice(0, 10),
  matrix: {
    path: options.matrix,
    version: MATRIX_VERSION,
    ...audited,
    poolRows: poolCount,
    emittedRows: emittedCount,
    droppedRows: poolCount - emittedCount,
    cappedPullRequests,
    pullRequests: arm.pullRequests.length,
  },
  judge: matrix.judge ?? null,
  comparison: options.comparison,
  budgets: options.budgets,
  shippedOrderReproduced,
  arms,
  ceiling,
  reachable: { truePositives: reachable?.truePositives ?? 0, emitted: reachable?.emitted ?? 0 },
  capPricing: options.budgets
    .filter((budget) => budget >= 12)
    .map((budget) => {
      const point = pointAt(shippedCurve, budget);
      const top = pointAt(ceiling, budget);
      return {
        budget,
        truePositives: point?.truePositives ?? 0,
        emitted: point?.emitted ?? 0,
        f1: point?.f1 ?? 0,
        ceilingTruePositives: top?.truePositives ?? 0,
        ceilingF1: top?.f1 ?? 0,
        publishedGain: round4((point?.f1 ?? 0) - shipped.f1),
      };
    }),
  verdict: {
    shipped: { emitted: shipped.emitted, truePositives: shipped.truePositives, f1: shipped.f1 },
    dropped: poolCount - emittedCount,
    cappedPullRequests,
    ceilingAtBudget12: pointAt(ceiling, 12),
    agreementAtBudget12: pointAt(arms.agreement.curve, 12),
    crowdedAtBudget12: pointAt(arms.crowded.curve, 12),
    reachable: { truePositives: reachable?.truePositives ?? 0, emitted: reachable?.emitted ?? 0 },
  },
};

const pad = (value, width) => String(value).padStart(width);
process.stdout.write(
  `${options.matrix}: ${String(audited.prs)} pull requests · ${String(audited.tools)} arms · ` +
    `${String(poolCount)} pool candidates · ${String(emittedCount)} emitted · ` +
    `${String(poolCount - emittedCount)} dropped at the cap · ${String(audited.judgedPairs)} pairs asked\n\n`,
);
process.stdout.write(
  `${options.tool} shipped ${String(shipped.emitted)} comments, tp ${String(shipped.truePositives)} → ` +
    `P ${shipped.precision.toFixed(4)} R ${shipped.recall.toFixed(4)} F1 ${shipped.f1.toFixed(4)} · ` +
    `pool can reach ${String(reachable?.truePositives ?? 0)} goldens · ` +
    `capped PRs ${String(cappedPullRequests)}\n\n`,
);
process.stdout.write(
  'budget  emitted      tp  ceiling   shipped   crowded agreement   ceilingF1\n',
);
for (const [at, point] of shippedCurve.entries()) {
  const top = ceiling[at] ?? point;
  const crowdedPoint = arms.crowded.curve[at] ?? point;
  const agreementPoint = arms.agreement.curve[at] ?? point;
  process.stdout.write(
    `${pad(point.budget, 6)}${pad(point.emitted, 9)}${pad(point.truePositives, 8)}${pad(top.truePositives, 9)}` +
      `${point.f1.toFixed(4).padStart(10)}${crowdedPoint.f1.toFixed(4).padStart(10)}` +
      `${agreementPoint.f1.toFixed(4).padStart(10)}${top.f1.toFixed(4).padStart(12)}` +
      `${point.budget === 12 ? '  <- shipped cut' : ''}\n`,
  );
}
process.stdout.write(
  `\nshipped order reproduced from recorded keys: ${String(record.shippedOrderReproduced)} · ` +
    `budget 12 matches published emitted point: ${String(arms.shipped.matchesShippedAtBudget12)}\n`,
);
process.stdout.write(
  `best cuts: shipped k=${String(arms.shipped.bestCut.budget)} F1 ${arms.shipped.bestCut.f1.toFixed(4)} · ` +
    `crowded k=${String(arms.crowded.bestCut.budget)} F1 ${arms.crowded.bestCut.f1.toFixed(4)} · ` +
    `agreement k=${String(arms.agreement.bestCut.budget)} F1 ${arms.agreement.bestCut.f1.toFixed(4)}\n`,
);

if (options.check && options.json !== null && existsSync(resolve(options.json))) {
  const committed = JSON.parse(readFileSync(resolve(options.json), 'utf8'));
  if (JSON.stringify(committed) !== JSON.stringify(record)) {
    process.stderr.write(
      `${options.json} does not match the pool curve derived from ${options.matrix}; re-run with --json to regenerate it\n`,
    );
    process.exit(1);
  }
}
if (options.json !== null) {
  mkdirSync(dirname(resolve(options.json)), { recursive: true });
  writeFileSync(resolve(options.json), `${JSON.stringify(record, null, 2)}\n`);
  process.stdout.write(`wrote ${options.json}\n`);
}
