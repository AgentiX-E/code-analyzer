/**
 * **As a researcher, I read how many fresh runs a floor confirmation needs from the committed draws and the CLI.**
 * (R-337, §388)
 *
 * `martian-floor-power.mjs --check` reproduces the committed record byte for byte from the three committed folded
 * matrices and the golden corpus; `--assert` holds the per-budget clearing counts, the two profiles' means and the
 * lift arithmetic; a tampered record is refused; and the CLI refuses to run with no action.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-floor-power.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-floor-power.json');

type Profile = {
  budget: number;
  clears: number;
  probability: number;
  mean: { all: number; core: number };
  sd: { all: number; core: number };
  range: { all: number; core: number };
  draws: Array<{
    draw: string;
    comments: number;
    truePositives: number;
    f1: number;
    coreF1: number;
    clearsFloors: boolean;
    bootstrap: {
      all: { low: number; high: number; sd: number };
      core: { low: number; high: number; sd: number };
    };
  }>;
  rules: {
    majority: { needed: { '0.80': number | null; '0.90': number | null } };
    any: { needed: { '0.80': number | null; '0.90': number | null } };
  };
  lift: {
    uniformToClearAll: number;
    forNinetyFivePercent: { z: number; all: number; core: number };
  };
};

type PowerRecord = {
  version: string;
  source: { runs: Record<string, string>; pullRequests: number };
  budgets: number[];
  sweep: Array<{
    budget: number;
    clears: number;
    readings: Array<{ draw: string; f1: number; coreF1: number; clearsFloors: boolean }>;
  }>;
  profiles: Record<string, Profile>;
  summary: string;
};

function run(args: string[]) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
    return { stdout, stderr: '', status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
      status: failure.status ?? 1,
    };
  }
}

const load = (): PowerRecord => JSON.parse(readFileSync(RECORD, 'utf8')) as PowerRecord;

describe('the floor power is read from the committed draws', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('floor-power green');
    expect(asserted.stdout).toContain('clears 2/3');
  });

  it('names the three committed folded draws and every budget of the sweep', () => {
    const record = load();
    expect(record.version).toBe('martian-floor-power-v1');
    expect(record.source.runs).toEqual({
      'R-328': '51382718230',
      'R-329': '51460296319',
      'R-336': '51567938800',
    });
    expect(record.source.pullRequests).toBe(50);
    expect(record.budgets).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(record.sweep.map((row) => row.clears)).toEqual([1, 1, 1, 2, 2, 2, 2, 2, 2]);
    expect(record.sweep[3]?.readings).toMatchObject([
      { draw: 'R-328', f1: 0.4251, coreF1: 0.4326, clearsFloors: true },
      { draw: 'R-329', f1: 0.3862, coreF1: 0.3795, clearsFloors: true },
      { draw: 'R-336', f1: 0.3784, coreF1: 0.3899, clearsFloors: false },
    ]);
  });

  it('pins the two profiles: two of three clears, means, spreads and the lift a single run needs', () => {
    const record = load();
    const seven = record.profiles['budget-7'] as Profile;
    const twelve = record.profiles['budget-12'] as Profile;
    expect(seven).toMatchObject({
      budget: 7,
      clears: 2,
      probability: 0.6667,
      mean: { all: 0.3966, core: 0.4007 },
      sd: { all: 0.025, core: 0.0281 },
      range: { all: 0.0467, core: 0.0531 },
    });
    expect(seven.lift).toMatchObject({
      uniformToClearAll: 0.0074,
      forNinetyFivePercent: { all: 0.0304, core: 0.0191 },
    });
    expect(seven.rules.majority.needed).toEqual({ '0.80': 7, '0.90': 15 });
    expect(seven.rules.any.needed).toEqual({ '0.80': 2, '0.90': 3 });
    expect(twelve).toMatchObject({
      budget: 12,
      clears: 2,
      mean: { all: 0.3916, core: 0.3953 },
      sd: { all: 0.0201, core: 0.0264 },
      lift: { uniformToClearAll: 0.0111, forNinetyFivePercent: { all: 0.0273, core: 0.0216 } },
    });
    expect(record.summary).toContain('clears both floors in 2 of 3 draws');
    expect(record.summary).toContain('+0.0304 all');
  });

  it('carries a PR-bootstrap interval wider than the draw-to-draw spread for each draw', () => {
    const record = load();
    for (const name of ['budget-7', 'budget-12']) {
      const profile = record.profiles[name] as Profile;
      for (const draw of profile.draws) {
        expect(draw.bootstrap.all.low).toBeLessThan(draw.bootstrap.all.high);
        expect(draw.bootstrap.all.sd).toBeGreaterThanOrEqual(profile.sd.all);
        expect(draw.bootstrap.core.sd).toBeGreaterThanOrEqual(profile.sd.core / 2);
      }
    }
  });

  it('refuses a tampered record and an invocation with no action', () => {
    const directory = mkdtempSync(join(tmpdir(), 'floor-power-'));
    const tampered = join(directory, 'tampered.json');
    const record = load() as PowerRecord & { profiles: Record<string, any> };
    record.profiles['budget-7'].probability = 1;
    writeFileSync(tampered, `${JSON.stringify(record, null, 2)}\n`);
    const refused = run(['--assert', tampered]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('probability does not recompute');
    const usage = run([]);
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain('usage: node scripts/martian-floor-power.mjs');
  });
});
