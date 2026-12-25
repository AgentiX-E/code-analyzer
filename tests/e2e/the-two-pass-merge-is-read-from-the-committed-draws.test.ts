/**
 * **As a researcher, I read the two-pass merge's price from the committed draws and the CLI.** (R-342, §401)
 *
 * `martian-two-pass-price.mjs --check` reproduces the committed record byte for byte from the five committed folded
 * budget-7 matrices and the corpus; `--assert` holds each draw, the variance block, the file-merged union, its verdict
 * partition, the pre-registered rule and the cost envelope; a tampered record is refused; the CLI refuses to run with
 * no action; and the CI gate runs both commands on the record.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-two-pass-price.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-two-pass-price.json');
const WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'martian-two-pass-price.yml');

type Reading = {
  comments: number;
  truePositives: number;
  f1: number;
  coreTruePositives: number;
  coreF1: number;
  clearsFloors: boolean;
};

type Record = {
  version: string;
  budget: number;
  floors: { all: number; core: number };
  draws: Array<{ key: string; run: string; matrix: string; reading: Reading }>;
  variance: {
    draws: number;
    all: { mean: number; sd: number; min: number; max: number; range: number; clearing: number };
    core: { mean: number; sd: number; min: number; max: number; range: number; clearing: number };
  };
  pair: {
    keys: string[];
    single: Array<{ key: string; reading: Reading }>;
    merged: Reading & {
      precision: number;
      recall: number;
      corePrecision: number;
      coreRecall: number;
      partition: {
        both: { files: number; credits: number; coreCredits: number; creditRate: number };
        aOnly: { files: number; credits: number; coreCredits: number; creditRate: number };
        bOnly: { files: number; credits: number; coreCredits: number; creditRate: number };
      };
    };
    singlePresenceCreditRate: number;
    decision: string;
  };
  cost: {
    twoPass: { low: number; high: number };
    paid: { low: number; high: number; ceiling: number };
  };
  decision: string;
  next: { device: string; drawsRequired: number };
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

const load = (): Record => JSON.parse(readFileSync(RECORD, 'utf8')) as Record;

describe('the two-pass merge is read from the committed draws', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('two-pass green');
    expect(asserted.stdout).toContain('two-pass-open');
  });

  it('publishes the five draws, the variance block and the merged union', () => {
    const record = load();
    expect(record.version).toBe('martian-two-pass-price-v1');
    expect(record.budget).toBe(7);
    expect(record.floors).toEqual({ all: 0.3858, core: 0.3735 });
    expect(record.draws.map((draw) => draw.key)).toEqual([
      'R-328',
      'R-329',
      'R-336',
      'R-340',
      'R-341',
    ]);
    expect(record.draws.map((draw) => draw.run)).toEqual([
      '51382718230',
      '51460296319',
      '51567938800',
      '51727874018',
      '51736170319',
    ]);
    expect(record.draws.map((draw) => draw.reading.f1)).toEqual([
      0.4251, 0.3862, 0.3784, 0.4199, 0.3636,
    ]);
    expect(record.draws.map((draw) => draw.reading.coreF1)).toEqual([
      0.4326, 0.3795, 0.3899, 0.415, 0.3677,
    ]);
    expect(record.variance).toEqual({
      draws: 5,
      all: {
        mean: 0.3946,
        sd: 0.0268,
        min: 0.3636,
        max: 0.4251,
        range: 0.0615,
        clearing: 3,
      },
      core: {
        mean: 0.3969,
        sd: 0.0265,
        min: 0.3677,
        max: 0.4326,
        range: 0.0649,
        clearing: 3,
      },
    });
    expect(record.pair.keys).toEqual(['R-340', 'R-341']);
    expect(record.pair.merged).toMatchObject({
      comments: 234,
      truePositives: 84,
      precision: 0.359,
      recall: 0.4855,
      f1: 0.4128,
      coreTruePositives: 80,
      coreF1: 0.4082,
      clearsFloors: true,
    });
    expect(record.pair.merged.partition.both).toMatchObject({
      files: 156,
      credits: 72,
      coreCredits: 70,
      creditRate: 0.4615,
    });
    expect(record.pair.merged.partition.aOnly).toMatchObject({
      files: 33,
      credits: 9,
      creditRate: 0.2727,
    });
    expect(record.pair.merged.partition.bOnly).toMatchObject({
      files: 45,
      credits: 3,
      creditRate: 0.0667,
    });
    expect(record.pair.singlePresenceCreditRate).toBe(0.1538);
    expect(record.decision).toBe('two-pass-open');
    expect(record.cost.twoPass).toEqual({ low: 2.058, high: 4.037 });
    expect(record.cost.paid).toEqual({ low: 4.116, high: 8.0741, ceiling: 9 });
    expect(record.next.drawsRequired).toBe(2);
  });

  it('refuses a tampered record and a run with no action', () => {
    const tampered = load();
    tampered.decision = 'two-pass-closed';
    const dir = mkdtempSync(join(tmpdir(), 'two-pass-e2e-'));
    const path = join(dir, 'tampered.json');
    writeFileSync(path, `${JSON.stringify(tampered, null, 2)}\n`);
    const refused = run(['--assert', path]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('decision');
    const silent = run([]);
    expect(silent.status).toBe(2);
    expect(silent.stderr).toContain('usage: node scripts/martian-two-pass-price.mjs');
  });

  it('gates the record in a workflow that runs the check and the assertion', () => {
    const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
    expect(workflow).toContain(
      'martian-two-pass-price.mjs --check benchmarks/martian-two-pass-price.json',
    );
    expect(workflow).toContain(
      'martian-two-pass-price.mjs --assert benchmarks/martian-two-pass-price.json',
    );
  });
});
