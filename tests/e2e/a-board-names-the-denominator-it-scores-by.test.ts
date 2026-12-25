/**
 * **As a researcher, I read our Martian figure on the board's own denominator from a committed artifact.**
 * (capability #37)
 *
 * Martian's board scores Core: 158 of the 173 curated comments. `scripts/martian-profile.mjs` rebuilds the artifact's
 * own shipped emission before it prints anything, then re-indexes the judge's verdicts onto the board's profile — the
 * same emission, divided by the denominator the board publishes — and prints both denominators side by side.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-profile.mjs');
const ARTIFACT = join(ROOT, 'benchmarks', 'martian-bench.json');
const CORPUS = join(ROOT, 'benchmarks', 'martian', 'positive_samples.json');

interface Point {
  goldens: number;
  emitted: number;
  truePositives: number;
  precision: number;
  recall: number;
  f1: number;
}

interface ProfileRecord {
  version: string;
  cut: string;
  readings: Record<
    'all' | 'core',
    { profile: string; goldens: number; shipped: Point; full: Point }
  >;
}

function run(args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failed.status ?? 1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
}

describe("a board's denominator is part of the question", () => {
  it('prints 173 and 158 side by side from the committed artifact, with the emission unchanged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'martian-profile-e2e-'));
    const out = join(dir, 'profile.json');
    const result = run([ARTIFACT, CORPUS, '--json', out]);
    expect(result.status).toBe(0);
    const record = JSON.parse(readFileSync(out, 'utf8')) as ProfileRecord;
    expect(record.version).toBe('martian-core-profile-v1');
    expect(record.cut).toBe('drop:test+budget:12');
    expect(record.readings.all.goldens).toBe(173);
    expect(record.readings.core.goldens).toBe(158);
    // **The emission is the artifact's own on both profiles**: re-indexing changes the denominator, not the comments.
    expect(record.readings.all.shipped.emitted).toBe(429);
    expect(record.readings.core.shipped.emitted).toBe(429);
    expect(record.readings.core.shipped.precision).toBeCloseTo(0.1818, 4);
    expect(record.readings.core.shipped.recall).toBeCloseTo(0.4937, 4);
    expect(record.readings.core.shipped.f1).toBeCloseTo(0.2658, 4);
    expect(record.readings.core.full.truePositives).toBe(89);
    expect(record.readings.core.full.f1).toBeCloseTo(0.1617, 4);
    expect(record.readings.all.shipped.f1).toBeCloseTo(0.2757, 4);
    expect(result.stdout).toContain('rebuilt 429 / 83, as published');
    expect(result.stdout).toContain('the board scores `core`');
  });

  it('refuses a cut that does not rebuild the emission the artifact published, naming both points', () => {
    // **The guard before the denominator.** A reading at a different cut would be a reading about a different run, so
    // the instrument says which two points disagree rather than printing a table about neither.
    const result = run([ARTIFACT, CORPUS, '--cut', 'budget:4']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'cut budget:4 rebuilds 194 comments / 40 true positives, and the artifact published 429 / 83',
    );
    expect(result.stdout).not.toContain('profile           emitted');
  });

  it('refuses an artifact with no findings and a run with no arguments', () => {
    const dir = mkdtempSync(join(tmpdir(), 'martian-profile-empty-'));
    const empty = join(dir, 'empty.json');
    writeFileSync(empty, JSON.stringify({ rankedFindings: [] }));
    const refused = run([empty, CORPUS]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('the artifact has no rankedFindings');
    const silent = run([]);
    expect(silent.status).toBe(2);
    expect(silent.stderr).toContain('usage: martian-profile.mjs');
  });
});
