/**
 * **As a researcher, I read the fresh corroborated-first pair against the rule fixed before it ran.** (R-347, §411)
 *
 * `martian-two-pass-corroborated.mjs --check` reproduces the committed record byte for byte from the two draw pairs
 * (matrices, harness artifacts, field records) and the golden corpus; `--assert` holds each draw's reading, the
 * fifteen acceptance checks, the agreement distribution, the post-merge cap tax, the arrival-recut note, the pair
 * mean and the pre-registered decision; a tampered record is refused; the CLI refuses to run with no action; and the
 * CI gate runs both commands on the record.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-two-pass-corroborated.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-two-pass-corroborated.json');
const WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'martian-two-pass-corroborated.yml');

type Reading = {
  comments: number;
  truePositives: number;
  goldens: number;
  precision: number;
  recall: number;
  f1: number;
  coreComments: number;
  coreTruePositives: number;
  coreGoldens: number;
  corePrecision: number;
  coreRecall: number;
  coreF1: number;
  clearsFloors: boolean;
};

type Check = { name: string; ok: boolean; expected: string; actual: unknown };

type Draw = {
  key: string;
  run: string;
  matrix: string;
  harness: string;
  field: string;
  reading: Reading;
  fieldReading: { precision: number; recall: number; f1: number; candidates: number } | null;
  fieldMatchesReading: boolean;
  acceptance: { ok: boolean; checks: Check[] };
  counters: Record<string, number | number[]>;
  agreement: { counts: Record<string, number>; total: number; atLeastTwo: number };
  capTax: {
    preCap: { comments: number; truePositives: number; f1: number; coreF1: number };
    droppedComments: number;
    droppedCredits: number;
    prsOverBudget: number;
    extraRows: number;
    f1Delta: number;
    coreF1Delta: number;
  };
  arrivalRecut: {
    reading: Reading;
    sameComments: boolean;
    deltaTruePositives: number;
    deltaF1: number;
    deltaCoreF1: number;
    reorderedPrs: number;
    counterfactual: boolean;
    note: string | null;
  };
};

type PairRecord = {
  version: string;
  measuredAt: string;
  section: number;
  reDispatch: number;
  budget: number;
  floors: { all: number; core: number };
  preRegistration: { section: number; reDispatch: number; commit: string };
  rule: string;
  price: {
    section: number;
    verdict: string;
    recuts: { D1: { all: number; core: number }; D2: { all: number; core: number } };
    meanMargin: { all: number; core: number };
    asRunSpread: { all: number; core: number };
  };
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
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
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

const load = (): PairRecord => JSON.parse(readFileSync(RECORD, 'utf8')) as PairRecord;

describe('the corroborated-first pair is read against its pre-registered rule', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout.trim()).toBe(
      'corroborated-first pair green: D1 0.3763 / 0.3753, D2 0.3492 / 0.3471 -> two-pass-corroborated-first-refused',
    );
  });

  it('carries the pre-registration fixed before the pair ran, beside the price it was asked to reproduce', () => {
    const record = load();
    expect(record.version).toBe('martian-two-pass-corroborated-v1');
    expect(record.measuredAt).toBe('2026-12-25');
    expect(record.section).toBe(407);
    expect(record.reDispatch).toBe(409);
    expect(record.budget).toBe(7);
    expect(record.floors).toEqual({ all: 0.3858, core: 0.3735 });
    expect(record.preRegistration).toEqual({
      section: 407,
      reDispatch: 409,
      commit: 'd4c4f529c50d88243e1913ba10b35469b9c17d7a',
    });
    expect(record.rule).toContain('two-pass-corroborated-first-confirmed');
    expect(record.rule).toContain('two-pass-corroborated-first-refused');
    expect(record.price).toEqual({
      section: 406,
      verdict: 'two-pass-corroborated-first-open',
      recuts: { D1: { all: 0.3958, core: 0.3846 }, D2: { all: 0.3906, core: 0.3902 } },
      meanMargin: { all: 0.0074, core: 0.0139 },
      asRunSpread: { all: 0.0003, core: 0.0114 },
    });
  });

  it('reads both fresh draws on all-173 and Core-158 and passes all fifteen acceptance checks', () => {
    const record = load();
    expect(record.draws.map((draw) => draw.key)).toEqual(['D1', 'D2']);
    expect(record.draws.map((draw) => draw.run)).toEqual(['51820149148', '51820177390']);
    expect(record.draws.map((draw) => draw.matrix)).toEqual([
      'benchmarks/martian-pool-matrix-agent-two-pass-corroborated.json',
      'benchmarks/martian-pool-matrix-agent-two-pass-corroborated-repeat.json',
    ]);
    expect(record.draws.map((draw) => draw.harness)).toEqual([
      'benchmarks/martian-harness-agent-two-pass-corroborated.json',
      'benchmarks/martian-harness-agent-two-pass-corroborated-repeat.json',
    ]);
    expect(record.draws.map((draw) => draw.field)).toEqual([
      'benchmarks/martian-field-agent-two-pass-corroborated.json',
      'benchmarks/martian-field-agent-two-pass-corroborated-repeat.json',
    ]);
    const d1 = record.draws[0]!;
    const d2 = record.draws[1]!;
    expect(d1.reading).toEqual({
      comments: 215,
      truePositives: 73,
      goldens: 173,
      precision: 0.3395,
      recall: 0.422,
      f1: 0.3763,
      coreComments: 215,
      coreTruePositives: 70,
      coreGoldens: 158,
      corePrecision: 0.3256,
      coreRecall: 0.443,
      coreF1: 0.3753,
      clearsFloors: false,
    });
    expect(d2.reading).toEqual({
      comments: 205,
      truePositives: 66,
      goldens: 173,
      precision: 0.322,
      recall: 0.3815,
      f1: 0.3492,
      coreComments: 205,
      coreTruePositives: 63,
      coreGoldens: 158,
      corePrecision: 0.3073,
      coreRecall: 0.3987,
      coreF1: 0.3471,
      clearsFloors: false,
    });
    for (const draw of [d1, d2]) {
      expect(draw.fieldMatchesReading).toBe(true);
      expect(draw.fieldReading?.f1).toBe(draw.reading.f1);
      expect(draw.acceptance.ok).toBe(true);
      expect(draw.acceptance.checks).toHaveLength(15);
      expect(draw.acceptance.checks.every((check) => check.ok)).toBe(true);
      const byName = new Map(draw.acceptance.checks.map((check) => [check.name, check]));
      expect(byName.get('agentCorroboratedFirst')?.actual).toBe('on');
      expect(byName.get('fieldCorroboratedFirst')?.actual).toBe('on');
      expect(byName.get('optionsCorroboratedFirst')?.actual).toBe(true);
      expect(byName.get('agentPasses')?.actual).toBe(2);
      expect(byName.get('emissionBudget')?.actual).toBe(7);
    }
  });

  it('records the two draws counters, agreement, cap tax and the arrival-recut note', () => {
    const record = load();
    const d1 = record.draws[0]!;
    const d2 = record.draws[1]!;
    expect(d1.counters).toMatchObject({
      modelCalls: 3710,
      toolCalls: 7613,
      draftsFiled: 704,
      filtered: 5,
      discoveryCalls: 100,
      discoveryFiled: 125,
      checkoutFailures: 0,
      noRepository: 0,
      passes: 2,
      passDrafts: [349, 355],
    });
    expect(d2.counters).toMatchObject({
      modelCalls: 3706,
      toolCalls: 7638,
      draftsFiled: 677,
      filtered: 5,
      discoveryCalls: 100,
      discoveryFiled: 130,
      checkoutFailures: 0,
      noRepository: 0,
      passes: 2,
      passDrafts: [340, 337],
    });
    expect(d1.agreement).toEqual({
      counts: { '1': 139, '2': 100, '3': 3, '4': 2 },
      total: 244,
      atLeastTwo: 105,
    });
    expect(d2.agreement).toEqual({
      counts: { '1': 137, '2': 94, '3': 4, '4': 2 },
      total: 237,
      atLeastTwo: 100,
    });
    expect(d1.capTax).toEqual({
      preCap: { comments: 244, truePositives: 78, f1: 0.3741, coreF1: 0.3731 },
      droppedComments: 29,
      droppedCredits: 5,
      prsOverBudget: 9,
      extraRows: 29,
      f1Delta: 0.0022,
      coreF1Delta: 0.0022,
    });
    expect(d2.capTax).toEqual({
      preCap: { comments: 237, truePositives: 70, f1: 0.3415, coreF1: 0.3392 },
      droppedComments: 32,
      droppedCredits: 4,
      prsOverBudget: 8,
      extraRows: 32,
      f1Delta: 0.0077,
      coreF1Delta: 0.0079,
    });
    for (const draw of [d1, d2]) {
      expect(draw.arrivalRecut.counterfactual).toBe(false);
      expect(draw.arrivalRecut.reorderedPrs).toBe(0);
      expect(draw.arrivalRecut.note).toContain('numbered in the emitted order');
      expect(draw.arrivalRecut.reading).toEqual(draw.reading);
    }
  });

  it('refuses the pair under the rule fixed before it ran and closes the device as a default candidate', () => {
    const record = load();
    expect(record.pair).toEqual({
      draws: 2,
      mean: { comments: 210, truePositives: 69.5, f1: 0.3628, coreF1: 0.3612 },
      clearing: { all: [], core: ['D1'] },
      allClear: false,
      allAccepted: true,
    });
    expect(record.decision).toBe('two-pass-corroborated-first-refused');
    expect(record.next.verdict).toContain('does not reproduce when the arm is asked for it');
    expect(record.next.change).toContain('closes as a default candidate');
  });

  it('refuses a tampered record and a run with no action, and gates the record in a workflow', () => {
    const tampered = load();
    tampered.draws[0]!.reading.f1 = 0.9;
    const dir = mkdtempSync(join(tmpdir(), 'two-pass-corroborated-e2e-'));
    const path = join(dir, 'tampered.json');
    writeFileSync(path, `${JSON.stringify(tampered, null, 2)}\n`);
    const refused = run(['--assert', path]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('D1 f1 does not rebuild');
    const moved = load();
    moved.decision = 'two-pass-corroborated-first-confirmed';
    const second = join(dir, 'moved.json');
    writeFileSync(second, `${JSON.stringify(moved, null, 2)}\n`);
    const decision = run(['--assert', second]);
    expect(decision.status).toBe(1);
    expect(decision.stderr).toContain('the decision does not follow the §407 rule');
    const silent = run([]);
    expect(silent.status).toBe(2);
    expect(silent.stderr).toContain('usage: node scripts/martian-two-pass-corroborated.mjs');

    const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
    expect(workflow).toContain(
      'martian-two-pass-corroborated.mjs --check benchmarks/martian-two-pass-corroborated.json',
    );
    expect(workflow).toContain(
      'martian-two-pass-corroborated.mjs --assert benchmarks/martian-two-pass-corroborated.json',
    );
  });
});
