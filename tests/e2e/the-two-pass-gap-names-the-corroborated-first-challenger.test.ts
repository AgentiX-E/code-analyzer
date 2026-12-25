/**
 * **As a researcher, I read the two-pass gap and the corroboration-first price from the committed draws and the CLI.**
 * (R-345, §406)
 *
 * `martian-two-pass-gap.mjs --check` reproduces the committed record byte for byte from the four committed matrices
 * and the corpus; `--assert` holds the price re-cap, both cap taxes, both agreement distributions, the corroborated
 * re-cut, the challenger gate and the next step; a tampered record is refused; the CLI refuses to run with no action;
 * and the CI gate runs both commands on the record.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-two-pass-gap.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-two-pass-gap.json');
const WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'martian-two-pass-gap.yml');

type Reading = {
  comments: number;
  truePositives: number;
  precision: number;
  recall: number;
  f1: number;
  coreTruePositives: number;
  corePrecision: number;
  coreRecall: number;
  coreF1: number;
  clearsFloors: boolean;
};

type Draw = {
  key: string;
  run: string;
  matrix: string;
  preCap: Reading;
  capped: Reading;
  capTax: {
    droppedComments: number;
    droppedCredits: number;
    prsOverBudget: number;
    extraRows: number;
    f1Delta: number;
    coreF1Delta: number;
  };
  agreement: { counts: Record<string, number>; total: number; atLeastTwo: number };
  corroborated: {
    comments: number;
    truePositives: number;
    f1: number;
    coreF1: number;
    clearsFloors: boolean;
    sameComments: boolean;
    deltaTruePositives: number;
    deltaF1: number;
    deltaCoreF1: number;
    reorderedPrs: number;
  };
};

type GapRecord = {
  version: string;
  measuredAt: string;
  section: number;
  budget: number;
  floors: { all: number; core: number };
  incumbent: { all: number; core: number };
  price: {
    section: number;
    keys: string[];
    matrices: string[];
    uncapped: Reading;
    recap: Reading;
    droppedComments: number;
    droppedCredits: number;
    prsOverBudget: number;
    extraRows: number;
  };
  draws: Draw[];
  challenger: {
    name: string;
    budget: number;
    recuts: Array<{ key: string; comments: number; f1: number; coreF1: number }>;
    mean: { f1: number; coreF1: number };
    spread: { all: number; core: number };
    asRunSpread: { all: number; core: number };
    margins: { all: number; core: number };
    gate: {
      bothClear: boolean;
      sameComments: boolean;
      notBelowAsRun: boolean;
      marginOverSpreadAll: boolean;
      marginOverSpreadCore: boolean;
    };
    verdict: string;
  };
  next: { verdict: string; change: string };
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

const load = (): GapRecord => JSON.parse(readFileSync(RECORD, 'utf8')) as GapRecord;

describe('the two-pass gap names the corroboration-first challenger', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('two-pass gap green');
    expect(asserted.stdout).toContain('price recap 219/79 -> 0.4031 / 0.4085');
    expect(asserted.stdout).toContain('cap tax D1 34c/11tp, D2 31c/8tp');
    expect(asserted.stdout).toContain(
      'corroborated-first 0.3958 / 0.3906 -> two-pass-corroborated-first-open',
    );
  });

  it('re-caps the $402 price union with the single post-merge ceiling of seven', () => {
    const record = load();
    expect(record.version).toBe('martian-two-pass-gap-v1');
    expect(record.measuredAt).toBe('2026-12-25');
    expect(record.section).toBe(406);
    expect(record.budget).toBe(7);
    expect(record.floors).toEqual({ all: 0.3858, core: 0.3735 });
    expect(record.incumbent).toEqual({ all: 0.3946, core: 0.3969 });
    expect(record.price.section).toBe(402);
    expect(record.price.keys).toEqual(['R-340', 'R-341']);
    expect(record.price.matrices).toEqual([
      'benchmarks/martian-pool-matrix-agent-fold-b7-discovery.json',
      'benchmarks/martian-pool-matrix-agent-fold-b7-discovery-repeat.json',
    ]);
    expect(record.price.uncapped).toMatchObject({
      comments: 234,
      truePositives: 84,
      precision: 0.359,
      recall: 0.4855,
      f1: 0.4128,
      coreTruePositives: 80,
      coreF1: 0.4082,
      clearsFloors: true,
    });
    expect(record.price.recap).toMatchObject({
      comments: 219,
      truePositives: 79,
      precision: 0.3607,
      recall: 0.4566,
      f1: 0.4031,
      coreTruePositives: 77,
      coreF1: 0.4085,
      clearsFloors: true,
    });
    expect(record.price.droppedComments).toBe(15);
    expect(record.price.droppedCredits).toBe(5);
    expect(record.price.prsOverBudget).toBe(11);
    expect(record.price.extraRows).toBe(15);
  });

  it('reads both fresh draws, the whole cap tax and the agreement of the pre-cap pool', () => {
    const record = load();
    expect(record.draws.map((draw) => draw.key)).toEqual(['D1', 'D2']);
    expect(record.draws.map((draw) => draw.run)).toEqual(['51758416963', '51758420660']);
    expect(record.draws.map((draw) => draw.matrix)).toEqual([
      'benchmarks/martian-pool-matrix-agent-two-pass.json',
      'benchmarks/martian-pool-matrix-agent-two-pass-repeat.json',
    ]);
    const d1 = record.draws[0]!;
    const d2 = record.draws[1]!;
    expect(d1.preCap).toMatchObject({
      comments: 240,
      truePositives: 82,
      f1: 0.3971,
      coreF1: 0.3869,
    });
    expect(d1.capped).toMatchObject({
      comments: 206,
      truePositives: 71,
      f1: 0.3747,
      coreF1: 0.3626,
      clearsFloors: false,
    });
    expect(d1.capTax).toEqual({
      droppedComments: 34,
      droppedCredits: 11,
      prsOverBudget: 9,
      extraRows: 34,
      f1Delta: -0.0224,
      coreF1Delta: -0.0243,
    });
    expect(d2.preCap).toMatchObject({
      comments: 242,
      truePositives: 80,
      f1: 0.3855,
      coreF1: 0.385,
    });
    expect(d2.capped).toMatchObject({
      comments: 211,
      truePositives: 72,
      f1: 0.375,
      coreF1: 0.374,
      clearsFloors: false,
    });
    expect(d2.capTax).toEqual({
      droppedComments: 31,
      droppedCredits: 8,
      prsOverBudget: 8,
      extraRows: 31,
      f1Delta: -0.0105,
      coreF1Delta: -0.011,
    });
    expect(d1.agreement).toEqual({
      counts: { '1': 133, '2': 99, '3': 6, '4': 2 },
      total: 240,
      atLeastTwo: 107,
    });
    expect(d2.agreement).toEqual({
      counts: { '1': 140, '2': 91, '3': 8, '4': 2, '5': 1 },
      total: 242,
      atLeastTwo: 102,
    });
  });

  it('prices the corroborated-first re-cut at the same comments and opens the challenger', () => {
    const record = load();
    const d1 = record.draws[0]!;
    const d2 = record.draws[1]!;
    expect(d1.corroborated).toMatchObject({
      comments: 206,
      truePositives: 75,
      f1: 0.3958,
      coreF1: 0.3846,
      clearsFloors: true,
      sameComments: true,
      deltaTruePositives: 4,
      deltaF1: 0.0211,
      deltaCoreF1: 0.022,
      reorderedPrs: 32,
    });
    expect(d2.corroborated).toMatchObject({
      comments: 211,
      truePositives: 75,
      f1: 0.3906,
      coreF1: 0.3902,
      clearsFloors: true,
      sameComments: true,
      deltaTruePositives: 3,
      deltaF1: 0.0156,
      deltaCoreF1: 0.0162,
      reorderedPrs: 26,
    });
    expect(record.challenger.name).toBe('two-pass-corroborated-first');
    expect(record.challenger.budget).toBe(7);
    expect(record.challenger.recuts.map((cut) => cut.key)).toEqual(['D1', 'D2']);
    expect(record.challenger.recuts.map((cut) => cut.comments)).toEqual([206, 211]);
    expect(record.challenger.recuts.map((cut) => cut.f1)).toEqual([0.3958, 0.3906]);
    expect(record.challenger.recuts.map((cut) => cut.coreF1)).toEqual([0.3846, 0.3902]);
    expect(record.challenger.mean).toEqual({ f1: 0.3932, coreF1: 0.3874 });
    expect(record.challenger.spread).toEqual({ all: 0.0052, core: 0.0056 });
    expect(record.challenger.asRunSpread).toEqual({ all: 0.0003, core: 0.0114 });
    expect(record.challenger.margins).toEqual({ all: 0.0074, core: 0.0139 });
    expect(record.challenger.gate).toEqual({
      bothClear: true,
      sameComments: true,
      notBelowAsRun: true,
      marginOverSpreadAll: true,
      marginOverSpreadCore: true,
    });
    expect(record.challenger.verdict).toBe('two-pass-corroborated-first-open');
    expect(record.next.verdict).toContain('clears both floors on both committed draws');
    expect(record.next.change).toContain('fresh pre-registered two-draw pair (§407)');
    expect(record.next.change).toContain('default off');
  });

  it('refuses a tampered record and a run with no action', () => {
    const tampered = load();
    tampered.draws[0]!.corroborated.f1 = 0.9;
    const dir = mkdtempSync(join(tmpdir(), 'two-pass-gap-e2e-'));
    const path = join(dir, 'tampered.json');
    writeFileSync(path, `${JSON.stringify(tampered, null, 2)}\n`);
    const refused = run(['--assert', path]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('D1 corroborated re-cut does not rebuild');
    const silent = run([]);
    expect(silent.status).toBe(2);
    expect(silent.stderr).toContain('usage: node scripts/martian-two-pass-gap.mjs');
  });

  it('gates the record in a workflow that runs the check and the assertion', () => {
    const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
    expect(workflow).toContain(
      'martian-two-pass-gap.mjs --check benchmarks/martian-two-pass-gap.json',
    );
    expect(workflow).toContain(
      'martian-two-pass-gap.mjs --assert benchmarks/martian-two-pass-gap.json',
    );
  });
});
