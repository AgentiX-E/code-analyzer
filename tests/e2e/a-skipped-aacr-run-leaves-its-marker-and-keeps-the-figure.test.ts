/**
 * **As the benchmark harness, a run that measured nothing leaves a skip marker at its own name and the published
 * figure beside it survives.** (R-225, §231 — registered as #96)
 *
 * The unit suite checks `figureFileFor` and the position of the deletion in the script's text. This case does what a
 * runner does: it executes the real AACR harness in a scratch directory that already holds a published figure and
 * runs it on the two paths that produce no measurement — no judge credential, and a corpus version that is not in the
 * clone. Both exit 0, both write `aacr-bench.skipped.json` with their own reason and a `finishedAt` stamp, and neither
 * touches `aacr-bench.json`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..', '..');
const HARNESS = join(ROOT, '.github', 'scripts', 'aacr-bench.mjs');

/** The env a runner without a judge credential has: no key under any of the names the harness reads. */
function credentialFree(corpus: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AACR_DIR: corpus,
  };
  for (const name of [
    'AACR_JUDGE_KEY',
    'DEEPSEEK_API_KEY',
    'ZHIPU_API_KEY',
    'MARTIAN_API_KEY',
  ])
    delete env[name];
  return env;
}

function scratch(corpus: boolean): { dir: string; figure: string; marker: string } {
  const dir = mkdtempSync(join(tmpdir(), 'aacr-skip-e2e-'));
  mkdirSync(join(dir, 'benchmarks'), { recursive: true });
  const figure = join(dir, 'benchmarks', 'aacr-bench.json');
  writeFileSync(figure, '{"published":true}\n');
  const corpusDir = join(dir, 'corpus');
  if (corpus) {
    mkdirSync(join(corpusDir, 'dataset', 'v1'), { recursive: true });
    writeFileSync(join(corpusDir, 'dataset', 'v1', 'positive_samples.json'), '[]\n');
  } else {
    mkdirSync(corpusDir, { recursive: true });
  }
  return { dir, figure, marker: join(dir, 'benchmarks', 'aacr-bench.skipped.json') };
}

function runHarness(dir: string, corpus: string): { stdout: string; status: number } {
  try {
    const stdout = execFileSync('node', [HARNESS], {
      cwd: dir,
      env: credentialFree(corpus),
      encoding: 'utf8',
      timeout: 120_000,
    });
    return { stdout, status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      status: failure.status ?? 1,
    };
  }
}

describe('a run that measured nothing leaves its marker and keeps the figure', () => {
  it('writes the no-credential skip marker at its own name and leaves the published figure byte for byte', () => {
    const { dir, figure, marker } = scratch(true);
    const before = readFileSync(figure, 'utf8');
    const { stdout, status } = runHarness(dir, join(dir, 'corpus'));
    expect(status).toBe(0);
    expect(stdout).toContain('AACR-BENCH skipped: no judge credential');
    expect(existsSync(marker)).toBe(true);
    expect(readFileSync(figure, 'utf8')).toBe(before);
    const record = JSON.parse(readFileSync(marker, 'utf8')) as {
      skipped?: { reason?: string };
      provenance?: { finishedAt?: string };
    };
    expect(record.skipped?.reason).toBe('no judge credential configured');
    expect(typeof record.provenance?.finishedAt).toBe('string');
  });

  it('writes its own reason when the named corpus version is absent, and still touches no figure', () => {
    const { dir, figure, marker } = scratch(false);
    const before = readFileSync(figure, 'utf8');
    const { stdout, status } = runHarness(dir, join(dir, 'corpus'));
    expect(status).toBe(0);
    expect(stdout).toContain('AACR-BENCH skipped: the named corpus version is not in the clone');
    const record = JSON.parse(readFileSync(marker, 'utf8')) as { skipped?: { reason?: string } };
    expect(record.skipped?.reason).toContain('dataset/v1/positive_samples.json');
    expect(readFileSync(figure, 'utf8')).toBe(before);
  });

  it('keeps the two names apart, so a skip marker is never the path a figure is read from', () => {
    const { dir, figure, marker } = scratch(true);
    runHarness(dir, join(dir, 'corpus'));
    expect(existsSync(marker)).toBe(true);
    const record = JSON.parse(readFileSync(marker, 'utf8')) as Record<string, unknown>;
    expect(record).toHaveProperty('skipped');
    expect(readFileSync(figure, 'utf8')).not.toContain('"skipped"');
  });
});
