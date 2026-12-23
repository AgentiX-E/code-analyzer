// **A record with holes should say which contiguous dispatch closes the most of them.** The competitor arm is bought
// once per pull request and replayed after that, so a hole in `benchmarks/aacr/competitor-baseline.json` is the only
// row a later run pays for again. A window of the corpus is ordered and contiguous because that is what the workflow's
// `skip_pull_requests` / `max_pull_requests` pair selects; the question this suite holds is which window buys the most
// answer key per row - ranked on the goldens the holes hold, then fewer blocked rows, then the smaller skip so two
// runs of the same files print the same inputs and a window never retries a row already written off while an equal
// window avoids it.
//
// The instrument reads three committed files and calls no model. The window's bill is proportional to the holes it
// closes, not to its length, which is why `replayedRows` and `recordedRows` are published beside the recommendation.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { holeWindows, recommendationOf } from '../../../scripts/aacr-hole-window.mjs';

const URLS = [0, 1, 2, 3, 4, 5].map((n) => `https://example.test/r/pull/${n}`);

function fixtures({
  covered = [0, 1, 2],
  goldens = [1, 2, 3, 4, 5, 6],
}: { covered?: number[]; goldens?: number[] } = {}) {
  const entries: Record<string, unknown> = {};
  for (let index = 0; index < URLS.length; index += 1) {
    entries[String(index)] = {
      githubPrUrl: URLS[index],
      comments: Array.from({ length: goldens[index] ?? 0 }, () => ({})),
    };
  }
  return {
    pool: {
      goldensByPull: Object.fromEntries(URLS.map((url, index) => [url, goldens[index]])),
    },
    baseline: {
      pulls: Object.fromEntries(
        covered.map((index) => [URLS[index] ?? '', { goldens: goldens[index] ?? 0 }]),
      ),
    },
    corpus: { entries },
  };
}

function writeFixtures(directory: string, input = fixtures()) {
  const paths = {
    pool: join(directory, 'pool.json'),
    baseline: join(directory, 'baseline.json'),
    corpus: join(directory, 'corpus.json'),
  };
  writeFileSync(paths.pool, JSON.stringify(input.pool));
  writeFileSync(paths.baseline, JSON.stringify(input.baseline));
  writeFileSync(paths.corpus, JSON.stringify(input.corpus));
  return paths;
}

describe('the next dispatch window is chosen by the holes it closes', () => {
  it('ranks contiguous windows over the corpus order and names the closed rows', () => {
    const reading = holeWindows({ ...fixtures(), window: 2 });
    expect(reading.version).toBe('aacr-hole-window-v1');
    expect(reading.record).toMatchObject({
      pullRequests: 6,
      covered: 3,
      holes: 3,
      goldensHeld: 6,
      goldensMissing: 15,
    });
    expect(reading.best).toMatchObject({
      skip: 4,
      max: 2,
      pullRequests: 2,
      holesClosed: 2,
      holesOutOf: 3,
      goldensRecovered: 11,
      replayedRows: 0,
      recordedRows: 2,
    });
    expect(reading.best?.closes).toEqual([
      { index: 4, githubPrUrl: URLS[4], goldens: 5 },
      { index: 5, githubPrUrl: URLS[5], goldens: 6 },
    ]);
    expect(reading.best?.dispatch).toEqual({
      workflow: 'aacr-bench.yml',
      inputs: {
        dataset: 'aacr',
        competitor: 'record',
        skip_pull_requests: '4',
        max_pull_requests: '2',
      },
    });
  });

  it('drops windows with no hole and orders the rest by goldens, then holes, then skip', () => {
    const reading = holeWindows({ ...fixtures(), window: 2 });
    expect(reading.candidates.map((candidate) => candidate.skip)).toEqual([4, 3, 2]);
    expect(reading.candidates[1]).toMatchObject({
      skip: 3,
      holesClosed: 2,
      goldensRecovered: 9,
      replayedRows: 0,
      recordedRows: 2,
    });
    expect(reading.candidates[2]).toMatchObject({
      skip: 2,
      holesClosed: 1,
      goldensRecovered: 4,
      replayedRows: 1,
      recordedRows: 1,
    });
  });

  it('breaks a tie on the smaller skip, so the recommendation is a function of the files', () => {
    const reading = holeWindows({ ...fixtures({ goldens: [4, 4, 4, 4, 4, 4] }), window: 2 });
    expect(reading.candidates.map((candidate) => candidate.skip)).toEqual([3, 4, 2]);
    expect(reading.best).toMatchObject({ skip: 3, holesClosed: 2, goldensRecovered: 8 });
  });

  it('breaks a tie on fewer blocked rows before the smaller skip', () => {
    const reading = holeWindows({
      ...fixtures({ covered: [0, 1, 4, 5], goldens: [1, 2, 5, 5, 4, 6] }),
      window: 2,
      unreachable: { rows: [{ githubPrUrl: URLS[2], goldens: 5, run: '1' }] },
    });
    expect(reading.candidates.map((candidate) => candidate.skip)).toEqual([3, 2]);
    expect(reading.best).toMatchObject({
      skip: 3,
      max: 2,
      holesClosed: 1,
      goldensRecovered: 5,
      replayedRows: 1,
      recordedRows: 1,
      blockedRows: 0,
    });
    expect(reading.candidates[1]).toMatchObject({
      skip: 2,
      holesClosed: 1,
      goldensRecovered: 5,
      replayedRows: 0,
      recordedRows: 1,
      blockedRows: 1,
    });
  });

  it('reports no recommendation when every pull request of the selection already has a row', () => {
    const reading = holeWindows({ ...fixtures({ covered: [0, 1, 2, 3, 4, 5] }), window: 2 });
    expect(reading.record).toMatchObject({
      pullRequests: 6,
      covered: 6,
      holes: 0,
      goldensMissing: 0,
    });
    expect(reading.best).toBeNull();
    expect(reading.candidates).toEqual([]);
  });

  it('keeps only the requested number of candidates, while the best is always first', () => {
    const reading = holeWindows({ ...fixtures(), window: 2, top: 2 });
    expect(reading.candidates).toHaveLength(2);
    expect(reading.best).toEqual(reading.candidates[0]);
    expect(reading.candidates[0]?.dispatch?.inputs).toMatchObject({
      skip_pull_requests: '4',
      max_pull_requests: '2',
    });
  });

  it('refuses a window that describes rows the corpus does not hold', () => {
    expect(() => holeWindows({ ...fixtures(), window: 0 })).toThrow(
      /window .*whole number between 1 and 6/u,
    );
    expect(() => holeWindows({ ...fixtures(), window: 7 })).toThrow(
      /whole number between 1 and 6/u,
    );
    expect(() => holeWindows({ ...fixtures(), window: 2.5 })).toThrow(
      /whole number between 1 and 6/u,
    );
  });

  it('refuses a corpus and a pool that do not name the same pull requests', () => {
    const input = fixtures();
    const pool = input.pool as { goldensByPull: Record<string, number> };
    pool.goldensByPull['https://example.test/r/pull/99'] = 1;
    expect(() => holeWindows({ ...input, window: 2 })).toThrow(/not the same set/u);
  });

  it('refuses a record with no pulls object, rather than treating every row as a hole', () => {
    const input = fixtures();
    expect(() =>
      holeWindows({ ...input, baseline: {} as (typeof input)['baseline'], window: 2 }),
    ).toThrow(/no `pulls`/u);
  });

  it('refuses a corpus without an ordered entry list, or an entry with no pull request', () => {
    expect(() => holeWindows({ ...fixtures(), corpus: {}, window: 2 })).toThrow(/no `entries`/u);
    const input = fixtures();
    (input.corpus.entries as Record<string, { githubPrUrl: string }>)['0']!.githubPrUrl = '';
    expect(() => holeWindows({ ...input, window: 2 })).toThrow(/names no pull request/u);
  });

  it('refuses a golden count that is not a count, and a top that is not a positive count', () => {
    const input = fixtures();
    (input.pool.goldensByPull as Record<string, number>)[URLS[0] ?? ''] = -1;
    expect(() => holeWindows({ ...input, window: 2 })).toThrow(/not a count/u);
    expect(() => holeWindows({ ...fixtures(), window: 2, top: 0 })).toThrow(
      /positive whole number/u,
    );
  });
});

describe('a hole the remote no longer serves is not a row a window can buy', () => {
  const unreachableOf = (rows: Array<Record<string, unknown>>) => ({ rows });

  it('keeps a blocked row as a hole but refuses to count it as closed and names it beside the window', () => {
    const reading = holeWindows({
      ...fixtures(),
      window: 2,
      unreachable: unreachableOf([{ githubPrUrl: URLS[4], goldens: 5, run: '1' }]),
    });
    expect(reading.record).toMatchObject({
      pullRequests: 6,
      covered: 3,
      holes: 3,
      goldensHeld: 6,
      goldensMissing: 15,
      unreachableHoles: 1,
      unreachableGoldens: 5,
      reachableHoles: 2,
      reachableGoldensMissing: 10,
    });
    expect(reading.unreachable).toEqual({
      pullRequests: 1,
      goldens: 5,
      rows: [{ index: 4, githubPrUrl: URLS[4], goldens: 5, run: '1' }],
    });
    expect(reading.best).toMatchObject({
      skip: 4,
      max: 2,
      holesClosed: 1,
      holesOutOf: 3,
      goldensRecovered: 6,
      replayedRows: 0,
      recordedRows: 1,
      blockedRows: 1,
      blocked: [{ index: 4, githubPrUrl: URLS[4], goldens: 5, run: '1' }],
    });
    expect(reading.best?.closes).toEqual([{ index: 5, githubPrUrl: URLS[5], goldens: 6 }]);
    expect(recommendationOf(reading)).toContain('1 unreachable hole(s) excluded');
  });

  it('says no window can close a hole when every hole is excluded as unreachable', () => {
    const reading = holeWindows({
      ...fixtures(),
      window: 2,
      unreachable: unreachableOf([
        { githubPrUrl: URLS[3], goldens: 4 },
        { githubPrUrl: URLS[4], goldens: 5 },
        { githubPrUrl: URLS[5], goldens: 6 },
      ]),
    });
    expect(reading.record).toMatchObject({
      holes: 3,
      reachableHoles: 0,
      reachableGoldensMissing: 0,
      unreachableHoles: 3,
      unreachableGoldens: 15,
    });
    expect(reading.best).toBeNull();
    expect(reading.candidates).toEqual([]);
    expect(recommendationOf(reading)).toBe(
      'AACR-HOLE-WINDOW 3 hole(s) in 6 pull request(s) · every one is excluded as unreachable, so no window can close a row',
    );
  });

  it('refuses a list that is not a rows array, names no pull request, or names one outside the corpus', () => {
    expect(() => holeWindows({ ...fixtures(), window: 2, unreachable: {} })).toThrow(
      /no `rows` array/u,
    );
    expect(() =>
      holeWindows({ ...fixtures(), window: 2, unreachable: unreachableOf([{ goldens: 1 }]) }),
    ).toThrow(/names no pull request/u);
    expect(() =>
      holeWindows({
        ...fixtures(),
        window: 2,
        unreachable: unreachableOf([{ githubPrUrl: 'https://example.test/r/pull/99', goldens: 1 }]),
      }),
    ).toThrow(/not a pull request in the corpus/u);
  });

  it('refuses a duplicate or a golden count that disagrees with the pool', () => {
    expect(() =>
      holeWindows({
        ...fixtures(),
        window: 2,
        unreachable: unreachableOf([
          { githubPrUrl: URLS[4], goldens: 5 },
          { githubPrUrl: URLS[4], goldens: 5 },
        ]),
      }),
    ).toThrow(/more than once/u);
    expect(() =>
      holeWindows({
        ...fixtures(),
        window: 2,
        unreachable: unreachableOf([{ githubPrUrl: URLS[4], goldens: 99 }]),
      }),
    ).toThrow(/the two files disagree/u);
    expect(() =>
      holeWindows({
        ...fixtures(),
        window: 2,
        unreachable: unreachableOf([{ githubPrUrl: URLS[4], goldens: 5.5 }]),
      }),
    ).toThrow(/the two files disagree/u);
  });

  it('accepts a row list from --unreachable on the command line and writes the same reading', () => {
    const directory = mkdtempSync(join(tmpdir(), 'hole-window-unreachable-'));
    const paths = writeFixtures(directory);
    const unreachable = join(directory, 'unreachable.json');
    writeFileSync(
      unreachable,
      JSON.stringify(unreachableOf([{ githubPrUrl: URLS[4], goldens: 5 }])),
    );
    const out = join(directory, 'reading.json');
    const stdout = execFileSync(
      process.execPath,
      [
        'scripts/aacr-hole-window.mjs',
        '--pool',
        paths.pool,
        '--baseline',
        paths.baseline,
        '--corpus',
        paths.corpus,
        '--unreachable',
        unreachable,
        '--window',
        '2',
        '--out',
        out,
      ],
      { encoding: 'utf8' },
    );
    const reading = holeWindows({
      ...fixtures(),
      window: 2,
      unreachable: unreachableOf([{ githubPrUrl: URLS[4], goldens: 5 }]),
    });
    expect(stdout).toContain('skip 4 max 2 closes 1 hole(s) for 6 goldens');
    expect(stdout).toContain('1 unreachable hole(s) excluded');
    expect(readFileSync(out, 'utf8')).toBe(`${JSON.stringify(reading, null, 2)}\n`);
  });
});

describe('the hole-window command reads the three files and prints one recommendation', () => {
  it('prints the reading as JSON on stdout', () => {
    const directory = mkdtempSync(join(tmpdir(), 'hole-window-cli-'));
    const paths = writeFixtures(directory);
    const stdout = execFileSync(
      process.execPath,
      [
        'scripts/aacr-hole-window.mjs',
        '--pool',
        paths.pool,
        '--baseline',
        paths.baseline,
        '--corpus',
        paths.corpus,
        '--window',
        '2',
        '--json',
      ],
      { encoding: 'utf8' },
    );
    const printed = JSON.parse(stdout) as ReturnType<typeof holeWindows>;
    expect(printed.best).toMatchObject({ skip: 4, holesClosed: 2, goldensRecovered: 11 });
  });

  it('writes the reading to --out and prints the dispatch line a reader can paste', () => {
    const directory = mkdtempSync(join(tmpdir(), 'hole-window-out-'));
    const paths = writeFixtures(directory);
    const out = join(directory, 'reading.json');
    const stdout = execFileSync(
      process.execPath,
      [
        'scripts/aacr-hole-window.mjs',
        '--pool',
        paths.pool,
        '--baseline',
        paths.baseline,
        '--corpus',
        paths.corpus,
        '--window',
        '2',
        '--out',
        out,
      ],
      { encoding: 'utf8' },
    );
    expect(stdout).toContain('AACR-HOLE-WINDOW');
    expect(stdout).toContain('skip 4');
    expect(stdout).toContain('closes 2 hole');
    expect(readFileSync(out, 'utf8')).toBe(
      `${JSON.stringify(holeWindows({ ...fixtures(), window: 2 }), null, 2)}\n`,
    );
  });

  it('prints usage and exits 2 when the three inputs are not named', () => {
    let status = 0;
    let stderr = '';
    try {
      execFileSync(process.execPath, ['scripts/aacr-hole-window.mjs'], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (error) {
      const failure = error as { status?: number; stderr?: string };
      status = failure.status ?? 1;
      stderr = failure.stderr ?? '';
    }
    expect(status).toBe(2);
    expect(stderr).toContain('usage: node scripts/aacr-hole-window.mjs');
  });

  it('answers --help with the usage and refuses an unknown flag with exit 2', () => {
    const help = spawnSync(process.execPath, ['scripts/aacr-hole-window.mjs', '--help'], {
      encoding: 'utf8',
    });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('usage: node scripts/aacr-hole-window.mjs');
    const unknown = spawnSync(process.execPath, ['scripts/aacr-hole-window.mjs', '--nope'], {
      encoding: 'utf8',
    });
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain('unknown argument');
  });

  it('says so when the record holds no hole, instead of printing a window over nothing', () => {
    const directory = mkdtempSync(join(tmpdir(), 'hole-window-full-'));
    const paths = writeFixtures(directory, fixtures({ covered: [0, 1, 2, 3, 4, 5] }));
    const stdout = execFileSync(
      process.execPath,
      [
        'scripts/aacr-hole-window.mjs',
        '--pool',
        paths.pool,
        '--baseline',
        paths.baseline,
        '--corpus',
        paths.corpus,
        '--window',
        '2',
      ],
      { encoding: 'utf8' },
    );
    expect(stdout).toContain('no hole in 6 pull request(s)');
  });
});
