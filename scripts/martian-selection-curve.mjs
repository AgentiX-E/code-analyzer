#!/usr/bin/env node
/**
 * **What selection is worth on this board, priced from a matrix that was already paid for.**
 *
 * ```
 * node scripts/martian-selection-curve.mjs benchmarks/martian-judge-matrix.json \
 *   --field benchmarks/field-comparison.json --json benchmarks/martian-selection-curve.json
 * ```
 *
 * **The question this answers, in the words of the run that raised it.** R-257 fixed the entry point the board was
 * measuring and the recall doubled (`0.2312 → 0.4566`) while the precision fell (`0.2454 → 0.1531`) and F1 did not move
 * - so **the reviewer now sees enough of each pull request and the constraint moved to which of its comments reach a
 * reader.** That is a claim about selection, and the only honest way to check it is to re-cut the very same comments at
 * every budget and see what the figure does. Before this round that cost a dispatch, fresh model output on both sides of
 * the comparison, and the same two hours; now it costs nothing, because the verdicts are a file.
 *
 * **Three curves, and the difference between them is the finding.**
 *
 *   1. **As ranked** - the order the engine's budget actually spent, cut to `k` comments per pull request.
 *   2. **Ceiling** - the best any ordering of the same comments can do at `k`, which is `Σ min(k, ν)` where `ν` is the
 *      maximum matching over each pull request's full row set. **This is a bound and not a heuristic**: a matching of
 *      size `t` uses `t` candidate comments, so no ordering can credit more than `k` goldens at a budget of `k`.
 *   3. **Shipped** - what the board published, rebuilt from the matrix so that every other point is on the same
 *      arithmetic.
 *
 * **And the guard, because a curve over a different emission is a curve about a different run.** When the published
 * table is named, the shipped point has to reproduce its `tp` digit for digit; a mismatch is `exit 1` with both numbers,
 * not a table that quietly sits beside a figure it does not describe.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  MATRIX_VERSION,
  armOf,
  auditMatrix,
  byCorroboratedRankKey,
  byCrowdedRankKey,
  byLegacyRankKey,
  byRecordedRankKey,
  ceilingOf,
  curveOf,
  laneBreakdown,
  orderedBy,
  pullRequestsOf,
  shippedOf,
} from './lib/judge-matrix.mjs';

function parseArgs(argv) {
  const options = { matrix: null, field: null, json: null, check: false, budgets: [], tool: null };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === '--field') options.field = argv[(at += 1)];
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
  if (options.matrix === null) options.matrix = 'benchmarks/martian-judge-matrix.json';
  if (options.budgets.length === 0) options.budgets = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12];
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (!existsSync(options.matrix)) {
  process.stderr.write(
    `${options.matrix} does not exist. The curve is re-derived from a matrix a judge pass wrote ` +
      '(`benchmarks/martian-judge-matrix.json`); without one there is nothing to re-cut.\n',
  );
  process.exit(2);
}

const matrix = JSON.parse(readFileSync(options.matrix, 'utf8'));
const audited = auditMatrix(matrix);

/**
 * **The arms this record can curve.** The runner's matrix carries ours and the competitor we ran; a matrix from a
 * dispatch with `competitor: off` carries ours alone, and a curve that invented a second arm would divide by a corpus
 * that was never judged.
 */
const tools = [
  ...new Set(pullRequestsOf(matrix).flatMap(([, entry]) => Object.keys(entry?.tools ?? {}))),
].sort();
const wanted = options.tool === null ? tools : tools.filter((tool) => tool === options.tool);
if (wanted.length === 0) {
  process.stderr.write(`${options.matrix} carries no arm named ${String(options.tool)}\n`);
  process.exit(2);
}

/** The published table, when one is named, so the shipped point can be held against it. */
const published = (() => {
  if (options.field === null) return null;
  if (!existsSync(options.field)) {
    process.stderr.write(
      `${options.field} does not exist, so there is no published figure to reproduce\n`,
    );
    process.exit(2);
  }
  return JSON.parse(readFileSync(options.field, 'utf8'));
})();

const record = {
  version: 'martian-selection-curve-v4',
  matrix: { path: options.matrix, version: MATRIX_VERSION, ...audited },
  judge: matrix.judge ?? null,
  budgets: options.budgets,
  published: options.field,
  arms: {},
};

let mismatched = 0;

/**
 * **The bill has to be the same in both files, because each one computes it a different way.**
 *
 * The curve derives `judgedPairs` from the rows (`Σ rows × goldens`, which is exactly what the judge loop asks), while
 * the table carries the count its loop spent. They describe one dispatch, so a disagreement means the two files were not
 * written by the same run - and the curve above would then be a table about one emission beside a figure about another.
 * **Refused before anything is printed as a result**, because the numbers below are all priced against this count.
 */
const declaredPairs = published?.matrix?.pairs ?? null;
if (declaredPairs !== null && declaredPairs !== audited.judgedPairs) {
  process.stderr.write(
    `${options.field} says the run paid for ${String(declaredPairs)} pairs and ${options.matrix} prices ` +
      `${String(audited.judgedPairs)} (Σ rows × goldens), so the two files describe different dispatches\n`,
  );
  process.exit(1);
}

for (const tool of wanted) {
  const arm = armOf(matrix, tool);
  if (arm === null) continue;
  const shipped = shippedOf(arm);
  const curve = curveOf(arm, options.budgets);
  const ceiling = ceilingOf(arm, options.budgets);
  const reordered = curveOf(orderedBy(arm, byRecordedRankKey), options.budgets);
  const legacy = curveOf(orderedBy(arm, byLegacyRankKey), options.budgets);
  // **The breadth arm: severity first, then how crowded the path is, then score.** Re-cut from the same rows in the same
  // purchase, and only over an arm that recorded the rank keys to re-cut - an unscored arm has no ranking of its own.
  const crowdedAvailable = arm.pullRequests.some((pull) =>
    pull.rows.some((row) => typeof row.severityRank === 'number'),
  );
  const crowded = curveOf(crowdedAvailable ? byCrowdedRankKey(arm) : arm, options.budgets);
  // **The corroboration arm: severity, then fold count, then path crowding, then score.** This is R-262's policy; it
  // shares the same recorded rows, so it is a re-order of one purchase and not a second measurement.
  const corroboratedAvailable = arm.pullRequests.some((pull) =>
    pull.rows.some((row) => typeof row.severityRank === 'number'),
  );
  const corroborated = curveOf(
    corroboratedAvailable ? byCorroboratedRankKey(arm) : arm,
    options.budgets,
  );
  const row = published?.rows?.find((candidate) => candidate.tool === tool) ?? null;
  // **Guard.** The rebuilt shipped point has to be the published one, because every other point in this table is a cut
  // of the same rows. A run whose matrix says 79 and whose table says 97 is two records about two emissions, and the
  // difference would otherwise be published as a property of the reviewer.
  const reproduces = row === null ? null : row.tp === shipped.truePositives;
  if (reproduces === false) mismatched += 1;
  const best = bestPointOf(curve);
  const bestReordered = bestPointOf(reordered);
  const bestLegacy = bestPointOf(legacy);
  const bestCrowded = bestPointOf(crowded);
  const bestCorroborated = bestPointOf(corroborated);
  const bestCeiling = bestPointOf(ceiling);
  // **The ceiling at the budget this ranking actually chose**, which is the head-to-head the ranking change is accepted
  // against: the same number of comments, ordered perfectly. The ceiling's own best budget is a different question - it
  // asks what the corpus would pay for a smaller emission - and both are reported because a reader will ask both.
  const ceilingAtBestCut = ceiling.find((point) => point.budget === best.budget) ?? null;
  record.arms[tool] = {
    ranked: arm.pullRequests.every((pull) => pull.ranked),
    goldens: arm.goldens,
    pullRequests: arm.pullRequests.length,
    shipped,
    curve,
    ceiling,
    // **What the current ranker reads on the same verdicts**, which is the number the next dispatch is accepted against
    // and the reason this file grew a fourth column instead of a new script.
    // **The ranking the engine shipped before R-259, re-derived from the same rows.** The emitted order of a dispatch
    // made *after* the change is the new order, so reading the change against itself would show a gain of zero - the
    // comparison this field exists for is the same comments in the old order at the same budget.
    legacy: {
      order: 'score desc, agreement desc, severity-rank desc, arrival',
      available: arm.pullRequests.some((pull) =>
        pull.rows.some((row) => typeof row.score === 'number'),
      ),
      curve: legacy,
      bestCut: { budget: bestLegacy.budget, f1: bestLegacy.f1 },
      // **The number the change is accepted or refused against**: at the budget the emitted order chose, what did the
      // old order read? A positive value means severity-first found goldens the score could not.
      atEmittedCut: legacy.find((point) => point.budget === best.budget) ?? null,
      gainAtEmittedCut: round4(
        best.f1 - (legacy.find((point) => point.budget === best.budget)?.f1 ?? best.f1),
      ),
    },
    reordered: {
      order: 'severity-rank desc, score desc, arrival',
      // **Whether this matrix carries the keys to re-order at all.** A matrix written before R-259 records neither the
      // rank nor the score, so its rows fall through every key and the curve below is the emitted one - which is a fact
      // about the record and not a finding about ranking, and is stated rather than printed as a `+0.0000` gain.
      available: arm.pullRequests.some((pull) =>
        pull.rows.some((row) => typeof row.severityRank === 'number'),
      ),
      // **How much of the ranking the record can actually reproduce**: a matrix written before the ranker's score was
      // recorded re-orders on severity alone, and a reader comparing `reordered` with `curve` has to know which case it
      // is looking at.
      scored: arm.pullRequests.every((pull) =>
        pull.rows.every((row) => typeof row.score === 'number'),
      ),
      curve: reordered,
      // **The comparison that decides the next dispatch**: the same budget, the same comments, a different order. It is
      // taken at the re-ordered curve's own best cut, because that is the budget the change would ship at - comparing at
      // the old best cut would price the re-order against a budget it did not choose.
      bestCut: { budget: bestReordered.budget, f1: bestReordered.f1 },
      gainAtBestCut: round4(
        bestReordered.f1 - (curve.find((point) => point.budget === bestReordered.budget)?.f1 ?? 0),
      ),
      gainAgainstBestEmitted: round4(bestReordered.f1 - best.f1),
      // **What is still on the table afterwards**, which is the ranking's remaining loss: a perfect ordering at the same
      // budget. A ranker has no more to win than this, and the next round is aimed at it.
      ceilingAtBestCut: ceiling.find((point) => point.budget === bestReordered.budget) ?? null,
      remainingLoss: round4(
        (ceiling.find((point) => point.budget === bestReordered.budget)?.f1 ?? 0) -
          bestReordered.f1,
      ),
    },
    // **The breadth policy, re-cut from the same verdicts.** Severity first, then the number of earlier rows on the same
    // path, then score. It is a sequence rather than a comparator because crowding is a count over the un-crowded order,
    // and `byCrowdedRankKey` is the one implementation of that count.
    crowded: {
      order: 'severity-rank desc, path-crowding asc, score desc, arrival',
      available: crowdedAvailable,
      scored: arm.pullRequests.every((pull) =>
        pull.rows.every((row) => typeof row.score === 'number'),
      ),
      curve: crowded,
      bestCut: { budget: bestCrowded.budget, f1: bestCrowded.f1 },
      gainAtBestCut: round4(
        bestCrowded.f1 - (curve.find((point) => point.budget === bestCrowded.budget)?.f1 ?? 0),
      ),
      gainAgainstBestEmitted: round4(bestCrowded.f1 - best.f1),
      ceilingAtBestCut: ceiling.find((point) => point.budget === bestCrowded.budget) ?? null,
      remainingLoss: round4(
        (ceiling.find((point) => point.budget === bestCrowded.budget)?.f1 ?? 0) - bestCrowded.f1,
      ),
    },
    // **The corroboration policy (R-262), re-cut from the same verdicts.** Severity first, then fold count, then
    // crowding across paths, then score; see `byCorroboratedRankKey`.
    corroborated: {
      order: 'severity-rank desc, agreement desc, path-crowding asc, score desc, arrival',
      available: corroboratedAvailable,
      scored: arm.pullRequests.every((pull) =>
        pull.rows.every((row) => typeof row.score === 'number'),
      ),
      curve: corroborated,
      bestCut: { budget: bestCorroborated.budget, f1: bestCorroborated.f1 },
      gainAtBestCut: round4(
        bestCorroborated.f1 -
          (curve.find((point) => point.budget === bestCorroborated.budget)?.f1 ?? 0),
      ),
      gainAgainstBestEmitted: round4(bestCorroborated.f1 - best.f1),
      ceilingAtBestCut: ceiling.find((point) => point.budget === bestCorroborated.budget) ?? null,
      remainingLoss: round4(
        (ceiling.find((point) => point.budget === bestCorroborated.budget)?.f1 ?? 0) -
          bestCorroborated.f1,
      ),
    },
    // **The three numbers the next iteration is aimed with**, computed here rather than transcribed: what the shipped
    // point is, what the best cut of the same comments is, and what a perfect ordering would have reached at the same
    // budget as the shipped one.
    verdict: {
      bestCut: { budget: best.budget, f1: best.f1 },
      bestCutGain: round4(best.f1 - shipped.f1),
      // **How many goldens these comments can reach at all**, which is the full matching and therefore the number no
      // budget and no ordering can exceed: `Σ ν` over the pull requests.
      reachable: ceiling[ceiling.length - 1] ?? null,
      bestCeiling: { budget: bestCeiling.budget, f1: bestCeiling.f1 },
      ceilingAtBestCut,
      // **What a perfect ordering of the same comments, at the same budget, would have scored** - the number the next
      // round's ranker is accepted against.
      gainFromRanking: round4((ceilingAtBestCut?.f1 ?? 0) - best.f1),
      publishedTp: row?.tp ?? null,
      reproduces,
    },
    lanes: laneBreakdown(arm),
  };
}

function round4(value) {
  return Math.round(Number(value ?? 0) * 10000) / 10000;
}

/** The highest-`F1` point of a curve, first one wins on a tie so two runs print the same cut. */
function bestPointOf(curve) {
  return curve.reduce((left, right) => (right.f1 > left.f1 ? right : left), curve[0]);
}

const pad = (value, width) => String(value).padStart(width);
process.stdout.write(
  `${options.matrix}: ${String(audited.prs)} pull requests · ${String(audited.tools)} arms · ` +
    `${String(audited.rows)} candidates · ${String(audited.judgedPairs)} pairs asked ` +
    `(${String(audited.matchedPairs)} matched)\n\n`,
);
for (const [tool, arm] of Object.entries(record.arms)) {
  process.stdout.write(
    `${tool}${arm.ranked ? ' (ranked)' : ' (arrival order)'} · ${String(arm.pullRequests)} pull requests · ` +
      `${String(arm.goldens)} goldens · shipped ${String(arm.shipped.emitted)} comments, ` +
      `tp ${String(arm.shipped.truePositives)} → P ${arm.shipped.precision.toFixed(4)} ` +
      `R ${arm.shipped.recall.toFixed(4)} F1 ${arm.shipped.f1.toFixed(4)}` +
      (arm.verdict.reproduces === null
        ? ' (no published table named)'
        : arm.verdict.reproduces
          ? ` · reproduces ${String(arm.verdict.publishedTp)} tp`
          : ` · DOES NOT REPRODUCE the published ${String(arm.verdict.publishedTp)} tp`) +
      '\n',
  );
  process.stdout.write(
    'budget  emitted      tp  ceiling       P       R      F1   F1rank  F1crowd   F1corr   F1ceil    loss\n',
  );
  for (const [at, point] of arm.curve.entries()) {
    const top = arm.ceiling[at] ?? point;
    const again = arm.reordered.curve[at] ?? point;
    const spread = arm.crowded.curve[at] ?? point;
    const corroboratedPoint = arm.corroborated.curve[at] ?? point;
    process.stdout.write(
      `${pad(point.budget, 6)}${pad(point.emitted, 9)}${pad(point.truePositives, 8)}${pad(top.truePositives, 9)}` +
        `${point.precision.toFixed(4).padStart(8)}${point.recall.toFixed(4).padStart(8)}` +
        `${point.f1.toFixed(4).padStart(8)}${again.f1.toFixed(4).padStart(9)}${spread.f1.toFixed(4).padStart(10)}` +
        `${corroboratedPoint.f1.toFixed(4).padStart(9)}${top.f1.toFixed(4).padStart(9)}` +
        `${round4(top.f1 - spread.f1)
          .toFixed(4)
          .padStart(8)}` +
        `${point.budget === arm.verdict.bestCut.budget ? '  <- best cut' : ''}\n`,
    );
  }
  process.stdout.write(
    (arm.reordered.available
      ? `  re-ordered ${arm.reordered.scored ? 'on severity and score' : 'on severity alone (no score recorded)'}: `
      : '  re-ordered: this matrix records no rank keys, so there is nothing to re-order — ') +
      `best cut k=${String(arm.reordered.bestCut.budget)} F1 ${arm.reordered.bestCut.f1.toFixed(4)} ` +
      `(${arm.reordered.gainAtBestCut >= 0 ? '+' : ''}${arm.reordered.gainAtBestCut.toFixed(4)} against the emitted ` +
      `order at the same budget, ${arm.reordered.gainAgainstBestEmitted >= 0 ? '+' : ''}` +
      `${arm.reordered.gainAgainstBestEmitted.toFixed(4)} against its best cut) · ` +
      `perfect ordering there ${(arm.reordered.ceilingAtBestCut?.f1 ?? 0).toFixed(4)} ` +
      `(ranking still owes ${arm.reordered.remainingLoss.toFixed(4)})\n`,
  );
  process.stdout.write(
    arm.crowded.available
      ? `  breadth order (path crowding) ${arm.crowded.scored ? 'on severity, crowding and score' : 'on severity and crowding (no score recorded)'}: ` +
          `best cut k=${String(arm.crowded.bestCut.budget)} F1 ${arm.crowded.bestCut.f1.toFixed(4)} ` +
          `(${arm.crowded.gainAtBestCut >= 0 ? '+' : ''}${arm.crowded.gainAtBestCut.toFixed(4)} against the emitted ` +
          `order at the same budget, ${arm.crowded.gainAgainstBestEmitted >= 0 ? '+' : ''}` +
          `${arm.crowded.gainAgainstBestEmitted.toFixed(4)} against its best cut) · ` +
          `perfect ordering there ${(arm.crowded.ceilingAtBestCut?.f1 ?? 0).toFixed(4)} ` +
          `(ranking still owes ${arm.crowded.remainingLoss.toFixed(4)})\n`
      : '  breadth order: this matrix records no rank keys, so there is nothing to re-cut —\n',
  );
  process.stdout.write(
    arm.corroborated.available
      ? `  corroboration order (agreement before crowding) ${arm.corroborated.scored ? 'on severity, agreement, crowding and score' : 'on severity and agreement (no score recorded)'}: ` +
          `best cut k=${String(arm.corroborated.bestCut.budget)} F1 ${arm.corroborated.bestCut.f1.toFixed(4)} ` +
          `(${arm.corroborated.gainAtBestCut >= 0 ? '+' : ''}${arm.corroborated.gainAtBestCut.toFixed(4)} against the emitted ` +
          `order at the same budget, ${arm.corroborated.gainAgainstBestEmitted >= 0 ? '+' : ''}` +
          `${arm.corroborated.gainAgainstBestEmitted.toFixed(4)} against its best cut) · ` +
          `perfect ordering there ${(arm.corroborated.ceilingAtBestCut?.f1 ?? 0).toFixed(4)} ` +
          `(ranking still owes ${arm.corroborated.remainingLoss.toFixed(4)})\n`
      : '  corroboration order: this matrix records no rank keys, so there is nothing to re-cut —\n',
  );
  process.stdout.write(
    arm.legacy.available
      ? `  legacy order (score first) at the same cut: F1 ${(arm.legacy.atEmittedCut?.f1 ?? 0).toFixed(4)} ` +
          `(${arm.legacy.gainAtEmittedCut >= 0 ? '+' : ''}${arm.legacy.gainAtEmittedCut.toFixed(4)} for the emitted ` +
          `order), its own best cut k=${String(arm.legacy.bestCut.budget)} F1 ${arm.legacy.bestCut.f1.toFixed(4)}\n`
      : '  legacy order: this matrix records no score, so the previous policy cannot be re-derived —\n',
  );
  process.stdout.write(
    `  best cut ${String(arm.verdict.bestCut.budget)} (F1 ${arm.verdict.bestCut.f1.toFixed(4)}, ` +
      `${arm.verdict.bestCutGain >= 0 ? '+' : ''}${arm.verdict.bestCutGain.toFixed(4)} against shipped) · ` +
      `perfect ordering at k=${String(arm.verdict.ceilingAtBestCut?.budget ?? '—')} ` +
      `${(arm.verdict.ceilingAtBestCut?.f1 ?? 0).toFixed(4)} ` +
      `(+${(arm.verdict.gainFromRanking ?? 0).toFixed(4)} from ranking) · ` +
      `these comments can reach ${String(arm.verdict.reachable?.truePositives ?? 0)} goldens at any budget\n\n`,
  );
}

/**
 * **A table the matrix does not reproduce is a failure whether or not the gate was asked for.**
 *
 * The guard above is not advisory: every other number this script prints is a cut of the same rows, so a published `tp`
 * that disagrees with them means the two files describe two emissions - and writing a curve beside a figure it does not
 * describe is exactly the defect the Martian lane has now produced twice. **So nothing is written and the exit is
 * non-zero**, which is a red job in the workflow that runs this step for free.
 */
if (mismatched > 0) {
  process.stderr.write(
    `${String(mismatched)} arm(s) do not reproduce the published table, so this matrix is not the one that table was ` +
      'computed from\n',
  );
  process.exit(1);
}

/**
 * **`--check` is the free gate the workflows run**, and it holds the committed copy against this derivation - the same
 * rule the corpus profile follows, and the reason a page and its record cannot drift between dispatches.
 *
 * **It is compared before anything is written**, which is not a detail: a gate that compared after writing would
 * overwrite the difference it was asked to find and pass every time. The order is the whole test.
 */
if (options.check && options.json !== null && existsSync(resolve(options.json))) {
  const committed = JSON.parse(readFileSync(resolve(options.json), 'utf8'));
  if (JSON.stringify(committed) !== JSON.stringify(record)) {
    process.stderr.write(
      `${options.json} does not match the curve derived from ${options.matrix}; re-run with --json to regenerate it\n`,
    );
    process.exit(1);
  }
}

if (options.json !== null) {
  mkdirSync(dirname(resolve(options.json)), { recursive: true });
  writeFileSync(resolve(options.json), `${JSON.stringify(record, null, 2)}\n`);
  process.stdout.write(`wrote ${options.json}\n`);
}
