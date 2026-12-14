#!/usr/bin/env node
/**
 * **A ranking candidate read out of sample from the pool already judged, before any emission is bought.**
 *
 * ```
 * node scripts/martian-ranking-holdout.mjs benchmarks/martian-pool-matrix.json \
 *   --comparison benchmarks/martian-pool-comparison.json \
 *   --json benchmarks/martian-ranking-holdout.json
 * ```
 *
 * R-263's pool curve found the agreement order ahead of the shipped order by `0.0019` F1 at its best cut and tied with
 * it at the twelve-comment cap. `scripts/lib/ranking-holdout.mjs` reads every recorded policy at every budget over the
 * whole pool, the halves and the parity split, pairs each candidate against shipped per pull request, and chooses a
 * policy leave-one-pull-request-out before scoring it on the held-out pull request. `--check` re-derives the record and
 * refuses a committed file that differs; `--comparison` holds the shipped point at the cap to the published `tp` and
 * candidate count so the fold table cannot be read beside a different emission.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { armOf } from './lib/judge-matrix.mjs';
import { RANKING_HOLDOUT_VERSION, rankingHoldoutOf } from './lib/ranking-holdout.mjs';

function parseArgs(argv) {
  const options = {
    matrix: null,
    tool: 'agentix-e',
    budgets: [3, 4, 5, 6, 7, 8, 12],
    cap: 12,
    comparison: null,
    json: null,
    check: false,
  };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === '--tool') options.tool = argv[(at += 1)];
    else if (arg === '--cap') options.cap = Number(argv[(at += 1)]);
    else if (arg === '--comparison') options.comparison = argv[(at += 1)];
    else if (arg === '--json') options.json = argv[(at += 1)];
    else if (arg === '--check') options.check = true;
    else if (arg === '--budgets')
      options.budgets = argv[(at += 1)]
        .split(',')
        .map(Number)
        .filter((value) => Number.isInteger(value) && value > 0);
    else options.matrix = arg;
  }
  if (options.matrix === null) options.matrix = 'benchmarks/martian-pool-matrix.json';
  if (options.budgets.length === 0) options.budgets = [3, 4, 5, 6, 7, 8, 12];
  if (!Number.isInteger(options.cap) || options.cap <= 0) options.cap = 12;
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (!existsSync(options.matrix)) {
  process.stderr.write(
    `${options.matrix} does not exist; the ranking holdout reads a pool matrix a judge pass wrote.\n`,
  );
  process.exit(2);
}

let matrix;
let holdout;
try {
  matrix = JSON.parse(readFileSync(options.matrix, 'utf8'));
  holdout = rankingHoldoutOf(matrix, {
    tool: options.tool,
    budgets: options.budgets,
    cap: options.cap,
  });
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
}

if (!options.budgets.includes(options.cap)) {
  process.stderr.write(
    `--cap ${String(options.cap)} is not in the budgets (${options.budgets.join(',')})\n`,
  );
  process.exit(2);
}

if (options.comparison !== null) {
  if (!existsSync(options.comparison)) {
    process.stderr.write(
      `${options.comparison} does not exist, so the shipped cap cannot be held to a published table\n`,
    );
    process.exit(2);
  }
  const comparison = JSON.parse(readFileSync(options.comparison, 'utf8'));
  const published = comparison?.rows?.find((row) => row.tool === options.tool) ?? null;
  if (published === null) {
    process.stderr.write(
      `${options.comparison} carries no published row for ${String(options.tool)}\n`,
    );
    process.exit(1);
  }
  const shippedAtCap = holdout.evaluations.find((entry) => entry.budget === options.cap)?.full
    .shipped;
  if (
    published.tp !== shippedAtCap?.truePositives ||
    (published.candidates !== undefined && published.candidates !== shippedAtCap?.emitted)
  ) {
    process.stderr.write(
      `${options.comparison} says ${String(published.tp)} tp / ${String(published.candidates)} candidates for ` +
        `${String(options.tool)} and the matrix prices ${String(shippedAtCap?.truePositives)} / ` +
        `${String(shippedAtCap?.emitted)} at budget ${String(options.cap)}, so the two files describe different ` +
        'emissions\n',
    );
    process.exit(1);
  }
}

const arm = armOf(matrix, options.tool);
const poolRows = arm.pullRequests.reduce((sum, pull) => sum + pull.rows.length, 0);
const emittedRows = arm.pullRequests.reduce(
  (sum, pull) => sum + pull.rows.filter((row) => row.emitted !== false).length,
  0,
);

const record = {
  version: RANKING_HOLDOUT_VERSION,
  measuredAt: matrix.measuredAt ?? new Date().toISOString().slice(0, 10),
  matrix: {
    path: options.matrix,
    version: matrix.version,
    prs: holdout.corpus.pullRequests,
    goldens: holdout.corpus.goldens,
    poolRows,
    emittedRows,
  },
  tool: options.tool,
  judge: matrix.judge ?? null,
  comparison: options.comparison,
  budgets: holdout.budgets,
  policies: holdout.policies,
  corpus: holdout.corpus,
  evaluations: holdout.evaluations,
  verdict: holdout.verdict,
};

const capEvaluation = holdout.evaluations.find((entry) => entry.budget === options.cap);
const capLine = Object.entries(capEvaluation?.full ?? {})
  .map(([policy, point]) => `${policy} ${point.f1.toFixed(4)}`)
  .join(' · ');
const bestCut = holdout.verdict.bestCut;
const shippedBest = holdout.verdict.shippedBestCut;
process.stdout.write(
  `${options.matrix}: ${String(holdout.corpus.pullRequests)} pull requests · ` +
    `${String(holdout.corpus.goldens)} goldens · ${String(poolRows)} pool candidates · ` +
    `${String(emittedRows)} emitted · tool ${options.tool} · budgets ${holdout.budgets.join(',')}\n\n`,
);
process.stdout.write(
  `k=${String(options.cap)}: ${capLine}\n` +
    `cap tied: ${holdout.verdict.capTied.join(', ')} · best cut: ${bestCut.policy} k=${String(bestCut.budget)} ` +
    `F1 ${bestCut.f1.toFixed(4)} (shipped best k=${String(shippedBest.budget)} F1 ${shippedBest.f1.toFixed(4)}, ` +
    `${holdout.verdict.bestCutGainAgainstShippedBestCut >= 0 ? '+' : ''}${String(holdout.verdict.bestCutGainAgainstShippedBestCut)}) · ` +
    `stable across splits: ${String(holdout.verdict.bestCutStable)}\n` +
    `recommendation: ${holdout.verdict.recommendation}\n`,
);

if (options.check && options.json !== null && existsSync(resolve(options.json))) {
  const committed = JSON.parse(readFileSync(resolve(options.json), 'utf8'));
  if (JSON.stringify(committed) !== JSON.stringify(record)) {
    process.stderr.write(
      `${options.json} does not match the ranking holdout derived from ${options.matrix}; re-run with --json to regenerate it\n`,
    );
    process.exit(1);
  }
}
if (options.json !== null) {
  mkdirSync(dirname(resolve(options.json)), { recursive: true });
  writeFileSync(resolve(options.json), `${JSON.stringify(record, null, 2)}\n`);
  process.stdout.write(`wrote ${options.json}\n`);
}
