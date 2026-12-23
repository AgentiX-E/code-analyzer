// The exemption keeps the lane, and it also keeps a minority of what the device was worth.
//
// **The question this file holds.** §270 refused `require-grounded` as a default because four fifths of what it removes on
// the pool is `architecture` review. §271's repair is the same step with that lane exempted, and the repair is now a
// number: the scoped device gains `+0.82`, `+1.09` and `+0.46` precision points, removes `22`, `9` and `5` comments, and
// **keeps `0.485`, `0.616` and `0.222` of what the unscoped device kept** - a factor of 2.8 between the worst dispatch and
// the best, against a pre-registered floor of one half.
//
// **So the verdict is a refusal, and these cases are why it is a verdict rather than a sentence.** The rule is written in
// the script before the numbers are read; one case below builds a population where removals are mostly *not* the exempt
// lane and requires `shippable: true`, so a rule that always refuses fails its own test. The rest are the identities: no
// removal from an exempt lane, the scoped arm a superset of the unscoped one by exactly the comments it exempted, a
// retention that is the ratio of the two deltas it is drawn from, and a published arm that is §270's own arithmetic.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  LANE_RULE,
  assertGroundedLane,
  groundedLane,
} from '../../../scripts/aacr-grounded-lane.mjs';

import type { LaneReading } from '../../../scripts/aacr-grounded-lane.d.mts';

const read = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

/** The committed reading: this file's subject, and the artifact the workflow holds to the arithmetic. */
const committed = (): LaneReading =>
  read('benchmarks/aacr-grounded-lane.json') as unknown as LaneReading;

interface Finding {
  readonly pr: string;
  readonly path: string;
  readonly category: string;
  readonly lane: string;
  readonly severity: string;
  readonly score: number;
  readonly features: { readonly grounded: boolean };
  readonly matchedGoldens: readonly number[];
}

/**
 * **`spread` rows carrying three ungrounded comments and `design` rows carrying one.**
 *
 * The first population is what a scoped device is for: every ungrounded comment is a lane the requirement can judge, so
 * exempting `architecture` costs nothing that the device was earning. The second is the complaint: an ungrounded design
 * remark, which the unscoped device removes for a gain and the scoped one cannot.
 */
function mixed(options: { readonly spread: number; readonly design: number }): Finding[] {
  const out: Finding[] = [];
  const row = (index: number): string => `https://example.test/pull/${String(index)}`;
  for (let at = 0; at < options.spread; at += 1) {
    const pr = row(at);
    out.push(
      {
        pr,
        path: 'src/a.ts',
        category: 'bug',
        lane: 'security',
        severity: 'high',
        score: 4,
        features: { grounded: true },
        matchedGoldens: [0],
      },
      ...[4, 3, 2].map((score) => ({
        pr,
        path: 'src/a.ts',
        category: 'bug',
        lane: 'security',
        severity: 'medium',
        score,
        features: { grounded: false },
        matchedGoldens: [],
      })),
    );
  }
  for (let at = 0; at < options.design; at += 1) {
    const pr = row(options.spread + at);
    out.push(
      {
        pr,
        path: 'src/b.ts',
        category: 'bug',
        lane: 'security',
        severity: 'high',
        score: 4,
        features: { grounded: true },
        matchedGoldens: [0],
      },
      {
        pr,
        path: 'src/b.ts',
        category: 'architecture',
        lane: 'architecture',
        severity: 'high',
        score: 3,
        features: { grounded: false },
        matchedGoldens: [],
      },
    );
  }
  return out;
}

/** A pool artifact over the fixture, one golden a row. */
function pool(options: {
  readonly spread: number;
  readonly design: number;
}): Record<string, unknown> {
  const rows = mixed(options);
  const goldensByPull: Record<string, number> = {};
  for (const finding of rows) goldensByPull[finding.pr] = 1;
  return { goldensByPull, rankedFindings: rows, judge: { model: 'synthetic' } };
}

function baseline(options: {
  readonly spread: number;
  readonly design: number;
}): Record<string, unknown> {
  const pulls: Record<string, unknown> = {};
  for (const finding of mixed(options)) pulls[finding.pr] = { goldens: 1 };
  return { pulls };
}

function run(
  options: { readonly spread: number; readonly design: number },
  budget = 12,
): Record<string, unknown> {
  const rows = mixed(options);
  const byPullRequest = [...new Set(rows.map((finding) => finding.pr))].map((pr) => ({
    pr,
    goldens: 1,
  }));
  return {
    coverage: { byPullRequest },
    rankedFindings: rows,
    judge: { model: 'synthetic' },
    provenance: { runId: `run-${String(budget)}` },
    pullRequestArm: { budgetPerPullRequest: budget },
  };
}

function reading(
  options: { readonly spread: number; readonly design: number },
  published?: Record<string, unknown>,
): LaneReading {
  return groundedLane({
    pool: pool(options),
    baseline: baseline(options),
    replications: [run(options), run(options, 20)],
    published: published ?? null,
  });
}

describe('what the committed reading says', () => {
  it('refuses the scoped device, and refuses it on the condition that was written before the numbers', () => {
    const result = committed();
    expect(result.version).toBe('aacr-grounded-lane-v1');
    expect(result.decision.shippable).toBe(false);
    // **Not "the lane condition"** - the scoped device removes no architecture comment at all, so §270's reason is gone.
    // What refuses it is retention: the repair keeps a minority of the gain on two of three records.
    expect(result.decision.because).toEqual(['the exemption keeps at least half the device']);
    expect(result.decision.conditions.map((condition) => condition.name)).toEqual([
      'every record gains precision',
      'no record loses more F1 than the floor',
      'the exemption keeps at least half the device',
      'the rows it moves are not the coin it is compared to',
    ]);
  });

  it('is not refused for being noise: the rows it moves are not a coin', () => {
    // **The distinction the round turns on.** A device refused for `p` would be a device nobody measured; this one moves
    // 23 rows up and 4 down (`p 0.0003`) and is refused for what it costs, not for whether it happened.
    const result = committed();
    expect(result.pooled.p).toBeLessThan(LANE_RULE.signTestCeiling);
    expect(result.pooled.better).toBe(23);
    expect(result.pooled.worse).toBe(4);
    expect(result.decision.conditions.at(-1)?.passes).toBe(true);
  });

  it('publishes the retention spread rather than its average', () => {
    // **`0.485 / 0.616 / 0.222`** - and the spread is the finding: a repair whose value varies by a factor of 2.8 across
    // dispatches is not a device with a strength, it is a device whose strength is a property of the dispatch.
    const result = committed();
    const retentions = result.records.map((record) => record.retention);
    expect(retentions).toHaveLength(3);
    for (const value of retentions) expect(typeof value).toBe('number');
    const ordered = [...(retentions as number[])].sort((left, right) => left - right);
    const lowest = ordered[0];
    const highest = ordered.at(-1);
    if (lowest === undefined || highest === undefined) throw new Error('no retention to read');
    expect(lowest).toBeLessThan(0.3);
    expect(highest).toBeGreaterThan(0.6);
    expect(highest / lowest).toBeGreaterThan(2.5);
  });

  it('keeps every exempt lane out of the removed population, on every record', () => {
    for (const record of committed().records) {
      const named = record.removed.byCategory.map((entry) => entry.name);
      expect(named).not.toContain('architecture');
      // And the exemption is not a rounding of the population: it is the majority of what the unscoped device removed.
      expect(record.exemptKept.comments).toBeGreaterThan(0);
    }
  });

  it('keeps exactly the comments it exempted more than the unscoped device keeps', () => {
    for (const record of committed().records) {
      expect(record.scoped.point.emitted - record.unscoped.point.emitted).toBe(
        record.exemptKept.comments,
      );
      expect(record.exemptKept.comments + record.removed.comments).toBe(
        record.kept - record.unscoped.point.emitted,
      );
    }
  });

  it('carries §270’s arm and does not re-derive it', () => {
    // **Two files, one arm.** The unscoped deltas here have to be the ones §270 published, or a reader comparing the two
    // sections would find two numbers for one device and no way to tell which was recomputed.
    const result = committed();
    const published = read('benchmarks/aacr-grounded-gate.json') as {
      records: { name: string; delta: { precision: number }; rows: number }[];
    };
    const byName = new Map(published.records.map((record) => [record.name, record]));
    for (const record of result.records) {
      const other = byName.get(record.name);
      expect(other).toBeDefined();
      expect(record.unscoped.delta.precision).toBeCloseTo(other?.delta.precision ?? Number.NaN, 4);
      expect(record.rows).toBe(other?.rows);
    }
  });

  it('splits the gain between the two populations, and the exempt one is the more productive', () => {
    // **The only per-comment comparison that is not two different mixes.** The unscoped device removes both sets and the
    // scoped one removes only the rest, so the points between them are what the exempt comments bought - and the ratio of
    // the two per-comment values says whether the lane is doing the work or merely supplying most of the population.
    // **It is doing the work**: `1.30`, `1.12` and `1.46` times the rest, which is why the refusal is about the lane and
    // not about volume.
    for (const record of committed().records) {
      expect(record.decomposition.exemptValue).not.toBeNull();
      expect(record.decomposition.restValue).not.toBeNull();
      expect(record.decomposition.ratio).toBeGreaterThan(1.0);
      expect(record.decomposition.unscopedRemoved).toBe(
        record.removed.comments + record.exemptKept.comments,
      );
    }
    const ratios = committed().records.map((record) => record.decomposition.ratio ?? 0);
    expect(Math.max(...ratios)).toBeGreaterThan(1.4);
  });
});

describe('the rule can ship, or it is a preference wearing a rule’s clothes', () => {
  it('ships a population whose ungrounded comments are lanes the requirement can judge', () => {
    // Forty rows of ungrounded `bug` comments and ten carrying one ungrounded design remark: the scoped device removes 120
    // comments where the unscoped one removes 130, and keeps 0.77 of the gain - so the same rule that refused the pool
    // ships this. **The verdict is the arithmetic and not the instrument's mood.**
    const result = reading({ spread: 40, design: 10 });
    expect(result.decision.shippable).toBe(true);
    expect(result.decision.because).toEqual([]);
    expect(result.records[0]?.retention).toBeGreaterThan(LANE_RULE.retentionFloor);
  });

  it('refuses the same population once the exempt lane is most of what there is to remove', () => {
    // **The pool's shape, in miniature**: ten rows of each, so half the removals are design remarks. Retention falls under
    // the floor and the verdict flips - on the same rule and the same arithmetic.
    const result = reading({ spread: 10, design: 10 });
    expect(result.decision.shippable).toBe(false);
    expect(result.decision.because).toEqual(['the exemption keeps at least half the device']);
  });
});

describe('the identities a published reading has to satisfy', () => {
  const clone = (): LaneReading => JSON.parse(JSON.stringify(committed())) as LaneReading;

  it('accepts the committed reading', () => {
    expect(assertGroundedLane(committed())).toMatch(/grounded lane green: 3 records/u);
  });

  it('refuses a reading that removes a lane it exempted', () => {
    const broken = clone();
    const record = broken.records[0];
    if (record === undefined) throw new Error('no record');
    Object.assign(record.removed.byCategory[0] ?? {}, { name: 'architecture' });
    expect(() => assertGroundedLane(broken)).toThrow(/comments it exempted/u);
  });

  it('refuses a retention that is not the ratio of its own two deltas', () => {
    const broken = clone();
    const record = broken.records[0];
    if (record === undefined || record.retention === null) throw new Error('no record');
    Object.assign(record, { retention: record.retention + 0.2 });
    expect(() => assertGroundedLane(broken)).toThrow(/retention its own two deltas deny/u);
  });

  it('refuses a verdict that is not the conjunction of its conditions', () => {
    const broken = clone();
    Object.assign(broken.decision, { shippable: true });
    expect(() => assertGroundedLane(broken)).toThrow(/not the conjunction/u);
  });

  it('refuses a scoped arm that keeps less than the unscoped one', () => {
    // **The scoped arm is a superset by construction**, so a record where it emits fewer comments is a record built by
    // something other than this instrument.
    const broken = clone();
    const record = broken.records[0];
    if (record === undefined) throw new Error('no record');
    Object.assign(record.scoped.point, { emitted: record.unscoped.point.emitted - 1 });
    expect(() => assertGroundedLane(broken)).toThrow(/superset by construction/u);
  });

  it('refuses fewer than three records, a wrong version, and a published arm about other rows', () => {
    const short = clone();
    Object.assign(short, { records: short.records.slice(0, 2) });
    expect(() => assertGroundedLane(short)).toThrow(/anecdote/u);

    const wrong = clone();
    Object.assign(wrong, { version: 'aacr-grounded-lane-v2' });
    expect(() => assertGroundedLane(wrong)).toThrow(/not this file's version/u);
  });

  it('refuses a published arm whose row count moved', () => {
    const broken = clone();
    const record = broken.published?.records[0];
    if (broken.published === null || record === undefined) throw new Error('no published arm');
    Object.assign(record, { rows: record.rows + 1 });
    expect(() => assertGroundedLane(broken)).toThrow(/rows in this file/u);
  });

  it('states the rule it was computed against, and freezes it', () => {
    // **The pre-registration is data, not prose**: a rule edited after the verdict would have to change this object, and
    // the artifact's bytes carry it.
    expect(LANE_RULE.name).toBe('grounded-gate-lane-v1');
    expect(LANE_RULE.except).toEqual(['architecture']);
    expect(LANE_RULE.retentionFloor).toBe(0.5);
    expect(LANE_RULE.signTestCeiling).toBe(0.05);
    expect(LANE_RULE.f1Floor).toBe(-0.005);
    expect(Object.isFrozen(LANE_RULE)).toBe(true);
    expect(committed().rule).toEqual({ ...LANE_RULE });
  });

  it('refuses a shipping question filed as answered', () => {
    // **`measured` is the only status a reading from committed artifacts may carry.** A verdict that said `shipped` on the
    // round that first measured it would be the §266 defect in a new field: a claim outliving the evidence it was written
    // about.
    const filed = clone();
    Object.assign(filed.admissibility, { status: 'shipped', confirmedOn: '48485564269' });
    expect(() => assertGroundedLane(filed)).toThrow(/published as shipped/u);
  });
});

describe('the shipping question, stated apart from the repair question', () => {
  it('answers yes on the same three records that refuse the repair', () => {
    // **Two questions, two answers, and neither is the other's.** The repair keeps a minority of the unscoped device's
    // gain; the shipping question is whether the scoped step wins the cell §270 was aimed at without deleting a lane, and
    // the only board where the competitor is measured says `P 0.4936` against `0.4883`.
    const result = committed();
    expect(result.admissibility.status).toBe('measured');
    expect(result.admissibility.confirmedOn).toBeNull();
    expect(result.admissibility.conditions.map((condition) => condition.name)).toEqual([
      'every record gains precision',
      'no record loses more F1 than the floor',
      'no removed comment is in an exempt lane',
      'the rows it moves are not the coin it is compared to',
    ]);
    expect(result.admissibility.conditions.every((condition) => condition.passes)).toBe(true);
    expect(result.decision.shippable).toBe(false);
  });

  it('names the pool figure the competitor cell turns on', () => {
    // **The number the campaign was aimed at**, computed here from the record rather than quoted: the scoped arm's
    // precision on the 161 shared rows is what a reader compares to the competitor's `0.4883`.
    const pool = committed().records[0];
    expect(pool).toBeDefined();
    // **The pool moved with the record**: the 2026-12-23 merge (R-320, §350) grew the shared rows to 170 and the
    // shipped arms' precision rose to 0.4918, above the competitor's 0.4883 at the time the device was priced. The
    // shipping claim still rests on the scoped arm clearing both the base arm and the competitor cell, so the guards
    // are the scoped arm above the base, and the base still above the competitor the original sentence named.
    expect(pool?.scoped.point.precision).toBeGreaterThan(pool?.base.precision ?? 0);
    expect(pool?.base.precision).toBeGreaterThan(0.4883);
  });
});

describe('every identity in the reading is one a doctored copy can fail', () => {
  // **An assertion no case can reach has a typo for a failure mode.** Each entry below breaks one identity and names the
  // message it must produce; a branch that stops being reachable therefore stops being asserted, which is the price of
  // writing the reading's arithmetic down twice.
  const clone = (): LaneReading =>
    JSON.parse(JSON.stringify(committed())) as unknown as LaneReading;
  const pool = (reading: LaneReading) => {
    const record = reading.records[0];
    if (record === undefined) throw new Error('no record');
    return record;
  };

  it('refuses an arm whose F1 its own counts deny', () => {
    const broken = clone();
    Object.assign(pool(broken).scoped.point, { f1: 0.9 });
    expect(() => assertGroundedLane(broken)).toThrow(/F1 its own counts deny/u);
  });

  it('refuses a removal that claims more credited comments than it removed', () => {
    const broken = clone();
    const record = pool(broken);
    Object.assign(record.removed, { claimants: record.removed.comments + 1 });
    expect(() => assertGroundedLane(broken)).toThrow(/claims more credited/u);
  });

  it('refuses a credit loss larger than the claimants that could have caused it', () => {
    const broken = clone();
    const record = pool(broken);
    Object.assign(record.removed, { creditsLost: record.removed.claimants + 1 });
    expect(() => assertGroundedLane(broken)).toThrow(/credits to/u);
  });

  it('refuses a split that does not rebuild the unscoped delta', () => {
    const broken = clone();
    Object.assign(pool(broken).decomposition, { restValue: 0.05 });
    expect(() => assertGroundedLane(broken)).toThrow(/do not rebuild it/u);
  });

  it('refuses a comment count that does not account for what the two arms differ by', () => {
    const broken = clone();
    const record = pool(broken);
    Object.assign(record, { kept: record.kept + 1 });
    expect(() => assertGroundedLane(broken)).toThrow(/and exempts/u);
  });

  it('refuses a row count that is not the number of rows moved', () => {
    const broken = clone();
    const record = pool(broken);
    Object.assign(record.perRow, { better: record.perRow.better + 1 });
    expect(() => assertGroundedLane(broken)).toThrow(/not its row count/u);
  });

  it('refuses a pooled sign test that is not the sum of the records', () => {
    const broken = clone();
    Object.assign(broken.pooled, { better: broken.pooled.better + 1 });
    expect(() => assertGroundedLane(broken)).toThrow(/not the sum of the records/u);
  });

  it('refuses a published arm that names a record this file does not have', () => {
    const broken = clone();
    const record = broken.published?.records[0];
    if (record === undefined) throw new Error('no published arm');
    Object.assign(record, { name: 'somewhere-else' });
    expect(() => assertGroundedLane(broken)).toThrow(/which is not a record/u);
  });

  it('refuses a published arm whose delta moved', () => {
    const broken = clone();
    const record = broken.published?.records[0];
    if (record === undefined) throw new Error('no published arm');
    Object.assign(record, { precision: 0.99 });
    expect(() => assertGroundedLane(broken)).toThrow(/unscoped here/u);
  });

  it('refuses a verdict that stops stating one of its conditions', () => {
    const broken = clone();
    Object.assign(broken.decision, { conditions: broken.decision.conditions.slice(0, -1) });
    expect(() => assertGroundedLane(broken)).toThrow(/does not state the condition/u);
  });

  it('refuses a verdict whose condition disagrees with the records', () => {
    const broken = clone();
    const condition = broken.decision.conditions[0];
    if (condition === undefined) throw new Error('no condition');
    Object.assign(condition, { passes: !condition.passes });
    expect(() => assertGroundedLane(broken)).toThrow(/and the records say/u);
  });

  it('refuses a reading that states no shipping question, or states one loosely', () => {
    const absent = clone();
    Object.assign(absent, { admissibility: undefined });
    expect(() => assertGroundedLane(absent)).toThrow(/no shipping question/u);

    const short = clone();
    Object.assign(short.admissibility, {
      conditions: short.admissibility.conditions.slice(0, -1),
    });
    expect(() => assertGroundedLane(short)).toThrow(/shipping question does not state/u);

    const loose = clone();
    const condition = loose.admissibility.conditions[0];
    if (condition === undefined) throw new Error('no condition');
    Object.assign(condition, { passes: !condition.passes });
    expect(() => assertGroundedLane(loose)).toThrow(/the shipping question says/u);
  });
});

describe('the CLI the workflow runs', () => {
  it('writes the committed bytes, and refuses a tampered copy instead of overwriting it', () => {
    // **The job is two invocations of this file**, so the branches it takes are the branches that matter: `--out` writes,
    // `--check` compares, `--assert` re-reads. A path that only the workflow takes and no test does is a path nobody has
    // run before the Runner does.
    const directory = mkdtempSync(join(tmpdir(), 'grounded-lane-'));
    const out = join(directory, 'reading.json');
    execFileSync(
      process.execPath,
      [
        'scripts/aacr-grounded-lane.mjs',
        '--out',
        out,
        '--check',
        'benchmarks/aacr-grounded-lane.json',
        '--assert',
        'benchmarks/aacr-grounded-lane.json',
      ],
      { encoding: 'utf8' },
    );
    expect(readFileSync(out, 'utf8')).toBe(
      readFileSync('benchmarks/aacr-grounded-lane.json', 'utf8'),
    );

    const tampered = join(directory, 'tampered.json');
    writeFileSync(
      tampered,
      readFileSync('benchmarks/aacr-grounded-lane.json', 'utf8').replace(
        '"comments": 22',
        '"comments": 21',
      ),
    );
    expect(() =>
      execFileSync(process.execPath, ['scripts/aacr-grounded-lane.mjs', '--check', tampered], {
        encoding: 'utf8',
        stdio: 'pipe',
      }),
    ).toThrow();
  });
});
