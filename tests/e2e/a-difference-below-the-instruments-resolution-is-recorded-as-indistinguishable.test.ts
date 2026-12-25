/**
 * **As a researcher, a move the corpus cannot resolve is recorded as indistinguishable, not as a result.**
 * (capability #36)
 *
 * The ablation prices each score term on fifty pull requests and reports the paired interval beside every delta. On
 * the committed AACR artifact every term's interval includes zero and the board's resolution is `0.0037` F1 — so no
 * term on this corpus is evidence of a change, and the CLI says so before a plan can read the point estimates.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'aacr-score-ablation.mjs');
const ARTIFACT = join(ROOT, 'benchmarks', 'aacr-bench.json');

interface Term {
  term: string;
  delta: number;
  onlyBase: number;
  onlyAlt: number;
  p: number;
  interval: { observed: number; lo: number; hi: number; mde: number };
}

interface Record_ {
  resolution: { sd: number; mde: number };
  terms: Term[];
}

describe('a difference below the instrument resolution is recorded as indistinguishable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ablation-resolution-e2e-'));
  const out = join(dir, 'ablation.json');
  const stdout = execFileSync(process.execPath, [CLI, ARTIFACT, '--json', out], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const record = JSON.parse(readFileSync(out, 'utf8')) as Record_;

  it('reports the resolution of fifty pull requests beside every delta', () => {
    expect(record.resolution.mde).toBeCloseTo(0.0037, 4);
    expect(record.resolution.sd).toBeCloseTo(0.0013, 4);
    expect(stdout).toContain(
      'resolution: a move smaller than 0.0037 F1 cannot be shown at 50 pull requests (paired sd 0.0013).',
    );
  });

  it('finds every term interval touching zero, so no delta is separated from no change', () => {
    expect(record.terms).toHaveLength(8);
    for (const term of record.terms) {
      expect(term.interval.lo).toBeLessThanOrEqual(0);
      expect(term.interval.hi).toBeGreaterThanOrEqual(0);
      expect(term.interval.observed).toBeCloseTo(term.delta, 6);
      // A point estimate that looks like a cost or a gain is not a result when the interval spans zero.
      expect(term.p).toBeGreaterThan(0.05);
    }
    const grounded = record.terms.find((term) => term.term === 'grounded')!;
    expect(grounded.delta).toBeCloseTo(-0.005413, 6);
    expect(grounded.interval).toMatchObject({ lo: -0.012788, hi: 0 });
    expect(grounded.onlyBase).toBe(2);
    expect(grounded.onlyAlt).toBe(0);
  });

  it('counts the exactly-one-arm comments each interval is paired on', () => {
    for (const term of record.terms) {
      expect(Number.isInteger(term.onlyBase)).toBe(true);
      expect(Number.isInteger(term.onlyAlt)).toBe(true);
      expect(term.onlyBase).toBeGreaterThanOrEqual(0);
      expect(term.onlyAlt).toBeGreaterThanOrEqual(0);
    }
    expect(record.terms.find((term) => term.term === 'proposesChange')).toMatchObject({
      onlyBase: 3,
      onlyAlt: 0,
    });
  });
});
