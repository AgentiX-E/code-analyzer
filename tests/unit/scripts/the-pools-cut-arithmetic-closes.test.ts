// **A cut is arithmetic, and the pool can be asked about it without paying for a review.**
//
// The shipped point has been `drop:test+drop-path:test+budget:12` since it was chosen on a fifty-pull-request slice. The
// record now covers 161 of the pool's 196 pull requests, and the artifact already carries the verdict for every
// (finding, golden) pair - so **which cut of those verdicts scores best is a `$0` question**, and the answer is not the
// cut that ships.
//
// This suite guards the instrument that answers it, and it guards the two arithmetic identities the answer rests on:
//
// 1. **The claim identity.** A golden with a claimant is not a golden with a credit: the corpus awards one golden to one
//    comment, so `claimed = awarded + absorbed`, and the absorbed ones are the price of folding several concerns into a
//    comment that can only be counted once.
// 2. **The F1 identity.** Every point in the sweep publishes `2·tp/(emitted + goldens)` or it does not publish a figure:
//    an artifact whose counts deny its own headline is the defect this campaign keeps finding, and the cheapest place to
//    refuse it is here.
//
// **And the fold's share is not assumed.** Of the goldens absorbed at the shipped cut, the suite requires that the
// overwhelming majority sit on comments that actually carry more than one concern - if they did not, unfolding would be
// a re-attribution with no such text behind it, and the next paid device would be aimed at a cause that is not there.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertReading,
  poolOperatingPoint,
  SHIPPED_CUT,
  SWEEP_CUTS,
} from '../../../scripts/aacr-pool-operating-point.mjs';

const POOL = 'benchmarks/aacr-pool-196.json';
const BASELINE = 'benchmarks/aacr/competitor-baseline.json';
const READING = 'benchmarks/aacr-pool-operating-point.json';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

describe('the pool has an operating point, and the point is a function of two files', () => {
  it('recomputes the committed reading from the two committed files', () => {
    const computed = poolOperatingPoint({ pool: read(POOL), baseline: read(BASELINE) });
    expect(computed).toEqual(read(READING));
  });

  it('prints a reading that reproduces the committed file byte for byte', () => {
    // **The check a reviewer can run**, and the one that goes red when a record is merged or a pool re-ranked without the
    // figure it supports being re-derived.
    const out = execFileSync(
      process.execPath,
      [
        'scripts/aacr-pool-operating-point.mjs',
        '--pool',
        POOL,
        '--baseline',
        BASELINE,
        '--check',
        READING,
      ],
      { encoding: 'utf8' },
    );
    expect(out).toContain('idem');
  });

  it('refuses a committed file whose arithmetic its own counts deny', () => {
    const reading = read(READING);
    const tampered = {
      ...reading,
      sweep: reading.sweep.map((point: { f1: number }, at: number) =>
        at === 0 ? { ...point, f1: point.f1 + 0.0001 } : point,
      ),
    };
    const dir = mkdtempSync(join(tmpdir(), 'pool-op-'));
    const path = join(dir, 'reading.json');
    writeFileSync(path, `${JSON.stringify(tampered, null, 2)}\n`);
    expect(() =>
      execFileSync(
        process.execPath,
        [
          'scripts/aacr-pool-operating-point.mjs',
          '--pool',
          POOL,
          '--baseline',
          BASELINE,
          '--check',
          path,
        ],
        { encoding: 'utf8', stdio: 'pipe' },
      ),
    ).toThrow(/differ|not the recomputation/i);
  });

  it('closes the claim identity at the shipped cut', () => {
    // **`claimed = awarded + absorbed`, and the three numbers are counted from the artifact rather than asserted.** A
    // golden with a claimant that the matching did not award is a golden an existing comment already addresses; the
    // difference between the two readings is what the fold costs and what a cut can restore.
    const reading = read(READING);
    const shipped = reading.shipped;
    expect(shipped.claimedBeforeCut).toBe(shipped.awarded + shipped.foldAbsorbed + shipped.cutAway);
    expect(shipped.claimed).toBe(shipped.awarded + shipped.foldAbsorbed);
    expect(shipped.awarded).toBe(shipped.tp);
  });

  it('attributes the absorption to comments that carry more than one concern', () => {
    // **The cause, not the correlation.** Unfolding recovers a golden only where the comment it sits on is a numbered
    // list of concerns; a golden absorbed by a single-concern comment is a cross-match no emission policy can recover.
    const reading = read(READING);
    const { atFoldedComment, atSingleConcernComment } = reading.shipped.absorption;
    expect(atFoldedComment + atSingleConcernComment).toBe(reading.shipped.foldAbsorbed);
    expect(atFoldedComment / Math.max(reading.shipped.foldAbsorbed, 1)).toBeGreaterThan(0.9);
  });

  it('publishes no point whose own counts deny its headline', () => {
    const reading = read(READING);
    for (const point of [...reading.sweep, ...reading.unionCredit]) {
      expect(point.f1).toBeCloseTo((2 * point.tp) / (point.emitted + reading.rowSet.goldens), 4);
      expect(point.precision).toBeCloseTo(point.tp / Math.max(point.emitted, 1), 4);
      expect(point.recall).toBeCloseTo(point.tp / reading.rowSet.goldens, 4);
    }
  });

  it('chooses the cut out of sample, and names the fold majority', () => {
    // **The reason the choice is not fitting.** A cut picked by the maximum F1 on the rows it is reported on is a cut
    // chosen with the answer in hand; the honest figure is the one where each pull request is scored by the cut the
    // other 160 chose. The majority is published because a choice that varies by fold is a choice about the folds.
    const reading = read(READING);
    const { folds, majorityCut, majorityFolds, honest } = reading.choice;
    expect(folds).toBe(reading.rowSet.pullRequests);
    expect(SWEEP_CUTS).toContain(majorityCut);
    expect(majorityFolds / folds).toBeGreaterThan(0.9);
    expect(honest.f1).toBeGreaterThan(0);
    // The honest reading may not be quoted as better than the best in-sample point; it is the smaller of the two by
    // construction, and an instrument that reported otherwise would have scored the held-out rows twice.
    expect(honest.f1).toBeLessThanOrEqual(reading.sweep[0].f1 + 1e-12);
  });

  it('reads the shipped cut from the artifact rather than from a constant', () => {
    // **The shipped point in this file is the head-to-head's own figure**, because two arithmetics about one number is
    // the defect: if `likeForLike` starts cutting differently, this file must disagree with the comparison it cites.
    const reading = read(READING);
    const headToHead = read('benchmarks/aacr-head-to-head-pool.json');
    const ours = headToHead.sides[0] as { comments: number; f1: number };
    expect(reading.shipped.cut).toBe(SHIPPED_CUT);
    expect(reading.shipped.f1).toBeCloseTo(ours.f1, 4);
    expect(reading.shipped.emitted).toBe(ours.comments);
  });

  it('asserts the reading where a test can reach it, rather than in a heredoc', () => {
    // **The defect this replaces**: the identities used to be an inline script inside the workflow, and the rename of one
    // field left a `ReferenceError` in a line no test executed - the job went red after every check it ran had passed.
    // The same code now answers a test and the Runner.
    const reading = read(READING);
    const verdict = assertReading(reading, {
      headToHead: read('benchmarks/aacr-head-to-head-pool.json'),
    });
    expect(verdict).toContain('green');
    expect(verdict).toContain(reading.choice.majorityCut);
    expect(verdict).toContain(`the fold absorbs ${String(reading.shipped.foldAbsorbed)}`);
  });

  it('refuses a reading whose counts no longer add up', () => {
    const reading = read(READING);
    const broken = {
      ...reading,
      shipped: { ...reading.shipped, claimedBeforeCut: reading.shipped.claimedBeforeCut + 1 },
    };
    expect(() => assertReading(broken)).toThrow(/claim identity/);
  });

  it('refuses a point whose headline its own counts deny', () => {
    const reading = read(READING);
    const broken = {
      ...reading,
      sweep: reading.sweep.map((point: { f1: number }, at: number) =>
        at === 0 ? { ...point, f1: point.f1 + 0.01 } : point,
      ),
    };
    expect(() => assertReading(broken)).toThrow(/deny/);
  });
});
