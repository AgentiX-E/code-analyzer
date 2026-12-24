/**
 * **As a researcher, I read the six-round reading agent's draw at emission budget 7 and the §389 verdict from
 * committed files and the CLI.** (R-337, §389)
 *
 * `martian-agent-recall.mjs --check` must reproduce the committed record byte for byte from the three incumbent folded
 * matrices, the fresh six-round matrix, its harness and field records and the golden corpus; `--assert` holds the
 * incumbent mean (0.3966 all-173 / 0.4007 Core-158, recomputed from the three draws), the reading's own arithmetic and
 * the rule it names; and a tampered record is refused.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-agent-recall.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-agent-recall.json');
const HARNESS = join(ROOT, 'benchmarks', 'martian-harness-agent-fold-b7-r6.json');
const FIELD = join(ROOT, 'benchmarks', 'martian-field-agent-fold-b7-r6.json');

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

describe('the agent recall is read from the committed files', () => {
  it('reproduces the committed record byte for byte and asserts its verdict', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('agent-recall green: 6 rounds read');
  });

  it('names the fresh run and recomputes the incumbent three-draw mean', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    expect(record.source.runs).toEqual({
      'R-328': '51382718230',
      'R-329': '51460296319',
      'R-336': '51567938800',
      'R-337': '51589771126',
    });
    expect(record.source).toMatchObject({
      harness: 'benchmarks/martian-harness-agent-fold-b7-r6.json',
      field: 'benchmarks/martian-field-agent-fold-b7-r6.json',
      pullRequests: 50,
    });
    expect(record.budget).toBe(7);
    expect(record.rounds).toBe(6);
    expect(record.floors).toEqual({ all: 0.3858, core: 0.3735 });
    const draws = record.incumbent.draws;
    expect(draws.map((entry: { draw: string }) => entry.draw)).toEqual(['R-328', 'R-329', 'R-336']);
    expect(record.incumbent.mean).toEqual({ all: 0.3966, core: 0.4007 });
    const rate = (value: number) => Math.round(value * 10_000) / 10_000;
    expect(rate(draws.reduce((sum: number, entry: { f1: number }) => sum + entry.f1, 0) / 3)).toBe(
      0.3966,
    );
    expect(
      rate(draws.reduce((sum: number, entry: { coreF1: number }) => sum + entry.coreF1, 0) / 3),
    ).toBe(0.4007);
  });

  it('agrees with the harness and field records of the six-round run', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    const reading = record.reading;
    const harness = JSON.parse(readFileSync(HARNESS, 'utf8'));
    expect(harness.configuration).toMatchObject({
      emission: 'shipped',
      emissionBudget: 7,
      preCapJudged: 'on',
      scope: 'pull-request',
      laneSet: 'shipped',
      defectShapes: 'on',
      agent: 'on',
      agentFold: 'file',
      agentRounds: 6,
    });
    expect(harness).toMatchObject({ prsInGolden: 50, prsScored: 50, prsWithoutDiff: 0 });
    expect(harness.configuration.preCap.emitted).toBe(reading.comments);
    expect(harness.agentArm.options.limits).toMatchObject({ maxRounds: 6, maxToolCalls: 18 });
    expect(record.agent).toMatchObject({
      call: 'on',
      fold: 'file',
      rounds: 6,
      emissionBudget: 7,
      prsScored: 50,
      prsWithoutDiff: 0,
      judgeUnanswered: 0,
    });
    expect(record.agent.counters.modelCalls).toBe(harness.generationSpend.calls);
    expect(record.agent.costUsd).toBe(harness.generationSpend.costUsd);
    const field = JSON.parse(readFileSync(FIELD, 'utf8'));
    expect(field.run.id).toBe('51589771126');
    expect(field.judge.unanswered).toBe(0);
    expect(record.verdict).toBe(record.rule.name);
    expect(['above-the-band', 'floor-clearing', 'refused']).toContain(record.verdict);
  });

  it('refuses a tampered mean or verdict', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    record.incumbent.mean.all = 0.5;
    const dir = mkdtempSync(join(tmpdir(), 'agent-recall-'));
    const tampered = join(dir, 'tampered.json');
    writeFileSync(tampered, JSON.stringify(record, null, 2));
    expect(run(['--check', tampered]).status).toBe(1);
    expect(run(['--assert', tampered]).status).toBe(1);
    const other = JSON.parse(readFileSync(RECORD, 'utf8'));
    other.verdict = other.verdict === 'refused' ? 'above-the-band' : 'refused';
    const tamperedVerdict = join(dir, 'tampered-verdict.json');
    writeFileSync(tamperedVerdict, JSON.stringify(other, null, 2));
    expect(run(['--assert', tamperedVerdict]).status).toBe(1);
  });

  it('prints usage and exits 2 when given no action', () => {
    const result = run([]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('usage: node scripts/martian-agent-recall.mjs');
  });
});
