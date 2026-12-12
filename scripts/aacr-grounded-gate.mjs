// @code-analyzer — The precision device is real, replicated, and still not a default
//
// **One cell of the published comparison is lost, and it is precision.** On AACR our shipped cut scores `P 0.4853` and the
// competitor, under our own LLM and judge, scores `0.4883` - **three tenths of a point, six comments in 954.** Every other
// cell is ours by eighteen F1 points. A campaign that reports a lead and does not chase the one deficit is not reading its
// own table, so this file prices the cheapest device that could close it: **drop the comments whose range covers no line
// the pull request added.**
//
// **It is not a new signal.** `weighFinding` already computes `grounded` - a range intersection - and already gives it the
// largest weight in the actionability score, with the argument written beside it: *a comment whose range covers no added
// line is about code the pull request did not change; whatever else is true of it, the reader cannot act on it here.* The
// shipped policy does not use it. **So the question is not whether grounding is measurable but whether removing what fails
// it is a device, and that is arithmetic over verdicts already paid for.**
//
// **Three records, one rule, no parameters.** The pool of 161 rows and two independent fifty-row dispatches
// (`48485564269` at budget 12, `48566655545` at 20) - **the rule is applied, not fitted**: there is no threshold to choose,
// which is what separates this from a sweep of eighty cuts and is why the three records are three replications rather than
// three folds of one fit.
//
// **What the three say, and the part that argues against shipping it.** Precision rises on all three (+1.7, +1.8, +2.1
// points) and F1 moves by `+0.0036`, `-0.0005`, `+0.0039` - **a precision device with no F1 cost and no F1 claim**. And
// **32 of the 40 comments it removes on the pool are `architecture` findings, 27 of them high severity.** The corpus that
// rewards removing them is a corpus whose answer key is made of reviewer remarks on changed lines; **a device that wins
// there by deleting the lane that comments on design is optimising the key, not the reviewer.** The rule below decides
// from the numbers, and the numbers say no.
//
// **So it ships as a name and not as a default.** `LOCAL_EMISSION_STEPS` is a preset a caller can ask for - the same shape
// as §248's `focused`, and refused as a default for the same reason: the two published corpora disagree about the
// categories, and this one is measured on only one of them.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { applyCut, groundedIn } from './lib/operating-point.mjs';
import {
  pointOf,
  rate,
  readRecord,
  repoint,
  restrict,
  shippedSteps,
  signTest,
  wilson,
} from './lib/aacr-record.mjs';

/** The pool, and the record of how many goldens each of its rows holds. */
export const POOL_PATH = 'benchmarks/aacr-pool-196.json';
export const BASELINE_PATH = 'benchmarks/aacr/competitor-baseline.json';

/** **The two replications**, and the reason both are named: neither contributed to choosing the rule. */
export const REPLICATIONS = Object.freeze([
  'benchmarks/aacr-run-48485564269-fold.json',
  'benchmarks/aacr-run-48566655545-fold-b20.json',
]);

export const READING_VERSION = 'aacr-grounded-gate-v1';

/**
 * **The rule, written down before the verdict rather than derived from it.**
 *
 * Three conditions, each a number a reader can disagree with:
 *
 * - **`f1Floor`**: a precision device may cost F1, but not more than this. `-0.005` is half the resolution the promotion
 *   rule uses to separate a device from noise (`0.0281` is a *gain* no cut here reaches; a loss budget is the mirror of it
 *   and is set at `0.005` because the three records' F1 deltas are all inside `±0.004`).
 * - **`architectureShareCeiling`**: the device may not remove more than half of what it removes from one lane. **This is
 *   the condition that decides the verdict**, and it exists because a lane is a claim about what a reviewer is for: a
 *   device that removes architecture review to raise a remark-shaped key's precision is a device that has learned the key.
 * - **`minimumPrecisionGain`**: and it has to actually win the cell it was aimed at, on every record, or it is a
 *   rearrangement.
 */
export const GATE_RULE = Object.freeze({
  name: 'grounded-gate-v1',
  f1Floor: -0.005,
  architectureShareCeiling: 0.5,
  minimumPrecisionGain: 0,
});

/**
 * **A finding is grounded when the range it speaks about covers a line the change added**, and the predicate is the
 * library's rather than a copy: the product's `require-grounded` step and this instrument have to be one question, or the
 * preset would be priced on a reading nobody ships.
 */
export const grounded = groundedIn;

/** The two orders a policy can apply a grounding requirement in, and they are not the same policy. */
export function gatedFindings(findings, steps, { order = 'budget-then-gate' } = {}) {
  const kept = [];
  if (order === 'gate-then-budget') {
    const only = findings.filter(grounded);
    return { findings: kept.concat(cutOnly(only, steps)), order };
  }
  for (const finding of cutOnly(findings, steps)) if (grounded(finding)) kept.push(finding);
  return { findings: kept, order };
}

/**
 * **The shipped cut applied without the grounding requirement**, which is the incumbent every record is compared to.
 *
 * The step arithmetic is the library's rather than a second implementation here: `drop`, `drop-path-class` and `budget`
 * are priced in `docs/EVAL-CONTRACT.md` against that one function, and **a record whose incumbent was cut by a different
 * function would be compared to a figure no table publishes**.
 */
function cutOnly(findings, steps) {
  return applyCut(findings, steps);
}

/**
 * **One record under one rule**, with the population the rule removes described rather than counted.
 *
 * The by-lane tally is not decoration: **a device's verdict is about what it removes**, and a table that published only
 * the precision gain would let a reader promote a lane's deletion without ever seeing the lane.
 */
/** **The budget a record's own artifact publishes**, and twelve when it publishes none - the shipped constant. */
function budgetOf(record) {
  return Number.isInteger(record.budget) ? record.budget : 12;
}

export function gateOn(record, rule) {
  // **Each record is gated at the budget it was dispatched at**, which is the point its own artifact publishes. A run at
  // twenty gated at twelve would be a reviewer that never shipped, and its delta would be measured against a figure no
  // table holds.
  const budget = budgetOf(record);
  const kept = cutOnly(record.findings, shippedSteps(budget));
  const base = pointOf(record, shippedSteps(budget));
  const gated = pointOf(repoint(record, kept.filter(grounded)), []);
  const removed = kept.filter((finding) => !grounded(finding));
  return {
    base,
    gated,
    removed,
    delta: {
      precision: rate(gated.precision - base.precision),
      recall: rate(gated.recall - base.recall),
      f1: rate(gated.f1 - base.f1),
    },
    rule,
  };
}

/** The tally of a population by one key, in the order the keys were first seen. */
function tally(findings, keyOf) {
  const counts = new Map();
  for (const finding of findings) {
    const key = String(keyOf(finding) ?? '(none)');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count }));
}

/** **How many rows a device moved**, which is the unit the sign test uses. */
function movedRows(record) {
  let better = 0;
  let worse = 0;
  let unchanged = 0;
  const budget = budgetOf(record);
  for (const row of record.rows) {
    const one = restrict(record, [row]);
    const before = pointOf(one, shippedSteps(budget));
    const after = pointOf(
      repoint(one, gatedFindings(one.findings, shippedSteps(budget)).findings),
      [],
    );
    const delta = after.f1 - before.f1;
    if (delta > 1e-9) better += 1;
    else if (delta < -1e-9) worse += 1;
    else unchanged += 1;
  }
  return { better, worse, unchanged, p: rate(signTest(better, worse)) };
}

/**
 * **The device, measured on three records and judged by a rule that was written first.**
 *
 * `pool` is restricted to the rows the competitor record shares, because that restriction is what every published figure
 * is computed on and **a device priced on rows the comparison does not use is a figure with no table to sit in**.
 */
export function groundedGate({ pool, baseline, replications, rule = GATE_RULE }) {
  const poolRecord = readRecord(pool, { name: 'the pool' });
  const recorded = baseline?.pulls ?? {};
  const shared = poolRecord.rows.filter((row) => row in recorded);
  const records = [
    describe('pool', restrict(poolRecord, shared)),
    ...replications.map((json, at) =>
      describe(`replication-${String(at + 1)}`, readRecord(json, { name: 'a replication' })),
    ),
  ];

  let better = 0;
  let worse = 0;
  for (const record of records) {
    better += record.perRow.better;
    worse += record.perRow.worse;
  }

  const conditions = [
    {
      name: 'every record gains precision',
      passes: records.every((record) => record.delta.precision > rule.minimumPrecisionGain),
      value: records.map((record) => record.delta.precision),
    },
    {
      name: 'no record loses more F1 than the floor',
      passes: records.every((record) => record.delta.f1 >= rule.f1Floor),
      value: records.map((record) => record.delta.f1),
    },
    {
      name: 'the removed population is not one lane',
      passes: records.every(
        (record) => record.removed.architectureShare <= rule.architectureShareCeiling,
      ),
      value: records.map((record) => record.removed.architectureShare),
    },
  ];

  return {
    version: READING_VERSION,
    rule,
    records,
    pooled: { better, worse, p: rate(signTest(better, worse)) },
    decision: {
      shippable: conditions.every((condition) => condition.passes),
      conditions,
      because: conditions
        .filter((condition) => !condition.passes)
        .map((condition) => condition.name),
    },
  };

  function describe(name, record) {
    const measured = gateOn(record, rule);
    const kept = cutOnly(record.findings, shippedSteps(budgetOf(record)));
    const removed = kept.filter((finding) => !grounded(finding));
    // **Two different numbers, and conflating them is the defect this record exists to avoid.** A removed comment may
    // *claim* a reference comment and lose it anyway, because the corpus credits one golden to one comment and the
    // matching re-hands it to a survivor; so `claimants` (nine on the pool) is not the credit the run loses (four).
    const claimants = removed.filter((finding) => (finding?.matchedGoldens ?? []).length > 0);
    const byLane = tally(removed, (finding) => finding?.lane);
    const architecture = byLane.find((entry) => entry.name === 'architecture')?.count ?? 0;
    const interval = wilson(claimants.length, removed.length);
    return {
      name,
      runId: record.runId,
      budget: record.budget,
      rows: record.rows.length,
      goldens: record.totalGoldens,
      base: measured.base,
      gated: measured.gated,
      delta: measured.delta,
      perRow: movedRows(record),
      removed: {
        comments: removed.length,
        claimants: claimants.length,
        /** What the run's credit actually falls by: the matching re-hands a claimed golden to a surviving comment. */
        creditsLost: measured.base.truePositives - measured.gated.truePositives,
        creditRate: rate(interval.rate),
        wilson: { low: rate(interval.low), high: rate(interval.high) },
        breakEven: rate(measured.base.f1 / 2),
        byLane,
        bySeverity: tally(removed, (finding) => finding?.severity),
        architectureShare: rate(architecture / Math.max(1, removed.length)),
      },
    };
  }
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * The one that matters is the last: **the verdict has to be the rule's arithmetic**, not a sentence beside it. A file that
 * published `shippable: false` while every condition passed would be the §266 defect - a prose claim outliving the numbers
 * it was written about - and the check below is what makes that impossible to merge.
 */
export function assertGroundedGate(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this instrument's version`,
    );
  const { records, rule, pooled, decision } = reading;
  if (!Array.isArray(records) || records.length < 3)
    throw new Error('fewer than three records is not a replication, it is an anecdote');

  for (const record of records) {
    const { base, gated, delta, removed } = record;
    for (const [label, point] of [
      ['base', base],
      ['gated', gated],
    ]) {
      const expected = (2 * point.truePositives) / Math.max(point.emitted + record.goldens, 1);
      if (Math.abs(point.f1 - expected) > 0.000_05)
        throw new Error(`${record.name}/${label} publishes an F1 its own counts deny`);
      if (point.truePositives > point.emitted)
        throw new Error(`${record.name}/${label} credits more goldens than comments`);
    }
    if (gated.emitted !== base.emitted - removed.comments)
      throw new Error(
        `${record.name} removes ${String(removed.comments)} comments and emits ${String(base.emitted - gated.emitted)} fewer`,
      );
    if (Math.abs(delta.precision - (gated.precision - base.precision)) > 0.000_05)
      throw new Error(`${record.name} publishes a precision delta its own two points deny`);
    if (Math.abs(delta.f1 - (gated.f1 - base.f1)) > 0.000_05)
      throw new Error(`${record.name} publishes an F1 delta its own two points deny`);
    if (removed.claimants > removed.comments)
      throw new Error(`${record.name} claims more credited comments than it removed`);
    // **A removal cannot cost more credit than the comments had claimed.** If it did, the two numbers would be about two
    // different populations - the defect that made an earlier draft of this file say "four of forty" for a population of
    // nine claimants and four lost credits.
    if (removed.creditsLost > removed.claimants)
      throw new Error(
        `${record.name} loses ${String(removed.creditsLost)} credits to ${String(removed.claimants)} claimants`,
      );
    if (record.perRow.better + record.perRow.worse + record.perRow.unchanged !== record.rows)
      throw new Error(`${record.name} moves a number of rows that is not its row count`);
  }

  const better = records.reduce((sum, record) => sum + record.perRow.better, 0);
  const worse = records.reduce((sum, record) => sum + record.perRow.worse, 0);
  if (pooled.better !== better || pooled.worse !== worse)
    throw new Error('the pooled sign test is not the sum of the records');

  const passes = {
    'every record gains precision': records.every(
      (record) => record.delta.precision > rule.minimumPrecisionGain,
    ),
    'no record loses more F1 than the floor': records.every(
      (record) => record.delta.f1 >= rule.f1Floor,
    ),
    'the removed population is not one lane': records.every(
      (record) => record.removed.architectureShare <= rule.architectureShareCeiling,
    ),
  };
  for (const [name, value] of Object.entries(passes)) {
    const published = decision.conditions.find((condition) => condition.name === name);
    if (published === undefined)
      throw new Error(`the verdict does not state the condition "${name}"`);
    if (published.passes !== value)
      throw new Error(
        `the verdict says "${name}" is ${String(published.passes)} and the records say ${String(value)}`,
      );
  }
  if (decision.shippable !== Object.values(passes).every(Boolean))
    throw new Error('the verdict is not the conjunction of its own conditions');

  const failed = decision.conditions.filter((condition) => !condition.passes).length;
  if (decision.shippable && failed > 0)
    throw new Error('a shippable verdict with a failed condition');

  return (
    `grounded gate green: ${String(records.length)} records; precision ` +
    records
      .map(
        (record) => `${record.delta.precision >= 0 ? '+' : ''}${record.delta.precision.toFixed(4)}`,
      )
      .join(' / ') +
    `, F1 ${records.map((record) => `${record.delta.f1 >= 0 ? '+' : ''}${record.delta.f1.toFixed(4)}`).join(' / ')}; ` +
    `removed ${records.map((record) => `${String(record.removed.comments)} comments for ${String(record.removed.creditsLost)} credits`).join(' / ')}; ` +
    `architecture share ${records.map((record) => record.removed.architectureShare.toFixed(2)).join(' / ')}; ` +
    `pooled rows ${String(better)} better / ${String(worse)} worse (p ${pooled.p.toFixed(4)}); ` +
    `**${decision.shippable ? 'shippable' : 'refused as a default'}**` +
    `${decision.shippable ? '' : `: ${decision.because.join('; ')}`}`
  );
}

/** Read the reading back and compare it to a fresh one, byte for byte after the round trip. */
function main() {
  const args = process.argv.slice(2);
  const wants = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? null : args[at + 1];
  };

  const reading = groundedGate({
    pool: JSON.parse(readFileSync(POOL_PATH, 'utf8')),
    baseline: JSON.parse(readFileSync(BASELINE_PATH, 'utf8')),
    replications: REPLICATIONS.map((path) => JSON.parse(readFileSync(path, 'utf8'))),
  });

  const out = wants('--out');
  if (out !== null) writeFileSync(out, `${JSON.stringify(reading, null, 2)}\n`);
  const check = wants('--check');
  if (check !== null && readFileSync(check, 'utf8') !== `${JSON.stringify(reading, null, 2)}\n`)
    throw new Error(`the bytes of ${check} are not this run's`);
  const assert = wants('--assert');
  if (assert !== null) assertGroundedGate(JSON.parse(readFileSync(assert, 'utf8')));
  process.stdout.write(`${assertGroundedGate(reading)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
