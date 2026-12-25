/**
 * **As a researcher, I read the paid two-pass arm from its two fresh draws and the CLI.** (R-344, §404)
 *
 * `martian-two-pass-arm.mjs --check` reproduces the committed record byte for byte from the two fresh matrices, their
 * harness artifacts and field records and the corpus; `--assert` holds the two readings, the acceptance checks, the
 * pair mean and the pre-registered decision; a tampered record is refused; the CLI refuses to run with no action; and
 * the CI gate runs both commands on the record.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-two-pass-arm.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-two-pass-arm.json');
const WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'martian-two-pass-arm.yml');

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
  harness: string;
  field: string;
  reading: Reading;
  fieldReading: { precision: number; recall: number; f1: number; candidates: number } | null;
  fieldMatchesReading: boolean;
  acceptance: { ok: boolean; checks: Array<{ name: string; ok: boolean }> };
  counters: {
    discoveryCalls?: number;
    checkoutFailures?: number;
    [key: string]: number | number[] | undefined;
  };
};

type ArmRecord = {
  version: string;
  section: number;
  budget: number;
  floors: { all: number; core: number };
  preRegistration: { section: number; commit: string };
  draws: Draw[];
  pair: {
    draws: number;
    mean: { comments: number; truePositives: number; f1: number; coreF1: number };
    clearing: { all: string[]; core: string[] };
    allClear: boolean;
    allAccepted: boolean;
  };
  decision: string;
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

const load = (): ArmRecord => JSON.parse(readFileSync(RECORD, 'utf8')) as ArmRecord;

describe('the paid two-pass arm is read from its two fresh draws', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('two-pass arm green');
    expect(asserted.stdout).toContain('two-pass-refused');
  });

  it('publishes both draws, their acceptance, the pair mean and the refused decision', () => {
    const record = load();
    expect(record.version).toBe('martian-two-pass-arm-v1');
    expect(record.section).toBe(404);
    expect(record.budget).toBe(7);
    expect(record.floors).toEqual({ all: 0.3858, core: 0.3735 });
    expect(record.preRegistration).toEqual({
      section: 403,
      commit: '24bbb63d7e014d94249587df6a70de60375c0c70',
    });
    expect(record.draws.map((draw) => [draw.key, draw.run])).toEqual([
      ['D1', '51758416963'],
      ['D2', '51758420660'],
    ]);
    expect(record.draws.map((draw) => draw.reading)).toEqual([
      {
        comments: 206,
        truePositives: 71,
        goldens: 173,
        precision: 0.3447,
        recall: 0.4104,
        f1: 0.3747,
        coreComments: 206,
        coreTruePositives: 66,
        coreGoldens: 158,
        corePrecision: 0.3204,
        coreRecall: 0.4177,
        coreF1: 0.3626,
        clearsFloors: false,
      },
      {
        comments: 211,
        truePositives: 72,
        goldens: 173,
        precision: 0.3412,
        recall: 0.4162,
        f1: 0.375,
        coreComments: 211,
        coreTruePositives: 69,
        coreGoldens: 158,
        corePrecision: 0.327,
        coreRecall: 0.4367,
        coreF1: 0.374,
        clearsFloors: false,
      },
    ]);
    expect(record.draws.map((draw) => draw.acceptance.ok)).toEqual([true, true]);
    expect(record.draws.map((draw) => draw.acceptance.checks.length)).toEqual([12, 12]);
    expect(record.draws.map((draw) => draw.fieldMatchesReading)).toEqual([true, true]);
    expect(record.draws.map((draw) => draw.counters.discoveryCalls)).toEqual([100, 100]);
    expect(record.draws.map((draw) => draw.counters.checkoutFailures)).toEqual([0, 0]);
    expect(record.pair).toEqual({
      draws: 2,
      mean: { comments: 208.5, truePositives: 71.5, f1: 0.3749, coreF1: 0.3683 },
      clearing: { all: [], core: ['D2'] },
      allClear: false,
      allAccepted: true,
    });
    expect(record.decision).toBe('two-pass-refused');
    expect(record.next.change).toMatch(/closes as a default candidate/u);
  });

  it('refuses a tampered record and a run with no action', () => {
    const tampered = load();
    tampered.decision = 'two-pass-confirmed';
    const dir = mkdtempSync(join(tmpdir(), 'two-pass-arm-e2e-'));
    const path = join(dir, 'tampered.json');
    writeFileSync(path, `${JSON.stringify(tampered, null, 2)}\n`);
    const refused = run(['--assert', path]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('decision');
    const silent = run([]);
    expect(silent.status).toBe(2);
    expect(silent.stderr).toContain('usage: node scripts/martian-two-pass-arm.mjs');
  });

  it('gates the record in a workflow that runs the check and the assertion', () => {
    const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
    expect(workflow).toContain(
      'martian-two-pass-arm.mjs --check benchmarks/martian-two-pass-arm.json',
    );
    expect(workflow).toContain(
      'martian-two-pass-arm.mjs --assert benchmarks/martian-two-pass-arm.json',
    );
  });
});
