/**
 * **As a researcher, I read the bar a credit-raising device must clear from the committed files, not from a claim.**
 *
 * The unit suite drives the arithmetic over fixtures. This case runs the real command on the committed pool, anatomy
 * and rule - the shipped cut at 999 comments / 492 credits on 1,415 goldens, the absent anatomy's 433 at-line / 180
 * elsewhere-on-file / 68 no-finding-on-file split, and the promotion rule's 0.0281 bar - and checks that the committed
 * reading is reproduced byte for byte, that its required credits agree with an independent recomputation of
 * `2·TP/(C+G) >= target` at each shape's comment count, and that moving the rule moves the reading rather than
 * leaving it intact.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'aacr-credit-price.mjs');
const POINT = join(ROOT, 'benchmarks', 'aacr-pool-operating-point.json');
const ANATOMY = join(ROOT, 'benchmarks', 'aacr-absent-anatomy.json');
const RULE = join(ROOT, 'packages', 'intelligence', 'config', 'promotion-rule.json');
const COMMITTED = join(ROOT, 'benchmarks', 'aacr-credit-price.json');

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
const base = ['--operating-point', POINT, '--anatomy', ANATOMY, '--rule', RULE];

describe('the credit bar a device must clear is read from committed files', () => {
  it('reproduces the committed reading byte for byte and asserts it', () => {
    const check = run([...base, '--check', COMMITTED]);
    expect(check.status).toBe(0);
    expect(check.stdout).toContain('is the recomputation, byte for byte (idem)');

    const asserted = run([...base, '--assert', COMMITTED]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('credit price green');
  });

  it('agrees with an independent recomputation of the bar at every shape', () => {
    const reading = read(COMMITTED);
    const point = read(POINT);
    const anatomy = read(ANATOMY);
    const rule = read(RULE);

    const goldens = point.rowSet.goldens as number;
    const emitted = point.shipped.emitted as number;
    const tp = point.shipped.tp as number;
    const target = Math.round((point.shipped.f1 + rule.minimumDelta) * 10_000) / 10_000;
    expect(reading.target).toBe(target);
    expect(reading.rowSet.absent).toBe(anatomy.rowSet.absent);

    const reaches = (anatomy.byReach as { name: string; count: number }[]).map(
      (row) => [row.name, row.count] as const,
    );
    const expected = [
      ['fold', 0],
      ...reaches.map(([name, count]) => [name, count] as const),
      ['all-absent', anatomy.rowSet.absent as number],
    ];
    expect(
      reading.shapes.map((shape: { reach: string; extraComments: number }) => [
        shape.reach,
        shape.extraComments,
      ]),
    ).toEqual(
      expected.map(([reach, extra]) => [reach === 'fold' ? 'existing comments' : reach, extra]),
    );
    for (const shape of reading.shapes as {
      extraComments: number;
      creditsRequired: number;
      commentsAfter: number;
    }[]) {
      const commentsAfter = emitted + shape.extraComments;
      const needed =
        Math.ceil((Math.round(target * 10_000) * (commentsAfter + goldens)) / 20_000) - tp;
      expect(shape.commentsAfter).toBe(commentsAfter);
      expect(shape.creditsRequired).toBe(Math.max(0, needed));
    }
    const fold = reading.shapes[0];
    const atLine = reading.shapes.find((shape: { reach: string }) => shape.reach === 'at-line');
    expect(fold.creditsRequired).toBe(34);
    expect(atLine.creditsRequired).toBe(129);
    expect(atLine.extraComments).toBe(433);
  });

  it('moves when the rule moves, so the bar is the rule and not a constant in the script', () => {
    const directory = mkdtempSync(join(tmpdir(), 'credit-price-e2e-'));
    const rule = read(RULE);
    const stepped = join(directory, 'rule.json');
    writeFileSync(stepped, JSON.stringify({ ...rule, minimumDelta: 0.06 }));
    const check = run([
      '--operating-point',
      POINT,
      '--anatomy',
      ANATOMY,
      '--rule',
      stepped,
      '--check',
      COMMITTED,
    ]);
    expect(check.status).toBe(1);
    expect(check.stderr).toContain('is not the recomputation');

    const out = join(directory, 'price.json');
    expect(
      run(['--operating-point', POINT, '--anatomy', ANATOMY, '--rule', stepped, '--out', out])
        .status,
    ).toBe(0);
    const moved = read(out);
    expect(moved.target).toBe(0.4676);
    expect(moved.shapes[0].creditsRequired).toBe(73);
  });
});
