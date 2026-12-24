/**
 * **As a researcher, I read the second volume-matched shipped control arm and the rule §387 fixes from committed
 * files and the CLI.** (R-337, §387)
 *
 * `martian-budget-control-repeat.mjs --check` must reproduce the committed record byte for byte from the corroborated
 * refill matrix, the two committed shipped@5 control matrices and the golden corpus; `--assert` holds its arithmetic,
 * both pinned control-1 readings and the rule it names; the harness and field records of run `51588128433` agree with
 * the committed second control; and a tampered record is refused.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-budget-control-repeat.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-budget-control-repeat.json');
const HARNESS = join(ROOT, 'benchmarks', 'martian-harness-shipped-at-five-r2.json');
const FIELD = join(ROOT, 'benchmarks', 'field-comparison-shipped-at-five-r2.json');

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

describe('the budget-control repeat is read from the committed files', () => {
  it('reproduces the committed record byte for byte and asserts its rule', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('budget-control-repeat green');
  });

  it('pins the gate arm and both controls to their committed runs', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    expect(record.source).toMatchObject({
      gateRun: '51008354459',
      control1Run: '51558075566',
      control2Run: '51588128433',
      pullRequests: 50,
    });
    expect(record.gate).toMatchObject({
      comments: 245,
      truePositives: 79,
      precision: 0.3224,
      recall: 0.4566,
      f1: 0.378,
      coreF1: 0.3772,
    });
    expect(record.controls[0]).toMatchObject({
      run: '51558075566',
      comments: 243,
      truePositives: 74,
      f1: 0.3558,
      coreF1: 0.3491,
    });
    expect(record.controls[1].run).toBe('51588128433');
    expect(record.resolution).toBe(0.0281);
    expect(record.floors).toEqual({ all: 0.3858, core: 0.3735 });
  });

  it('combines the two draws by their unweighted mean and recomputes both deltas', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    const rate = (value: number) => Math.round(value * 10_000) / 10_000;
    const [first, second] = record.controls;
    expect(record.mean).toEqual({
      all: rate((first.f1 + second.f1) / 2),
      core: rate((first.coreF1 + second.coreF1) / 2),
    });
    expect(record.delta).toEqual({
      all: rate(record.gate.f1 - record.mean.all),
      core: rate(record.gate.coreF1 - record.mean.core),
    });
    expect(record.spread).toEqual({
      all: rate(Math.abs(first.f1 - second.f1)),
      core: rate(Math.abs(first.coreF1 - second.coreF1)),
    });
    expect(record.secondary.pooled.comments).toBe(first.comments + second.comments);
    expect(record.secondary.pooled.truePositives).toBe(first.truePositives + second.truePositives);
    expect(record.rule.name).toBe(
      ['selection', 'volume', 'gate-harms', 'inconclusive'].find((name) =>
        record.verdict.endsWith(`rule ${name}`),
      ),
    );
  });

  it('agrees with the harness and field records of the dispatched repeat', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    const second = record.controls[1];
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
      totalFindings: second.comments,
    });
    expect(harness.configuration.preCap).toMatchObject({ emitted: second.comments });
    expect(harness.generationSpend).toMatchObject({ failures: 0, unpricedCalls: 0 });
    const field = JSON.parse(readFileSync(FIELD, 'utf8'));
    const ours = field.rows.find((row: { isOurs?: boolean }) => row.isOurs);
    expect(ours).toMatchObject({
      tool: 'agentix-e',
      candidates: second.comments,
      tp: second.truePositives,
      precision: second.precision,
      recall: second.recall,
      f1: second.f1,
    });
    expect(field).toMatchObject({ prsScored: 50, judgeUnanswered: 0 });
  });

  it('refuses a tampered mean or rule', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    record.mean.all = 0.5;
    const dir = mkdtempSync(join(tmpdir(), 'budget-control-repeat-'));
    const tampered = join(dir, 'tampered.json');
    writeFileSync(tampered, JSON.stringify(record, null, 2));
    expect(run(['--check', tampered]).status).toBe(1);
    expect(run(['--assert', tampered]).status).toBe(1);
    const other = JSON.parse(readFileSync(RECORD, 'utf8'));
    other.rule.name = other.rule.name === 'volume' ? 'selection' : 'volume';
    const tamperedRule = join(dir, 'tampered-rule.json');
    writeFileSync(tamperedRule, JSON.stringify(other, null, 2));
    expect(run(['--assert', tamperedRule]).status).toBe(1);
  });

  it('prints usage and exits 2 when given no action', () => {
    const result = run([]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('usage: node scripts/martian-budget-control-repeat.mjs');
  });
});
