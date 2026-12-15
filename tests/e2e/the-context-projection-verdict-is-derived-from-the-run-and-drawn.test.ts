/**
 * **As a researcher, I pair the shipped and projected runs, read the registered verdict, and open one clickable page.**
 *
 * The unit suite checks the bands through the imported function. This case does what a person does instead: it writes
 * the three records a pair of runs produced (the §297 baseline board record, the projected arm board record and the
 * arm's harness record), runs the two commands, reads the verdict JSON and the drawn page, and checks that a hand edit
 * to the page or to the verdict is refused by `--check`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ours = (overrides: Record<string, unknown> = {}) => ({
  tool: 'agentix-e',
  isOurs: true,
  candidates: 478,
  tp: 101,
  fp: 377,
  fn: 72,
  precision: 0.2113,
  recall: 0.5838,
  f1: 0.3103,
  f05: 0.2422,
  f2: 0.4316,
  ...overrides,
});
const theirs = (overrides: Record<string, unknown> = {}) => ({
  tool: 'open-code-review-deepseek',
  isOurs: false,
  candidates: 524,
  tp: 91,
  fp: 433,
  fn: 82,
  precision: 0.1737,
  recall: 0.526,
  f1: 0.2611,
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
    defectShapes: 'on',
    ...configuration,
  },
  run: { id: '49465582944', artifact: '1' },
  rows: [their, our],
});
const harness = {
  prsScored: 50,
  contextProjection: {
    calls: 50,
    projected: 47,
    fallback: 3,
    originalBytes: 10000,
    projectedBytes: 8000,
    savedBytes: 2000,
    originalTokens: 2500,
    projectedTokens: 2000,
    savedTokens: 500,
    reasons: { projected: 47, 'not-smaller-bytes': 3 },
  },
  configuration: { contextProjection: 'on' },
};

const run = (args: readonly string[]): string =>
  execFileSync('node', [...args], { encoding: 'utf8' });

function fixtures(): {
  dir: string;
  baseline: string;
  arm: string;
  harness: string;
  json: string;
  out: string;
} {
  const dir = mkdtempSync(join(tmpdir(), 'martian-context-projection-e2e-'));
  const baseline = join(dir, 'baseline.json');
  const arm = join(dir, 'arm.json');
  const harnessPath = join(dir, 'harness.json');
  const json = join(dir, 'verdict.json');
  const out = join(dir, 'page.html');
  writeFileSync(baseline, JSON.stringify(record(ours(), theirs())));
  writeFileSync(arm, JSON.stringify(record(ours(), theirs(), { contextProjection: 'on' })));
  writeFileSync(harnessPath, JSON.stringify(harness));
  return { dir, baseline, arm, harness: harnessPath, json, out };
}

describe('the context-projection verdict is derived from the run and drawn', () => {
  it('derives the verdict, draws the page, and refuses a hand-edited record or page', () => {
    const f = fixtures();
    run([
      'scripts/martian-context-projection-verdict.mjs',
      '--baseline',
      f.baseline,
      '--arm',
      f.arm,
      '--harness',
      f.harness,
      '--json',
      f.json,
    ]);
    const record = JSON.parse(readFileSync(f.json, 'utf8')) as {
      decision: { verdict: string };
      projection: { savedBytes: number };
    };
    expect(record.decision.verdict).toBe('accept');
    expect(record.projection.savedBytes).toBe(2000);

    run(['scripts/martian-context-projection-page.mjs', '--from', f.json, '--out', f.out]);
    const page = readFileSync(f.out, 'utf8');
    expect(page).toContain('Context-projection arm on the Martian corpus');
    expect(page).toContain('Accepted');
    expect(page).toContain('context-economy.html');
    expect(page).toContain('2000');

    // The record and the page re-derive byte for byte.
    expect(
      run([
        'scripts/martian-context-projection-verdict.mjs',
        '--baseline',
        f.baseline,
        '--arm',
        f.arm,
        '--harness',
        f.harness,
        '--json',
        f.json,
        '--check',
      ]),
    ).toContain('MARTIAN-CONTEXT-PROJECTION-VERDICT ok: accept');
    expect(
      run([
        'scripts/martian-context-projection-page.mjs',
        '--from',
        f.json,
        '--out',
        f.out,
        '--check',
      ]),
    ).toBe('');

    // A hand edit to the page and a hand edit to the verdict are both refused.
    writeFileSync(f.out, page.replace('Accepted', 'Rejected'));
    expect(() =>
      run([
        'scripts/martian-context-projection-page.mjs',
        '--from',
        f.json,
        '--out',
        f.out,
        '--check',
      ]),
    ).toThrow();
    writeFileSync(
      f.json,
      readFileSync(f.json, 'utf8').replace('"savedBytes": 2000', '"savedBytes": 9999'),
    );
    expect(() =>
      run([
        'scripts/martian-context-projection-verdict.mjs',
        '--baseline',
        f.baseline,
        '--arm',
        f.arm,
        '--harness',
        f.harness,
        '--json',
        f.json,
        '--check',
      ]),
    ).toThrow();
  });
});
