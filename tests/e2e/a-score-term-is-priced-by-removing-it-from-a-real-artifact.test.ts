/**
 * **As a researcher, I price every term of the actionability score on a committed artifact, term by term.**
 * (capability #35)
 *
 * `scripts/aacr-score-ablation.mjs benchmarks/aacr-bench.json` rebuilds every published score from the engine's own
 * weights before it prices anything, drops one term at a time across the whole board, and refuses a stale artifact
 * rather than printing a delta about a number that is not the artifact's number.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'aacr-score-ablation.mjs');
const ARTIFACT = join(ROOT, 'benchmarks', 'aacr-bench.json');

interface AblationRecord {
  version: string;
  cut: string;
  rows: number;
  goldens: number;
  pullRequests: number;
  baseline: { emitted: number; truePositives: number; f1: number };
  terms: Array<{
    term: string;
    weight: number;
    firedOn: number;
    without: { f1: number };
    delta: number;
  }>;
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

describe('a score term is priced by removing it from a real artifact', () => {
  it('rebuilds the published point and prices each of the eight terms at once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'score-ablation-e2e-'));
    const out = join(dir, 'ablation.json');
    const result = run([ARTIFACT, '--json', out]);
    expect(result.status).toBe(0);
    const record = JSON.parse(readFileSync(out, 'utf8')) as AblationRecord;
    expect(record.version).toBe('score-term-ablation-v1');
    expect(record.cut).toBe('drop:test+drop-path:test+budget:12');
    expect(record.rows).toBe(569);
    expect(record.goldens).toBe(452);
    expect(record.pullRequests).toBe(50);
    expect(record.baseline).toMatchObject({ emitted: 287, truePositives: 86 });
    expect(record.baseline.f1).toBeCloseTo(0.2327, 4);
    expect(record.terms.map((term) => term.term)).toEqual([
      'grounded',
      'proposesChange',
      'quotesDiff',
      'namesSymbol',
      'agreement',
      'severity',
      'lane',
      'hedgePenalty',
    ]);
    const grounded = record.terms.find((term) => term.term === 'grounded')!;
    expect(grounded.weight).toBe(0.3);
    expect(grounded.firedOn).toBe(517);
    expect(grounded.without.f1).toBeCloseTo(0.2273, 4);
    expect(grounded.delta).toBeCloseTo(-0.005413, 6);
    // Every delta is the difference of two scored points, not a re-typed number.
    for (const term of record.terms) {
      expect(term.delta).toBeCloseTo(term.without.f1 - record.baseline.f1, 5);
    }
    expect(result.stdout).toContain('rows     569   reference comments 452   pull requests 50');
    expect(result.stdout).toContain('0.2327');
  });

  it('refuses an artifact whose published score the engine weights do not rebuild', () => {
    const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as {
      rankedFindings: Array<{ score: number }>;
    };
    artifact.rankedFindings[0]!.score += 0.2;
    const dir = mkdtempSync(join(tmpdir(), 'score-ablation-stale-'));
    const path = join(dir, 'aacr-bad.json');
    writeFileSync(path, JSON.stringify(artifact));
    const result = run([path]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('the weights reproduce 1 row(s) that the artifact does not');
    expect(result.stderr).not.toContain('delta = F1 without the term');
  });

  it('refuses to run with no artifact named', () => {
    const result = run([]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('usage: aacr-score-ablation.mjs <artifact.json>');
  });
});
