/**
 * **A device's pre-registered price is the pooled mean over every committed Martian record, not one record's re-cut.**
 *
 * R-313 pre-registered the corroborated gate on a single record's re-cut (the R-312 shipped matrix, agreement >= 2:
 * all F1 0.4145 / Core 0.4150) and the paid confirmation read 0.3546 / 0.3480. The single record was the best draw of
 * the four the repository already held, and its price over-predicted the fresh sample by nearly six points. **The
 * pooled price over those four records is 35.58 / 34.85**, and the confirmation matched it to 0.12 points (all) and
 * 0.05 (Core) - so this file holds the instrument to the standard the next pre-registration needs:
 *
 *   1. the pooled price is the mean of a cut's per-record score, computed by one implementation over the committed
 *      matrices (`benchmarks/martian-judge-matrix.json`, `martian-pool-matrix.json`, `martian-wide-pool-matrix.json`,
 *      `martian-defect-shape-pool-matrix.json`) with the confirmation record (`*-corroborated.json`) held out;
 *   2. the confirmation record reproduces that prediction;
 *   3. threshold 3 is rejected by the pooled price (it reads 38.46 on the confirmation record - the highest of the
 *      five - while pooling at 35.68 / 35.25, within noise of threshold 2);
 *   4. the one non-negative cut across all five records (agreement >= 2 excluding the testing and performance lanes)
 *      gains +0.77 / +0.72 points on average, below the promotion rule's 2.81-point floor;
 *   5. the gate-before-budget order restores ten corroborated candidates in the confirmation run's own pre-cap pool
 *      (250 posted -> 260), and the profile still spends its own budget.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CORROBORATED_EMISSION_STEPS } from '../../../packages/intelligence/src/review/emission-policy.js';
import {
  POOLED_CUTS,
  POOLED_RECORDS,
  PRE_CONFIRMATION_RECORDS,
  goldenCategoriesOf,
  priceCut,
  refillOf,
} from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const readJson = (relative: string): unknown =>
  JSON.parse(readFileSync(join(ROOT, relative), 'utf8'));

const categories = goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments'));
const cutOf = (key: string) => {
  const cut = POOLED_CUTS.find((entry) => entry.key === key);
  if (cut === undefined) throw new Error(`no cut named ${key}`);
  return cut;
};
const points = new Map(
  POOLED_RECORDS.map((record) => [
    record.name,
    Object.fromEntries(
      POOLED_CUTS.map((cut) => [cut.key, priceCut(readJson(record.matrix), categories, cut)]),
    ),
  ]),
);
const rowsOf = (key: string) =>
  POOLED_RECORDS.map((record) => {
    const priced = points.get(record.name)?.[key];
    if (priced === undefined) throw new Error(`no price for ${record.name}/${key}`);
    return priced;
  });
const meanOf = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

describe('a pooled price is the expectation a device must beat', () => {
  it('prices the four pre-confirmation records at 35.58 / 34.85 for agreement >= 2, and the confirmation matches', () => {
    const rows = rowsOf('agreement-2');
    const preAll = meanOf(rows.slice(0, PRE_CONFIRMATION_RECORDS).map((row) => row.f1 * 100));
    const preCore = meanOf(rows.slice(0, PRE_CONFIRMATION_RECORDS).map((row) => row.coreF1 * 100));
    expect(preAll).toBeCloseTo(35.58, 1);
    expect(preCore).toBeCloseTo(34.85, 1);
    // **The held-out confirmation record**: the paid run's own reading, computed here rather than typed.
    const confirmation = rows[PRE_CONFIRMATION_RECORDS];
    if (confirmation === undefined) throw new Error('the confirmation record is not priced');
    expect(confirmation.f1 * 100).toBeCloseTo(35.46, 2);
    expect(confirmation.coreF1 * 100).toBeCloseTo(34.8, 2);
    expect(Math.abs((confirmation.f1 - preAll / 100) * 100)).toBeLessThan(0.2);
    expect(Math.abs((confirmation.coreF1 - preCore / 100) * 100)).toBeLessThan(0.2);
  });

  it('rejects threshold 3: the in-sample 38.46 is the highest draw of five, pooling at 35.68 / 35.25', () => {
    // **The §337 decision was made on the five-record register** (the four pre-confirmation records plus the R-313
    // confirmation), so that register is what the refusal is pinned to. The sixth record (R-314 refill) is priced too
    // and does not clear the refusal: it pools to 36.36 / 36.00, +0.43 / +0.61 points over threshold 2, inside noise.
    const register = (key: string) => rowsOf(key).slice(0, PRE_CONFIRMATION_RECORDS + 1);
    const strict = register('agreement-3');
    const pooled = meanOf(strict.map((row) => row.f1 * 100));
    const loose = meanOf(register('agreement-2').map((row) => row.f1 * 100));
    expect(pooled).toBeCloseTo(35.68, 1);
    expect(meanOf(strict.map((row) => row.coreF1 * 100))).toBeCloseTo(35.25, 1);
    // **No robust gain over threshold 2**: well inside one resolution unit, and the confirmation record's own 38.46
    // sits more than two points above the pooled mean it is a draw from.
    expect(pooled - loose).toBeLessThan(1);
    const inSample = strict[PRE_CONFIRMATION_RECORDS];
    if (inSample === undefined) throw new Error('no confirmation row');
    expect(inSample.f1 * 100 - pooled).toBeGreaterThan(2);
    const strictAll = rowsOf('agreement-3');
    const refillRow = strictAll[PRE_CONFIRMATION_RECORDS + 1];
    if (refillRow === undefined) throw new Error('the refill record is not priced');
    expect(refillRow.f1 * 100).toBeCloseTo(39.77, 1);
    const pooledAll = meanOf(strictAll.map((row) => row.f1 * 100));
    const looseAll = meanOf(rowsOf('agreement-2').map((row) => row.f1 * 100));
    expect(pooledAll).toBeCloseTo(36.36, 1);
    expect(meanOf(strictAll.map((row) => row.coreF1 * 100))).toBeCloseTo(36.0, 1);
    expect(pooledAll - looseAll).toBeLessThan(1);
  });

  it('finds the lane-exclusion cut non-negative on every record and below the promotion floor', () => {
    const lean = rowsOf('agreement-2-lean');
    const loose = rowsOf('agreement-2');
    const deltasAll = lean.map((row, at) => (row.f1 - (loose[at]?.f1 ?? 0)) * 100);
    const deltasCore = lean.map((row, at) => (row.coreF1 - (loose[at]?.coreF1 ?? 0)) * 100);
    // **All six committed records, the R-314 refill included**: every delta is non-negative on both denominators.
    for (const delta of [...deltasAll, ...deltasCore]) expect(delta).toBeGreaterThan(-0.05);
    // The five-record register §337 priced, then the six-record mean once the refill record is included.
    expect(meanOf(deltasAll.slice(0, 5))).toBeCloseTo(0.77, 1);
    expect(meanOf(deltasCore.slice(0, 5))).toBeCloseTo(0.72, 1);
    expect(meanOf(deltasAll)).toBeCloseTo(0.79, 1);
    expect(meanOf(deltasCore)).toBeCloseTo(0.76, 1);
    // **Below the rule the repository promotes by**: a mean gain under one point is a direction, not a device that
    // clears the 2.81-point resolution floor.
    const rule = readJson('packages/intelligence/config/promotion-rule.json') as {
      minimumDelta: number;
    };
    expect(meanOf(deltasAll) / 100).toBeLessThan(rule.minimumDelta);
  });

  it('counts the ten corroborated candidates the gate-first order restores in the confirmation pool', () => {
    const precap = readJson('benchmarks/martian-precap-corroborated.json');
    const refill = refillOf(precap, { budget: 12, agreementMin: 2 });
    expect(refill).toEqual({ pool: 609, emitted: 250, admitted: 260, gateFirst: 260, refill: 10 });
    // **Threshold 3's re-fill is smaller**: 170 admitted, five of them beyond the old order's emitted set.
    expect(refillOf(precap, { budget: 12, agreementMin: 3 })).toEqual({
      pool: 609,
      emitted: 250,
      admitted: 170,
      gateFirst: 170,
      refill: 5,
    });
  });

  it('reads its threshold and its budget from the product profile it prices', () => {
    const threshold = CORROBORATED_EMISSION_STEPS.find((step) => step.kind === 'require-agreement');
    const budget = CORROBORATED_EMISSION_STEPS.find((step) => step.kind === 'budget');
    if (threshold?.kind !== 'require-agreement') throw new Error('no agreement step');
    if (budget?.kind !== 'budget') throw new Error('no budget step');
    expect(cutOf('agreement-2').agreementMin).toBe(threshold.min);
    // **The re-fill budget the script is called with** - the profile's own twelve, not a second number.
    expect(budget.k).toBe(12);
  });
});
