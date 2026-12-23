/**
 * **As a researcher, I read the credit bar a second way from the committed files, calibrated on the corpus category.**
 *
 * The unit suite drives the calibration over fixtures. This case runs the real command on the committed price and
 * anatomy - the at-line category populations, the at-line context populations and the hand-read sample of forty seats -
 * and checks that the committed calibration is reproduced byte for byte, that both arms of every family agree with an
 * independent recomputation of `Σ N · m / n` and the bar, that the verdict agreement the reading publishes is the one
 * its own arms give, and that moving the price moves the calibration rather than leaving it intact.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { FamilyCalibration } from '../../scripts/aacr-credit-calibrate.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'aacr-credit-calibrate.mjs');
const PRICE = join(ROOT, 'benchmarks', 'aacr-credit-price.json');
const ANATOMY = join(ROOT, 'benchmarks', 'aacr-absent-anatomy.json');
const COMMITTED = join(ROOT, 'benchmarks', 'aacr-credit-calibrate.json');

function run(args: string[]): { stdout: string; status: number; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return { stdout, status: 0, stderr: '' };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: failure.stdout ?? '',
      status: failure.status ?? 1,
      stderr: failure.stderr ?? '',
    };
  }
}

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const base = ['--price', PRICE, '--anatomy', ANATOMY];

/** The Wilson interval, recomputed here so no bound is the script's own answer. */
function wilson(successes: number, total: number): { low: number; high: number } {
  const z = 1.959963984540054;
  const p = successes / total;
  const denominator = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return {
    low: Math.max(0, (centre - spread) / denominator),
    high: Math.min(1, (centre + spread) / denominator),
  };
}

const tenth = (value: number) => Math.round(value * 10) / 10;
const rate = (value: number) => Math.round(value * 10_000) / 10_000;

describe('the credit bar is read a second way from committed files', () => {
  it('reproduces the committed calibration byte for byte and asserts it', () => {
    const check = run([...base, '--check', COMMITTED]);
    expect(check.status).toBe(0);
    expect(check.stdout).toContain('is the recomputation, byte for byte (idem)');

    const asserted = run([...base, '--assert', COMMITTED]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('credit calibrate green');
  });

  it('agrees with an independent recomputation of both arms, the shape and the verdict', () => {
    const reading = read(COMMITTED);
    const price = read(PRICE);
    const anatomy = read(ANATOMY);

    const emitted = price.incumbent.emitted as number;
    const tp = price.incumbent.tp as number;
    const goldens = price.rowSet.goldens as number;
    const target = price.target as number;
    expect(reading.target).toBe(target);
    expect(reading.foldCreditsRequired).toBe(
      Math.max(0, Math.ceil((Math.round(target * 10_000) * (emitted + goldens)) / 20_000) - tp),
    );

    const atLine = (anatomy.byReach as { name: string; count: number }[]).find(
      (row) => row.name === 'at-line',
    )?.count as number;
    const strata = anatomy.sample.strata as { context: string; size: number }[];
    const seats = anatomy.sample.rows as {
      context: string;
      category: string;
      family: string;
      relation: string;
    }[];
    expect(reading.rowSet.atLine).toBe(atLine);
    expect(reading.rowSet.sample).toBe(seats.length);
    expect(reading.unseen).toEqual(['security']);

    const categoryPopulation = new Map(
      (anatomy.byReachAndCategory as { reach: string; axis: string; count: number }[])
        .filter((row) => row.reach === 'at-line')
        .map((row) => [row.axis, row.count] as const),
    );
    const contextPopulation = new Map(
      (anatomy.byReachAndContext as { reach: string; axis: string; count: number }[])
        .filter((row) => row.reach === 'at-line')
        .map((row) => [row.axis, row.count] as const),
    );
    expect([...categoryPopulation.values()].reduce((sum, count) => sum + count, 0)).toBe(atLine);

    const estimateContext = (match: (seat: (typeof seats)[number]) => boolean) => {
      let value = 0;
      let low = 0;
      let high = 0;
      for (const [context, count] of contextPopulation) {
        const size = strata.find((stratum) => stratum.context === context)?.size as number;
        const hits = seats.filter((seat) => seat.context === context && match(seat)).length;
        const bounds = wilson(hits, size);
        value += (count * hits) / size;
        low += count * bounds.low;
        high += count * bounds.high;
      }
      return { estimate: tenth(value), low: tenth(low), high: tenth(high) };
    };
    const estimateCategory = (match: (seat: (typeof seats)[number]) => boolean) => {
      let value = 0;
      let low = 0;
      let high = 0;
      for (const [category, count] of categoryPopulation) {
        const size = seats.filter((seat) => seat.category === category).length;
        const hits = seats.filter((seat) => seat.category === category && match(seat)).length;
        const bounds = wilson(hits, size);
        value += (count * hits) / size;
        low += count * bounds.low;
        high += count * bounds.high;
      }
      return { estimate: tenth(value), low: tenth(low), high: tenth(high) };
    };

    const shape = (estimateValue: number) => {
      const extra = Math.round(estimateValue);
      const credits = Math.max(
        0,
        Math.ceil((Math.round(target * 10_000) * (emitted + extra + goldens)) / 20_000) - tp,
      );
      return {
        extraComments: extra,
        commentsAfter: emitted + extra,
        creditsRequired: credits,
        conversion: rate(credits / extra),
        reachable: credits <= extra,
      };
    };

    let familySeats = 0;
    for (const family of reading.families as FamilyCalibration[]) {
      const match = (seat: (typeof seats)[number]) => seat.family === family.family;
      const context = estimateContext(match);
      const category = estimateCategory(match);
      expect(family.seats).toBe(seats.filter(match).length);
      familySeats += family.seats;
      expect(family.context).toMatchObject({ ...context, ...shape(context.estimate) });
      expect(family.category).toMatchObject({ ...category, ...shape(category.estimate) });
      expect(family.verdictAgrees).toBe(
        Boolean(family.context.reachable) === Boolean(family.category.reachable),
      );
    }
    expect(familySeats).toBe(seats.length);
    expect(reading.families.length).toBeGreaterThan(0);
  });

  it('moves when the price moves, so the calibration is read from the price file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'credit-calibrate-e2e-'));
    const price = read(PRICE);
    const target = 0.44;
    const fold =
      Math.ceil(
        (Math.round(target * 10_000) * (price.incumbent.emitted + price.rowSet.goldens)) / 20_000,
      ) - price.incumbent.tp;
    const stepped = join(directory, 'price.json');
    writeFileSync(
      stepped,
      JSON.stringify({ ...price, target, fold: { ...price.fold, creditsRequired: fold } }),
    );
    const check = run(['--price', stepped, '--anatomy', ANATOMY, '--check', COMMITTED]);
    expect(check.status).toBe(1);
    expect(check.stderr).toContain('is not the recomputation');

    const out = join(directory, 'calibration.json');
    expect(run(['--price', stepped, '--anatomy', ANATOMY, '--out', out]).status).toBe(0);
    const moved = read(out);
    expect(moved.target).toBe(target);
    expect(moved.foldCreditsRequired).toBe(fold);
    expect(moved.families[0].category.creditsRequired).toBeGreaterThanOrEqual(
      read(COMMITTED).families[0].category.creditsRequired,
    );
  });
});
