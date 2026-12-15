/**
 * **As a researcher, I pair the shipped and cache-aligned runs, read the registered verdict, and open one clickable page.**
 *
 * The unit suite checks the bands through the imported function. This case does what a person does instead: it writes
 * the three records a pair of runs produced (the §297 baseline board record, the cache-aligned arm board record and the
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
  run: { id: '49473408610', artifact: '1' },
  rows: [their, our],
});
const harness = {
  prsScored: 50,
  configuration: {
    cachePrefix: 'on',
    contextProjection: 'off',
    defectShapes: 'on',
    scope: 'pull-request',
    laneSet: 'shipped',
  },
  generationSpend: {
    calls: 250,
    failures: 0,
    retries: 0,
    unpricedCalls: 0,
    promptTokens: 1000000,
    cacheHitTokens: 500000,
    cacheMissTokens: 500000,
    completionTokens: 150000,
    costUsd: 0.45,
    cacheNeutralUsd: 0.55,
    cacheHitRatio: 0.5,
    byTag: [
      {
        tag: 'review:security',
        calls: 50,
        promptTokens: 200000,
        cacheHitTokens: 100000,
        completionTokens: 30000,
        costUsd: 0.09,
      },
    ],
  },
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
  const dir = mkdtempSync(join(tmpdir(), 'martian-cache-prefix-e2e-'));
  const baseline = join(dir, 'baseline.json');
  const arm = join(dir, 'arm.json');
  const harnessPath = join(dir, 'harness.json');
  const json = join(dir, 'verdict.json');
  const out = join(dir, 'page.html');
  writeFileSync(baseline, JSON.stringify(record(ours(), theirs())));
  // The arm ran competitor: off, so its board record carries our row only.
  const armRecord = record(ours(), theirs(), { contextProjection: 'off', cachePrefix: 'on' });
  armRecord.rows = [ours()];
  writeFileSync(arm, JSON.stringify(armRecord));
  writeFileSync(harnessPath, JSON.stringify(harness));
  return { dir, baseline, arm, harness: harnessPath, json, out };
}

describe('the cache-prefix verdict is derived from the run and drawn', () => {
  it('derives the verdict, draws the page, and refuses a hand-edited record or page', () => {
    const f = fixtures();
    run([
      'scripts/martian-cache-prefix-verdict.mjs',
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
      cache: { arm: { cacheHitTokens: number }; cachedTokensMultiple: number };
    };
    expect(record.decision.verdict).toBe('accept');
    expect(record.cache.arm.cacheHitTokens).toBe(500000);
    expect(record.cache.cachedTokensMultiple).toBe(5.11);

    run(['scripts/martian-cache-prefix-page.mjs', '--from', f.json, '--out', f.out]);
    const page = readFileSync(f.out, 'utf8');
    expect(page).toContain('Cache-aligned contract on the Martian corpus');
    expect(page).toContain('Accepted');
    expect(page).toContain('context-economy.html');
    expect(page).toContain('500000');
    expect(page).toContain('review:security');

    // The record and the page re-derive byte for byte.
    expect(
      run([
        'scripts/martian-cache-prefix-verdict.mjs',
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
    ).toContain('MARTIAN-CACHE-PREFIX-VERDICT ok: accept');
    expect(
      run(['scripts/martian-cache-prefix-page.mjs', '--from', f.json, '--out', f.out, '--check']),
    ).toBe('');

    // A hand edit to the page and a hand edit to the verdict are both refused.
    writeFileSync(f.out, page.replace('Accepted', 'Rejected'));
    expect(() =>
      run(['scripts/martian-cache-prefix-page.mjs', '--from', f.json, '--out', f.out, '--check']),
    ).toThrow();
    writeFileSync(
      f.json,
      readFileSync(f.json, 'utf8').replace('"cacheHitTokens": 500000', '"cacheHitTokens": 999999'),
    );
    expect(() =>
      run([
        'scripts/martian-cache-prefix-verdict.mjs',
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
