// @code-analyzer — The pool has a cut, and the cut that ships is not the one the pool prefers
//
// **Every figure this file publishes was already paid for.** `benchmarks/aacr-pool-196.json` carries, for each of the
// 1 916 findings the run emitted, the reference comments the judge accepted it for; `benchmarks/aacr/competitor-baseline.json`
// carries how many reference comments each of the 161 recorded pull requests holds. Those two files decide the row set,
// the denominator, and every verdict a cut can be scored against - so **"which cut of these verdicts scores best" is a
// question about arithmetic, not about a reviewer**: no model is called, nothing is sampled, and the answer carries no
// variance on top of it.
//
// **Why the shipped cut is the thing being asked about.** `drop:test+drop-path:test+budget:12` was chosen on a
// fifty-pull-request slice (§154), and the record now covers 161 rows - so the cut has been shipping at a resolution
// three times finer than the one it was picked at, and nobody has asked whether it is still the best cut there. **A
// policy constant is a hypothesis**, and this is the arithmetic that tests it.
//
// **Three arithmetic facts this instrument exists to publish, in the order they matter:**
//
// 1. **The claim identity.** `claimedBeforeCut = awarded + foldAbsorbed + cutAway`. A golden with a claimant is not a
//    golden with a credit: the corpus awards one golden to one comment, so a comment carrying three concerns can be
//    credited once. The gap between *addressed* and *credited* is not a modelling choice, it is subtraction.
// 2. **The fold's share of it.** Of the goldens absorbed at the shipped cut, how many sit on a comment that actually
//    carries more than one concern. Unfolding recovers a golden only where the numbered list behind it is real; the
//    ratio is what makes the next device a device rather than a re-attribution with no text behind it.
// 3. **Out of sample.** A cut chosen by the best F1 on the rows it is reported on is a cut chosen with the answer in
//    hand. `choice` re-chooses the cut inside 161 leave-one-pull-request-out folds and scores each held-out row with the
//    cut the other 160 chose - **the honest figure, and the fold majority that says whether the choice is a property of
//    the corpus or an accident of one fold.**
//
// **And one thing this file refuses to call a device.** `unionCredit` reads the same verdicts with one comment per
// credited reference comment, which is the arithmetic that recovers the absorbed term - and it is an **upper bound**,
// because it assumes a judge re-reading a comment per concern credits every concern, which §252.3 labelled an assumption
// and §253 measured to fail (146 goldens against a bound of 188, on a fifty-row slice; §260.4 then measured 37.26 against
// a bound of 40.39 on a hundred). **The field is named for the arithmetic rather than for an emission policy**, because
// the last time this repository read that bound as a product reading it spent a hundred-pull-request run to learn that
// it was a bound. Nothing here is bought on the strength of it.
//
// **One measurement, three readings.** The matching is per pull request, so the row is the unit and a fold is a sum:
// `table` holds each row's counts under each cut once, and the sweep, the unfolded sweep and the leave-one-out choice
// are all derived from it. **A second pass over the same findings would be a second answer to one question**, which is
// the class of defect `scripts/lib/like-for-like.mjs` exists to prevent.
//
// **What it cannot do.** It prices cuts and re-attributions of verdicts a run already bought. It cannot invent a finding
// the run did not emit - the 645 absent goldens are outside it - and it cannot tell whether a comment per concern would be
// judged as its own comment. **§253 and §260.4 already asked that question twice and both times the answer was that the
// union assumption does not hold**, which is why `unionCredit` is published as a bound and not as a target.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import {
  applyCut,
  maximumMatchingByPullRequest,
  matchingByPullRequest,
  parseCut,
} from './lib/operating-point.mjs';

/** The cut this repository ships. **Spelled once**, and every reading here is drawn at it or compared to it. */
export const SHIPPED_CUT = 'drop:test+drop-path:test+budget:12';

/**
 * **The cuts the sweep asks about, and the axes are the ones a policy can actually move.**
 *
 * Three dimensions, each a decision the product makes rather than a knob a sweep invented: whether the `actionable` gate
 * runs, whether test findings and test paths are dropped, and how many comments a pull request may receive. **The budget
 * axis is the one the shipped point was chosen on**, so it is the axis the pool can disagree with.
 */
export const SWEEP_CUTS = Object.freeze(
  ['', 'gate+'].flatMap((gate) =>
    ['', 'drop:test+'].flatMap((dropTest) =>
      ['', 'drop-path:test+'].flatMap((dropPath) =>
        [4, 6, 8, 10, 12, 16, 20, 24, 32, 48].map(
          (budget) => `${gate}${dropTest}${dropPath}budget:${String(budget)}`,
        ),
      ),
    ),
  ),
);

/** Four decimals, because a figure that differs in the fifth is a figure this corpus cannot resolve. */
const rate = (value) => Math.round(value * 10_000) / 10_000;

const pullOf = (finding) => String(finding?.['pr'] ?? '');

/**
 * **One comment per reference comment it was accepted for - the union attribution, and an upper bound.**
 *
 * The fold writes one comment carrying N concerns and the corpus credits it once, so splitting the verdict list by
 * credited golden recovers every golden the comment addressed. **That recovery is arithmetic, not evidence**: it assumes
 * a judge reading each concern as its own comment credits each one, and §252.3 labelled exactly this an upper bound,
 * §253 measured it at 146 goldens against 188, and §260.4 measured 37.26 against 40.39. The function is named for what
 * it computes so that no caller can read it as an emission policy.
 */
export function unfold(findings) {
  const out = [];
  for (const finding of findings) {
    const credited = finding?.['matchedGoldens'] ?? [];
    if (credited.length <= 1) {
      out.push(finding);
      continue;
    }
    for (const golden of credited) out.push({ ...finding, matchedGoldens: [golden] });
  }
  return out;
}

/** The rows both files hold. **The record is frozen; the pool is what may be appended to.** */
function sharedRowSet(pool, baseline) {
  const counts = pool?.goldensByPull ?? {};
  const recorded = baseline?.pulls ?? {};
  const rows = Object.keys(counts).filter((row) => row in recorded);
  let goldens = 0;
  for (const row of rows) goldens += Number(counts[row] ?? 0);
  return { rows, goldens, counts };
}

/** The findings of each row, keyed by the row's own identifier. */
function groupByPull(findings) {
  const byPull = new Map();
  for (const finding of findings) {
    const key = pullOf(finding);
    const bucket = byPull.get(key);
    if (bucket === undefined) byPull.set(key, [finding]);
    else bucket.push(finding);
  }
  return byPull;
}

/**
 * **Each row's counts under each cut, measured once.**
 *
 * A row's credit cannot depend on another row's comments - the corpus matches per pull request - so the whole instrument
 * is a table of `(row, cut) -> { emitted, tp }` and every reading is a column sum. **That is what makes 161 folds over
 * 80 cuts cost seconds instead of minutes**, and it is also what makes the honest figure exactly the in-sample figure
 * minus one row: two arithmetic paths that could disagree are two answers to one question.
 */
function measure(byPull, rows, counts, cuts) {
  const parsed = cuts.map((cut) => parseCut(cut));
  const table = [];
  for (const row of rows) {
    const findings = byPull.get(row) ?? [];
    const points = parsed.map((steps) => {
      const kept = applyCut(findings, steps);
      return {
        emitted: kept.length,
        tp: maximumMatchingByPullRequest(kept, (finding) => finding.matchedGoldens ?? []),
      };
    });
    table.push({ goldens: Number(counts[row] ?? 0), points, findings });
  }
  return table;
}

/** A column of the table, read as one operating point. */
function column(table, at, goldens) {
  let emitted = 0;
  let tp = 0;
  for (const row of table) {
    emitted += row.points[at].emitted;
    tp += row.points[at].tp;
  }
  return {
    emitted,
    tp,
    precision: rate(tp / Math.max(emitted, 1)),
    recall: rate(tp / goldens),
    f1: rate((2 * tp) / Math.max(emitted + goldens, 1)),
  };
}

/** The sweep, ordered by the figure it publishes. Ties break on the cut's spelling so the file is stable. */
function sweepOf(table, cuts, goldens) {
  return cuts
    .map((cut, at) => ({ cut, ...column(table, at, goldens) }))
    .sort((left, right) => right.f1 - left.f1 || left.cut.localeCompare(right.cut));
}

/**
 * **Which reference comments a set of comments address, which it is credited for, and what the budget removed.**
 *
 * The three sets are nested and the nesting is the finding: `credited ⊆ addressed`, and `addressed` is itself a subset of
 * what the run addressed before the cut. **A gap published as a count is a gap the next device can be aimed at**; the
 * same gap left implicit is the sentence "our recall is 0.34" and nothing else.
 */
function claimIdentity(kept, allFindings) {
  const awardedAt = matchingByPullRequest(kept, (finding) => finding.matchedGoldens ?? []);
  const awarded = new Set();
  for (const [row, holder] of awardedAt)
    for (const golden of holder.keys()) awarded.add(`${row}#${golden}`);

  const addressed = new Map();
  for (const finding of kept) {
    for (const golden of finding.matchedGoldens ?? []) {
      const key = `${pullOf(finding)}#${golden}`;
      const bucket = addressed.get(key);
      if (bucket === undefined) addressed.set(key, [finding]);
      else bucket.push(finding);
    }
  }

  const everywhere = new Set();
  for (const finding of allFindings) {
    for (const golden of finding.matchedGoldens ?? [])
      everywhere.add(`${pullOf(finding)}#${golden}`);
  }

  /** The comment shapes, because the absorption's cause is a property of the comments rather than of the goldens. */
  const byConcerns = {};
  for (const finding of kept) {
    const concerns = String(finding.foldedConcerns ?? 1);
    byConcerns[concerns] = (byConcerns[concerns] ?? 0) + 1;
  }

  let atFoldedComment = 0;
  let atSingleConcernComment = 0;
  for (const [key, claimants] of addressed) {
    if (awarded.has(key)) continue;
    const worst = Math.max(...claimants.map((finding) => Number(finding.foldedConcerns ?? 1)));
    if (worst >= 2) atFoldedComment += 1;
    else atSingleConcernComment += 1;
  }

  return {
    claimedBeforeCut: everywhere.size,
    claimed: addressed.size,
    cutAway: everywhere.size - addressed.size,
    awarded: awarded.size,
    foldAbsorbed: addressed.size - awarded.size,
    absorption: { atFoldedComment, atSingleConcernComment, commentsByConcerns: byConcerns },
  };
}

/**
 * **The cut re-chosen inside every leave-one-pull-request-out fold.**
 *
 * For each row: choose the cut with the best F1 on the other rows, then score this row with it. **The choice is stored
 * per fold**, because a procedure that picks a different cut every time is not a procedure - and the majority is the
 * sentence "this is a property of the corpus" rather than an accident of one fold's tie.
 */
function leaveOneRowOut(table, cuts, goldens) {
  let tp = 0;
  let emitted = 0;
  const chosen = new Map();
  for (const [held, row] of table.entries()) {
    let best = null;
    for (const [at, cut] of cuts.entries()) {
      let trainTp = 0;
      let trainEmitted = 0;
      for (const [other, peer] of table.entries()) {
        if (other === held) continue;
        trainTp += peer.points[at].tp;
        trainEmitted += peer.points[at].emitted;
      }
      const f1 = (2 * trainTp) / Math.max(trainEmitted + (goldens - row.goldens), 1);
      if (best === null || f1 > best.f1) best = { cut, at, f1 };
    }
    chosen.set(best.cut, (chosen.get(best.cut) ?? 0) + 1);
    tp += row.points[best.at].tp;
    emitted += row.points[best.at].emitted;
  }
  const ordered = [...chosen.entries()].sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
  );
  return {
    folds: table.length,
    chosenCuts: ordered.length,
    majorityCut: ordered[0]?.[0] ?? '',
    majorityFolds: ordered[0]?.[1] ?? 0,
    honest: {
      emitted,
      tp,
      goldens,
      precision: rate(tp / Math.max(emitted, 1)),
      recall: rate(tp / Math.max(goldens, 1)),
      f1: rate((2 * tp) / Math.max(emitted + goldens, 1)),
    },
  };
}

/**
 * **The reading, from two files and nothing else.**
 *
 * No timestamp, no absolute path, no environment: the committed artifact has to be a function of the tree it sits in, or
 * the `--check` that holds it compares two different questions' answers.
 */
export function poolOperatingPoint({ pool, baseline }) {
  const { rows, goldens, counts } = sharedRowSet(pool, baseline);
  if (rows.length === 0)
    throw new Error(
      'the pool and the record share no pull request, so there is no row set to price a cut over; a figure drawn ' +
        'from this would be about no rows at all',
    );
  const findings = Array.isArray(pool?.rankedFindings) ? pool.rankedFindings : [];
  const byPull = groupByPull(findings);

  const all = [];
  for (const row of rows) all.push(...(byPull.get(row) ?? []));

  const table = measure(byPull, rows, counts, SWEEP_CUTS);
  const shippedAt = SWEEP_CUTS.indexOf(SHIPPED_CUT);
  if (shippedAt < 0)
    throw new Error(
      `the shipped cut ${SHIPPED_CUT} is not in the sweep, so there is no point to compare to`,
    );
  const shippedKept = applyCut(all, parseCut(SHIPPED_CUT));

  const unfolded = unfold(findings.filter((finding) => rows.includes(pullOf(finding))));
  const unionTable = measure(groupByPull(unfolded), rows, counts, SWEEP_CUTS);

  return {
    version: 'aacr-pool-operating-point-v1',
    comment: [
      'A precision/recall pair is a location, not a score: this file prices every cut of the verdicts one run already',
      'bought, over the rows this repository and the record both hold. No model was called, no finding invented.',
      '`shipped` is the cut that posts; `sweep` is every cut the policy can move; `unionCredit` is the same sweep with',
      'one comment per credited reference comment - **an upper bound, not a policy**: §252.3 labelled the assumption and',
      '§253 measured it to fail, so this field is published to be read against `sweep` and never as a target.',
      '`choice` re-chooses the cut inside ' +
        `${String(rows.length)}` +
        ' leave-one-pull-request-out folds and reports the held-out figure.',
    ],
    rowSet: { pullRequests: rows.length, goldens, findings: all.length },
    shipped: {
      cut: SHIPPED_CUT,
      ...column(table, shippedAt, goldens),
      ...claimIdentity(shippedKept, all),
    },
    sweep: sweepOf(table, SWEEP_CUTS, goldens),
    unionCredit: sweepOf(unionTable, SWEEP_CUTS, goldens),
    choice: leaveOneRowOut(table, SWEEP_CUTS, goldens),
  };
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * They used to live in a heredoc inside the workflow, and the heredoc referenced a variable the rename had removed - so
 * the job went red on a `ReferenceError` *after* every arithmetic check it ran had passed. **An assertion that no test can
 * execute is an assertion whose failure mode is a typo**, and the repair is to make it a function: the workflow calls
 * `--assert`, the suite calls it on the committed file and on a tampered copy, and the same code answers both.
 *
 * `headToHead` is optional because the operating point must be checkable on its own; when it is supplied, the shipped
 * row is held to the comparison's own figure, which is the check that keeps one number from being drawn twice.
 */
export function assertReading(reading, { headToHead = null } = {}) {
  const shipped = reading.shipped;
  if (reading.version !== 'aacr-pool-operating-point-v1')
    throw new Error(
      `the reading says ${String(reading.version)}, which is not this instrument's version`,
    );

  if (shipped.claimedBeforeCut !== shipped.awarded + shipped.foldAbsorbed + shipped.cutAway)
    throw new Error(
      `the claim identity does not close: ${String(shipped.claimedBeforeCut)} addressed is not ` +
        `${String(shipped.awarded)} awarded + ${String(shipped.foldAbsorbed)} absorbed + ` +
        `${String(shipped.cutAway)} cut away`,
    );
  if (shipped.awarded !== shipped.tp)
    throw new Error(
      'the awarded count and the true-positive count are two numbers for one set of goldens',
    );

  const absorption = shipped.absorption;
  if (absorption.atFoldedComment + absorption.atSingleConcernComment !== shipped.foldAbsorbed)
    throw new Error('the absorption split does not add up to the absorbed count');
  if (absorption.atFoldedComment / Math.max(shipped.foldAbsorbed, 1) < 0.9)
    throw new Error(
      'the absorption is not attributed to folded comments, so the fold is not the cause',
    );

  if (headToHead !== null) {
    if (shipped.emitted !== headToHead.sides[0].comments)
      throw new Error('the shipped emission and the comparison are two different rows');
    if (Math.abs(shipped.f1 - headToHead.sides[0].f1) > 0.00005)
      throw new Error('the shipped F1 and the comparison are two different figures for one cut');
  }

  for (const point of [...reading.sweep, ...reading.unionCredit]) {
    const f1 = (2 * point.tp) / Math.max(point.emitted + reading.rowSet.goldens, 1);
    if (Math.abs(point.f1 - f1) > 0.00005)
      throw new Error(`a point publishes an F1 its own counts deny: ${point.cut}`);
    if (point.tp > point.emitted)
      throw new Error(`a point credits more goldens than comments: ${point.cut}`);
  }

  return (
    `pool operating point green: shipped ${shipped.cut} F1 ${String(shipped.f1)}; best ${reading.sweep[0].cut} ` +
    `F1 ${String(reading.sweep[0].f1)}; union-credit bound ${reading.unionCredit[0].cut} F1 ` +
    `${String(reading.unionCredit[0].f1)}; the fold absorbs ${String(shipped.foldAbsorbed)} of ` +
    `${String(shipped.claimed)}; leave-one-row-out ${reading.choice.majorityCut} in ` +
    `${String(reading.choice.majorityFolds)}/${String(reading.choice.folds)} folds at F1 ` +
    `${String(reading.choice.honest.f1)}`
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = { pool: '', baseline: '', out: '', check: '', assert: '', headToHead: '' };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--pool') options.pool = value;
    else if (flag === '--baseline') options.baseline = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else if (flag === '--head-to-head') options.headToHead = value;
    else continue;
    at += 1;
  }
  return options;
}

/**
 * **The CLI runs only when this file is the program.**
 *
 * The suite imports `poolOperatingPoint` to hold the committed reading to the arithmetic that produced it, and a module
 * that parsed `process.argv` on import would exit with a usage error inside the test runner - so the entry point is the
 * comparison of the two URLs, the same guard the head-to-head generator uses.
 */
function main(argv) {
  const options = argumentsOf(argv);
  if (options.pool === '' || options.baseline === '') {
    process.stderr.write(
      'usage: node scripts/aacr-pool-operating-point.mjs --pool <pool.json> --baseline <record.json> ' +
        '[--out <file.json>] [--check <file.json>] [--assert <file.json>] [--head-to-head <file.json>]\n',
    );
    process.exit(2);
  }

  const reading = poolOperatingPoint({
    pool: JSON.parse(readFileSync(options.pool, 'utf8')),
    baseline: JSON.parse(readFileSync(options.baseline, 'utf8')),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;

  if (options.out !== '') {
    writeFileSync(options.out, rendered);
    process.stdout.write(`AACR-POOL-OPERATING-POINT ${options.out} written\n`);
  }

  if (options.check !== '') {
    const committed = readFileSync(options.check, 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed reading and the arithmetic over these two files ` +
          'differ, so one of the three moved without the others\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }

  if (options.assert !== '') {
    // **The committed reading, asserted rather than recomputed**: `--check` says the bytes are this run's, `--assert` says
    // the bytes are true of each other. A job that ran only the first would pass a file whose counts deny its headline.
    const committed = JSON.parse(readFileSync(options.assert, 'utf8'));
    const headToHead =
      options.headToHead === '' ? null : JSON.parse(readFileSync(options.headToHead, 'utf8'));
    try {
      process.stdout.write(`${assertReading(committed, { headToHead })}\n`);
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }

  const best = reading.sweep[0];
  const bestUnion = reading.unionCredit[0];
  process.stdout.write(
    `AACR-POOL-OPERATING-POINT ${String(reading.rowSet.pullRequests)} rows, ` +
      `${String(reading.rowSet.goldens)} goldens: shipped ${reading.shipped.cut} reads ` +
      `P ${reading.shipped.precision.toFixed(4)} R ${reading.shipped.recall.toFixed(4)} ` +
      `F1 ${reading.shipped.f1.toFixed(4)}; best cut ${best.cut} reads F1 ${best.f1.toFixed(4)}; ` +
      `union-credit bound ${bestUnion.cut} reads F1 ${bestUnion.f1.toFixed(4)}; ` +
      `the fold absorbs ${String(reading.shipped.foldAbsorbed)} of ` +
      `${String(reading.shipped.claimed)} addressed goldens, ` +
      `${String(reading.shipped.absorption.atFoldedComment)} of them at a comment carrying more than one concern; ` +
      `leave-one-row-out ${reading.choice.majorityCut} in ${String(reading.choice.majorityFolds)} of ` +
      `${String(reading.choice.folds)} folds reads F1 ${reading.choice.honest.f1.toFixed(4)}\n`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
