/**
 * **As a researcher, I read the volume-matched shipped control arm and the rule §385 fixes from committed files
 * and the CLI.** (R-335, §385)
 *
 * `martian-budget-control.mjs --check` must reproduce the committed record byte for byte from the corroborated refill
 * matrix, the fresh shipped@5 matrix, the committed shipped matrix and the golden corpus; `--assert` holds its
 * identities and the rule it names; the harness and field records of run `51558075566` agree with the committed
 * reading; and a tampered record is refused.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-budget-control.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-budget-control.json');
const HARNESS = join(ROOT, 'benchmarks', 'martian-harness-shipped-at-five.json');
const FIELD = join(ROOT, 'benchmarks', 'field-comparison-shipped-at-five.json');

function run(args: string[]): { stdout: string; stderr: string; status: number } {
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

describe('the budget control is read from the committed files', () => {
  it('reproduces the committed record byte for byte and asserts its rule', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('rule inconclusive');
  });

  it('names the two runs, the matched-volume arms and the $0 forecast', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    expect(record.source).toMatchObject({
      gateRun: '51008354459',
      controlRun: '51558075566',
      pullRequests: 50,
    });
    expect(record.gate).toMatchObject({
      comments: 245,
      truePositives: 79,
      precision: 0.3224,
      recall: 0.4566,
      f1: 0.378,
      coreTruePositives: 76,
      coreF1: 0.3772,
      clearsBothFloors: false,
    });
    expect(record.control).toMatchObject({
      comments: 243,
      truePositives: 74,
      precision: 0.3045,
      recall: 0.4277,
      f1: 0.3558,
      coreTruePositives: 70,
      coreF1: 0.3491,
      clearsBothFloors: false,
    });
    expect(record.delta).toEqual({ all: 0.0222, core: 0.0281 });
    expect(record.rule.name).toBe('inconclusive');
    expect(record.forecast.budget4).toMatchObject({ comments: 196, truePositives: 62, f1: 0.336 });
    expect(record.forecast.budget5).toMatchObject({ comments: 244, truePositives: 71, f1: 0.3405 });
  });

  it('agrees with the harness and field records of the dispatched run', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    const harness = JSON.parse(readFileSync(HARNESS, 'utf8'));
    expect(harness.configuration).toMatchObject({
      emission: 'shipped',
      emissionOrder: 'gate-before-budget',
      emissionBudget: 5,
      preCapJudged: 'off',
      scope: 'pull-request',
      laneSet: 'shipped',
      defectShapes: 'on',
      agent: 'off',
    });
    expect(harness).toMatchObject({
      prsInGolden: 50,
      prsScored: 50,
      prsWithoutDiff: 0,
      totalFindings: 243,
    });
    expect(harness.generationSpend).toMatchObject({
      calls: 250,
      failures: 0,
      retries: 0,
      unpricedCalls: 0,
      cacheHitRatio: 0.9787,
      costUsd: 0.547311,
    });
    expect(harness.configuration.preCap).toMatchObject({ emitted: 243 });
    const field = JSON.parse(readFileSync(FIELD, 'utf8'));
    const ours = field.rows.find((row: { isOurs?: boolean }) => row.isOurs);
    expect(ours).toMatchObject({
      tool: 'agentix-e',
      candidates: record.control.comments,
      tp: record.control.truePositives,
      precision: record.control.precision,
      recall: record.control.recall,
      f1: record.control.f1,
    });
    expect(field).toMatchObject({ prsScored: 50, judgeUnanswered: 0 });
  });

  it('refuses a tampered delta or rule', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    record.delta.all = 0.1;
    const dir = mkdtempSync(join(tmpdir(), 'budget-control-'));
    const tampered = join(dir, 'tampered.json');
    writeFileSync(tampered, JSON.stringify(record, null, 2));
    expect(run(['--check', tampered]).status).toBe(1);
    expect(run(['--assert', tampered]).status).toBe(1);
    const other = JSON.parse(readFileSync(RECORD, 'utf8'));
    other.rule.name = 'volume';
    const tamperedRule = join(dir, 'tampered-rule.json');
    writeFileSync(tamperedRule, JSON.stringify(other, null, 2));
    expect(run(['--assert', tamperedRule]).status).toBe(1);
  });

  it('prints usage and exits 2 when given no action', () => {
    const result = run([]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('usage: node scripts/martian-budget-control.mjs');
  });
});
