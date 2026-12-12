// @code-analyzer — The exemption named a list of categories, and the population it was about is a lane
//
// **§271 wrote the exemption in one taxonomy and measured it in another.** `require-grounded except architecture` reads the
// field a *report* calls `category` - what a finding is - and the comments it was written for are the ones the design lane
// *filed*. On run `48485564269` fifteen of the twenty-two comments the scoped step still removed are `architecture`-lane
// findings filed as `bug`: **the name and the population disagreed, and a list of names cannot settle which list it is.**
//
// **So the step gained a second list and this file prices it.** `exceptLanes` is read against the field the pipeline files
// findings under, and the question is not whether it is admissible - it is what the two lists are worth against each other
// on the same three records, expressed as two populations rather than as two deltas a reader has to compare.
//
// **The arithmetic that makes the claim checkable is a partition.** Write `U` for the comments the shipped cut keeps and
// the grounding requirement would remove. Write `A` for the members of `U` whose *category* is `architecture` and `B` for
// the members whose *lane* is. Then:
//
// - `A \ B` are the comments the category name exempts and the lane name would remove - the mirror defect.
// - `B \ A` are **the comments the category name could not see**, and their count is the size of the disagreement.
// - `A ∩ B` are the comments both names agree about, which is the population §271's price was really measured on.
//
// **And the value of `B \ A` is not a matter of opinion**: the category-scoped arm removes them and the lane-scoped arm
// keeps them, so the difference between the two arms' precision is exactly what deleting them bought. Divided by their
// count it is a per-comment value, comparable to the marginal precision a comment needs to earn its place.
//
// **The rule is written before the numbers and it can fail.** The lane-scoped arm is held to §271's four conditions, its
// own retention floor included, so a device that keeps so much it buys nothing is refused by the same sentence that
// refused the unscoped one.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { applyCut, exemptFrom, groundedIn, laneOf } from './lib/operating-point.mjs';
import {
  budgetOf,
  pointOf,
  rate,
  readRecord,
  repoint,
  restrict,
  rowsMoved,
  shippedSteps,
  signTest,
} from './lib/aacr-record.mjs';

/** **The same three records §270 and §271 priced**, because a taxonomy claim about a corpus is a claim about that corpus. */
export const POOL_PATH = 'benchmarks/aacr-pool-196.json';
export const BASELINE_PATH = 'benchmarks/aacr/competitor-baseline.json';
export const REPLICATIONS = Object.freeze([
  'benchmarks/aacr-run-48485564269-fold.json',
  'benchmarks/aacr-run-48566655545-fold-b20.json',
]);

/** §271's published reading, which the category arm here has to reproduce rather than re-derive. */
export const CATEGORY_READING_PATH = 'benchmarks/aacr-grounded-lane.json';

export const READING_VERSION = 'aacr-grounded-taxonomy-v1';

/**
 * **The rule, declared before the measurement.**
 *
 * Both lists name `architecture`, because that is the only name the campaign ever wrote down and the question is which
 * field it should have been read against. **The retention floor is carried over unchanged**: a lane-scoped device that
 * keeps most of the gain has not repaired the device, and one that keeps so much it buys nothing has not either - the
 * floor and the precision requirement bracket it from both sides.
 */
export const TAXONOMY_RULE = Object.freeze({
  name: 'grounded-gate-taxonomy-v1',
  categoryExcept: Object.freeze(['architecture']),
  laneExcept: Object.freeze(['architecture']),
  f1Floor: -0.005,
  minimumPrecisionGain: 0,
  retentionFloor: 0.5,
  signTestCeiling: 0.05,
});

/** The tally of a population by one key, in the order the keys were first seen. */
function tally(findings, keyOf) {
  const counts = new Map();
  for (const finding of findings) {
    const key = String(keyOf(finding) ?? '(none)');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count }));
}

/** One arm of the reading: a point, what it removed, and what the rows said about it. */
function arm(record, steps, keeps, base) {
  const point = pointOf(repoint(record, applyCut(record.findings, steps).filter(keeps)), []);
  return {
    point,
    delta: {
      precision: rate(point.precision - base.precision),
      recall: rate(point.recall - base.recall),
      f1: rate(point.f1 - base.f1),
    },
    perRow: rowsMoved(record, steps, keeps),
  };
}

/** What one arm removed, and what those removals were worth in credits rather than in comments. */
function removals(record, steps, keeps, base, point) {
  const removed = applyCut(record.findings, steps).filter((finding) => !keeps(finding));
  return {
    comments: removed.length,
    claimants: removed.filter((finding) => (finding?.matchedGoldens ?? []).length > 0).length,
    creditsLost: base.truePositives - point.truePositives,
    byCategory: tally(removed, (finding) => finding?.category),
    byLane: tally(removed, laneOf),
  };
}

/** One record, priced four ways: as shipped, unscoped, by the report's taxonomy, and by the pipeline's. */
function measure(name, record, rule) {
  const budget = budgetOf(record);
  const steps = shippedSteps(budget);
  const base = pointOf(record, steps);
  const kept = applyCut(record.findings, steps);

  const grounded = (finding) => groundedIn(finding);
  const byCategory = (finding) => grounded(finding) || exemptFrom(rule.categoryExcept, finding);
  const byLane = (finding) => grounded(finding) || exemptFrom(rule.laneExcept, finding, 'lane');

  const ungrounded = kept.filter((finding) => !grounded(finding));
  const exemptA = ungrounded.filter((finding) => exemptFrom(rule.categoryExcept, finding));
  const exemptB = ungrounded.filter((finding) => exemptFrom(rule.laneExcept, finding, 'lane'));
  const inBoth = exemptA.filter((finding) => exemptFrom(rule.laneExcept, finding, 'lane'));
  const categoryOnly = exemptA.filter((finding) => !exemptFrom(rule.laneExcept, finding, 'lane'));
  const laneOnly = exemptB.filter((finding) => !exemptFrom(rule.categoryExcept, finding));

  const unscoped = arm(record, steps, grounded, base);
  const asCategory = arm(record, steps, byCategory, base);
  const asLane = arm(record, steps, byLane, base);

  const retention = (delta) =>
    unscoped.delta.precision > 0 ? rate(delta.precision / unscoped.delta.precision) : null;

  return {
    name,
    runId: record.runId,
    budget,
    rows: record.rows.length,
    goldens: record.totalGoldens,
    /** The comments the shipped cut keeps, before either grounding arm is applied. */
    kept: kept.length,
    base,
    /** **The population both lists are about**: ungrounded comments the shipped cut would have shown a reader. */
    ungrounded: {
      comments: ungrounded.length,
      byCategory: tally(ungrounded, (finding) => finding?.category),
      byLane: tally(ungrounded, laneOf),
    },
    arms: {
      unscoped: {
        ...unscoped,
        removed: removals(record, steps, grounded, base, unscoped.point),
      },
      category: {
        ...asCategory,
        retention: retention(asCategory.delta),
        removed: removals(record, steps, byCategory, base, asCategory.point),
        exempt: { comments: exemptA.length, byLane: tally(exemptA, laneOf) },
      },
      lane: {
        ...asLane,
        retention: retention(asLane.delta),
        removed: removals(record, steps, byLane, base, asLane.point),
        exempt: { comments: exemptB.length, byCategory: tally(exemptB, (f) => f?.category) },
      },
    },
    /**
     * **The disagreement, as four populations and one difference.**
     *
     * `laneOnly` is the answer to §271's own question - *what did the category name fail to exempt* - and it is a set, not
     * an adjective. `categoryOnly` is the mirror, which matters because a reader who sees only one direction would take the
     * lane list for a superset of the category list.
     */
    split: {
      both: {
        comments: inBoth.length,
        byCategory: tally(inBoth, (finding) => finding?.category),
        byLane: tally(inBoth, laneOf),
      },
      categoryOnly: {
        comments: categoryOnly.length,
        claimants: categoryOnly.filter((finding) => (finding?.matchedGoldens ?? []).length > 0)
          .length,
        byCategory: tally(categoryOnly, (finding) => finding?.category),
        byLane: tally(categoryOnly, laneOf),
      },
      laneOnly: {
        comments: laneOnly.length,
        /** **How many of them earned a golden**, which is the difference between a population and a cost. */
        claimants: laneOnly.filter((finding) => (finding?.matchedGoldens ?? []).length > 0).length,
        byCategory: tally(laneOnly, (finding) => finding?.category),
        byLane: tally(laneOnly, laneOf),
        bySeverity: tally(laneOnly, (finding) => finding?.severity),
      },
      /**
       * **The fourth cell**: comments neither list names, so both arms remove them. The four cells are a partition of the
       * ungrounded population, which is what makes the difference between the arms exactly `laneOnly - categoryOnly`.
       */
      neither: {
        comments: ungrounded.length - inBoth.length - categoryOnly.length - laneOnly.length,
        byCategory: tally(
          ungrounded.filter(
            (finding) =>
              !exemptFrom(rule.categoryExcept, finding) &&
              !exemptFrom(rule.laneExcept, finding, 'lane'),
          ),
          (finding) => finding?.category,
        ),
      },
      /**
       * **What the category arm bought by deleting the comments its name could not see.** The two arms differ in these
       * comments and in nothing else, so the precision between them is their price - and the per-comment value says
       * whether the exemption's taxonomy was worth a rounding error or a tenth of a point.
       */
      laneOnlyPrecision: rate(asCategory.delta.precision - asLane.delta.precision),
      laneOnlyPerComment:
        laneOnly.length === 0
          ? null
          : rate((asCategory.delta.precision - asLane.delta.precision) / laneOnly.length),
      categoryOnlyPrecision: rate(asLane.delta.precision - asCategory.delta.precision),
    },
  };
}

/**
 * **The two taxonomies, priced on the same rows, against each other and against the device §270 refused.**
 *
 * The category arm is recomputed here **and** compared to §271's committed reading: recomputing keeps this file a function
 * of the artifacts, and comparing keeps two published figures about one arm from becoming two deltas for one device.
 */
export function groundedTaxonomy({
  pool,
  baseline,
  replications,
  categoryReading,
  rule = TAXONOMY_RULE,
}) {
  const poolRecord = readRecord(pool, { name: 'the pool' });
  const recorded = baseline?.pulls ?? {};
  const shared = poolRecord.rows.filter((row) => row in recorded);
  const records = [
    measure('pool', restrict(poolRecord, shared), rule),
    ...replications.map((json, at) =>
      measure(`replication-${String(at + 1)}`, readRecord(json, { name: 'a replication' }), rule),
    ),
  ];

  const pooled = { category: 0, lane: 0, worseCategory: 0, worseLane: 0 };
  for (const record of records) {
    pooled.category += record.arms.category.perRow.better;
    pooled.lane += record.arms.lane.perRow.better;
    pooled.worseCategory += record.arms.category.perRow.worse;
    pooled.worseLane += record.arms.lane.perRow.worse;
  }
  const signs = {
    category: rate(signTest(pooled.category, pooled.worseCategory)),
    lane: rate(signTest(pooled.lane, pooled.worseLane)),
  };

  const conditionsFor = (key) => [
    {
      name: 'every record gains precision',
      passes: records.every(
        (record) => record.arms[key].delta.precision > rule.minimumPrecisionGain,
      ),
      value: records.map((record) => record.arms[key].delta.precision),
    },
    {
      name: 'no record loses more F1 than the floor',
      passes: records.every((record) => record.arms[key].delta.f1 >= rule.f1Floor),
      value: records.map((record) => record.arms[key].delta.f1),
    },
    {
      name: 'the exemption keeps at least half the device',
      passes: records.every(
        (record) =>
          record.arms[key].retention !== null && record.arms[key].retention >= rule.retentionFloor,
      ),
      value: records.map((record) => record.arms[key].retention),
    },
    {
      name: 'the rows it moves are not the coin it is compared to',
      passes: signs[key] <= rule.signTestCeiling,
      value: [signs[key]],
    },
  ];

  const decision = (key) => {
    const conditions = conditionsFor(key);
    return {
      shippable: conditions.every((condition) => condition.passes),
      conditions,
      because: conditions.filter((condition) => !condition.passes).map((c) => c.name),
    };
  };

  /** **Which list names the more productive population**, which is the only comparison that is not two mixes averaged. */
  const comparison = {
    morePrecise: records.every((record) => record.split.laneOnlyPrecision >= 0)
      ? 'category'
      : 'mixed',
    precisionBetween: records.map((record) => record.split.laneOnlyPrecision),
    commentsBetween: records.map((record) => record.split.laneOnly.comments),
    perComment: records.map((record) => record.split.laneOnlyPerComment),
    /** The mirror population, which the lane list cannot exempt: the category name is the only one that reaches it. */
    mirror: records.map((record) => record.split.categoryOnly.comments),
  };

  return {
    version: READING_VERSION,
    rule,
    records,
    pooled: {
      category: { better: pooled.category, worse: pooled.worseCategory, p: signs.category },
      lane: { better: pooled.lane, worse: pooled.worseLane, p: signs.lane },
    },
    comparison,
    decision: {
      category: decision('category'),
      lane: decision('lane'),
    },
    /** **The control**: §271's own reading, carried here so the two files cannot quote two prices for one arm. */
    published: publishedArm(categoryReading),
  };
}

/** §271's own reading, by record name, so the category arm can be checked against it without opening a second file. */
function publishedArm(reading) {
  if (!Array.isArray(reading?.records)) return null;
  return {
    version: String(reading.version ?? ''),
    records: reading.records.map((record) => ({
      name: String(record.name),
      rows: record.rows,
      goldens: record.goldens,
      precision: record.scoped.delta.precision,
      f1: record.scoped.delta.f1,
      comments: record.removed.comments,
      exempt: record.exemptKept.comments,
    })),
  };
}

/**
 * **The identities, where a test can reach them.**
 *
 * The partition is the whole claim, so it is the first thing asserted: **four populations that do not add up to the
 * ungrounded set are four sentences about three sets.** Then the arms, then the control.
 */
export function assertGroundedTaxonomy(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this file's version`,
    );
  const { records, rule, pooled, decision, comparison } = reading;
  if (!Array.isArray(records) || records.length < 3)
    throw new Error('fewer than three records is not a replication, it is an anecdote');

  for (const record of records) {
    const { split, arms, ungrounded } = record;
    // **The partition first.** `both + categoryOnly` is the category list's exemption and `both + laneOnly` is the lane's.
    if (split.both.comments + split.categoryOnly.comments !== arms.category.exempt.comments)
      throw new Error(
        `${record.name} splits the category exemption into ${String(split.both.comments)} and ${String(split.categoryOnly.comments)}, which is not ${String(arms.category.exempt.comments)}`,
      );
    if (split.both.comments + split.laneOnly.comments !== arms.lane.exempt.comments)
      throw new Error(
        `${record.name} splits the lane exemption into ${String(split.both.comments)} and ${String(split.laneOnly.comments)}, which is not ${String(arms.lane.exempt.comments)}`,
      );
    if (
      split.both.comments +
        split.categoryOnly.comments +
        split.laneOnly.comments +
        split.neither.comments !==
      ungrounded.comments
    )
      throw new Error(
        `${record.name} partitions ${String(ungrounded.comments)} ungrounded comments into four cells that do not rebuild them`,
      );
    // **And the cells are disjoint from the arms' removals in the one direction that matters**: a comment the category
    // list names is never removed by the category arm.
    if (split.neither.comments + split.laneOnly.comments !== arms.category.removed.comments)
      throw new Error(
        `${record.name} removes ${String(arms.category.removed.comments)} comments where its cells say ${String(split.neither.comments + split.laneOnly.comments)}`,
      );
    // **The difference between the arms is exactly the disagreement**, in comments and in the other direction.
    if (
      arms.lane.point.emitted - arms.category.point.emitted !==
      split.laneOnly.comments - split.categoryOnly.comments
    )
      throw new Error(
        `${record.name} keeps ${String(arms.lane.point.emitted - arms.category.point.emitted)} more comments on the lane arm than the ${String(split.laneOnly.comments - split.categoryOnly.comments)} its exemption explains`,
      );
    if (arms.lane.removed.comments !== ungrounded.comments - arms.lane.exempt.comments)
      throw new Error(`${record.name} removes a number of comments its own exemption denies`);
    if (arms.category.removed.comments !== ungrounded.comments - arms.category.exempt.comments)
      throw new Error(`${record.name} removes a number of comments its own exemption denies`);
    if (arms.unscoped.point.emitted !== record.kept - ungrounded.comments)
      throw new Error(
        `${record.name} keeps ${String(arms.unscoped.point.emitted)} where its own counts say ${String(record.kept - ungrounded.comments)}`,
      );
    for (const key of ['unscoped', 'category', 'lane']) {
      const point = arms[key].point;
      const expected = (2 * point.truePositives) / Math.max(point.emitted + record.goldens, 1);
      if (Math.abs(point.f1 - expected) > 0.000_05)
        throw new Error(`${record.name} publishes an F1 its own counts deny on the ${key} arm`);
      const row = arms[key].perRow;
      if (row.better + row.worse + row.unchanged !== record.rows)
        throw new Error(`${record.name} moves a number of rows that is not its row count`);
    }
    // **The split is a partition of one set, so the two sides cannot both be empty while the set is not.**
    if (
      ungrounded.comments > 0 &&
      split.both.comments + split.categoryOnly.comments + split.laneOnly.comments === 0
    )
      throw new Error(
        `${record.name} has ${String(ungrounded.comments)} ungrounded comments and no population`,
      );
    if (
      split.laneOnly.comments > 0 &&
      split.laneOnly.bySeverity.reduce((s, e) => s + e.count, 0) !== split.laneOnly.comments
    )
      throw new Error(
        `${record.name} tallies the comments the category name missed and does not add up`,
      );
    for (const side of ['laneOnly', 'categoryOnly'])
      if (split[side].claimants > split[side].comments)
        throw new Error(`${record.name} credits more ${side} comments than it counts`);
    for (const key of ['category', 'lane']) {
      const retention = arms[key].retention;
      if (retention !== null) {
        const expected = arms[key].delta.precision / arms.unscoped.delta.precision;
        if (Math.abs(retention - expected) > 0.000_05)
          throw new Error(`${record.name} publishes a ${key} retention its own deltas deny`);
      }
    }
    // **The price of the disagreement is derived, not written**: two arms' precision and one count.
    if (split.laneOnly.comments > 0) {
      const expected = arms.category.delta.precision - arms.lane.delta.precision;
      if (Math.abs(split.laneOnlyPrecision - expected) > 0.000_05)
        throw new Error(`${record.name} prices the disagreement at a precision its two arms deny`);
      if (
        split.laneOnlyPerComment !== null &&
        Math.abs(split.laneOnlyPerComment - expected / split.laneOnly.comments) > 0.000_05
      )
        throw new Error(`${record.name} prices a comment at a value its own division denies`);
    }
  }

  for (const key of ['category', 'lane']) {
    const better = records.reduce((sum, record) => sum + record.arms[key].perRow.better, 0);
    const worse = records.reduce((sum, record) => sum + record.arms[key].perRow.worse, 0);
    if (pooled[key].better !== better || pooled[key].worse !== worse)
      throw new Error(`the pooled ${key} sign test is not the sum of the records`);
    const stated = decision[key].conditions;
    if (decision[key].shippable !== stated.every((condition) => condition.passes))
      throw new Error(`the ${key} verdict is not the conjunction of its own conditions`);
    for (const condition of stated) {
      const named = condition.name;
      const value =
        named === 'the rows it moves are not the coin it is compared to'
          ? pooled[key].p <= rule.signTestCeiling
          : condition.passes;
      if (condition.passes !== value)
        throw new Error(`the ${key} verdict states "${named}" against its own records`);
    }
  }

  // **The control.** A category arm that does not reproduce §271 to four places is an arm about a different corpus.
  for (const published of reading.published?.records ?? []) {
    const mine = records.find((record) => record.name === published.name);
    if (mine === undefined)
      throw new Error(`§271 names ${published.name}, which is not a record here`);
    if (mine.rows !== published.rows || mine.goldens !== published.goldens)
      throw new Error(`${published.name} is a different corpus here than in §271`);
    const fields = [
      ['precision', mine.arms.category.delta.precision, published.precision],
      ['f1', mine.arms.category.delta.f1, published.f1],
      ['comments', mine.arms.category.removed.comments, published.comments],
      ['exempt', mine.arms.category.exempt.comments, published.exempt],
    ];
    for (const [field, mineValue, theirs] of fields)
      if (Math.abs(Number(mineValue) - Number(theirs)) > 0.000_05)
        throw new Error(
          `${published.name} reads ${field} ${String(mineValue)} here and ${String(theirs)} in §271`,
        );
  }

  // **The comparison is derived from the records**, so a heading cannot survive a record that moved the other way.
  const derived = records.every((record) => record.split.laneOnlyPrecision >= 0)
    ? 'category'
    : 'mixed';
  if (comparison.morePrecise !== derived)
    throw new Error(`the comparison says ${comparison.morePrecise} and the records say ${derived}`);

  const readable = (value) => (value === null ? 'n/a' : value.toFixed(3));
  return (
    `grounded taxonomy green: ${String(records.length)} records; the category name ` +
    records.map((record) => `missed ${String(record.split.laneOnly.comments)}`).join(' / ') +
    ` comments worth ` +
    records.map((record) => readable(record.split.laneOnlyPerComment)).join(' / ') +
    ` precision points each; category arm ` +
    records
      .map(
        (record) =>
          `${record.arms.category.delta.precision >= 0 ? '+' : ''}${record.arms.category.delta.precision.toFixed(4)}`,
      )
      .join(' / ') +
    `, lane arm ` +
    records
      .map(
        (record) =>
          `${record.arms.lane.delta.precision >= 0 ? '+' : ''}${record.arms.lane.delta.precision.toFixed(4)}`,
      )
      .join(' / ') +
    `; retention ${records.map((record) => readable(record.arms.lane.retention)).join(' / ')}; ` +
    `**category ${decision.category.shippable ? 'shippable' : 'refused'}, lane ${decision.lane.shippable ? 'shippable' : 'refused'}**` +
    `; mirror ${records.map((record) => String(record.split.categoryOnly.comments)).join(' / ')}`
  );
}

function main() {
  const args = process.argv.slice(2);
  const wants = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? null : args[at + 1];
  };

  const reading = groundedTaxonomy({
    pool: JSON.parse(readFileSync(POOL_PATH, 'utf8')),
    baseline: JSON.parse(readFileSync(BASELINE_PATH, 'utf8')),
    replications: REPLICATIONS.map((path) => JSON.parse(readFileSync(path, 'utf8'))),
    categoryReading: JSON.parse(readFileSync(CATEGORY_READING_PATH, 'utf8')),
  });

  const out = wants('--out');
  if (out !== null) writeFileSync(out, `${JSON.stringify(reading, null, 2)}\n`);
  const check = wants('--check');
  if (check !== null && readFileSync(check, 'utf8') !== `${JSON.stringify(reading, null, 2)}\n`)
    throw new Error(`the bytes of ${check} are not this run's`);
  const assert = wants('--assert');
  if (assert !== null) assertGroundedTaxonomy(JSON.parse(readFileSync(assert, 'utf8')));
  process.stdout.write(`${assertGroundedTaxonomy(reading)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
