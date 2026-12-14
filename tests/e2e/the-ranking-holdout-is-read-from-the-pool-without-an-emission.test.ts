/**
 * **As a researcher, I read a ranking candidate out of sample from the pool that was already judged - before buying an
 * emission for it.**
 *
 * R-263 found the agreement order ahead by a noise-sized `0.0019` at its best cut and tied at the shipped cap. This case
 * builds a tiny pool where agreement beats shipped at budget two and ties at the cap, and checks the holdout script
 * prints the split/LOO summary, writes a record with the cap/cut verdict, refuses a drifted copy or a published table
 * the shipped cap does not reproduce, and makes no model call.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/martian-ranking-holdout.mjs';

const poolRow = (overrides: Record<string, unknown>) => ({
  i: 0,
  text: 'comment',
  path: 'src/a.ts',
  line: 1,
  lane: 'security',
  severity: 'High',
  severityRank: 3,
  score: 0.9,
  evidence: { agreement: 1 },
  emitted: true,
  arrival: 0,
  pathCrowding: 0,
  matches: [],
  unanswered: 0,
  ...overrides,
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'martian-ranking-holdout-e2e-'));
  const matrix = {
    version: 'judge-matrix-v1',
    measuredAt: '2026-12-15',
    judge: {
      model: 'deepseek-chat',
      endpoint: 'https://api.deepseek.com/v1',
      prompt: 'step3_judge_comments',
    },
    prs: {
      'https://github.com/o/r/pull/1': {
        goldens: 2,
        tools: {
          'agentix-e': {
            ranked: true,
            rows: [
              poolRow({ i: 0, score: 0.9, arrival: 0, matches: [0] }),
              poolRow({ i: 1, score: 0.8, arrival: 1, matches: [0] }),
              poolRow({
                i: 2,
                score: 0.1,
                arrival: 2,
                matches: [1],
                evidence: { agreement: 5 },
              }),
            ],
          },
        },
      },
      'https://github.com/o/r/pull/2': {
        goldens: 1,
        tools: {
          'agentix-e': { ranked: true, rows: [poolRow({ i: 0, matches: [0] })] },
        },
      },
    },
  };
  const matrixPath = join(dir, 'pool-matrix.json');
  writeFileSync(matrixPath, `${JSON.stringify(matrix, null, 2)}\n`);
  return { dir, matrix: matrixPath, json: join(dir, 'holdout.json') };
}

function run(args: string[]): { stdout: string; status: number } {
  try {
    const stdout = execFileSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
    return { stdout, status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      status: failure.status ?? 1,
    };
  }
}

describe('a ranking candidate is read out of sample from the recorded pool', () => {
  it('prints the cap tie and the best cut, and writes the record', () => {
    const files = fixture();
    const { stdout, status } = run([
      files.matrix,
      '--budgets',
      '2,12',
      '--cap',
      '12',
      '--json',
      files.json,
    ]);
    expect(status).toBe(0);
    expect(stdout).toContain('2 pull requests');
    expect(stdout).toContain('3 goldens');
    expect(stdout).toContain('cap tied: shipped, crowded, agreement, legacy');
    expect(stdout).toContain('best cut: agreement k=2');
    expect(stdout).toContain('keep shipped order and the 12-comment cap');

    const record = JSON.parse(readFileSync(files.json, 'utf8')) as {
      version: string;
      corpus: { pullRequests: number; goldens: number };
      evaluations: { budget: number; full: { agreement: { f1: number } } }[];
      verdict: {
        capBudget: number;
        capTied: string[];
        bestCut: { policy: string; budget: number; f1: number };
        bestCutStable: boolean;
        recommendation: string;
      };
    };
    expect(record.version).toBe('martian-ranking-holdout-v1');
    expect(record.corpus).toEqual({ pullRequests: 2, goldens: 3 });
    expect(record.evaluations.find((entry) => entry.budget === 2)?.full.agreement.f1).toBe(1);
    expect(record.verdict).toMatchObject({
      capBudget: 12,
      bestCut: { policy: 'agreement', budget: 2, f1: 1 },
      bestCutStable: false,
      recommendation: 'keep shipped order and the 12-comment cap',
    });
  });

  it('refuses a published comparison whose tp the shipped cap does not reproduce', () => {
    const files = fixture();
    const comparison = join(files.dir, 'comparison.json');
    writeFileSync(
      comparison,
      JSON.stringify({ rows: [{ tool: 'agentix-e', tp: 3, candidates: 4 }] }),
    );
    expect(
      run([files.matrix, '--budgets', '2,12', '--cap', '12', '--comparison', comparison]).status,
    ).toBe(0);
    writeFileSync(
      comparison,
      JSON.stringify({ rows: [{ tool: 'agentix-e', tp: 1, candidates: 4 }] }),
    );
    const { stdout, status } = run([
      files.matrix,
      '--budgets',
      '2,12',
      '--cap',
      '12',
      '--comparison',
      comparison,
    ]);
    expect(status).toBe(1);
    expect(stdout).toContain('different emissions');
  });

  it('refuses a committed holdout record that drifted from the matrix', () => {
    const files = fixture();
    expect(
      run([files.matrix, '--budgets', '2,12', '--cap', '12', '--json', files.json]).status,
    ).toBe(0);
    const committed = JSON.parse(readFileSync(files.json, 'utf8')) as Record<string, unknown>;
    writeFileSync(files.json, JSON.stringify({ ...committed, budgets: [99] }));
    const { stdout, status } = run([
      files.matrix,
      '--budgets',
      '2,12',
      '--cap',
      '12',
      '--json',
      files.json,
      '--check',
    ]);
    expect(status).toBe(1);
    expect(stdout).toContain('does not match the ranking holdout');
  });
});
