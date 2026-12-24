/**
 * **As a researcher, I read the rewriting and coverage price from the committed draws and the CLI.** (R-339, §394–§395)
 *
 * `martian-rewrite-price.mjs --check` reproduces the committed record byte for byte from the two committed budget-7
 * matrices, the corpus and the changed lines; `--assert` holds the buckets, the rewrite reach and near-worded set,
 * the two controls, the coverage class and its additive table, the threshold sweep and the two closed verdicts; a
 * tampered record is refused; and the CLI refuses to run with no action.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-rewrite-price.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-rewrite-price.json');

type Draw = {
  key: string;
  run: string;
  matrix: string;
  reading: { comments: number; truePositives: number; f1: number; coreF1: number };
  buckets: { credited: number; cutByBudget: number; namedNotCredited: number; neverNamed: number };
  rewrite: {
    named: number;
    reach: number;
    reachShare: number;
    nearWorded: number;
    nearWordedShare: number;
    creditsNeeded: { all: number; core: number };
    conversionNeeded: { all: number; core: number };
  };
  coverage: {
    neverNamed: number;
    diffNamed: number;
    diffNamedShare: number;
    uncoveredDiffNames: number;
    blindCreditsNeeded: number;
    maxAdditionsPayable: number | null;
  };
};

type RewriteRecord = {
  version: string;
  budget: number;
  thresholds: { nearWorded: number; sweep: number[] };
  draws: Draw[];
  thresholdSweep: Array<{ nearWorded: number; rewrite: string }>;
  decision: { rewrite: string; coverage: string; overall: string };
  rule: string;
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

const load = (): RewriteRecord => JSON.parse(readFileSync(RECORD, 'utf8')) as RewriteRecord;

describe('the rewriting and coverage price is read from the committed draws', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('rewrite green');
    expect(asserted.stdout).toContain('R-336 near-worded 2/49 (0.0408)');
    expect(asserted.stdout).toContain('R-337 near-worded 1/62 (0.0161)');
    expect(asserted.stdout).toContain('devices-closed');
  });

  it('publishes the committed reading and its two closed verdicts', () => {
    const record = load();
    expect(record.version).toBe('martian-rewrite-price-v1');
    expect(record.budget).toBe(7);
    expect(record.draws.map((draw) => draw.key)).toEqual(['R-336', 'R-337']);
    expect(record.decision).toEqual({
      rewrite: 'rewrite-closed',
      coverage: 'coverage-closed',
      overall: 'devices-closed',
    });
    expect(record.thresholdSweep.every((row) => row.rewrite === 'rewrite-closed')).toBe(true);
    const six = record.draws[1]!;
    expect(six.buckets).toEqual({
      credited: 62,
      cutByBudget: 4,
      namedNotCredited: 62,
      neverNamed: 45,
    });
    expect(six.rewrite.reach).toBe(48);
    expect(six.rewrite.nearWorded).toBe(1);
    expect(six.rewrite.creditsNeeded).toEqual({ all: 4, core: 2 });
    expect(six.rewrite.conversionNeeded).toEqual({ all: 0.0833, core: 0.0417 });
    expect(six.coverage).toMatchObject({
      neverNamed: 45,
      diffNamed: 38,
      diffNamedShare: 0.8444,
      uncoveredDiffNames: 8013,
      blindCreditsNeeded: 1549,
      maxAdditionsPayable: 180,
    });
    expect(record.rule).toContain('rewrite-open when the near-worded share');
  });

  it('refuses a tampered record on both the assertion and the check', () => {
    const dir = mkdtempSync(join(tmpdir(), 'martian-rewrite-'));
    const tampered = join(dir, 'tampered.json');
    const record = load();
    record.draws[0]!.rewrite.nearWordedShare = 0.5;
    writeFileSync(tampered, `${JSON.stringify(record, null, 2)}\n`);
    const asserted = run(['--assert', tampered]);
    expect(asserted.status).not.toBe(0);
    expect(asserted.stderr).toContain('near-worded share does not rebuild');
    const checked = run(['--check', tampered]);
    expect(checked.status).not.toBe(0);
    expect(checked.stderr).toContain('does not reproduce from the committed draws');
  });

  it('refuses a record whose decision breaks the pre-registered rule', () => {
    const dir = mkdtempSync(join(tmpdir(), 'martian-rewrite-'));
    const tampered = join(dir, 'decision.json');
    const record = load();
    record.decision.rewrite = 'rewrite-open';
    writeFileSync(tampered, `${JSON.stringify(record, null, 2)}\n`);
    const asserted = run(['--assert', tampered]);
    expect(asserted.status).not.toBe(0);
    expect(asserted.stderr).toContain('does not follow the rule');
  });

  it('refuses to run with no action', () => {
    const bare = run([]);
    expect(bare.status).toBe(2);
    expect(bare.stderr).toContain('usage: node scripts/martian-rewrite-price.mjs');
  });
});
