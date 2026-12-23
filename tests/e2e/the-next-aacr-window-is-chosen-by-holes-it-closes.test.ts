/**
 * **As a researcher, I choose the next AACR record-mode dispatch window by the holes it closes, not by its length.**
 *
 * The unit suite drives the ranking over fixtures. This case runs the command on the committed files - the 196-row
 * pool, the record after the 2026-12-23 skip-61 and skip-169 windows (185 rows, 11 holes) and the corpus index, plus
 * the committed `unreachable-rows.json` list of eleven rows whose corpus range the remote no longer serves - and
 * checks that the committed reading is reproduced byte for byte, that its holes and their goldens agree with an
 * independent set difference over the same files, that every remaining hole being unreachable leaves no window to
 * recommend while the same files without the list do recommend one that would cross blocked rows, and that a window
 * narrower than any reachable cluster closes nothing either.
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
    expect(stdout).toContain('11 hole(s) in 196 pull request(s)');
    expect(stdout).toContain('every one is excluded as unreachable, so no window can close a row');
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
      covered: 185,
      holes: 11,
      goldensMissing: 87,
      unreachableHoles: 11,
      unreachableGoldens: 87,
      reachableHoles: 0,
      reachableGoldensMissing: 0,
    });
    expect(reading.unreachable).toMatchObject({ pullRequests: 11, goldens: 87 });
    // **No reachable hole is left**, so no window can buy a row: the reading recommends nothing and names no
    // candidate, and every hole it lists is excluded by the committed list.
    expect(reachable).toEqual([]);
    expect(holes).toHaveLength(11);
    expect(holes.every((url) => excluded.has(url))).toBe(true);
    expect(reading.best).toBeNull();
    expect(reading.candidates).toEqual([]);
  });

  it('names no window while every hole is unreachable, and ranks the candidates it would name without the list', () => {
    const committed = JSON.parse(readFileSync(COMMITTED, 'utf8'));
    expect(committed.best).toBeNull();
    expect(committed.candidates).toEqual([]);
    const unreachable = JSON.parse(readFileSync(UNREACHABLE, 'utf8')) as {
      rows: { githubPrUrl: string }[];
    };
    const excluded = new Set(unreachable.rows.map((row) => row.githubPrUrl));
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
    expect(reading.candidates.length).toBeGreaterThan(0);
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
      // **Every window the same files would recommend crosses rows the remote no longer serves**, which is why the
      // committed reading, which names the list, recommends none.
      expect(candidate.closes.length).toBeGreaterThan(0);
      for (const row of candidate.closes) expect(excluded.has(row.githubPrUrl)).toBe(true);
      if (index > 0) {
        const previous = reading.candidates[index - 1] as {
          skip: number;
          holesClosed: number;
          goldensRecovered: number;
          blockedRows: number;
        };
        const ordered =
          previous.goldensRecovered > candidate.goldensRecovered ||
          (previous.goldensRecovered === candidate.goldensRecovered &&
            previous.holesClosed > candidate.holesClosed) ||
          (previous.goldensRecovered === candidate.goldensRecovered &&
            previous.holesClosed === candidate.holesClosed &&
            previous.blockedRows < candidate.blockedRows) ||
          (previous.goldensRecovered === candidate.goldensRecovered &&
            previous.holesClosed === candidate.holesClosed &&
            previous.blockedRows === candidate.blockedRows &&
            previous.skip < candidate.skip);
        expect(ordered).toBe(true);
      }
    }
  });

  it('closes nothing when asked for a window narrower than any reachable cluster', () => {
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
    expect(reading.record).toMatchObject({
      holes: 11,
      unreachableHoles: 11,
      reachableHoles: 0,
    });
    expect(reading.best).toBeNull();
    expect(reading.candidates).toEqual([]);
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
    // **Without the list the same files recommend the window whose five holes are all rows the remote no longer
    // serves** - which is the defect the exclusion exists to prevent, and the reason the committed reading names the
    // list.
    expect(reading.best).toMatchObject({
      skip: 154,
      max: 25,
      holesClosed: 5,
      goldensRecovered: 45,
      recordedRows: 5,
      replayedRows: 20,
      blockedRows: 0,
    });
    expect(reading.record).toMatchObject({
      covered: 185,
      holes: 11,
      unreachableHoles: 0,
      reachableHoles: 11,
      reachableGoldensMissing: 87,
    });
  });
});
