// **A precision/recall pair is not a score, it is a location. And a location can be read.**
//
// Five rounds of this document reported one F1 against a target and argued about the difference. The argument was always
// the same shape: our precision is higher, our recall is lower, the F1s are within a point, so the corpora cannot tell the
// two systems apart. **That reading is wrong, and it is wrong arithmetically rather than philosophically.** Two systems on
// opposite sides of a trade are not tied by a harmonic mean; they are two different products, and the mean is the one
// number that cannot say which. What can say it is the set arithmetic underneath:
//
//   goldens = posted + in-the-pool-but-not-posted + never-generated
//
// **Each of those three terms has a different fix and a different price**, and until this round nobody had separated them.
// A deficit in the first term is a product that posts too little; in the second it is an ordering that ranks goldens below
// the cut; in the third it is a candidate generator that never wrote the sentence. **The three are not interchangeable and
// the F1 is identical for all of them**, which is exactly why a round that only reads F1 keeps buying the wrong device.
//
// **This module computes the three terms from an artifact the run already paid for.** It calls no model, and every number
// it prints is a maximum matching over verdicts that are already in the file.
//
// The second thing it computes is the thing the first thing makes askable: **what would a perfect selector have scored on
// the pool we already bought?** That is an oracle, not a product - it needs the answer key - and it is the only honest way
// to say whether a gap is supply or order. If the oracle clears the target, the frontier is a ranking problem and no amount
// of generation will help. If it does not, no ranker ever written will, and the pool is the lever.
//
// The third thing is the one this round exists for. The cap-3 run keeps up to three findings per site and posts each as its
// own comment, so the second concern at a site costs one comment and earns its goldens separately. **A reviewer writing the
// same two concerns writes one comment.** `foldBound` prices that: cluster the findings by the same overlap rule the merge
// already uses, keep the clusters the shipped pool would post, and credit each cluster with the union of its members'
// verdicts. **Same candidates, same verdicts, same budget - only the comment boundaries move** - which makes it an exact
// within-artifact contrast rather than a pair of dispatches 3.9 points apart.
//
// **It is an upper bound and it is labelled one.** A judge re-reading a merged comment may not credit both concerns, and
// the run that settles it costs money. What this file establishes is that the device is worth a run at all, and how much
// the answer is allowed to shrink before it stops being worth one.

import { maximumMatching, ratios, readArtifact, halfOf } from './aacr-policy-sweep.mjs';

/** The goldens a set of findings can credit, counted once each: the matching, not the union. */
function creditOf(findings) {
  return maximumMatching(findings.map((finding) => finding.matchedGoldens ?? []));
}

/**
 * **The ceiling: what the pool could score if every candidate were posted.**
 *
 * This is the number that makes "our recall is low" into a statement with a cause. It is the pool's own capacity, it does
 * not depend on any cut, and **no policy, budget or ranker can exceed it** - so a target above it is not a target, it is a
 * request for a different pool.
 */
export function poolCeiling(pulls) {
  let emitted = 0;
  let truePositives = 0;
  let goldens = 0;
  for (const pull of pulls) {
    emitted += pull.findings.length;
    truePositives += creditOf(pull.findings);
    goldens += pull.goldens;
  }
  return ratios({ emitted, truePositives, goldens });
}

/**
 * **The three terms, named.** `posted` is what the shipped rule emits; `inPool` is goldens the pool holds and the rule
 * drops; `absent` is goldens no candidate ever described.
 *
 * The subtraction is a matching subtraction and not a set subtraction, which is why it is computed here rather than by a
 * reader: a golden credited by two findings is credited once in both terms, so `posted + inPool` is the ceiling exactly.
 */
export function decompose({ pulls, applyPolicy, steps }) {
  const ceiling = poolCeiling(pulls);
  let posted = 0;
  let postedTruePositives = 0;
  for (const pull of pulls) {
    const cut = applyPolicy(pull.findings, steps);
    posted += cut.kept.length;
    postedTruePositives += creditOf(cut.kept);
  }
  const absent = ceiling.falseNegatives;
  const inPool = ceiling.truePositives - postedTruePositives;
  return {
    goldens: ceiling.falseNegatives + ceiling.truePositives,
    pool: { emitted: ceiling.emitted, truePositives: ceiling.truePositives, ...pick(ceiling) },
    posted: {
      emitted: posted,
      truePositives: postedTruePositives,
      ...pick(
        ratios({
          emitted: posted,
          truePositives: postedTruePositives,
          goldens: ceiling.falseNegatives + ceiling.truePositives,
        }),
      ),
    },
    inPool: { truePositives: inPool },
    absent: { truePositives: absent },
    /** **The three shares are of the golden count, because that is the denominator all three are fixes for.** */
    share: {
      posted: postedTruePositives / Math.max(1, ceiling.truePositives + absent),
      inPool: inPool / Math.max(1, ceiling.truePositives + absent),
      absent: absent / Math.max(1, ceiling.truePositives + absent),
    },
    /** **What the shipped rule already takes out of its own pool.** 1.0 means the pool is saturated and only supply helps. */
    saturation: postedTruePositives / Math.max(1, ceiling.truePositives),
  };
}

function pick(point) {
  return {
    precision: point.precision,
    recall: point.recall,
    f1: point.f1,
    falsePositives: point.falsePositives,
    falseNegatives: point.falseNegatives,
  };
}

/**
 * **Every budget the product can be told, on the same pool** - so the frontier a reader draws is the one the mechanism
 * can actually reach rather than an interpolation between two dispatches.
 */
export function budgetFrontier({ pulls, kMax = 20 }) {
  const rows = [];
  for (let k = 1; k <= kMax; k += 1) {
    let emitted = 0;
    let truePositives = 0;
    let goldens = 0;
    for (const pull of pulls) {
      const kept = pull.findings.slice(0, k);
      emitted += kept.length;
      truePositives += creditOf(kept);
      goldens += pull.goldens;
    }
    rows.push({ k, ...ratios({ emitted, truePositives, goldens }) });
  }
  return rows;
}

/**
 * **The oracle: the most goldens any selector could credit from this pool, under the product's own per-comment budget.**
 *
 * A matching credits one golden per finding, so a pull request that posts `min(budget, covered)` comments can credit at
 * most `min(budget, covered)` goldens - and that bound is attainable, because every covered golden has at least one
 * finding that names it. **So this is not an estimate**, it is the exact optimum of "choose at most `budget` findings to
 * maximise credit", and it needs the answer key, which is why it is an oracle and not a policy.
 *
 * `fullBudget` is printed beside it because a real selector spends all `budget` slots whether or not it has anything to
 * say: the oracle's precision is therefore an upper bound on precision *and* on recall, and a reader who compares the
 * oracle's precision with a policy's must divide by `fullBudget` to see what the honest comparison is.
 */
export function oracleAtBudget({ pulls, budget }) {
  let needed = 0;
  let fullBudget = 0;
  let truePositives = 0;
  let goldens = 0;
  for (const pull of pulls) {
    const covered = creditOf(pull.findings);
    truePositives += Math.min(budget, covered);
    needed += Math.min(budget, covered);
    fullBudget += Math.min(budget, pull.findings.length);
    goldens += pull.goldens;
  }
  const at = ratios({ emitted: needed, truePositives, goldens });
  const ifFull = ratios({ emitted: fullBudget, truePositives, goldens });
  return {
    budget,
    needed,
    fullBudget,
    ...at,
    ifFullBudget: { ...pick(ifFull), emitted: ifFull.emitted },
  };
}

/**
 * **The fold: one comment per site, credited with every concern at that site.**
 *
 * The clustering is the merge's own test - same file, overlapping ranges - applied to the whole pool in rank order rather
 * than to the survivors, so a cluster is a site and a site is one comment. A cluster is posted when it holds a rank-0
 * finding, because that is what the shipped cap would have posted there, and the budget then spends its slots on clusters
 * instead of on findings.
 *
 * **Nothing else moves.** The candidates are the ones the run generated, the verdicts are the ones the judge gave, the
 * budget is the product's. Only the boundaries of the comment change - which is why the difference between this and
 * `budgetFrontier` at the same `k` is the price of *presentation*, and why it is measured rather than argued.
 */
export function foldBound({ pulls, budget = 12 }) {
  let emitted = 0;
  let truePositives = 0;
  let goldens = 0;
  let absorbed = 0;
  for (const pull of pulls) {
    const clusters = [];
    // **The rank comes from the array when the artifact has not stamped one**, so a caller that read the file without
    // adding `rankIndex` gets the run's own order rather than a NaN that silently sorts nothing.
    for (const [index, finding] of pull.findings.entries()) {
      // **The rank comes from the array when the artifact has not stamped one**, so a caller that read the file without
      // adding `rankIndex` gets the run's own order rather than a NaN that sorts nothing.
      const rank = finding.rankIndex ?? index;
      const host = clusters.find(
        (cluster) =>
          cluster.path === finding.path &&
          !(finding.endLine < cluster.lo || finding.startLine > cluster.hi),
      );
      if (host === undefined) {
        clusters.push({
          path: finding.path,
          lo: finding.startLine,
          hi: finding.endLine,
          members: [finding],
          first: rank,
        });
      } else {
        host.members.push(finding);
        host.lo = Math.min(host.lo, finding.startLine);
        host.hi = Math.max(host.hi, finding.endLine);
        host.first = Math.min(host.first, rank);
        absorbed += 1;
      }
    }
    const posts = clusters
      .filter((cluster) => cluster.members.some((member) => (member.sameSiteRank ?? 0) === 0))
      .sort((a, b) => a.first - b.first)
      .slice(0, budget);
    emitted += posts.length;
    truePositives += creditOf(posts.flatMap((cluster) => cluster.members));
    goldens += pull.goldens;
  }
  return { budget, absorbed, ...ratios({ emitted, truePositives, goldens }) };
}

/**
 * **What a policy at the competitor's precision would score on our pool** - the question F1 cannot answer, because it is
 * asked at a fixed precision rather than at a fixed trade.
 *
 * `rows` is any frontier in ascending budget order; the answer is the best recall among rows whose precision is at least
 * the target, and `null` when the pool never reaches it - which is itself a finding, since a pool that cannot reach the
 * competitor's precision at any volume is a pool whose *upper end* is the problem.
 */
export function isoPrecisionRecall({ rows, precision }) {
  let best = null;
  for (const row of rows) {
    if (row.precision < precision) continue;
    if (best === null || row.recall > best.recall) best = row;
  }
  return best;
}

/** Which points dominate a target on both axes, and by how much - the only comparison that is not a weighted average. */
export function dominance({ points, target }) {
  return points.map((point) => ({
    name: point.name,
    dominates: point.precision >= target.precision && point.recall >= target.recall,
    precisionDelta: point.precision - target.precision,
    recallDelta: point.recall - target.recall,
    f1Delta: point.f1 - target.f1,
  }));
}

/**
 * **Can the pool's own features separate the goldens from the rest?** Measured, because the alternative is assuming it.
 *
 * The oracle says how many goldens a perfect selector would take from this pool. The obvious next sentence is "so improve
 * the ranker", and that sentence is only true if the information is already in the record. **It is not**: a pointwise
 * logistic fit on the eighteen features the artifact carries - score, the five prompt features, agreement, text length,
 * category, severity - reaches its calibration half and then loses on the half it was not fitted on, on both corpora.
 *
 * The fit is deterministic (zero initialisation, fixed step, fixed count, no shuffling) so the artifact records a number a
 * reader can recompute, and the split is by pull request rather than by finding so a model cannot memorise a site it will
 * be tested on.
 */
const CATEGORIES = ['bug', 'security', 'performance', 'maintainability', 'architecture', 'style'];

export function featureVector(finding) {
  const features = finding.features ?? {};
  const vector = [
    1,
    Number(finding.score ?? 0),
    features.grounded === true ? 1 : 0,
    features.quotesDiff === true ? 1 : 0,
    features.namesSymbol === true ? 1 : 0,
    features.proposesChange === true ? 1 : 0,
    features.hedged === true ? 1 : 0,
    Math.min(Number(features.agreement ?? 0), 6) / 6,
    Math.min(String(finding.text ?? '').length, 600) / 600,
  ];
  for (const category of CATEGORIES.slice(1)) {
    vector.push(finding.category === category ? 1 : 0);
  }
  vector.push(finding.severity === 'high' ? 1 : 0);
  vector.push(finding.severity === 'low' ? 1 : 0);
  return vector;
}

export function learnedSelector({ pulls, budget = 12, iterations = 3000, step = 0.5 }) {
  const rows = [];
  for (const pull of pulls) {
    for (const finding of pull.findings) {
      rows.push({
        pull: pull.pr,
        finding,
        half: halfOf(pull.pr),
        x: featureVector(finding),
        y: (finding.matchedGoldens ?? []).length > 0 ? 1 : 0,
      });
    }
  }
  const width = rows[0]?.x.length ?? 0;
  const weights = new Array(width).fill(0);
  const train = rows.filter((row) => row.half === 'calibration');
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const gradient = new Array(width).fill(0);
    for (const row of train) {
      let z = 0;
      for (let index = 0; index < width; index += 1) z += weights[index] * row.x[index];
      const predicted = 1 / (1 + Math.exp(-z));
      const error = predicted - row.y;
      for (let index = 0; index < width; index += 1) gradient[index] += error * row.x[index];
    }
    for (let index = 0; index < width; index += 1) {
      weights[index] -=
        (step * gradient[index]) / Math.max(1, train.length) + 1e-3 * weights[index];
    }
  }
  const scoreOf = (row) => row.x.reduce((total, value, index) => total + value * weights[index], 0);
  const halves = {};
  for (const half of ['calibration', 'holdout']) {
    const subset = pulls.filter((pull) => halfOf(pull.pr) === half);
    let learned = { emitted: 0, truePositives: 0, goldens: 0 };
    let baseline = { emitted: 0, truePositives: 0, goldens: 0 };
    for (const pull of subset) {
      const scored = rows
        .filter((row) => row.pull === pull.pr)
        .map((row) => ({ finding: row.finding, score: scoreOf(row) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, budget)
        .map((entry) => entry.finding);
      learned.emitted += scored.length;
      learned.truePositives += creditOf(scored);
      learned.goldens += pull.goldens;
      const shipped = pull.findings.slice(0, budget);
      baseline.emitted += shipped.length;
      baseline.truePositives += creditOf(shipped);
      baseline.goldens += pull.goldens;
    }
    halves[half] = {
      learned: pick(ratios(learned)),
      baseline: pick(ratios(baseline)),
      delta: ratios(learned).f1 - ratios(baseline).f1,
    };
  }
  return { budget, iterations, weights, halves };
}

/** The whole readback for one artifact, which is what the CLI writes and what a document quotes. */
export function decomposition({ pulls, applyPolicy, steps, budget = 12, kMax = 20 }) {
  const decompositionOf = decompose({ pulls, applyPolicy, steps });
  const frontier = budgetFrontier({ pulls, kMax });
  return {
    pulls: pulls.length,
    decomposition: decompositionOf,
    ceiling: poolCeiling(pulls),
    frontier,
    oracle: oracleAtBudget({ pulls, budget }),
    fold: foldBound({ pulls, budget }),
    atSameBudget: frontier.find((row) => row.k === budget) ?? null,
    selector: learnedSelector({ pulls, budget }),
  };
}

const isCli =
  process.argv[1] !== undefined && process.argv[1].endsWith('aacr-recall-decomposition.mjs');
if (isCli) {
  const { writeFileSync } = await import('node:fs');
  const [artifactPath, outPath, corpus] = process.argv.slice(2);
  if (artifactPath === undefined) {
    process.stderr.write(
      'usage: aacr-recall-decomposition.mjs <bench-artifact.json> <out.json> <aacr|martian>\n',
    );
    process.exit(2);
  }
  // **The cut is the product's own function and it is resolved here for the reason §248 gives**: a module-level import of
  // `dist/` would make this file unloadable in the unit-test job, and the library takes the cut as an argument so the test
  // can pass the source instead.
  const { applyEmissionPolicy } =
    await import('../../packages/intelligence/dist/review/emission-policy.js');
  const loaded = readArtifact(artifactPath);
  const ranked = loaded.pulls.map((pull) => ({
    ...pull,
    findings: pull.findings.map((finding, index) => ({ ...finding, rankIndex: index })),
  }));
  const targetFlag = process.argv.indexOf('--target');
  // **The target is passed in rather than declared here**, for the reason the presets are: a constant in a script is a
  // second copy of a number that lives in `EVAL-CONTRACT.md`, and the two would drift without a gate to notice. The
  // command line takes the three figures the document quotes and the artifact records the comparison it was given.
  const target =
    targetFlag === -1
      ? null
      : (() => {
          const [precision, recall, f1] = String(process.argv[targetFlag + 1] ?? '')
            .split(',')
            .map(Number);
          return { precision, recall, f1 };
        })();
  const payload = {
    comment: [
      'A precision/recall pair is a location, not a score: this file splits it into posted, in-pool and never-generated,',
      'prices the oracle the pool already contains, and measures what one comment per site would have scored.',
      'No model was called; every figure is a maximum matching over verdicts the run already paid for.',
    ],
    measuredAt: new Date().toISOString().slice(0, 10),
    where: 'local-replay',
    corpus,
    source: artifactPath,
    published: {
      shipped: loaded.artifact.operatingPoints?.[0] ?? null,
      rules: loaded.artifact.emissionRules?.shipped ?? null,
    },
    ...decomposition({
      pulls: ranked,
      applyPolicy: applyEmissionPolicy,
      steps: loaded.shippedSteps,
      budget: loaded.shippedSteps.find((step) => step.kind === 'budget')?.k ?? 12,
    }),
    target,
  };
  if (target !== null) {
    payload.dominance = dominance({
      target,
      points: [
        { name: 'posted (shipped)', ...payload.decomposition.posted },
        { name: `pool ceiling`, ...payload.ceiling },
        { name: `oracle @${String(payload.oracle.budget)}`, ...payload.oracle },
        { name: `fold @${String(payload.fold.budget)}`, ...payload.fold },
      ],
    });
  }
  if (outPath !== undefined) writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
  const pct = (value) => (value * 100).toFixed(2);
  const d = payload.decomposition;
  process.stdout.write(
    `goldens ${String(d.goldens)} = posted ${String(d.posted.truePositives)} + in-pool ${String(d.inPool.truePositives)} + absent ${String(d.absent.truePositives)}\n` +
      `posted  P ${pct(d.posted.precision)} R ${pct(d.posted.recall)} F1 ${pct(d.posted.f1)}  saturation ${pct(d.saturation)}\n` +
      `ceiling P ${pct(payload.ceiling.precision)} R ${pct(payload.ceiling.recall)}\n` +
      `oracle@${String(payload.oracle.budget)} P ${pct(payload.oracle.precision)} R ${pct(payload.oracle.recall)} F1 ${pct(payload.oracle.f1)}\n` +
      `fold@${String(payload.fold.budget)}   P ${pct(payload.fold.precision)} R ${pct(payload.fold.recall)} F1 ${pct(payload.fold.f1)}\n`,
  );
}
