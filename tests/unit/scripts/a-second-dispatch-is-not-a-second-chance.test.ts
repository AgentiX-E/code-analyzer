// **A second dispatch is a larger slice, not a second chance.**
//
// §273's forty-six rows produced eight movers and `p 0.0703`, and §273.6 answered the refusal with a hundred rows rather
// than with a lower ceiling. That answer creates the one failure mode this file exists to prevent: **two dispatches that
// are pooled after the first refused**, which would let a rule clear its ceiling on a population it chose while appearing
// to clear it on a population it did not.
//
// **The design is therefore asymmetric on purpose**, and the asymmetry is the test:
//
// - `conditions` are stated over the **newest** dispatch alone, so `confirmedOn` is a run id only when one run cleared the
//   ceiling by itself;
// - `pooled` is published beside it as a **sensitivity figure** with its own four conditions, so a reader who wants the
//   effect at the resolution both slices supply can have it;
// - `pooled.holds` is a boolean that **cannot** reach `confirmedOn`, and the assertion refuses a reading that routes it
//   there.
//
// The synthetic artifacts below are small enough to compute by hand: each row carries one grounded comment on the golden's
// line and one ungrounded comment elsewhere, so the scoped device removes exactly one comment per row, every row moves up,
// and `p` follows the binomial on the row count.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  assertGroundedConfirm,
  groundedConfirm,
  HELD_OUT_PATHS,
} from '../../../scripts/aacr-grounded-confirm.mjs';
import { confirmGroundedLane } from '../../../scripts/aacr-grounded-lane.mjs';

import type { ConfirmReading } from '../../../scripts/aacr-grounded-confirm.d.mts';

/**
 * **A record whose scoped device improves every row.**
 *
 * One golden per row, one grounded comment on it and one ungrounded comment off it: the shipped cut keeps both, the scoped
 * device keeps the grounded one, so every row gains and `better` equals the row count. The budget is high enough that the
 * cut is the identity, which keeps the arithmetic on the device rather than on the cap.
 */
function synthetic(rows: number, tag: string): any {
  const rankedFindings: any[] = [];
  const byPullRequest: any[] = [];
  for (let at = 0; at < rows; at += 1) {
    const pr = `https://github.com/synthetic/repo/pull/${tag}${String(at)}`;
    byPullRequest.push({ pr, goldens: 1, covered: [0], emitted: 2, shippedEmitted: 2 });
    rankedFindings.push({
      pr,
      path: 'src/a.ts',
      startLine: 1,
      endLine: 1,
      severity: 'high',
      category: 'bug',
      lane: 'architecture',
      score: 0.9,
      actionable: true,
      features: {
        grounded: true,
        quotesDiff: true,
        namesSymbol: true,
        proposesChange: true,
        hedged: false,
        agreement: 1,
        severity: 'high',
        lane: 'architecture',
      },
      why: [],
      which: 'agentix-e',
      text: `the grounded remark on row ${String(at)}`,
      /** **The credit**, which is what `pointOf` reads: a finding without it is a comment nobody counted. */
      matchedGoldens: [0],
    });
    rankedFindings.push({
      pr,
      path: 'src/a.ts',
      startLine: 99,
      endLine: 99,
      severity: 'low',
      category: 'bug',
      lane: 'architecture',
      score: 0.1,
      actionable: false,
      features: {
        grounded: false,
        quotesDiff: false,
        namesSymbol: false,
        proposesChange: false,
        hedged: false,
        agreement: 1,
        severity: 'low',
        lane: 'architecture',
      },
      why: ['no quoted code from the added lines'],
      which: 'agentix-e',
      text: `the ungrounded remark on row ${String(at)}`,
      matchedGoldens: [],
    });
  }
  return {
    provenance: {
      runId: `synthetic-${tag}`,
      startedAt: '2026-12-12T00:00:00Z',
      finishedAt: '2026-12-12T01:00:00Z',
    },
    coverage: { protocol: 'synthetic-confirm-v1', byPullRequest, coveredTotal: rows },
    pullRequestArm: { budgetPerPullRequest: 40 },
    rankedFindings,
    corpusVersion: 'synthetic-confirm-v1',
  };
}

const committed = (): ConfirmReading =>
  JSON.parse(readFileSync('benchmarks/aacr-grounded-confirm.json', 'utf8')) as ConfirmReading;

describe('two dispatches, and the verdict that stays on one of them', () => {
  it('states its conditions over exactly one dispatch, never over the pool', () => {
    // **The condition that keeps the asymmetry real.** A `value` array of length two would mean the verdict was pooled, and
    // a pooled verdict is what §273.6 could have bought by accident.
    for (const condition of committed().conditions) expect(condition.value).toHaveLength(1);
    // The pooled block states its own conditions separately, and there are four of them too.
    expect(committed().pooled.conditions).toHaveLength(4);
    expect(committed().pooled.conditions.map((condition) => condition.name)).toEqual(
      committed().conditions.map((condition) => condition.name),
    );
  });

  it('rebuilds the pool from the records it names', () => {
    const reading = committed();
    const rows = reading.records.reduce((sum, one) => sum + one.rows, 0);
    const better = reading.records.reduce((sum, one) => sum + one.perRow.better, 0);
    const worse = reading.records.reduce((sum, one) => sum + one.perRow.worse, 0);
    expect(reading.pooled.rows).toBe(rows);
    expect(reading.pooled.better).toBe(better);
    expect(reading.pooled.worse).toBe(worse);
    // **The pooled p can only sharpen the newest dispatch's**, because more rows is more draws: a pool that read weaker
    // than one of its members would be a pool of a different question.
    expect(reading.pooled.p).toBeLessThanOrEqual(reading.conditions[3]?.value[0] as number);
  });

  it('never lets a pooled pass fill `confirmedOn`', () => {
    // **The scenario §273.6 made possible**: two dispatches that each miss the ceiling pair into a pool that clears it.
    // Four rows move up on each and none down, so the pool is `8 / 0` (`p 0.0078`) and neither dispatch is (`p 0.1250`).
    const reading = confirmGroundedLane({
      records: [synthetic(4, 'a'), synthetic(4, 'b')],
    });
    expect(reading.pooled.holds).toBe(true);
    expect(reading.pooled.p).toBeLessThan(0.05);
    expect(reading.holds).toBe(false);
    expect(reading.confirmedOn).toBeNull();
    // And the assertion accepts it: the state is the design, so it is not an error to be reported.
    expect(() => assertGroundedConfirm(reading)).not.toThrow();
  });

  it('refuses to build a family whose first dispatch already answered', () => {
    // **The rule the pooling exists to work around, applied before the pooling.** Twelve improving rows confirm on the
    // first look, so a second dispatch beside it is a second family - and the reading refuses to be constructed rather
    // than publishing a pool that would look like the pair's evidence.
    expect(() => confirmGroundedLane({ records: [synthetic(12, 'a'), synthetic(3, 'b')] })).toThrow(
      /a dispatch after a verdict is a new family/u,
    );
  });

  it('fills `confirmedOn` when the newest dispatch clears the ceiling by itself', () => {
    const reading = confirmGroundedLane({ records: [synthetic(3, 'c'), synthetic(12, 'd')] });
    expect(reading.holds).toBe(true);
    expect(reading.confirmedOn).toBe('synthetic-d');
    expect(reading.runId).toBe('synthetic-d');
    expect(reading.records.map((one) => one.runId)).toEqual(['synthetic-c', 'synthetic-d']);
  });

  it('refuses a reading that routes the pooled verdict into the field', () => {
    // **An open family whose pool clears and whose newest look does not**, which is the exact state the field must not
    // receive: two dispatches at `4 / 0`, so the pool is `8 / 0` and each dispatch alone is `0.1250`.
    const doctored = structuredClone(
      confirmGroundedLane({ records: [synthetic(4, 'e'), synthetic(4, 'f')] }),
    ) as any;
    doctored.confirmedOn = doctored.runId;
    expect(() => assertGroundedConfirm(doctored)).toThrow(/filed as/u);
  });

  it('refuses a pooled block that does not rebuild from its dispatches', () => {
    const doctored = structuredClone(committed()) as any;
    doctored.pooled.better += 1;
    expect(() => assertGroundedConfirm(doctored)).toThrow(/does not rebuild/u);
  });

  it('refuses a pooled p its own counts deny', () => {
    const doctored = structuredClone(committed()) as any;
    doctored.pooled.p = 0.01;
    expect(() => assertGroundedConfirm(doctored)).toThrow(/p its own counts deny/u);
  });

  it('refuses a confirmation that names no dispatch', () => {
    expect(() => confirmGroundedLane({})).toThrow(/needs at least one dispatch/u);
  });

  it('keeps the earlier dispatch readable, so §273’s refusal is not overwritten by this round', () => {
    const reading = committed();
    const first = reading.records[0];
    expect(first?.runId).toBe('48980417269');
    expect(first?.rows).toBe(46);
    expect(first?.perRow.better).toBe(7);
    expect(first?.perRow.worse).toBe(1);
    expect(first?.perRow.p).toBe(0.0703);
  });

  it('is a function of its held-out artifacts, not of its own output', () => {
    const paths = (HELD_OUT_PATHS as readonly string[]).map((path) =>
      JSON.parse(readFileSync(path, 'utf8')),
    );
    expect(groundedConfirm({ records: paths })).toEqual(committed());
  });
});
