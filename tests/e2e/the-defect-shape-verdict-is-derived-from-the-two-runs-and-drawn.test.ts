/**
 * **As a researcher, I pair the shipped and swept runs, read the registered verdict, and open one clickable page.**
 *
 * The unit suite checks the bands through the imported function. This case does what a person does instead: it writes
 * the four records a pair of runs produced (two board records and two generation-gap records), runs the two commands,
 * reads the verdict JSON and the drawn page, and checks that a hand edit to the page is refused by `--check`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ours = (overrides: Record<string, unknown> = {}) => ({
  tool: 'agentix-e',
  isOurs: true,
  candidates: 517,
  tp: 95,
  fp: 422,
  fn: 78,
  precision: 0.1838,
  recall: 0.5491,
  f1: 0.2754,
  f05: 0.212,
  f2: 0.3929,
  ...overrides,
});
const theirs = (overrides: Record<string, unknown> = {}) => ({
  tool: 'open-code-review-deepseek',
  isOurs: false,
  candidates: 524,
  tp: 93,
  fp: 431,
  fn: 80,
  precision: 0.1775,
  recall: 0.5376,
  f1: 0.2669,
  f05: 0.2049,
  f2: 0.3824,
  ...overrides,
});
const record = (
  our: Record<string, unknown>,
  their: Record<string, unknown>,
  configuration: Record<string, unknown> = {},
) => ({
  measuredAt: '2026-12-15',
  corpus: { pullRequests: 50, goldens: 173 },
  judge: {
    model: 'deepseek-chat',
    endpoint: 'https://api.deepseek.com/v1',
    prompt: 'step3_judge_comments',
  },
  configuration: {
    remarks: 'off',
    source: 'recorded',
    breadth: 'shared',
    scope: 'pull-request',
    laneSet: 'shipped',
    ...configuration,
  },
  run: { id: '1', artifact: '2' },
  rows: [their, our],
});
const gap = (overrides: Record<string, unknown> = {}) => ({
  version: 'martian-generation-gap-v1',
  corpus: { pullRequests: 50, goldens: 173 },
  coverage: {
    ours: {
      poolRows: 676,
      emittedRows: 517,
      poolReachable: 101,
      emittedReachable: 98,
      poolScored: 98,
      emittedScored: 95,
      cappedOnly: 3,
      ...overrides,
    },
    competitor: {
      poolRows: 524,
      emittedRows: 524,
      poolReachable: 93,
      emittedReachable: 93,
      poolScored: 93,
      emittedScored: 93,
      cappedOnly: 0,
    },
    partition: { both: 64, oursOnly: 37, competitorOnly: 29, neither: 43 },
  },
  lanes: [
    {
      lane: 'security',
      poolRows: 202,
      emittedRows: 174,
      poolReachable: 64,
      poolScored: 56,
      emittedScored: 53,
      exclusivePool: 46,
    },
  ],
  categories: [
    { category: 'bug', goldens: 94, both: 36, oursOnly: 21, competitorOnly: 18, neither: 19 },
  ],
});

const run = (args: readonly string[]): string =>
  execFileSync('node', [...args], { encoding: 'utf8' });

function fixtures(): {
  dir: string;
  baseline: string;
  sweep: string;
  baselineGap: string;
  sweepGap: string;
} {
  const dir = mkdtempSync(join(tmpdir(), 'martian-defect-shape-e2e-'));
  const baseline = join(dir, 'baseline.json');
  const sweep = join(dir, 'sweep.json');
  const baselineGap = join(dir, 'baseline-gap.json');
  const sweepGap = join(dir, 'sweep-gap.json');
  writeFileSync(baseline, JSON.stringify(record(ours(), theirs())));
  writeFileSync(
    sweep,
    JSON.stringify(
      record(
        ours({
          candidates: 499,
          tp: 90,
          fp: 409,
          fn: 83,
          precision: 0.1804,
          recall: 0.5202,
          f1: 0.2679,
        }),
        theirs({ tp: 94, fp: 430, fn: 79, precision: 0.1794, recall: 0.5434, f1: 0.2697 }),
        { defectShapes: 'on' },
      ),
    ),
  );
  writeFileSync(baselineGap, JSON.stringify(gap()));
  writeFileSync(
    sweepGap,
    JSON.stringify(
      gap({
        emittedRows: 499,
        poolReachable: 98,
        emittedReachable: 90,
        poolScored: 98,
        emittedScored: 90,
        cappedOnly: 8,
      }),
    ),
  );
  return { dir, baseline, sweep, baselineGap, sweepGap };
}

describe('the defect-shape verdict is derived from the two runs and drawn as one page', () => {
  it('derives the verdict record and draws the page, refusing a hand-edited page', () => {
    const files = fixtures();
    const verdict = join(files.dir, 'verdict.json');
    run([
      'scripts/martian-defect-shape-verdict.mjs',
      '--baseline',
      files.baseline,
      '--sweep',
      files.sweep,
      '--baseline-gap',
      files.baselineGap,
      '--sweep-gap',
      files.sweepGap,
      '--json',
      verdict,
    ]);
    const written = JSON.parse(readFileSync(verdict, 'utf8'));
    expect(written.decision.verdict).toBe('reject');
    expect(written.arms.sweep.f1).toBeCloseTo(0.2679, 4);
    expect(written.coverage.sweep.poolReachable).toBe(98);
    expect(written.coverage.shipped.poolReachable).toBe(101);
    expect(written.delta.f1).toBeCloseTo(-0.0075, 4);
    run([
      'scripts/martian-defect-shape-verdict.mjs',
      '--baseline',
      files.baseline,
      '--sweep',
      files.sweep,
      '--baseline-gap',
      files.baselineGap,
      '--sweep-gap',
      files.sweepGap,
      '--json',
      verdict,
      '--check',
    ]);

    const page = join(files.dir, 'page.html');
    run(['scripts/martian-defect-shape-page.mjs', '--from', verdict, '--out', page]);
    const drawn = readFileSync(page, 'utf8');
    expect(drawn).toContain('Rejected');
    expect(drawn).toContain('DEFECT-SHAPE SWEEP');
    expect(drawn).toContain('martian-defect-shape-generation-gap.html');
    expect(drawn).toContain('0.2679');

    run(['scripts/martian-defect-shape-page.mjs', '--from', verdict, '--out', page, '--check']);
    writeFileSync(page, `${drawn}\n<!-- edited -->\n`);
    expect(() =>
      run(['scripts/martian-defect-shape-page.mjs', '--from', verdict, '--out', page, '--check']),
    ).toThrow();
  });

  it('refuses a sweep record that did not record the prompt device', () => {
    const files = fixtures();
    const wrong = JSON.parse(readFileSync(files.sweep, 'utf8'));
    wrong.configuration = { ...wrong.configuration, defectShapes: 'off' };
    writeFileSync(files.sweep, JSON.stringify(wrong));
    expect(() =>
      run([
        'scripts/martian-defect-shape-verdict.mjs',
        '--baseline',
        files.baseline,
        '--sweep',
        files.sweep,
        '--baseline-gap',
        files.baselineGap,
        '--sweep-gap',
        files.sweepGap,
        '--json',
        join(files.dir, 'verdict.json'),
      ]),
    ).toThrow();
  });
});
