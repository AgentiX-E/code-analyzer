/**
 * **As a researcher, I choose the next AACR record-mode dispatch window by the holes it closes, not by its length.**
 *
 * The unit suite drives the ranking over fixtures. This case runs the command on the committed files - the 196-row
 * pool, the record after the 2026-12-22 merges (167 rows, 29 holes) and the corpus index, plus the committed
 * `unreachable-rows.json` list of six rows whose corpus range the remote no longer serves - and checks that the
 * committed reading is reproduced byte for byte, that its holes and their goldens agree with an independent set
 * difference over the same files, that an excluded row is counted as blocked rather than closed, and that a narrower
 * window moves the recommendation where the reachable holes are.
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
const UNREACHABLE = join(ROOT, 'benchmarks', 'aacr', 'unreachable-rows.json');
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
      '--unreachable',
      UNREACHABLE,
      '--window',
      '25',
      '--out',
      out,
    ]);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toContain('skip 127 max 25 closes 7 hole(s) for 43 goldens');
    expect(stdout).toContain('skip_pull_requests=127 max_pull_requests=25');
    expect(stdout).toContain('6 unreachable hole(s) excluded');
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(COMMITTED, 'utf8'));
  });

  it('agrees with a set difference over the same files and keeps excluded rows out of the purchase', () => {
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
    const unreachable = JSON.parse(readFileSync(UNREACHABLE, 'utf8')) as {
      rows: { githubPrUrl: string; goldens: number; run?: string }[];
    };
    const order = Object.keys(corpus.entries)
      .sort((left, right) => Number(left) - Number(right))
      .map((key) => corpus.entries[key]?.githubPrUrl ?? '');
    const holes = order.filter((url) => !(url in baseline.pulls));
    const excluded = new Set(unreachable.rows.map((row) => row.githubPrUrl));
    for (const row of unreachable.rows) {
      expect(excluded.size).toBe(unreachable.rows.length);
      expect(order).toContain(row.githubPrUrl);
      expect(baseline.pulls[row.githubPrUrl]).toBeUndefined();
      expect(row.goldens).toBe(pool.goldensByPull[row.githubPrUrl]);
      expect(row.goldens).toBeGreaterThan(0);
    }
    const reachable = holes.filter((url) => !excluded.has(url));
    expect(reading.record).toEqual({
      pullRequests: order.length,
      covered: order.length - holes.length,
      holes: holes.length,
      goldensHeld: order
        .filter((url) => url in baseline.pulls)
        .reduce((sum, url) => sum + (pool.goldensByPull[url] ?? 0), 0),
      goldensMissing: holes.reduce((sum, url) => sum + (pool.goldensByPull[url] ?? 0), 0),
      unreachableHoles: unreachable.rows.length,
      unreachableGoldens: unreachable.rows.reduce((sum, row) => sum + row.goldens, 0),
      reachableHoles: reachable.length,
      reachableGoldensMissing: reachable.reduce(
        (sum, url) => sum + (pool.goldensByPull[url] ?? 0),
        0,
      ),
    });
    expect(reading.record).toMatchObject({
      pullRequests: 196,
      covered: 167,
      holes: 29,
      goldensMissing: 140,
      unreachableHoles: 6,
      unreachableGoldens: 51,
      reachableHoles: 23,
      reachableGoldensMissing: 89,
    });
    expect(reading.unreachable).toMatchObject({ pullRequests: 6, goldens: 51 });

    const best = reading.best as {
      skip: number;
      max: number;
      holesClosed: number;
      goldensRecovered: number;
      replayedRows: number;
      recordedRows: number;
      blockedRows: number;
      blocked: { index: number; githubPrUrl: string; goldens: number }[];
      closes: { index: number; githubPrUrl: string; goldens: number }[];
    };
    expect(best.skip).toBe(127);
    expect(best.max).toBe(25);
    expect(best.holesClosed).toBe(7);
    expect(best.goldensRecovered).toBe(43);
    expect(best.replayedRows + best.recordedRows + best.blockedRows).toBe(best.max);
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
      expect(excluded.has(row.githubPrUrl)).toBe(false);
      expect(row.goldens).toBe(pool.goldensByPull[row.githubPrUrl]);
    }
    expect(best.closes.reduce((sum, row) => sum + row.goldens, 0)).toBe(best.goldensRecovered);
    expect(best.blockedRows).toBe(0);
    expect(best.blocked).toEqual([]);
  });

  it('ranks every candidate by goldens, then holes, then skip, and never leaves the selection', () => {
    const reading = JSON.parse(readFileSync(COMMITTED, 'utf8'));
    const unreachable = JSON.parse(readFileSync(UNREACHABLE, 'utf8')) as {
      rows: { githubPrUrl: string }[];
    };
    const excluded = new Set(unreachable.rows.map((row) => row.githubPrUrl));
    for (let index = 0; index < reading.candidates.length; index += 1) {
      const candidate = reading.candidates[index] as {
        skip: number;
        max: number;
        holesClosed: number;
        goldensRecovered: number;
        replayedRows: number;
        recordedRows: number;
        blockedRows: number;
        blocked: { githubPrUrl: string; goldens: number }[];
        closes: { githubPrUrl: string; goldens: number }[];
      };
      expect(candidate.skip).toBeGreaterThanOrEqual(0);
      expect(candidate.skip + candidate.max).toBeLessThanOrEqual(196);
      expect(candidate.recordedRows).toBe(candidate.closes.length);
      expect(candidate.blockedRows).toBe(candidate.blocked.length);
      expect(candidate.replayedRows + candidate.recordedRows + candidate.blockedRows).toBe(
        candidate.max,
      );
      expect(candidate.goldensRecovered).toBe(
        candidate.closes.reduce((sum, row) => sum + row.goldens, 0),
      );
      for (const row of candidate.closes) expect(excluded.has(row.githubPrUrl)).toBe(false);
      for (const row of candidate.blocked) expect(excluded.has(row.githubPrUrl)).toBe(true);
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

  it('moves to the dense reachable cluster when asked for a narrower window', () => {
    const { stdout, status } = run([
      '--pool',
      POOL,
      '--baseline',
      BASELINE,
      '--corpus',
      CORPUS,
      '--unreachable',
      UNREACHABLE,
      '--window',
      '5',
      '--json',
    ]);
    expect(status).toBe(0);
    const reading = JSON.parse(stdout);
    expect(reading.best).toMatchObject({
      skip: 133,
      max: 5,
      holesClosed: 2,
      goldensRecovered: 21,
      recordedRows: 2,
      replayedRows: 3,
      blockedRows: 0,
    });
    expect(reading.best.closes.map((row: { githubPrUrl: string }) => row.githubPrUrl)).toEqual([
      'https://github.com/ClickHouse/ClickHouse/pull/85266',
      'https://github.com/ClickHouse/ClickHouse/pull/74070',
    ]);
  });

  it('reads the last cluster without a window-shaped exclusion when no unreachable list is named', () => {
    const { stdout, status } = run([
      '--pool',
      POOL,
      '--baseline',
      BASELINE,
      '--corpus',
      CORPUS,
      '--window',
      '25',
      '--json',
    ]);
    expect(status).toBe(0);
    const reading = JSON.parse(stdout);
    // **Without the list the same files recommend the window whose eight holes include the five keycloak rows the
    // remote no longer serves** - which is the defect the exclusion exists to prevent, and the reason the committed
    // reading names the list.
    expect(reading.best).toMatchObject({
      skip: 159,
      max: 25,
      holesClosed: 8,
      goldensRecovered: 53,
      recordedRows: 8,
      replayedRows: 17,
    });
    expect(reading.record).toMatchObject({
      unreachableHoles: 0,
      reachableHoles: 29,
      reachableGoldensMissing: 140,
    });
  });
});
