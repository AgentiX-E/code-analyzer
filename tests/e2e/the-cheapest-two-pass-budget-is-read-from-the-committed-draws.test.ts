/**
 * **As a researcher, I read the cheapest per-pass budget of a two-pass arm from the committed draws and the CLI.**
 * (R-344, §405)
 *
 * `martian-two-pass-budget.mjs --check` reproduces the committed record byte for byte from the two committed one-pass
 * draws of the folded arm and the corpus; `--assert` holds the curve, the smallest and best clearing budgets, the
 * comment saving against budget 7 and the pre-registered decision; a tampered record is refused; the CLI refuses to
 * run with no action; and the CI gate runs both commands on the record.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-two-pass-budget.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-two-pass-budget.json');
const WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'martian-two-pass-budget.yml');

type Point = {
  budget: number;
  comments: number;
  truePositives: number;
  f1: number;
  coreF1: number;
  clearsFloors: boolean;
};

type Record = {
  version: string;
  section: number;
  floors: { all: number; core: number };
  pair: { keys: string[]; matrices: string[] };
  budgets: number[];
  referenceBudget: number;
  curve: Point[];
  minimumClearing: number | null;
  best: { budget: number; f1: number; coreF1: number } | null;
  cost: {
    referenceBudget: number;
    referenceComments: number;
    minimumClearingBudget: number | null;
    minimumClearingComments: number | null;
    commentsSavedAtMinimum: number | null;
    bestBudget: number | null;
    bestComments: number | null;
    commentsSavedAtBest: number | null;
    savedShareAtBest: number | null;
  };
  decision: string;
  fresh: {
    budget: number | null;
    bothClear: boolean;
    verdict: string;
    arms: Array<{ key: string; run: string; matrix: string; curve: Point[] }>;
    readings: Array<{
      key: string;
      clears: boolean;
      reading:
        | (Point & {
            precision: number;
            recall: number;
            coreTruePositives: number;
            corePrecision: number;
            coreRecall: number;
          })
        | null;
    }>;
  } | null;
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

const load = (): Record => JSON.parse(readFileSync(RECORD, 'utf8')) as Record;

describe('the cheapest two-pass budget is read from the committed draws', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('two-pass budget green');
    expect(asserted.stdout).toContain('two-pass-budget-open');
  });

  it('publishes the merged curve, the smallest clearing budget and the saving', () => {
    const record = load();
    expect(record.version).toBe('martian-two-pass-budget-v1');
    expect(record.section).toBe(405);
    expect(record.floors).toEqual({ all: 0.3858, core: 0.3735 });
    expect(record.pair.keys).toEqual(['R-340', 'R-341']);
    expect(record.budgets).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(record.curve.map((point) => point.comments)).toEqual([66, 121, 156, 185, 206, 224, 234]);
    expect(record.curve.map((point) => point.f1)).toEqual([
      0.2176, 0.3401, 0.3951, 0.4134, 0.4116, 0.4131, 0.4128,
    ]);
    expect(record.curve.map((point) => point.coreF1)).toEqual([
      0.2054, 0.3297, 0.3885, 0.4082, 0.4066, 0.4084, 0.4082,
    ]);
    expect(record.curve.map((point) => point.clearsFloors)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(record.minimumClearing).toBe(3);
    expect(record.best).toEqual({ budget: 4, f1: 0.4134, coreF1: 0.4082 });
    expect(record.cost).toEqual({
      referenceBudget: 7,
      referenceComments: 234,
      minimumClearingBudget: 3,
      minimumClearingComments: 156,
      commentsSavedAtMinimum: 78,
      bestBudget: 4,
      bestComments: 185,
      commentsSavedAtBest: 49,
      savedShareAtBest: 0.2094,
    });
    expect(record.decision).toBe('two-pass-budget-open');
  });

  it('re-cuts the two fresh two-pass draws at the budget the pair names', () => {
    const record = load();
    const fresh = record.fresh;
    expect(fresh).not.toBeNull();
    expect(fresh?.budget).toBe(4);
    expect(fresh?.bothClear).toBe(false);
    expect(fresh?.verdict).toBe('two-pass-budget-fresh-closed');
    expect(fresh?.arms.map((arm) => [arm.key, arm.run])).toEqual([
      ['D1', '51758416963'],
      ['D2', '51758420660'],
    ]);
    expect(fresh?.arms.map((arm) => arm.curve.map((point) => point.clearsFloors))).toEqual([
      [false, false, false, true, true, true, false],
      [false, false, false, false, false, false, false],
    ]);
    expect(fresh?.readings).toEqual([
      {
        key: 'D1',
        clears: true,
        reading: {
          budget: 4,
          comments: 157,
          truePositives: 64,
          precision: 0.4076,
          recall: 0.3699,
          f1: 0.3879,
          coreTruePositives: 60,
          corePrecision: 0.3822,
          coreRecall: 0.3797,
          coreF1: 0.381,
          clearsFloors: true,
        },
      },
      {
        key: 'D2',
        clears: false,
        reading: {
          budget: 4,
          comments: 158,
          truePositives: 61,
          precision: 0.3861,
          recall: 0.3526,
          f1: 0.3686,
          coreTruePositives: 58,
          corePrecision: 0.3671,
          coreRecall: 0.3671,
          coreF1: 0.3671,
          clearsFloors: false,
        },
      },
    ]);
  });

  it('refuses a tampered record and a run with no action', () => {
    const tampered = load();
    tampered.decision = 'two-pass-budget-closed';
    const dir = mkdtempSync(join(tmpdir(), 'two-pass-budget-e2e-'));
    const path = join(dir, 'tampered.json');
    writeFileSync(path, `${JSON.stringify(tampered, null, 2)}\n`);
    const refused = run(['--assert', path]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('decision');
    const silent = run([]);
    expect(silent.status).toBe(2);
    expect(silent.stderr).toContain('usage: node scripts/martian-two-pass-budget.mjs');
  });

  it('gates the record in a workflow that runs the check and the assertion', () => {
    const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
    expect(workflow).toContain(
      'martian-two-pass-budget.mjs --check benchmarks/martian-two-pass-budget.json',
    );
    expect(workflow).toContain(
      'martian-two-pass-budget.mjs --assert benchmarks/martian-two-pass-budget.json',
    );
  });
});
