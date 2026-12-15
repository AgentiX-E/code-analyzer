/**
 * **As a researcher, I price a ranking change at the real cap from the pool in front of it - offline, with a refusal on
 * any table the matrix does not reproduce.**
 *
 * R-262's paid lesson was that a curve over emitted rows answers the wrong question, because the product ranks before
 * the cap. This case builds a pool record where the emitted two comments cover none of a golden while a third dropped
 * candidate does, and checks that the pool curve prices shipped (0), the corroboration order at the cap (1), the cap's
 * own price and the pool's reach - all from one fixture with no model call.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/martian-pool-curve.mjs';
const PAGE = 'scripts/martian-pool-page.mjs';

const poolRow = (overrides: Record<string, unknown>) => ({
  i: 0,
  text: 'comment',
  path: 'src/a.ts',
  line: 1,
  lane: 'correctness',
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

function fixture(options: { publishedTp?: number; publishedPairs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'martian-pool-e2e-'));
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
        goldens: 1,
        tools: {
          'agentix-e': {
            ranked: true,
            rows: [
              ...Array.from({ length: 12 }, (_, at) =>
                poolRow({
                  i: at,
                  score: Number((0.9 - at * 0.05).toFixed(2)),
                  arrival: at,
                  pathCrowding: at,
                  emitted: true,
                  matches: [],
                }),
              ),
              poolRow({
                i: 12,
                score: 0.1,
                arrival: 12,
                pathCrowding: 12,
                emitted: false,
                matches: [0],
                evidence: { agreement: 4 },
              }),
            ],
          },
        },
      },
    },
  };
  const publishedTp = options.publishedTp ?? 0;
  const field = {
    judge: { model: 'deepseek-chat', endpoint: 'https://api.deepseek.com/v1' },
    matchProtocol: 'maximum-matching',
    preCap: { source: 'precap.json', publishedPoint: 'emitted subset' },
    matrix: {
      path: join(dir, 'martian-pool-matrix.json'),
      version: 'judge-matrix-v1',
      pairs: options.publishedPairs ?? 13,
    },
    rows: [
      {
        tool: 'agentix-e',
        isOurs: true,
        tp: publishedTp,
        fp: 12 - publishedTp,
        fn: 1 - publishedTp,
        precision: publishedTp / 12,
        recall: publishedTp,
        f1: 0,
      },
    ],
  };
  const matrixPath = join(dir, 'martian-pool-matrix.json');
  const fieldPath = join(dir, 'martian-pool-comparison.json');
  writeFileSync(matrixPath, `${JSON.stringify(matrix, null, 2)}\n`);
  writeFileSync(fieldPath, `${JSON.stringify(field, null, 2)}\n`);
  return { dir, matrix: matrixPath, field: fieldPath, json: join(dir, 'pool-curve.json') };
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

type Point = { budget: number; emitted: number; truePositives: number; f1: number };
type RecordShape = {
  matrix: {
    poolRows: number;
    emittedRows: number;
    droppedRows: number;
    cappedPullRequests: number;
  };
  shippedOrderReproduced: boolean;
  arms: {
    shipped: {
      shipped: { emitted: number; truePositives: number; f1: number };
      matchesShippedAtBudget12: boolean;
      curve: Point[];
    };
    crowded: { curve: Point[] };
    agreement: { curve: Point[] };
  };
  reachable: { truePositives: number };
  capPricing: { budget: number; truePositives: number; f1: number; publishedGain: number }[];
};

describe('a pool curve prices the cap and the ranking over the pool', () => {
  it('prints the pool, the shipped point and the corroboration gain at the cap, and writes the record', () => {
    const files = fixture();
    const { stdout, status } = run([
      files.matrix,
      '--comparison',
      files.field,
      '--json',
      files.json,
    ]);
    expect(status).toBe(0);
    expect(stdout).toContain('13 pool candidates');
    expect(stdout).toContain('12 emitted');
    expect(stdout).toContain('1 dropped at the cap');
    expect(stdout).toContain('budget 12 matches published emitted point: true');
    expect(stdout).toContain('shipped order reproduced from recorded keys: true');

    const record = JSON.parse(readFileSync(files.json, 'utf8')) as RecordShape;
    // **The date travels from the matrix rather than the wall clock**, because a `--check` on the next day must
    // re-derive the same bytes; a derived record that changes when the calendar does fails every CI run at midnight.
    expect((record as RecordShape & { measuredAt: string }).measuredAt).toBe('2026-12-14');
    expect(record.matrix).toMatchObject({
      poolRows: 13,
      emittedRows: 12,
      droppedRows: 1,
      cappedPullRequests: 1,
    });
    expect(record.shippedOrderReproduced).toBe(true);
    expect(record.arms.shipped.shipped).toMatchObject({ emitted: 12, truePositives: 0, f1: 0 });
    expect(record.arms.shipped.matchesShippedAtBudget12).toBe(true);
    expect(record.arms.shipped.curve.find((point) => point.budget === 12)?.truePositives).toBe(0);
    expect(record.arms.agreement.curve.find((point) => point.budget === 12)?.truePositives).toBe(1);
    expect(record.arms.crowded.curve.find((point) => point.budget === 12)?.truePositives).toBe(0);
    expect(record.reachable.truePositives).toBe(1);
    // **Raising the cap to 14 emits every candidate and reaches the golden**, which is what pricing the cap means.
    const raised = record.capPricing.find((point) => point.budget === 14);
    expect(raised?.truePositives).toBe(1);
    expect(raised?.f1).toBeCloseTo(2 / 14, 4);
  });

  it('refuses a published table the emitted subset does not reproduce', () => {
    const files = fixture({ publishedTp: 1 });
    const { stdout, status } = run([files.matrix, '--comparison', files.field]);
    expect(status).toBe(1);
    expect(stdout).toContain('different emissions');
  });

  it('refuses a table that says it paid for a different number of pairs', () => {
    const files = fixture({ publishedPairs: 999 });
    const { stdout, status } = run([files.matrix, '--comparison', files.field]);
    expect(status).toBe(1);
    expect(stdout).toContain('13');
    expect(stdout).toContain('999');
  });

  it('refuses a committed pool curve that no longer follows from the matrix', () => {
    const files = fixture();
    expect(run([files.matrix, '--comparison', files.field, '--json', files.json]).status).toBe(0);
    const committed = JSON.parse(readFileSync(files.json, 'utf8')) as Record<string, unknown>;
    writeFileSync(files.json, JSON.stringify({ ...committed, budgets: [99] }));
    const { stdout, status } = run([
      files.matrix,
      '--comparison',
      files.field,
      '--json',
      files.json,
      '--check',
    ]);
    expect(status).toBe(1);
    expect(stdout).toContain('does not match the pool curve');
  });

  it('draws a clickable page from the record and refuses one that drifted', () => {
    const files = fixture();
    expect(run([files.matrix, '--comparison', files.field, '--json', files.json]).status).toBe(0);
    const page = join(files.dir, 'martian-pool.html');
    const drawn = execFileSync('node', [PAGE, '--from', files.json, '--out', page], {
      encoding: 'utf8',
    });
    expect(drawn).toContain('wrote');
    const html = readFileSync(page, 'utf8');
    expect(html).toContain('Before the cap');
    expect(html).toContain('13</b> candidates');
    expect(html).toContain('12</b>');
    expect(html).toContain('Corroboration order at k=12');
    expect(html).toContain('martian-field.html');
    // **Byte-for-byte gate**: a page edited by hand is refused rather than left beside its record.
    expect(
      execFileSync('node', [PAGE, '--check', '--out', page, '--from', files.json], {
        encoding: 'utf8',
      }),
    ).toBe('');
    writeFileSync(page, `${html}<!-- edited -->`);
    let refused = false;
    try {
      execFileSync('node', [PAGE, '--check', '--out', page, '--from', files.json], {
        encoding: 'utf8',
      });
    } catch (error) {
      refused = true;
      expect(String((error as { stderr?: string }).stderr ?? '')).toContain('is not what');
    }
    expect(refused).toBe(true);
  });
});
