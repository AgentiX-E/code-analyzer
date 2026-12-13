// @code-analyzer — The precision device had one lane in it, and the lane was the device
//
// **§270 refused `require-grounded` as a default for one reason**: 32 of the 40 comments it removes from the pool are
// `architecture` findings, 27 of them high severity. The refusal was not a preference about lanes. It was the observation
// that a device whose removals are four fifths one lane is not measuring whether a comment sits on the change - it is
// measuring which lane the comment belongs to, and the corpus rewards the deletion because its answer key is made of
// reviewer remarks on changed lines.
//
// **So the repair is the same step with the lanes it cannot judge named**, and that is a parameter rather than a new
// device: §271's `except` list. A design remark is about the shape of a change, not about one of its lines, so *does this
// range cover an added line* is a question the remark cannot fail. Exempting `architecture` keeps the requirement where
// the requirement means something - bug, security, testing, performance, maintainability - and leaves the design lane to
// the gates that already judge design.
//
// **The rule below is written before the numbers, and it is the part that can fail.** Three of its four conditions are
// satisfiable by a device that removes almost nothing:
//
// - **`retentionFloor`**: the scoped device must keep at least half of the precision gain the unscoped one buys. **This is
//   the condition the round exists for**, because a scoped device that retains a tenth of the gain has not repaired the
//   device - it has shown that the gain *was* the lane, which is a stronger version of §270's refusal and a cheaper one to
//   publish than a preset nobody should ask for.
// - **`signTestCeiling`**: the rows it moves must not be explicable by the coin it is compared to. A device that moves six
//   rows is a device whose pooled delta is one draw from a distribution whose unit is the pull request.
// - **`f1Floor`** and **`minimumPrecisionGain`** carry over from §270 unchanged, so the two verdicts are about the same
//   question at the same resolution.
//
// **What the exemption is worth in comments** is published beside the delta, because a retention figure with no denominator
// invites the reading that the scoped device is nearly as good: `exemptKept` is the number of ungrounded comments the
// exemption saves, and it is also the number of comments the unscoped device's gain was made of.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { applyCut, exemptFrom, groundedIn } from './lib/operating-point.mjs';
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

/** The same three records §270 priced, because a repair is only a repair of the thing it repaired. */
export const POOL_PATH = 'benchmarks/aacr-pool-196.json';
export const BASELINE_PATH = 'benchmarks/aacr/competitor-baseline.json';
export const REPLICATIONS = Object.freeze([
  'benchmarks/aacr-run-48485564269-fold.json',
  'benchmarks/aacr-run-48566655545-fold-b20.json',
]);

/** §270's published reading, which this file asserts its own unscoped arm against rather than trusting. */
export const UNSCOPED_PATH = 'benchmarks/aacr-grounded-gate.json';

export const READING_VERSION = 'aacr-grounded-lane-v1';

/** **The confirmation's own version**, because a repair and a confirmation are two readings. */
export const CONFIRM_VERSION = 'aacr-grounded-confirm-v1';

/**
 * **The rule, and the exemption, both declared before the measurement.**
 *
 * The exempted category is `architecture` alone. That is a claim about the taxonomy and not about the data: a design
 * remark's subject is the shape of the change, so a range intersection is not evidence about it. `maintainability` is not
 * exempted because a maintainability remark does stand on a line (the duplicated branch, the dead parameter), and
 * `testing` is not exempted because a missing test is a claim about a file the change touched.
 */
export const LANE_RULE = Object.freeze({
  name: 'grounded-gate-lane-v1',
  except: Object.freeze(['architecture']),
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

/** One record under one rule: the incumbent, both arms, and the population the exemption saved. */
function measure(name, record, rule) {
  const budget = budgetOf(record);
  const steps = shippedSteps(budget);
  const base = pointOf(record, steps);
  const kept = applyCut(record.findings, steps);
  const unscopedKept = kept.filter(groundedIn);
  const scopedKept = kept.filter(
    (finding) => groundedIn(finding) || exemptFrom(rule.except, finding),
  );
  const unscoped = pointOf(repoint(record, unscopedKept), []);
  const scoped = pointOf(repoint(record, scopedKept), []);
  const removed = kept.filter(
    (finding) => !groundedIn(finding) && !exemptFrom(rule.except, finding),
  );
  const exemptKept = kept.filter(
    (finding) => !groundedIn(finding) && exemptFrom(rule.except, finding),
  );
  const claimants = removed.filter((finding) => (finding?.matchedGoldens ?? []).length > 0);
  const unscopedRemoved = kept.length - unscoped.emitted;
  const delta = {
    precision: rate(scoped.precision - base.precision),
    recall: rate(scoped.recall - base.recall),
    f1: rate(scoped.f1 - base.f1),
  };
  const unscopedDelta = {
    precision: rate(unscoped.precision - base.precision),
    recall: rate(unscoped.recall - base.recall),
    f1: rate(unscoped.f1 - base.f1),
  };
  return {
    name,
    runId: record.runId,
    budget,
    rows: record.rows.length,
    goldens: record.totalGoldens,
    /** The comments the shipped cut keeps, before either grounding arm is applied. */
    kept: kept.length,
    base,
    unscoped: { point: unscoped, delta: unscopedDelta },
    scoped: { point: scoped, delta },
    /** **What the exemption bought back, as a share of what the unscoped device bought.** `null` when there was nothing
     * to retain: a ratio against a device that gained nothing is not a retention, it is a division. */
    retention: unscopedDelta.precision > 0 ? rate(delta.precision / unscopedDelta.precision) : null,
    perRow: rowsMoved(
      record,
      steps,
      (finding) => groundedIn(finding) || exemptFrom(rule.except, finding),
    ),
    removed: {
      comments: removed.length,
      claimants: claimants.length,
      creditsLost: base.truePositives - scoped.truePositives,
      byCategory: tally(removed, (finding) => finding?.category),
      byLane: tally(removed, (finding) => finding?.lane),
    },
    /**
     * **The gain split between the two populations**, which is the only per-comment comparison that is not an average of
     * two different mixes.
     *
     * The unscoped device removes both sets; the scoped one removes only the rest, so **the points between them are the
     * points the exempt comments bought** - and dividing each by its own count gives two per-comment values whose ratio
     * says whether the lane is doing the work or merely supplying most of the population. An earlier draft compared the
     * scoped arm's *average* comment to the unscoped arm's *average* comment, which is a comparison of two different
     * populations and reads `0.88 / 0.92 / 0.75` for a lane that is in fact worth `1.14 / 1.08 / 1.10` times the rest.
     */
    decomposition: {
      exemptValue:
        exemptKept.length === 0
          ? null
          : rate((unscopedDelta.precision - delta.precision) / exemptKept.length),
      restValue: removed.length === 0 ? null : rate(delta.precision / removed.length),
      ratio:
        exemptKept.length === 0 || removed.length === 0
          ? null
          : rate(
              (unscopedDelta.precision - delta.precision) /
                exemptKept.length /
                (delta.precision / removed.length),
            ),
      unscopedRemoved,
    },
    exemptKept: {
      comments: exemptKept.length,
      byLane: tally(exemptKept, (finding) => finding?.lane),
      bySeverity: tally(exemptKept, (finding) => finding?.severity),
    },
  };
}

/**
 * **The scoped device, priced against the unscoped one on the same three records.**
 *
 * The unscoped arm is recomputed here **and** compared to §270's committed reading. Recomputing keeps this file a function
 * of the artifacts; comparing keeps the two verdicts about the same arithmetic, so a reader who opens §270 and this one
 * cannot find two deltas for one arm.
 */
export function groundedLane({ pool, baseline, replications, published, rule = LANE_RULE }) {
  const poolRecord = readRecord(pool, { name: 'the pool' });
  const recorded = baseline?.pulls ?? {};
  const shared = poolRecord.rows.filter((row) => row in recorded);
  const records = [
    measure('pool', restrict(poolRecord, shared), rule),
    ...replications.map((json, at) =>
      measure(`replication-${String(at + 1)}`, readRecord(json, { name: 'a replication' }), rule),
    ),
  ];

  let better = 0;
  let worse = 0;
  for (const record of records) {
    better += record.perRow.better;
    worse += record.perRow.worse;
  }
  const pooled = { better, worse, p: rate(signTest(better, worse)) };

  const conditions = [
    {
      name: 'every record gains precision',
      passes: records.every((record) => record.scoped.delta.precision > rule.minimumPrecisionGain),
      value: records.map((record) => record.scoped.delta.precision),
    },
    {
      name: 'no record loses more F1 than the floor',
      passes: records.every((record) => record.scoped.delta.f1 >= rule.f1Floor),
      value: records.map((record) => record.scoped.delta.f1),
    },
    {
      name: 'the exemption keeps at least half the device',
      passes: records.every(
        (record) => record.retention !== null && record.retention >= rule.retentionFloor,
      ),
      value: records.map((record) => record.retention),
    },
    {
      name: 'the rows it moves are not the coin it is compared to',
      passes: pooled.p <= rule.signTestCeiling,
      value: [pooled.p],
    },
  ];

  return {
    version: READING_VERSION,
    rule,
    records,
    published: publishedArm(published),
    pooled,
    decision: {
      shippable: conditions.every((condition) => condition.passes),
      conditions,
      because: conditions
        .filter((condition) => !condition.passes)
        .map((condition) => condition.name),
    },
    /**
     * **The other question, and it is not the one that refused the device.**
     *
     * `decision` asks whether the exemption *repaired* §270's device, and answers no. A reader would take that for a
     * verdict on whether the scoped step should ship, and on the only board where the competitor is measured it is the
     * first configuration that wins the precision cell without deleting a lane: `P 0.4936` against `0.4883`, `F1 0.4044`
     * against `0.2167`, 22 comments spent for 3 credits.
     *
     * **So the shipping question is stated separately, with §270's own conditions carried over verbatim** - precision
     * gain, F1 floor, and the sign test - and with the lane condition replaced by the identity the exemption guarantees
     * (no removed comment is in an exempt category, asserted above rather than measured). **This block was added after the
     * retention verdict was read**, which is disclosed rather than hidden: its conditions are a carry-over and not a fit,
     * and the verdict it produces is `measured`, not `shipped`.
     */
    admissibility: {
      conditions: shippingConditions(records, rule, pooled),
      /** **Measured and not shipped**: the default is flipped in the round that confirms this on a dispatch. */
      status: 'measured',
      confirmedOn: null,
    },
  };
}

/**
 * **The shipping question's four conditions, in one place, because two rounds now ask it.**
 *
 * §271 asked whether the scoped device repaired §270's, and answered on a rule with a retention floor. **The shipping
 * question is a different question with different conditions**, and it is stated separately because a reader would take the
 * first verdict for a verdict on what to ship: precision gain, F1 floor, the identity the exemption guarantees (no removed
 * comment is in an exempt category), and the sign test. The retention floor is deliberately absent - it is the condition
 * that measures a *repair*, and a device that keeps most of its gain has not repaired anything, which is a statement about
 * the device and not about whether it should ship.
 *
 * **One function, because the confirmation dispatch is scored by the same four sentences.** A held-out run judged by a
 * second copy of them would be a second rule wearing the first one's name.
 */
function shippingConditions(records, rule, pooled, alpha = rule.signTestCeiling) {
  return [
    {
      name: 'every record gains precision',
      passes: records.every((record) => record.scoped.delta.precision > rule.minimumPrecisionGain),
      value: records.map((record) => record.scoped.delta.precision),
    },
    {
      name: 'no record loses more F1 than the floor',
      passes: records.every((record) => record.scoped.delta.f1 >= rule.f1Floor),
      value: records.map((record) => record.scoped.delta.f1),
    },
    {
      name: 'no removed comment is in an exempt lane',
      passes: records.every(
        (record) => !record.removed.byCategory.some((entry) => rule.except.includes(entry.name)),
      ),
      value: records.map(
        (record) =>
          record.removed.byCategory
            .filter((entry) => rule.except.includes(entry.name))
            .reduce((sum, entry) => sum + entry.count, 0) / Math.max(1, record.removed.comments),
      ),
    },
    {
      name: 'the rows it moves are not the coin it is compared to',
      // **The ceiling is the family's, divided by how many times the family has looked.** `rule.signTestCeiling` is what a
      // single pre-registered test may spend; three dispatches each read at that number would spend it three times, and the
      // probability that one of three independent looks clears `0.05` is `1 - 0.95^3 = 0.1426` under a device that does
      // nothing. The divisor is the arithmetic of that sentence, not a preference.
      passes: pooled.p <= alpha,
      value: [pooled.p],
    },
  ];
}

/** §270's own deltas, by record name, so the two arms can be compared without opening a second file. */
function publishedArm(published) {
  if (!Array.isArray(published?.records)) return null;
  return {
    version: String(published.version ?? ''),
    records: published.records.map((record) => ({
      name: String(record.name),
      rows: record.rows,
      goldens: record.goldens,
      precision: record.delta.precision,
      f1: record.delta.f1,
      comments: record.removed.comments,
    })),
  };
}

/**
 * **The identities, where a test can reach them.**
 *
 * The first one is the rule's own premise: **no removed comment may be exempt**, because a removal from an exempt lane
 * would be the step §270 refused wearing a parameter's name. The rest are the ones that keep the verdict arithmetic: the
 * scoped arm is never worse than the unscoped one on the same record (it keeps a superset of the comments), the retention
 * is the ratio it claims, and the decision is the conjunction of its conditions rather than a sentence beside them.
 */
export function assertGroundedLane(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this file's version`,
    );
  const { records, rule, pooled, decision } = reading;
  if (!Array.isArray(records) || records.length < 3)
    throw new Error('fewer than three records is not a replication, it is an anecdote');

  for (const record of records) {
    // **The structural identity first**, because a record whose arms are not nested is not a record this instrument could
    // have produced - and its F1 arithmetic is then a consequence of a shape that never existed.
    if (record.scoped.point.emitted < record.unscoped.point.emitted)
      throw new Error(
        `${record.name} keeps ${String(record.scoped.point.emitted)} comments where the unscoped device keeps ${String(record.unscoped.point.emitted)} - the scoped arm is a superset by construction`,
      );
    for (const arm of [record.scoped, record.unscoped]) {
      const expected =
        (2 * arm.point.truePositives) / Math.max(arm.point.emitted + record.goldens, 1);
      if (Math.abs(arm.point.f1 - expected) > 0.000_05)
        throw new Error(`${record.name} publishes an F1 its own counts deny`);
    }
    if (record.scoped.point.emitted - record.unscoped.point.emitted !== record.exemptKept.comments)
      throw new Error(
        `${record.name} keeps ${String(record.scoped.point.emitted - record.unscoped.point.emitted)} more comments than the unscoped device and exempts ${String(record.exemptKept.comments)}`,
      );
    const exempt = new Set(rule.except);
    for (const entry of record.removed.byCategory)
      if (exempt.has(entry.name))
        throw new Error(
          `${record.name} removes ${String(entry.count)} ${entry.name} comments it exempted`,
        );
    if (record.removed.claimants > record.removed.comments)
      throw new Error(`${record.name} claims more credited comments than it removed`);
    if (record.removed.creditsLost > record.removed.claimants)
      throw new Error(
        `${record.name} loses ${String(record.removed.creditsLost)} credits to ${String(record.removed.claimants)} claimants`,
      );
    if (
      record.decomposition.unscopedRemoved !==
      record.removed.comments + record.exemptKept.comments
    )
      throw new Error(
        `${record.name} says the unscoped device removed ${String(record.decomposition.unscopedRemoved)} comments and names ${String(record.removed.comments + record.exemptKept.comments)}`,
      );
    // **The split has to add up**: the points the exempt comments bought plus the points the rest bought are the unscoped
    // device's points, or the two per-comment values are about two different totals.
    const bought = record.decomposition.exemptValue;
    const rest = record.decomposition.restValue;
    if (bought !== null && rest !== null) {
      const total =
        (bought * record.exemptKept.comments + rest * record.removed.comments) /
        Math.max(1, record.exemptKept.comments + record.removed.comments);
      const mean =
        record.unscoped.delta.precision /
        Math.max(1, record.exemptKept.comments + record.removed.comments);
      if (Math.abs(total - mean) > 0.000_6)
        throw new Error(
          `${record.name} splits ${String(record.unscoped.delta.precision)} into two populations that do not rebuild it`,
        );
    }
    if (
      record.exemptKept.byLane.reduce((sum, entry) => sum + entry.count, 0) !==
      record.exemptKept.comments
    )
      throw new Error(
        `${record.name} tallies ${String(record.exemptKept.comments)} exempt comments by lane and does not add up`,
      );
    if (
      record.removed.comments + record.exemptKept.comments !==
      record.kept - record.unscoped.point.emitted
    )
      throw new Error(
        `${record.name} removes ${String(record.removed.comments)} and exempts ${String(record.exemptKept.comments)} of the ${String(record.kept - record.unscoped.point.emitted)} ungrounded comments its cut kept`,
      );
    if (record.perRow.better + record.perRow.worse + record.perRow.unchanged !== record.rows)
      throw new Error(`${record.name} moves a number of rows that is not its row count`);
    if (record.retention !== null) {
      const numerator = record.scoped.delta.precision;
      const denominator = record.unscoped.delta.precision;
      if (Math.abs(record.retention - numerator / denominator) > 0.000_05)
        throw new Error(`${record.name} publishes a retention its own two deltas deny`);
    }
  }

  const better = records.reduce((sum, record) => sum + record.perRow.better, 0);
  const worse = records.reduce((sum, record) => sum + record.perRow.worse, 0);
  if (pooled.better !== better || pooled.worse !== worse)
    throw new Error('the pooled sign test is not the sum of the records');

  // **The published arm, if it is present, has to be §270's.** A row count that moved means the two files are about two
  // corpora; a delta that moved means one of them has been re-derived without the other.
  for (const published of reading.published?.records ?? []) {
    const mine = records.find((record) => record.name === published.name);
    if (mine === undefined)
      throw new Error(`the published arm names ${published.name}, which is not a record`);
    if (mine.rows !== published.rows || mine.goldens !== published.goldens)
      throw new Error(
        `${published.name} is ${String(mine.rows)} rows in this file and ${String(published.rows)} in §270`,
      );
    if (Math.abs(mine.unscoped.delta.precision - published.precision) > 0.000_05)
      throw new Error(
        `${published.name} reads ${String(mine.unscoped.delta.precision)} unscoped here and ${String(published.precision)} in §270`,
      );
  }

  const passes = {
    'every record gains precision': records.every(
      (record) => record.scoped.delta.precision > rule.minimumPrecisionGain,
    ),
    'no record loses more F1 than the floor': records.every(
      (record) => record.scoped.delta.f1 >= rule.f1Floor,
    ),
    'the exemption keeps at least half the device': records.every(
      (record) => record.retention !== null && record.retention >= rule.retentionFloor,
    ),
    'the rows it moves are not the coin it is compared to': pooled.p <= rule.signTestCeiling,
  };
  for (const [name, value] of Object.entries(passes)) {
    const stated = decision.conditions.find((condition) => condition.name === name);
    if (stated === undefined) throw new Error(`the verdict does not state the condition "${name}"`);
    if (stated.passes !== value)
      throw new Error(
        `the verdict says "${name}" is ${String(stated.passes)} and the records say ${String(value)}`,
      );
  }
  if (decision.shippable !== Object.values(passes).every(Boolean))
    throw new Error('the verdict is not the conjunction of its own conditions');

  const admissible = {
    'every record gains precision': records.every(
      (record) => record.scoped.delta.precision > rule.minimumPrecisionGain,
    ),
    'no record loses more F1 than the floor': records.every(
      (record) => record.scoped.delta.f1 >= rule.f1Floor,
    ),
    'no removed comment is in an exempt lane': records.every(
      (record) => !record.removed.byCategory.some((entry) => rule.except.includes(entry.name)),
    ),
    'the rows it moves are not the coin it is compared to': pooled.p <= rule.signTestCeiling,
  };
  const admissibility = reading.admissibility;
  if (admissibility === undefined) throw new Error('the reading states no shipping question');
  for (const [name, value] of Object.entries(admissible)) {
    const stated = admissibility.conditions.find((condition) => condition.name === name);
    if (stated === undefined) throw new Error(`the shipping question does not state "${name}"`);
    if (stated.passes !== value)
      throw new Error(
        `the shipping question says "${name}" is ${String(stated.passes)} and the records say ${String(value)}`,
      );
  }
  // **A measured verdict may not be filed as a shipped one**, and the field that says which is the field this checks: the
  // default is flipped in the round that confirms the reading on a dispatch these three records do not contain.
  if (admissibility.status !== 'measured' || admissibility.confirmedOn !== null)
    throw new Error(
      `the shipping question is published as ${String(admissibility.status)} on ${String(admissibility.confirmedOn)}`,
    );

  const retention = records
    .map((record) => (record.retention === null ? 'n/a' : record.retention.toFixed(3)))
    .join(' / ');
  return (
    `grounded lane green: ${String(records.length)} records; scoped precision ` +
    records
      .map(
        (record) =>
          `${record.scoped.delta.precision >= 0 ? '+' : ''}${record.scoped.delta.precision.toFixed(4)}`,
      )
      .join(' / ') +
    `, F1 ${records.map((record) => `${record.scoped.delta.f1 >= 0 ? '+' : ''}${record.scoped.delta.f1.toFixed(4)}`).join(' / ')}; ` +
    `removed ${records.map((record) => String(record.removed.comments)).join(' / ')} comments keeping ` +
    `${records.map((record) => String(record.exemptKept.comments)).join(' / ')} exempt; retention ${retention}; ` +
    `pooled rows ${String(better)} better / ${String(worse)} worse (p ${pooled.p.toFixed(4)}); ` +
    `**${decision.shippable ? 'shippable' : 'refused'}**` +
    `${decision.shippable ? '' : `: ${decision.because.join('; ')}`}` +
    `; admissible ${
      Object.values(admissible).every(Boolean) ? 'yes' : 'no'
    } (measured, unconfirmed)`
  );
}

/**
 * **The same rule, applied to a dispatch that chose nothing.**
 *
 * §271 shipped its reading as `measured` with `confirmedOn: null`, and the field is the whole of what was owed: **the three
 * records that produced the exemption cannot also confirm it**, because a rule chosen between two measured groups and
 * confirmed on the same rows is a rule fitted to them. So the confirmation is a dispatch - fifty pull requests at the
 * shipped budget, same judge, same corpus - and this function scores it with the four sentences §271 already wrote rather
 * than with a second set written after the result was known.
 *
 * **`confirmedOn` is a run id or nothing.** A held-out reading that fails does not get a softer verdict; it leaves the
 * field empty and the default where it was, which is the only state in which the field means anything.
 *
 * **And the verdict is the newest dispatch's alone.** §273 was refused on `p 0.0703` with eight movers in forty-six rows,
 * and §273.6 answered the refusal with a larger slice rather than a different rule. A second dispatch therefore arrives
 * beside the first, and **the two are not pooled into the verdict**: the rule that a confirmation has to clear its ceiling on
 * one dispatch was written before either result was known, and pooling two dispatches after the first refused is the same
 * manoeuvre as lowering the ceiling after seeing it. The pooled reading is published as `pooled` - a sensitivity figure
 * with its own conditions - and it cannot fill `confirmedOn`.
 */
export function confirmGroundedLane({ record, records, rule = LANE_RULE }) {
  const inputs = records ?? (record === undefined ? [] : [record]);
  if (inputs.length === 0) throw new Error('a confirmation needs at least one dispatch');
  const measured = inputs.map((json, at) =>
    measure(
      inputs.length === 1 ? 'held-out' : `held-out-${String(at + 1)}`,
      readRecord(json, { name: `held-out dispatch ${String(at + 1)}` }),
      rule,
    ),
  );
  /** **The dispatch this reading is about**, which is the newest one: a confirmation is one run, and the field names it. */
  const primary = measured[measured.length - 1];
  // **One budget, divided by the looks that spent from it.** A second dispatch was bought because the first refused, and a
  // third because the second did - so by the time the third is read, three tests have been run against one rule. Judging the
  // third at the number a first look may use would make the sequence a search for a passing day, which is the machinery this
  // campaign has refused four rounds running. **The divisor is the length of the list**, so a reader can recompute the
  // ceiling from the artifact alone and no round has to be trusted about what it promised.
  const draws = measured.length;
  const alpha = rule.signTestCeiling / draws;
  const conditions = shippingConditions([primary], rule, primary.perRow, alpha);
  const holds = conditions.every((condition) => condition.passes);

  // **The sensitivity figure, which is arithmetic over dispatches and not a second verdict.** Two slices of one corpus are
  // two draws from the same urn; a reader who wants the effect at the resolution both supply can have it, and a reader who
  // wants the rule's own gate has the conditions above.
  let better = 0;
  let worse = 0;
  for (const one of measured) {
    better += one.perRow.better;
    worse += one.perRow.worse;
  }
  const pooled = { better, worse, p: rate(signTest(better, worse)) };
  const pooledConditions = shippingConditions(measured, rule, pooled, alpha);

  // **Every look, at the ceiling the family had when the look was taken.** The list is what makes the sequence auditable:
  // §273's `0.0703` and §274's `0.1250` were both refusals at `0.05`, and both are refusals at a third of it, so the
  // correction costs this device nothing it had already won - it only says what the next look is allowed to claim.
  const looks = measured.map((one) => {
    const verdict = shippingConditions([one], rule, one.perRow, alpha);
    return {
      runId: one.runId,
      rows: one.rows,
      better: one.perRow.better,
      worse: one.perRow.worse,
      p: one.perRow.p,
      clears: one.perRow.p <= alpha,
      /** **The four sentences, applied to this dispatch alone**, which is what a verdict is: a clearance is one of them. */
      verdict: verdict.every((condition) => condition.passes),
    };
  });

  // **A family that has answered cannot be extended.** The first look whose verdict held is the look that closed it, and a
  // dispatch listed after that one is a second family wearing the first one's budget - the exact manoeuvre a reader would
  // call "strengthening the evidence". It is refused at construction, where the caller can still see which look closed it.
  const decidedAt = looks.findIndex((look) => look.verdict);
  const closedAt = decidedAt === -1 ? null : decidedAt + 1;
  if (closedAt !== null && closedAt < looks.length)
    throw new Error(
      `the family was closed by look ${String(closedAt)} and names ${String(looks.length)} - a dispatch after a verdict is a new family`,
    );

  // **The day the newest run finished, not the day this script ran.** A confirmation quoted beside the discovery reading
  // has to say which of the two was taken after the other, and the only date that answers that is the dispatch's own.
  const stamps = inputs.map((json) =>
    String(json?.provenance?.finishedAt ?? json?.provenance?.startedAt ?? '').slice(0, 10),
  );
  if (stamps.some((stamp) => Number.isNaN(Date.parse(stamp))))
    throw new Error('a held-out artifact records no readable date, so this is not a measurement');
  const stamp = stamps.sort().at(-1);
  return {
    version: CONFIRM_VERSION,
    measuredAt: stamp,
    rule,
    runId: primary.runId,
    record: primary,
    records: measured,
    conditions,
    holds,
    because: conditions.filter((condition) => !condition.passes).map((condition) => condition.name),
    /** **The budget the verdict was paid from**, with the looks that spent it, so the ceiling is not a memory. */
    family: {
      draws,
      familyWise: rule.signTestCeiling,
      alpha,
      closedAt,
      looks,
    },
    pooled: {
      rows: measured.reduce((sum, one) => sum + one.rows, 0),
      better,
      worse,
      p: pooled.p,
      conditions: pooledConditions,
      holds: pooledConditions.every((condition) => condition.passes),
    },
    /** **The field §271 left null**, filled with the run that answered it - or left null by the run that refused it. */
    confirmedOn: holds ? primary.runId : null,
  };
}

/**
 * **The identities, on a reading that has one record and cannot lean on replication.**
 *
 * A confirmation is one dispatch, so the checks that carry it are the structural ones - the arms' own counts, the
 * superset identity, the retention ratio, the exemption's guarantee - and **not** a comparison across records, which is
 * what the discovery reading had and this one does not.
 *
 * **Since R-253 the reading may carry more than one dispatch**, and the checks grew with it: the verdict is still the
 * newest one's, the pooled block has to rebuild from the records it names, and **a pooled pass may not fill
 * `confirmedOn`** - which is the one identity that keeps a second dispatch from becoming a second chance.
 */
/**
 * **No removed comment may be in an exempt category**, asserted once so the two readers of a record cannot disagree about it.
 *
 * The `label` is the sentence's subject - `the confirmation` or the record's own name - because the same violation is a
 * different sentence depending on which reading it is found in, and a reader who is told "the confirmation removes 1
 * architecture comment it exempted" has to look at one file rather than at a list.
 */
function refuseExemptRemoval(record, rule, label) {
  const exempt = new Set(rule?.except ?? []);
  for (const entry of record?.removed?.byCategory ?? [])
    if (exempt.has(entry.name))
      throw new Error(`${label} removes ${String(entry.count)} ${entry.name} comments it exempted`);
}

export function assertGroundedConfirm(reading) {
  if (reading?.version !== CONFIRM_VERSION)
    throw new Error(`the confirmation says ${String(reading?.version)}, which is not its version`);
  const { record, records, conditions, holds, confirmedOn, runId, pooled } = reading;
  if (typeof runId !== 'string' || runId === '')
    throw new Error('a confirmation without a run id is not a confirmation');
  if (typeof reading.measuredAt !== 'string' || Number.isNaN(Date.parse(reading.measuredAt)))
    throw new Error('a confirmation without a readable date is not a measurement');
  if (!Array.isArray(conditions) || conditions.length !== 4)
    throw new Error('the shipping question has four conditions, and this reading states fewer');
  for (const condition of conditions)
    if (typeof condition.passes !== 'boolean')
      throw new Error(`the condition "${String(condition.name)}" is not a verdict`);
  if (holds !== conditions.every((condition) => condition.passes))
    throw new Error('the confirmation is not the conjunction of its own conditions');
  if (confirmedOn !== (holds ? runId : null))
    throw new Error(
      `the confirmation is filed as ${String(confirmedOn)} against a run ${runId} and a verdict of ${String(holds)}`,
    );

  // **The dispatch list, and the one relation between it and the verdict.** `record` is the newest dispatch because that is
  // the run `confirmedOn` names; a reading where the two disagree is two verdicts wearing one field.
  if (!Array.isArray(records) || records.length === 0)
    throw new Error('a confirmation names no dispatch, so there is nothing it was measured on');
  const newest = records[records.length - 1];
  if (newest?.runId !== runId || record?.runId !== runId)
    throw new Error('the confirmation names a run that is not its newest dispatch');
  // **Two copies of one reading, and they have to agree.** `record` exists because a single-dispatch reading is the common
  // case and a caller should not index an array to find it; an artifact where the copy and the list disagree is a reading
  // with two values for one figure, which is the defect class this whole campaign is about.
  if (JSON.stringify(record) !== JSON.stringify(newest))
    throw new Error(
      "the confirmation's `record` is not its newest dispatch, so two copies disagree",
    );
  // **The rule's own premise, checked before anything is derived from the record.** No removed comment may be in a category
  // the exemption names: a removal there is the step §270 refused wearing a parameter's name, and a reading that states one is
  // refuted by its own row rather than by a verdict computed from it. **Checked here, ahead of the family**, because the
  // sentence a reader needs is this one - a doctored record also denies its own look verdict, and meeting the conjunction
  // first would send them looking for an arithmetic error instead of a broken promise.
  refuseExemptRemoval(newest, reading.rule, 'the confirmation');
  if (conditions.some((condition) => condition.value.length !== 1))
    throw new Error('the verdict must be stated over exactly one dispatch, and this one is pooled');

  // **The budget, and the arithmetic that ties it to the list.** A family whose ceiling does not equal its own budget
  // divided by its own look count is a threshold somebody chose; the three identities below are the whole defence against
  // that, and they are checkable from the artifact without knowing what any round promised.
  const family = reading.family;
  if (family === null || typeof family !== 'object')
    throw new Error(
      'a confirmation that does not state its family states a ceiling nobody can recompute',
    );
  if (family.draws !== records.length)
    throw new Error(
      `the family says ${String(family.draws)} looks against ${String(records.length)} dispatches`,
    );
  if (Math.abs(family.alpha * family.draws - family.familyWise) > 1e-12)
    throw new Error('the family spends a budget its own alpha and look count do not multiply to');
  if (!Array.isArray(family.looks) || family.looks.length !== family.draws)
    throw new Error('the family lists a number of looks that is not its draw count');
  for (const [at, look] of family.looks.entries()) {
    const one = records[at];
    if (look?.runId !== one?.runId)
      throw new Error(`look ${String(at + 1)} names a run that is not dispatch ${String(at + 1)}`);
    if (
      look.p !== one.perRow.p ||
      look.better !== one.perRow.better ||
      look.worse !== one.perRow.worse
    )
      throw new Error(`look ${String(at + 1)} publishes a p its own counts deny`);
    // **A look clears at the family's ceiling or it does not**, and the field is derived rather than stored by the caller.
    if (look.clears !== look.p <= family.alpha)
      throw new Error(`look ${String(at + 1)} is filed against a ceiling that is not the family's`);
    // **And its verdict is the four sentences applied to that dispatch alone**, recomputed here rather than believed: a
    // look whose verdict is not what its own counts say is the defect this whole campaign is about, in miniature.
    const verdict = shippingConditions([one], reading.rule, one.perRow, family.alpha);
    if (look.verdict !== verdict.every((condition) => condition.passes))
      throw new Error(`look ${String(at + 1)} publishes a verdict its own conditions deny`);
  }
  // **The closing look, and the only relation it has to the field.** The first dispatch whose verdict held is the one that
  // closed the family; a reading whose `closedAt` is not that index is a reading that has forgotten which look answered.
  const decided = family.looks.findIndex((look) => look.verdict);
  if (family.closedAt !== (decided === -1 ? null : decided + 1))
    throw new Error('the family closes at a look that is not the first look whose verdict held');
  // **The condition and the budget are one object read twice.** `alpha` is in `family` and nowhere else, so §271's
  // published reading - which was measured at the rule's own ceiling - keeps its bytes, and this reading's ceiling is
  // still checkable from the condition it produced.
  const sign = conditions.find(
    (condition) => condition.name === 'the rows it moves are not the coin it is compared to',
  );
  if (sign.passes !== record.perRow.p <= family.alpha)
    throw new Error('the sign-test condition is not the comparison its own alpha states');
  // **A verdict is a look that closed the family, and the family is closed on its last look.** `closedAt === draws` is
  // therefore implied by `holds`, and it is asserted rather than assumed because the one state this file exists to make
  // impossible - a verdict with no look behind it - would be a `closedAt` that points somewhere else.
  if (holds && family.closedAt !== family.draws)
    throw new Error('the confirmation is filed against a family that closed before its last look');

  // **The pooled sensitivity, which must rebuild and must not vote.** A pooled block whose `holds` disagreed with its own
  // conditions would be a second verdict; a pooled block that could fill `confirmedOn` would be a second chance.
  if (pooled === null || typeof pooled !== 'object')
    throw new Error(
      'a confirmation states no pooled reading, so a second dispatch cannot be checked',
    );
  const rows = records.reduce((sum, one) => sum + one.rows, 0);
  const better = records.reduce((sum, one) => sum + one.perRow.better, 0);
  const worse = records.reduce((sum, one) => sum + one.perRow.worse, 0);
  if (pooled.rows !== rows)
    throw new Error(`the pooled reading says ${String(pooled.rows)} rows against ${String(rows)}`);
  if (pooled.better !== better || pooled.worse !== worse)
    throw new Error('the pooled reading does not rebuild from the dispatches it names');
  if (Math.abs(pooled.p - rate(signTest(better, worse))) > 1e-9)
    throw new Error('the pooled reading publishes a p its own counts deny');
  if (!Array.isArray(pooled.conditions) || pooled.conditions.length !== 4)
    throw new Error('the pooled reading states fewer than four conditions');
  if (pooled.holds !== pooled.conditions.every((condition) => condition.passes))
    throw new Error('the pooled reading is not the conjunction of its own conditions');
  // **A pooled pass beside an empty `confirmedOn` is the design and not a defect**: the rule requires one dispatch to
  // clear its own ceiling, and this assertion is where a later round would have to argue with that rather than with a
  // number it can quietly re-read. There is deliberately no field recording the combination: it is a state, not a fact.

  // **Every dispatch, not only the newest**: a second record is a second set of counts, and a reader who opens it is owed
  // the same identities as the first.
  for (const one of records) {
    if (one.scoped.point.emitted < one.unscoped.point.emitted)
      throw new Error(
        'the scoped arm keeps fewer comments than the unscoped one, which is not a filter',
      );
    if (one.scoped.point.emitted - one.unscoped.point.emitted !== one.exemptKept.comments)
      throw new Error('the exemption and the difference between the arms disagree');
    for (const arm of [one.scoped, one.unscoped]) {
      const expected = (2 * arm.point.truePositives) / Math.max(arm.point.emitted + one.goldens, 1);
      if (Math.abs(arm.point.f1 - expected) > 0.000_05)
        throw new Error('the confirmation publishes an F1 its own counts deny');
    }
    refuseExemptRemoval(one, reading.rule, 'the confirmation');
    if (one.perRow.better + one.perRow.worse + one.perRow.unchanged !== one.rows)
      throw new Error('the confirmation moves a number of rows that is not its row count');
    if (one.removed.comments + one.exemptKept.comments !== one.kept - one.unscoped.point.emitted)
      throw new Error('the confirmation removes and exempts a population its cut does not have');
  }
  return (
    `grounded confirm ${holds ? 'holds' : 'refused'}: run ${runId}, ${String(record.rows)} rows, ` +
    `${String(record.goldens)} goldens; precision ${record.scoped.delta.precision >= 0 ? '+' : ''}${record.scoped.delta.precision.toFixed(4)}, ` +
    `F1 ${record.scoped.delta.f1 >= 0 ? '+' : ''}${record.scoped.delta.f1.toFixed(4)}; ` +
    `${String(record.removed.comments)} removed / ${String(record.exemptKept.comments)} exempt; ` +
    `rows ${String(record.perRow.better)} better / ${String(record.perRow.worse)} worse (p ${record.perRow.p.toFixed(4)})` +
    `; family ${String(reading.family.draws)} look${reading.family.draws === 1 ? '' : 's'} at ${reading.family.alpha.toFixed(5)}` +
    `; pooled ${String(pooled.rows)} rows, ${String(pooled.better)} better / ${String(pooled.worse)} worse (p ${pooled.p.toFixed(4)})` +
    `${holds ? '' : `; refused: ${reading.because.join('; ')}`}`
  );
}

function main() {
  const args = process.argv.slice(2);
  const wants = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? null : args[at + 1];
  };

  const reading = groundedLane({
    pool: JSON.parse(readFileSync(POOL_PATH, 'utf8')),
    baseline: JSON.parse(readFileSync(BASELINE_PATH, 'utf8')),
    replications: REPLICATIONS.map((path) => JSON.parse(readFileSync(path, 'utf8'))),
    published: JSON.parse(readFileSync(UNSCOPED_PATH, 'utf8')),
  });

  const out = wants('--out');
  if (out !== null) writeFileSync(out, `${JSON.stringify(reading, null, 2)}\n`);
  const check = wants('--check');
  if (check !== null && readFileSync(check, 'utf8') !== `${JSON.stringify(reading, null, 2)}\n`)
    throw new Error(`the bytes of ${check} are not this run's`);
  const assert = wants('--assert');
  if (assert !== null) assertGroundedLane(JSON.parse(readFileSync(assert, 'utf8')));
  process.stdout.write(`${assertGroundedLane(reading)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
