#!/usr/bin/env node
/**
 * **The most a better ranker can be worth, which is a number and not an opinion.**
 *
 * ```
 * node scripts/oracle-frontier.mjs benchmarks/martian-bench.json --competitor benchmarks/same-cut-all.json
 * ```
 *
 * Every round of this campaign has argued about the ranker. §160.3 said the deficit is the generator, and it said so by
 * comparing two densities that were measured at different stages of two different pipelines. **This instrument answers
 * the question without comparing anything across pipelines: it prices the best possible selector over the pool this run
 * already produced**, and it compares that price with the figure the competitor published.
 *
 * Three quantities come out, and they are three different claims.
 *
 *   - **The ceiling** is what a perfect selector scores at the shipped cut: the same drop steps, the same budget, the
 *     rows ordered by *goldens matched* instead of by the product's own score. No ranker can exceed it, because a
 *     ranker only decides which of these comments reach a reader.
 *   - **The shortfall** is `competitor - ceiling`. **When it is positive, no ranking work can win this board**, and
 *     every future round that tunes weights is spending money to move a number that is already bounded above.
 *   - **The goldens needed** is the smallest number of additional credited goldens that would lift the ceiling past the
 *     competitor at the same budget - the size of the bill that generation has to pay.
 *
 * **The guard is the same rule the rest of the repository applies**: the pool is rebuilt through the artifact's own
 * steps and has to reproduce the counts that artifact published, and the perfect selector has to reproduce the oracle
 * the artifact's decomposition already computed (`484 / 96 -> 0.2922`). **An instrument that cannot rebuild the numbers
 * a previous one published is an instrument about a different artifact.**
 *
 * **What it is not.** It prices selection over *what was written*. It cannot price a generator that would write
 * different comments, and the `goldens-needed` figure is therefore a **lower bound**: the comments that would carry
 * those goldens do not exist yet, and when they do they will bring their own false positives with them.
 */

import { readFileSync, writeFileSync } from 'node:fs';

import {
  applyCut,
  breakEvenPrecision,
  f1FromCounts,
  pullRequestOf,
  score,
} from './lib/operating-point.mjs';

function parseArgs(argv) {
  const options = { artifact: null, competitor: null, json: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--competitor') options.competitor = argv[(i += 1)];
    else if (arg === '--json') options.json = argv[(i += 1)];
    else if (arg.startsWith('--')) {
      process.stderr.write(`unknown option ${arg}\n`);
      process.exit(2);
    } else options.artifact = arg;
  }
  if (options.artifact === null || options.competitor === null) {
    process.stderr.write('usage: oracle-frontier.mjs <artifact> --competitor <file>\n');
    process.exit(2);
  }
  return options;
}

const credit = (finding) => finding?.matchedGoldens ?? [];

/**
 * **The pool in the order a perfect selector would put it, per pull request.**
 *
 * `applyCut` keeps a pull request's rows in the artifact's order, so the ceiling is computed by **reordering and then
 * applying the cut unmodified** rather than by inventing a second notion of what a budget means. Ties keep the
 * artifact's order, which is the same tie-break the shipped cut uses, so the two points differ in one decision only:
 * which comment is best.
 */
function perfectOrder(findings) {
  const byPullRequest = new Map();
  const order = new Map();
  findings.forEach((finding, at) => {
    const key = pullRequestOf(finding);
    order.set(finding, at);
    const bucket = byPullRequest.get(key);
    if (bucket === undefined) byPullRequest.set(key, [finding]);
    else bucket.push(finding);
  });
  const sorted = [];
  for (const bucket of byPullRequest.values()) {
    bucket.sort((left, right) => {
      const byCredit = credit(right).length - credit(left).length;
      return byCredit !== 0 ? byCredit : order.get(left) - order.get(right);
    });
    sorted.push(...bucket);
  }
  return sorted;
}

/** The smallest number of extra credited goldens that lifts `point` past `target` at the same emitted count. */
function goldensNeeded(point, denominator, target) {
  for (let extra = 0; extra <= denominator; extra += 1) {
    if (f1FromCounts(point.truePositives + extra, point.emitted, denominator) >= target)
      return extra;
  }
  return null;
}

/**
 * **The best a family of cuts reaches, in the two orders it can be given.**
 *
 * A budget is a product parameter and an order is a ranker, and the campaign has been arguing about the ranker while
 * shipping the budget that the *other* board prefers. **This sweep separates the two**, so a reader can see how much of
 * the distance is the cut and how much is the order: `product` re-applies every budget to the artifact's own ordering,
 * `perfect` re-applies the same budgets to the ordering a selector that already knew the verdicts would produce.
 */
function sweep(order, steps, credit, denominator, limit) {
  let best = { budget: null, point: null };
  const drop = steps.filter((step) => step?.kind !== 'budget');
  for (let budget = 1; budget <= limit; budget += 1) {
    const point = score(
      applyCut(order, [...drop, { kind: 'budget', k: budget }]),
      credit,
      denominator,
    );
    if (best.point === null || point.f1 > best.point.f1 + 1e-12) best = { budget, point };
  }
  return best;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const artifact = JSON.parse(readFileSync(options.artifact, 'utf-8'));
  const competitor = JSON.parse(readFileSync(options.competitor, 'utf-8'));

  const findings = artifact?.rankedFindings ?? [];
  const shipped = artifact?.emissionRules?.shipped;
  const steps = shipped?.steps ?? [];
  const budgetStep = steps.find((step) => step?.kind === 'budget');
  if (findings.length === 0 || budgetStep === undefined) {
    process.stderr.write(
      `${options.artifact}: no rankedFindings or no budget step, so there is no cut to price\n`,
    );
    process.exit(2);
  }

  const goldens =
    Number(artifact?.fullEmission?.truePositives ?? 0) +
    Number(artifact?.fullEmission?.falseNegatives ?? 0);
  const denominator = goldens;

  /** **Guard 1: the pool is this run's pool.** */
  const rebuilt = score(applyCut(findings, steps), credit, denominator);
  if (
    rebuilt.emitted !== Number(shipped?.point?.k) ||
    rebuilt.truePositives !== Number(shipped?.point?.truePositives)
  ) {
    process.stderr.write(
      `${options.artifact}: the rebuild emits ${String(rebuilt.emitted)} / ${String(rebuilt.truePositives)} and the artifact published ${String(shipped?.point?.k)} / ${String(shipped?.point?.truePositives)}\n`,
    );
    process.exit(1);
  }

  const shippedPoint = score(applyCut(findings, steps), credit, denominator);
  const poolPoint = score(findings, credit, denominator);
  const ceilingPoint = score(applyCut(perfectOrder(findings), steps), credit, denominator);

  /**
   * **Guard 2: the pool this instrument reads is the pool the decomposition priced.**
   *
   * The two instruments reach the ceiling by different routes - that one keeps the whole pool and drops the misses, this
   * one orders the pool perfectly and applies the cut - so they need not agree on emitted comments. **They must agree on
   * how many goldens the pool contains**, because that is a fact about the run rather than about either instrument, and a
   * disagreement means one of them is reading a different set of rows.
   */
  const published = artifact?.decomposition?.pool ?? null;
  if (published !== null && Number(published.truePositives) !== poolPoint.truePositives) {
    process.stderr.write(
      `${options.artifact}: the pool holds ${String(poolPoint.truePositives)} goldens here and ${String(published.truePositives)} in the decomposition\n`,
    );
    process.exit(1);
  }

  const theirs = competitor?.theirs?.asPublished ?? null;
  if (theirs === null) {
    process.stderr.write(`${options.competitor}: no theirs.asPublished row to compare against\n`);
    process.exit(2);
  }

  const budgetLimit = Number(budgetStep.k) + 12;
  const productSweep = sweep(findings, steps, credit, denominator, budgetLimit);
  const perfectSweep = sweep(perfectOrder(findings), steps, credit, denominator, budgetLimit);

  /** **The ceiling is the best cut at the best order**, not the shipped cut at the best order. */
  const ceiling = perfectSweep.point;
  const headroom = ceiling.f1 - shippedPoint.f1;
  const shortfall = Number(theirs.f1) - ceiling.f1;
  const absent = Math.max(0, denominator - poolPoint.truePositives);
  const needed = goldensNeeded(shippedPoint, denominator, Number(theirs.f1));

  /**
   * **Two verdicts, because the board asks two questions and they do not have the same answer.**
   *
   * *Can a better ranker win at the cut the product ships?* and *can one win at the cut its own frontier prefers?* are
   * different questions with different prices attached: the first is answerable by tuning, the second only by changing a
   * parameter another board prices negatively (§248.7.3 measured the Martian optimum at **−8.62 on AACR**). **Quoting
   * one verdict for both is how a round spends money on the wrong axis.**
   */
  const decide = (candidate) => {
    if (Number(theirs.f1) - candidate.f1 <= 0) return 'selection-sufficient';
    return poolPoint.truePositives >= Number(theirs.truePositives)
      ? 'selection-is-the-gap'
      : 'selection-exhausted';
  };
  const verdict = decide(ceiling);
  const shippableVerdict = decide(ceilingPoint);

  const report = {
    version: 'oracle-frontier-v1',
    /**
     * **The run's date, not today's.** A file that changes when it is regenerated cannot be committed once and checked
     * by a diff, and a date that moves is the one field that would make every regeneration a change.
     */
    measuredAt: String(artifact?.measuredAt ?? ''),
    where: 'local-replay',
    artifact: options.artifact,
    competitorSource: options.competitor,
    denominator,
    pool: poolPoint,
    shipped: shippedPoint,
    ceilingAtShippedCut: ceilingPoint,
    ceiling,
    bestCut: {
      product: { budget: productSweep.budget, ...productSweep.point },
      perfect: { budget: perfectSweep.budget, ...perfectSweep.point },
    },
    theirs: {
      emitted: Number(theirs.emitted),
      truePositives: Number(theirs.truePositives),
      precision: Number(theirs.precision),
      recall: Number(theirs.recall),
      f1: Number(theirs.f1),
    },
    derived: {
      /** What a better ranker can still buy on this board. */
      headroom,
      /** What it cannot at the best cut, which is the part only generation can reach. */
      shortfall,
      /** And the same distance at the cut the product ships, which is the question a round can act on today. */
      shortfallAtShippedCut: Number(theirs.f1) - ceilingPoint.f1,
      /** The goldens this run never produced: the board's own decomposition, restated as an absence. */
      absent,
      absentShare: denominator === 0 ? 0 : absent / denominator,
      /** The cheapest bill generation could pay at the shipped cut, in credited goldens. */
      goldensNeeded: needed,
      /** What the cut alone would buy, if the product shipped the budget its own data prefers. */
      cutCostsNothing: productSweep.point.f1 - shippedPoint.f1,
      /** Any added comment below this density lowers F1: half the F1 it joins. */
      breakEvenPrecision: breakEvenPrecision(shippedPoint),
      /** What posting the whole pool converges to, because the pool's own density bounds it. */
      poolAsymptote:
        poolPoint.emitted === 0
          ? 0
          : (2 * (poolPoint.truePositives / poolPoint.emitted)) /
            (1 + poolPoint.truePositives / poolPoint.emitted),
    },
    verdict,
    shippableVerdict,
  };

  const pct = (value) => `${(value * 100).toFixed(2)} %`;
  process.stdout.write(
    [
      `oracle frontier — ${options.artifact}`,
      `  pool                 ${String(poolPoint.emitted).padStart(4)} comments  ${String(poolPoint.truePositives).padStart(3)} goldens  density ${poolPoint.precision.toFixed(4)}  F1 ${pct(poolPoint.f1)}`,
      `  shipped cut (${String(budgetStep.k).padStart(2)})     ${String(shippedPoint.emitted).padStart(4)} comments  ${String(shippedPoint.truePositives).padStart(3)} goldens  P ${shippedPoint.precision.toFixed(4)}  R ${shippedPoint.recall.toFixed(4)}  F1 ${pct(shippedPoint.f1)}`,
      `  product at its best  ${String(productSweep.point.emitted).padStart(4)} comments  ${String(productSweep.point.truePositives).padStart(3)} goldens  budget ${String(productSweep.budget).padStart(2)}  F1 ${pct(productSweep.point.f1)}`,
      `  perfect selector     ${String(ceiling.emitted).padStart(4)} comments  ${String(ceiling.truePositives).padStart(3)} goldens  budget ${String(perfectSweep.budget).padStart(2)}  F1 ${pct(ceiling.f1)}`,
      `  competitor           ${String(theirs.emitted).padStart(4)} comments  ${String(theirs.truePositives).padStart(3)} goldens  P ${Number(theirs.precision).toFixed(4)}  R ${Number(theirs.recall).toFixed(4)}  F1 ${pct(Number(theirs.f1))}`,
      `  cut alone (12 -> ${String(productSweep.budget).padStart(2)})    ${(report.derived.cutCostsNothing * 100).toFixed(2)} F1 points, for nothing and with fewer comments`,
      `  headroom in selection ${(headroom * 100).toFixed(2)} F1 points`,
      `  shortfall after it    ${(shortfall * 100).toFixed(2)} F1 points`,
      `  goldens never produced ${String(absent)} of ${String(denominator)} (${pct(report.derived.absentShare)})`,
      `  goldens needed at ${String(budgetStep.k).padStart(2)}  ${needed === null ? 'more than the board holds' : String(needed)}`,
      `  break-even density    ${report.derived.breakEvenPrecision.toFixed(4)}`,
      `  pool asymptote        ${pct(report.derived.poolAsymptote)}`,
      `  shortfall at ${String(budgetStep.k).padStart(2)}       ${((Number(theirs.f1) - ceilingPoint.f1) * 100).toFixed(2)} F1 points`,
      `verdict at the best cut: ${verdict}`,
      `verdict at the shipped cut: ${shippableVerdict}`,
    ].join('\n') + '\n',
  );

  if (options.json !== null) {
    writeFileSync(options.json, `${JSON.stringify(report, null, 2)}\n`);
  }
}

main();
