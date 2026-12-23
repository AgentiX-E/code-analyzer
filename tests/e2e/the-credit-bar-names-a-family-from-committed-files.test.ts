/**
 * **As a researcher, I read which family can pay the credit bar from the committed files, not from a claim.**
 *
 * The unit suite drives the arithmetic over fixtures. This case runs the real command on the committed price and
 * anatomy - the hand-read sample of forty at-line seats, stratified by the three at-line context populations - and
 * checks that the committed aim is reproduced byte for byte, that every family's estimate, bounds and conversion
 * agree with an independent recomputation of `Σ_h N_h · m_h / n_h` and the bar, and that moving the price moves the
 * aim rather than leaving it intact.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'aacr-credit-aim.mjs');
const PRICE = join(ROOT, 'benchmarks', 'aacr-credit-price.json');
const ANATOMY = join(ROOT, 'benchmarks', 'aacr-absent-anatomy.json');
const COMMITTED = join(ROOT, 'benchmarks', 'aacr-credit-aim.json');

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

/** The Wilson interval the anatomy publishes, recomputed here so the bound is not the script's own answer. */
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

describe('the credit bar names a family from committed files', () => {
  it('reproduces the committed reading byte for byte and asserts it', () => {
    const check = run([...base, '--check', COMMITTED]);
    expect(check.status).toBe(0);
    expect(check.stdout).toContain('is the recomputation, byte for byte (idem)');

    const asserted = run([...base, '--assert', COMMITTED]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('credit aim green');
  });

  it('agrees with an independent recomputation of every family estimate, bound and conversion', () => {
    const reading = read(COMMITTED);
    const price = read(PRICE);
    const anatomy = read(ANATOMY);

    const emitted = price.incumbent.emitted as number;
    const tp = price.incumbent.tp as number;
    const goldens = price.rowSet.goldens as number;
    const target = price.target as number;
    expect(reading.target).toBe(target);
    expect(reading.target).toBe(0.4362);
    expect(reading.foldCreditsRequired).toBe(35);

    const atLine = (anatomy.byReach as { name: string; count: number }[]).find(
      (row) => row.name === 'at-line',
    )?.count as number;
    const populations = (
      anatomy.byReachAndContext as { reach: string; axis: string; count: number }[]
    )
      .filter((row) => row.reach === 'at-line')
      .map((row) => [row.axis, row.count] as const);
    const strata = anatomy.sample.strata as { context: string; size: number }[];
    const seats = anatomy.sample.rows as { context: string; family: string; relation: string }[];
    expect(reading.rowSet.atLine).toBe(atLine);
    expect(reading.rowSet.sample).toBe(seats.length);
    expect(populations.reduce((total, [, count]) => total + count, 0)).toBe(atLine);

    const estimate = (match: (seat: { family: string; relation: string }) => boolean) => {
      let estimate = 0;
      let low = 0;
      let high = 0;
      for (const [context, population] of populations) {
        const size = strata.find((stratum) => stratum.context === context)?.size as number;
        const count = seats.filter((seat) => seat.context === context && match(seat)).length;
        const bounds = wilson(count, size);
        estimate += (population * count) / size;
        low += population * bounds.low;
        high += population * bounds.high;
      }
      return { estimate: tenth(estimate), low: tenth(low), high: tenth(high) };
    };

    let familySeats = 0;
    for (const aim of reading.aims as {
      family: string;
      seats: number;
      estimate: number;
      low: number;
      high: number;
      extraComments: number;
      commentsAfter: number;
      creditsRequired: number;
      conversion: number;
      reachable: boolean;
    }[]) {
      const expected = estimate((seat) => seat.family === aim.family);
      expect(aim.estimate).toBe(expected.estimate);
      expect(aim.low).toBe(expected.low);
      expect(aim.high).toBe(expected.high);
      expect(aim.seats).toBe(seats.filter((seat) => seat.family === aim.family).length);
      familySeats += aim.seats;

      const extra = Math.round(expected.estimate);
      expect(aim.extraComments).toBe(extra);
      expect(aim.commentsAfter).toBe(emitted + extra);
      const needed = Math.max(
        0,
        Math.ceil((Math.round(target * 10_000) * (emitted + extra + goldens)) / 20_000) - tp,
      );
      expect(aim.creditsRequired).toBe(needed);
      expect(aim.conversion).toBe(rate(needed / extra));
      expect(aim.reachable).toBe(needed <= extra);
    }
    expect(familySeats).toBe(seats.length);

    const same = estimate((seat) => seat.relation === 'same');
    expect(reading.sameClaim.estimate).toBe(same.estimate);
    expect(reading.sameClaim.low).toBe(same.low);
    expect(reading.sameClaim.high).toBe(same.high);
    expect(reading.sameClaim.seats).toBe(seats.filter((seat) => seat.relation === 'same').length);
    expect(reading.sameClaim.clearsAtPoint).toBe(same.estimate >= reading.foldCreditsRequired);
    expect(reading.sameClaim.clearsAtLow).toBe(same.low >= reading.foldCreditsRequired);
    expect(reading.aims.length).toBeGreaterThan(0);
  });

  it('moves when the price moves, so the aim is read from the price file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'credit-aim-e2e-'));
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

    const out = join(directory, 'aim.json');
    expect(run(['--price', stepped, '--anatomy', ANATOMY, '--out', out]).status).toBe(0);
    const moved = read(out);
    expect(moved.target).toBe(target);
    expect(moved.foldCreditsRequired).toBe(fold);
    expect(moved.aims[0].creditsRequired).toBeGreaterThanOrEqual(
      read(COMMITTED).aims[0].creditsRequired,
    );
  });
});
