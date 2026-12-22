/**
 * **As a researcher, I choose the next AACR record-mode dispatch window by the holes it closes, not by its length.**
 *
 * The unit suite drives the ranking over fixtures. This case runs the command on the three committed files - the
 * 196-row pool, the record after the 2026-12-22 merge (165 rows, 31 holes) and the corpus index - and checks that the
 * committed reading is reproduced byte for byte, that its holes and their goldens agree with an independent set
 * difference over the same files, and that a narrower window moves the recommendation where the holes are.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'aacr-hole-window.mjs');
const POOL = join(ROOT, 'benchmarks', 'aacr-pool-196.json');
const BASELINE = join(ROOT, 'benchmarks', 'aacr', 'competitor-baseline.json');
const CORPUS = join(ROOT, 'benchmarks', 'aacr', 'corpus-index.json');
const COMMITTED = join(ROOT, 'benchmarks', 'aacr-hole-window.json');

function run(args: string[]): { stdout: string; status: number; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return { stdout, status: 0, stderr: '' };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: failure.stdout ?? '',
      status: failure.status ?? 1,
      stderr: failure.stderr ?? '',
    };
  }
}

describe('the next AACR window is chosen by the holes it closes', () => {
  it('reproduces the committed reading byte for byte and prints the dispatch line', () => {
    const directory = mkdtempSync(join(tmpdir(), 'hole-window-e2e-'));
    const out = join(directory, 'reading.json');
    const { stdout, status, stderr } = run([
      '--pool',
      POOL,
      '--baseline',
      BASELINE,
      '--corpus',
      CORPUS,
      '--window',
      '25',
      '--out',
      out,
    ]);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toContain('skip 159 max 25 closes 10 hole(s) for 58 goldens');
    expect(stdout).toContain('skip_pull_requests=159 max_pull_requests=25');
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(COMMITTED, 'utf8'));
  });

  it('agrees with a set difference over the same three files', () => {
    const reading = JSON.parse(readFileSync(COMMITTED, 'utf8'));
    const pool = JSON.parse(readFileSync(POOL, 'utf8')) as {
      goldensByPull: Record<string, number>;
    };
    const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as {
      pulls: Record<string, unknown>;
    };
    const corpus = JSON.parse(readFileSync(CORPUS, 'utf8')) as {
      entries: Record<string, { githubPrUrl: string }>;
    };
    const order = Object.keys(corpus.entries)
      .sort((left, right) => Number(left) - Number(right))
      .map((key) => corpus.entries[key]?.githubPrUrl ?? '');
    const holes = order.filter((url) => !(url in baseline.pulls));
    expect(reading.record).toEqual({
      pullRequests: order.length,
      covered: order.length - holes.length,
      holes: holes.length,
      goldensHeld: order
        .filter((url) => url in baseline.pulls)
        .reduce((sum, url) => sum + (pool.goldensByPull[url] ?? 0), 0),
      goldensMissing: holes.reduce((sum, url) => sum + (pool.goldensByPull[url] ?? 0), 0),
    });
    expect(reading.record).toMatchObject({ pullRequests: 196, covered: 165, holes: 31 });
    expect(reading.record.goldensMissing).toBe(145);

    const best = reading.best as {
      skip: number;
      max: number;
      holesClosed: number;
      goldensRecovered: number;
      replayedRows: number;
      recordedRows: number;
      closes: { index: number; githubPrUrl: string; goldens: number }[];
    };
    expect(best.skip).toBe(159);
    expect(best.max).toBe(25);
    expect(best.holesClosed).toBe(10);
    expect(best.goldensRecovered).toBe(58);
    expect(best.replayedRows + best.recordedRows).toBe(best.max);
    expect(best.closes).toHaveLength(best.holesClosed);
    expect(best.closes.map((row) => row.index)).toEqual(
      best.closes
        .map((row) => row.index)
        .slice()
        .sort((left, right) => left - right),
    );
    for (const row of best.closes) {
      expect(row.index).toBeGreaterThanOrEqual(best.skip);
      expect(row.index).toBeLessThan(best.skip + best.max);
      expect(order[row.index]).toBe(row.githubPrUrl);
      expect(baseline.pulls[row.githubPrUrl]).toBeUndefined();
      expect(row.goldens).toBe(pool.goldensByPull[row.githubPrUrl]);
    }
    expect(best.closes.reduce((sum, row) => sum + row.goldens, 0)).toBe(best.goldensRecovered);
  });

  it('ranks every candidate by goldens, then holes, then skip, and never leaves the selection', () => {
    const reading = JSON.parse(readFileSync(COMMITTED, 'utf8'));
    for (let index = 0; index < reading.candidates.length; index += 1) {
      const candidate = reading.candidates[index] as {
        skip: number;
        max: number;
        holesClosed: number;
        goldensRecovered: number;
        replayedRows: number;
        recordedRows: number;
        closes: { goldens: number }[];
      };
      expect(candidate.skip).toBeGreaterThanOrEqual(0);
      expect(candidate.skip + candidate.max).toBeLessThanOrEqual(196);
      expect(candidate.recordedRows).toBe(candidate.closes.length);
      expect(candidate.replayedRows + candidate.recordedRows).toBe(candidate.max);
      expect(candidate.goldensRecovered).toBe(
        candidate.closes.reduce((sum, row) => sum + row.goldens, 0),
      );
      if (index > 0) {
        const previous = reading.candidates[index - 1] as {
          skip: number;
          holesClosed: number;
          goldensRecovered: number;
        };
        const ordered =
          previous.goldensRecovered > candidate.goldensRecovered ||
          (previous.goldensRecovered === candidate.goldensRecovered &&
            previous.holesClosed > candidate.holesClosed) ||
          (previous.goldensRecovered === candidate.goldensRecovered &&
            previous.holesClosed === candidate.holesClosed &&
            previous.skip < candidate.skip);
        expect(ordered).toBe(true);
      }
    }
  });

  it('moves to the dense cluster when asked for a narrower window', () => {
    const { stdout, status } = run([
      '--pool',
      POOL,
      '--baseline',
      BASELINE,
      '--corpus',
      CORPUS,
      '--window',
      '5',
      '--json',
    ]);
    expect(status).toBe(0);
    const reading = JSON.parse(stdout);
    expect(reading.best).toMatchObject({
      skip: 174,
      max: 5,
      holesClosed: 3,
      goldensRecovered: 37,
      recordedRows: 3,
      replayedRows: 2,
    });
    expect(reading.best.closes.map((row: { githubPrUrl: string }) => row.githubPrUrl)).toEqual([
      'https://github.com/keycloak/keycloak/pull/35645',
      'https://github.com/keycloak/keycloak/pull/36457',
      'https://github.com/keycloak/keycloak/pull/37504',
    ]);
  });
});
