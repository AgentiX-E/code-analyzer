/**
 * **As a maintainer, I re-cut a past run's comments at every budget, offline, and the tool refuses a table it cannot
 * reproduce.**
 *
 * The unit suite asserts the arithmetic by importing it. This case does what the next iteration will actually do: it
 * takes a matrix and a published table - the two files a dispatch uploads - and runs the command with nothing else in the
 * directory. **That difference matters**, because a script whose argument parsing or guard is broken still passes every
 * test that imports its functions.
 *
 * **And it checks the refusal a reader would hit**, in both directions: a table whose `tp` no longer matches the matrix is
 * a table about a different emission and exits non-zero, and a committed record the derivation no longer agrees with is
 * refused by `--check` rather than silently replaced.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/martian-selection-curve.mjs';

const fBeta = (precision: number, recall: number, beta: number): number => {
  const b2 = beta * beta;
  return ((1 + b2) * precision * recall) / (b2 * precision + recall);
};

const row = (i: number, matches: number[], lane = 'correctness') => ({
  i,
  text: `comment ${String(i)}`,
  path: 'src/load.ts',
  line: i + 1,
  lane,
  severity: 'Medium',
  matches,
  unanswered: 0,
});

/**
 * **Two pull requests, five comments, three goldens.** The first pull request's ranking puts a comment that carries
 * nothing above one that carries a golden, which is the shape every figure on this board currently has; the second's is
 * already optimal. The competitor's arm is listed in arrival order and is marked as such.
 */
function fixture(options: { publishedTp?: number; publishedPairs?: number } = {}): {
  dir: string;
  matrix: string;
  field: string;
  json: string;
} {
  const dir = mkdtempSync(join(tmpdir(), 'martian-curve-e2e-'));
  const matrix = {
    version: 'judge-matrix-v1',
    judge: {
      model: 'deepseek-chat',
      endpoint: 'https://api.deepseek.com/v1',
      prompt: 'step3_judge_comments',
    },
    measuredAt: '2026-12-14',
    prs: {
      'https://github.com/o/r/pull/1': {
        goldens: 2,
        tools: {
          'agentix-e': {
            ranked: true,
            rows: [row(0, []), row(1, [0]), row(2, [1]), row(3, [])],
          },
          'open-code-review-deepseek': {
            ranked: false,
            rows: [row(0, [0]), row(1, []), row(2, [1])],
          },
        },
      },
      'https://github.com/o/r/pull/2': {
        goldens: 1,
        tools: {
          'agentix-e': { ranked: true, rows: [row(0, [0])] },
          'open-code-review-deepseek': { ranked: false, rows: [row(0, [0]), row(1, [])] },
        },
      },
    },
  };

  // **The published rows are derived from the fixture's own counts**, not typed: `tp 3` on five comments and three
  // goldens, which is exactly what the matrix's maximum matching gives - two on the first pull request, one on the second.
  const published = options.publishedTp ?? 3;
  const precision = published / 5;
  const recall = published / 3;
  const field = {
    judge: { model: 'deepseek-chat', endpoint: 'https://api.deepseek.com/v1' },
    matchProtocol: 'maximum-matching',
    // **The bill, when the table carries one**, which the real record does and this fixture only does on request: the
    // matrix prices `4×2 + 3×2 + 1×1 + 2×1 = 17` pairs, so a table that says anything else is describing another run.
    ...(options.publishedPairs === undefined
      ? {}
      : {
          matrix: {
            path: join(dir, 'martian-judge-matrix.json'),
            version: 'judge-matrix-v1',
            pairs: options.publishedPairs,
          },
        }),
    rows: [
      {
        tool: 'agentix-e',
        isOurs: true,
        tp: published,
        fp: 5 - published,
        fn: 3 - published,
        precision,
        recall,
        f1: fBeta(precision, recall, 1),
      },
      {
        tool: 'open-code-review-deepseek',
        isOurs: false,
        tp: 3,
        fp: 2,
        fn: 0,
        precision: 3 / 5,
        recall: 1,
        f1: fBeta(3 / 5, 1, 1),
      },
    ],
  };

  const matrixPath = join(dir, 'martian-judge-matrix.json');
  const fieldPath = join(dir, 'field-comparison.json');
  writeFileSync(matrixPath, `${JSON.stringify(matrix, null, 2)}\n`);
  writeFileSync(fieldPath, `${JSON.stringify(field, null, 2)}\n`);
  return { dir, matrix: matrixPath, field: fieldPath, json: join(dir, 'curve.json') };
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

describe('a curve is redrawn from the verdicts a run paid for', () => {
  it('prints the curve, the ceiling and the cut the ranking should have taken', () => {
    const files = fixture();
    const { stdout, status } = run([files.matrix, '--field', files.field, '--json', files.json]);
    expect(status).toBe(0);
    // **The guard's own line**, because a table that sits beside a figure it does not describe is the failure this whole
    // device exists to make impossible.
    expect(stdout).toContain('reproduces 3 tp');
    // The ceiling column is what the ranking is priced against, and it is printed at every budget.
    expect(stdout).toMatch(/budget\s+emitted\s+tp\s+ceiling/);
    expect(stdout).toContain('best cut');
    expect(stdout).toContain('perfect ordering at k=');
    expect(stdout).toContain('can reach');

    const record = JSON.parse(readFileSync(files.json, 'utf8')) as {
      arms: Record<
        string,
        {
          shipped: { truePositives: number };
          ceiling: { f1: number }[];
          curve: { f1: number }[];
          verdict: { reproduces: boolean };
        }
      >;
    };
    // **One arm, written by the fixture two lines above**, and a missing one is a failure of this case rather than a
    // case the code under test has to survive.
    const ours = record.arms['agentix-e'];
    if (ours === undefined) throw new Error('the fixture wrote no row for agentix-e');
    expect(ours.shipped.truePositives).toBe(3);
    expect(ours.verdict.reproduces).toBe(true);
    // **The ceiling dominates the curve at every budget**, which is the one relation the whole table is read for.
    for (const [at, point] of ours.curve.entries()) {
      const top = ours.ceiling[at];
      expect(top).toBeDefined();
      expect(top?.f1 ?? 0).toBeGreaterThanOrEqual(point.f1 - 1e-4);
    }
  });

  it('refuses a published table the matrix does not reproduce', () => {
    // **`tp 2` on a matrix whose maximum matching is 3**: every other number in the table would still print, and the
    // reader would take "the shipped point" from a row that belongs to a different emission.
    const files = fixture({ publishedTp: 2 });
    const { stdout, status } = run([files.matrix, '--field', files.field]);
    expect(status).toBe(1);
    expect(stdout).toContain('DOES NOT REPRODUCE the published 2 tp');
  });

  it('refuses a table that says it paid for a different number of pairs', () => {
    // **The number the ceiling and the bill are both priced against.** The matrix can price its own pairs from the rows
    // (`Σ rows × goldens`), so a table that spent a different amount was produced by a different loop - and the curve
    // would then sit beside a figure describing another dispatch, which is the failure this device exists to prevent.
    const files = fixture({ publishedPairs: 999 });
    const { stdout, status } = run([files.matrix, '--field', files.field]);
    expect(status).toBe(1);
    expect(stdout).toContain('17');
    expect(stdout).toContain('999');
  });

  it('refuses a committed record that no longer follows from the matrix', () => {
    const files = fixture();
    expect(run([files.matrix, '--field', files.field, '--json', files.json]).status).toBe(0);
    const committed = JSON.parse(readFileSync(files.json, 'utf8')) as Record<string, unknown>;
    writeFileSync(files.json, `${JSON.stringify({ ...committed, budgets: [99] }, null, 2)}\n`);
    const { stdout, status } = run([
      files.matrix,
      '--field',
      files.field,
      '--json',
      files.json,
      '--check',
    ]);
    expect(status).toBe(1);
    expect(stdout).toContain('does not match the curve derived from');
  });

  it('refuses a matrix it does not know rather than reading it optimistically', () => {
    const files = fixture();
    const matrix = JSON.parse(readFileSync(files.matrix, 'utf8')) as Record<string, unknown>;
    writeFileSync(files.matrix, `${JSON.stringify({ ...matrix, version: 'judge-matrix-v0' })}\n`);
    const { stdout, status } = run([files.matrix]);
    expect(status).not.toBe(0);
    expect(stdout).toContain('knows judge-matrix-v1');
  });
});
