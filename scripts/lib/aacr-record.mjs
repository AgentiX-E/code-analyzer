// @code-analyzer — One shape for a record of verdicts, so two instruments cannot read the same run two ways
//
// **A record is a corpus, a reviewer's findings, and one count per pull request.** That is the whole of what a cut needs
// in order to be priced, and the repository now carries three shapes that hold it: the pool of 196 rows
// (`goldensByPull` at the top level), a single run's artifact (`coverage.byPullRequest[].goldens`), and the operating
// point (`rowSet` plus a shipped block). **Three shapes and one question is how a table ends up quoting two denominators
// for one corpus**, so every instrument reads through this file and the shapes are normalised once.
//
// **What it refuses.** A record with a finding whose pull request has no golden count is not silently tolerated: the row
// would be scored against a denominator that does not include it, which inflates recall on exactly the rows a run
// disagreed with the corpus about. The loader throws and names the row, because the alternative is a figure that is
// wrong by a rate nobody can see.

import { applyCut, score } from './operating-point.mjs';

/** The rows and counts of a pool artifact: `goldensByPull` is `{ [pullRequestUrl]: goldens }`. */
function fromPool(json) {
  const counts = json?.goldensByPull;
  if (counts === null || typeof counts !== 'object') return null;
  const goldens = new Map();
  for (const [row, value] of Object.entries(counts)) {
    const count = Number(value);
    if (!Number.isInteger(count) || count < 0)
      throw new Error(`the pool records ${String(value)} goldens for ${row}, which is not a count`);
    goldens.set(row, count);
  }
  return { goldens, runId: String(json?.provenance?.runId ?? 'pool'), budget: null };
}

/** The rows and counts of a single run's artifact: `coverage.byPullRequest[]` is `[{ pr, goldens }]`. */
function fromRun(json) {
  const rows = json?.coverage?.byPullRequest;
  if (!Array.isArray(rows)) return null;
  const goldens = new Map();
  for (const row of rows) {
    const pr = String(row?.pr ?? '');
    const count = Number(row?.goldens);
    if (pr === '' || !Number.isInteger(count) || count < 0)
      throw new Error(`a coverage row is ${JSON.stringify(row)}, which is not a row and a count`);
    goldens.set(pr, count);
  }
  const budget = Number(json?.pullRequestArm?.budgetPerPullRequest);
  return {
    goldens,
    runId: String(json?.provenance?.runId ?? 'run'),
    budget: Number.isInteger(budget) ? budget : null,
  };
}

/**
 * **One record, from either artifact shape.**
 *
 * `findings` keeps the artifact's own order, because a budget's tie-break is that order (§54) and a loader that sorted
 * would silently price a different reviewer.
 */
export function readRecord(json, { name = 'record' } = {}) {
  if (json === null || typeof json !== 'object') throw new Error(`${name} is not an artifact`);
  const shaped = fromPool(json) ?? fromRun(json);
  if (shaped === null)
    throw new Error(
      `${name} carries neither goldensByPull nor coverage.byPullRequest, so it is not a record of verdicts`,
    );
  if (!Array.isArray(json.rankedFindings))
    throw new Error(`${name} carries no rankedFindings, so there is nothing to price a cut over`);
  const findings = json.rankedFindings.map((finding) => {
    const pr = String(finding?.pr ?? '');
    if (!shaped.goldens.has(pr))
      throw new Error(
        `${name} has a finding on ${pr}, which is not one of its rows - the denominator would exclude it`,
      );
    return finding;
  });
  const rows = [...shaped.goldens.keys()];
  return Object.freeze({
    name,
    version: String(json?.scoring?.protocol ?? json?.corpusVersion ?? 'unversioned'),
    runId: shaped.runId,
    budget: shaped.budget,
    judge: json?.judge ?? null,
    findings,
    goldens: shaped.goldens,
    rows: Object.freeze(rows),
    totalGoldens: rows.reduce((sum, row) => sum + shaped.goldens.get(row), 0),
  });
}

/** **The rows two records have in common**, which is the only set on which their figures are comparable. */
export function sharedRows(left, right) {
  const other = new Set(right.rows);
  return left.rows.filter((row) => other.has(row));
}

/**
 * **The part of a record that stands on `rows`.**
 *
 * A record restricted to a subset keeps its own findings for those rows and its own counts; **nothing is rescaled**, so a
 * restricted record is a corpus of fewer pull requests and not an estimate about the larger one.
 */
export function restrict(record, rows) {
  const kept = new Set(rows);
  const goldens = new Map();
  for (const row of rows) {
    if (!record.goldens.has(row))
      throw new Error(
        `${record.name} has no golden count for ${row}, so it cannot be restricted to it`,
      );
    goldens.set(row, record.goldens.get(row));
  }
  return Object.freeze({
    ...record,
    findings: record.findings.filter((finding) => kept.has(String(finding?.pr ?? ''))),
    goldens,
    rows: Object.freeze([...kept]),
    totalGoldens: rows.reduce((sum, row) => sum + goldens.get(row), 0),
  });
}

/**
 * **The shipped policy at a budget**, which is the cut every figure in this campaign is published at.
 *
 * `drop:test` then `drop-path:test` then `budget:k` - the order is §54's and is not a detail: dropping the test category
 * before the budget frees the slots it would have spent.
 */
export function shippedSteps(budget = 12) {
  return [
    { kind: 'drop', categories: ['test'] },
    { kind: 'drop-path-class', classes: ['test'] },
    { kind: 'budget', k: budget },
  ];
}

/**
 * **The budget a record's own artifact publishes**, and twelve when it publishes none - the shipped constant.
 *
 * A run gated at a budget it was not dispatched at is a reviewer that never shipped, so this is read from the artifact
 * rather than passed in: §270's replication at twenty was priced at twelve for one draft, and the device's delta was
 * measured against a point no table holds.
 */
export function budgetOf(record) {
  return Number.isInteger(record?.budget) ? record.budget : 12;
}

/**
 * **The same record with a different set of findings**, which is what a device that filters is.
 *
 * The row set and the denominators are the record's own: **a filter may not change the corpus**, and a caller that passed
 * a fresh count would be comparing two reviewers on two corpora and calling the difference a device.
 */
export function repoint(record, findings) {
  return { ...record, findings };
}

/** One point of a record, scored the way the artifact scored its own. */
export function pointOf(record, steps) {
  const kept = applyCut(record.findings, steps);
  return score(kept, (finding) => finding?.matchedGoldens ?? [], record.totalGoldens);
}

/** Four decimals, because every figure this campaign publishes is quoted at four. */
export const rate = (value) => Math.round(value * 10_000) / 10_000;

/**
 * **The exact two-sided sign test over rows that moved, by the binomial.**
 *
 * A device that improves nineteen rows and worsens three is not described by its pooled delta: **the pooled figure is one
 * draw from a distribution whose unit is the pull request**, and a corpus of 161 rows is 161 draws. The test asks how
 * often a fair coin produces a split at least as lopsided, which is the only question a reader of "19 against 3" is
 * actually asking.
 *
 * Exact rather than normal, because `n` here is small and the normal approximation's error at `n = 22` is larger than
 * the p-value it is used to argue about.
 */
export function signTest(better, worse) {
  const n = better + worse;
  if (n === 0) return 1;
  const choose = (n_, k) => {
    let value = 1;
    for (let at = 1; at <= k; at += 1) value = (value * (n_ - k + at)) / at;
    return value;
  };
  const tail = (k) => {
    let sum = 0;
    for (let at = 0; at <= k; at += 1) sum += choose(n, at);
    return sum / 2 ** n;
  };
  const smaller = Math.min(better, worse);
  return Math.min(1, 2 * tail(smaller));
}

/**
 * **Wilson's interval for a proportion, because the population it is asked about is small.**
 *
 * `4/40` is `0.1` and the ordinary interval is not usable at that size: it produces a lower bound at or below zero for a
 * rate that cannot be negative, and its upper bound is too narrow to describe forty draws. **Wilson's is the interval
 * that stays inside `[0, 1]` and widens the way forty draws deserve**, which matters when the number is compared against
 * a threshold - here, the marginal precision a comment needs to earn its place.
 */
export function wilson(successes, trials, z = 1.959_963_984_540_054) {
  if (trials === 0) return { low: 0, high: 1, rate: 0 };
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const centre = (p + z2 / (2 * trials)) / denominator;
  const spread = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  return {
    rate: p,
    low: Math.max(0, centre - spread),
    high: Math.min(1, centre + spread),
  };
}

/**
 * **How many rows a filter moved, in the unit the sign test uses** - the pull request, because that is the unit the corpus
 * repeats on and a comment is not a draw from it.
 *
 * **One definition for every instrument that asks this**, which is why it lives here rather than beside the two that call
 * it: §271's reading and the taxonomy reading beside it are about the same rows, and two copies of the loop would let
 * them publish two sign tests for one corpus. A tie is `unchanged` and not a fail, because a filter that changes nothing
 * about a row is a filter that has not said anything about it - counting ties as wins is how a device that moves six rows
 * reports p = 0.03.
 */
export function rowsMoved(record, steps, keeps) {
  let better = 0;
  let worse = 0;
  let unchanged = 0;
  for (const row of record.rows) {
    const one = restrict(record, [row]);
    const before = pointOf(one, steps);
    const after = pointOf(repoint(one, applyCut(one.findings, steps).filter(keeps)), []);
    const delta = after.f1 - before.f1;
    if (delta > 1e-9) better += 1;
    else if (delta < -1e-9) worse += 1;
    else unchanged += 1;
  }
  return { better, worse, unchanged, p: rate(signTest(better, worse)) };
}
