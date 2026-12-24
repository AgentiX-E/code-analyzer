// **The at-line absent goldens, read from the comment that covers them.**
//
// The absent anatomy placed the 434 at-line goldens and the forty-seat sample labelled them; neither asked what the
// covering comment is. This suite guards the join that does: the covering comment is picked by score then by line, a
// golden credited anywhere in its pull request is never a seat, the partitions and crosses sum to the bucket, the
// labels join only to real seats, and each candidate site class is priced against the bar at its own comment count.
//
// What is asserted where a test can reach it, not only in prose: every count is recomputed from the partitions the
// artifact publishes, every share from its own count, every device's credits from `target · (C + G) / 2 − TP`, and the
// prose is read for the figures it claims.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertAtLineCover,
  atLineCover,
  CORPUS_PATH,
  LABELS_PATH,
  POOL_PATH,
  PRICE_PATH,
  READING_VERSION,
  RECORD_PATH,
} from '../../../scripts/aacr-atline-cover.mjs';
import type { CoverReading } from '../../../scripts/aacr-atline-cover.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const COMMITTED = join(ROOT, 'benchmarks', 'aacr-atline-cover.json');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const committed = () => JSON.parse(readFileSync(COMMITTED, 'utf8')) as CoverReading;

/** The committed inputs, as the function takes them. */
const committedInputs = () => ({
  pool: read(POOL_PATH),
  record: read(RECORD_PATH),
  corpus: read(CORPUS_PATH),
  labels: read(LABELS_PATH),
  price: read(PRICE_PATH),
});

/**
 * **A synthetic pool of two pull requests, five goldens and three comments.**
 *
 * `p1#1` sits on a folded three-concern architecture comment (a second, lower-scored comment also covers the line, so
 * the pick is exercised); `p2#0` sits on a one-concern security comment the actionability gate would remove. The bar
 * is 0.8 on 5 of 10 comments over the same five goldens, so `ceil(0.4 · (15 + C)) − 5` is the credits each class
 * needs - a number small enough to check by hand, and one no class can reach from its own goldens.
 */
function synthetic() {
  const record = { pulls: { p1: {}, p2: {} } };
  const pool = {
    goldensByPull: { p1: 3, p2: 2 },
    rankedFindings: [
      {
        pr: 'p1',
        path: 'a.ts',
        startLine: 10,
        endLine: 12,
        lane: 'architecture',
        category: 'bug',
        severity: 'high',
        actionable: true,
        foldedConcerns: 3,
        score: 0.9,
        matchedGoldens: [0],
      },
      {
        pr: 'p1',
        path: 'a.ts',
        startLine: 12,
        endLine: 12,
        lane: 'maintainability',
        category: 'maintainability',
        severity: 'medium',
        actionable: true,
        foldedConcerns: 2,
        score: 0.5,
        matchedGoldens: [],
      },
      {
        pr: 'p2',
        path: 'b.ts',
        startLine: 5,
        endLine: 5,
        lane: 'security',
        category: 'security',
        severity: 'low',
        actionable: false,
        foldedConcerns: 1,
        score: 0.4,
        matchedGoldens: [],
      },
    ],
  };
  const corpus = {
    entries: [
      {
        githubPrUrl: 'p1',
        comments: [
          {
            path: 'a.ts',
            from_line: 10,
            to_line: 10,
            context: 'Diff Level',
            category: 'Code Defect',
          },
          {
            path: 'a.ts',
            from_line: 12,
            to_line: 12,
            context: 'File Level',
            category: 'Maintainability and Readability',
          },
          {
            path: 'a.ts',
            from_line: 40,
            to_line: 40,
            context: 'File Level',
            category: 'Maintainability and Readability',
          },
        ],
      },
      {
        githubPrUrl: 'p2',
        comments: [
          {
            path: 'b.ts',
            from_line: 5,
            to_line: 5,
            context: 'Diff Level',
            category: 'Code Defect',
          },
          {
            path: 'b.ts',
            from_line: 30,
            to_line: 30,
            context: 'Repo Level',
            category: 'Performance',
          },
        ],
      },
    ],
  };
  const labels = {
    labels: [
      { key: 'p1#1', family: 'convention', relation: 'different' },
      { key: 'p2#0', family: 'defect', relation: 'different' },
    ],
  };
  const price = { incumbent: { emitted: 10, tp: 5 }, rowSet: { goldens: 5 }, target: 0.8 };
  return { pool, record, corpus, labels, price };
}

/** The bar solved over the synthetic point by hand: `ceil(0.4 · (15 + C)) − 5`. */
const syntheticCredits = (extra: number) => Math.ceil(0.4 * (15 + extra)) - 5;

describe('the at-line covering comment is read from the pool', () => {
  it('classifies seats exactly: a credited golden is never one, an uncovered one is not at-line', () => {
    const reading = atLineCover(synthetic());
    expect(reading.rowSet).toEqual({
      pullRequests: 2,
      goldens: 5,
      findings: 3,
      absent: 4,
      atLine: 2,
    });
    expect(reading.sample.seats.map((seat) => seat.key)).toEqual(['p1#1', 'p2#0']);
    expect(reading.version).toBe(READING_VERSION);
  });

  it('picks the covering comment by score, then by line, and carries its attributes onto the seat', () => {
    const reading = atLineCover(synthetic());
    const first = reading.sample.seats[0];
    expect(first).toEqual({
      key: 'p1#1',
      family: 'convention',
      relation: 'different',
      lane: 'architecture',
      folded: 3,
      goldenCategory: 'Maintainability and Readability',
      context: 'File Level',
    });
    expect(reading.sample.seats[1]).toMatchObject({
      key: 'p2#0',
      lane: 'security',
      folded: 1,
      goldenCategory: 'Code Defect',
      context: 'Diff Level',
    });
  });

  it('publishes partitions and crosses that all come back to the at-line count', () => {
    const reading = atLineCover(synthetic());
    const covering = reading.covering;
    expect(covering.lanes).toEqual([
      { name: 'architecture', count: 1, share: 0.5 },
      { name: 'security', count: 1, share: 0.5 },
    ]);
    expect(covering.folded).toEqual([
      { concerns: 3, count: 1, share: 0.5 },
      { concerns: 1, count: 1, share: 0.5 },
    ]);
    expect(covering.foldedTogether).toEqual({ folded: 1, single: 1, share: 0.5 });
    expect(covering.actionable).toEqual([
      { value: true, count: 1, share: 0.5 },
      { value: false, count: 1, share: 0.5 },
    ]);
    const sum = (rows: readonly { count: number }[]) =>
      rows.reduce((total, row) => total + row.count, 0);
    expect(sum(reading.crossed.goldenCategoryByLane)).toBe(2);
    expect(sum(reading.crossed.contextByLane)).toBe(2);
    expect(sum(reading.crossed.foldedByLane)).toBe(2);
    expect(sum(reading.sample.familyByLane)).toBe(2);
    expect(sum(reading.sample.familyByFolded)).toBe(2);
  });

  it('prices each site class at its own comment count and marks an unreachable class', () => {
    const reading = atLineCover(synthetic());
    const byLabel = new Map(reading.price.devices.map((device) => [device.label, device]));
    const folded = byLabel.get('one-comment-per-folded-site');
    expect(folded).toMatchObject({ sites: 2, atLineOnSites: 1, extraComments: 2 });
    expect(folded?.creditsRequired).toBe(syntheticCredits(2));
    expect(folded?.reachable).toBe(syntheticCredits(2) <= 1);
    expect(folded?.coverage).toBe(0.5);
    const all = byLabel.get('one-comment-per-commented-site');
    expect(all).toMatchObject({ sites: 3, atLineOnSites: 2, extraComments: 3 });
    expect(all?.creditsRequired).toBe(syntheticCredits(3));
  });

  it('asserts its own reading green and returns the summary line', () => {
    const reading = atLineCover(synthetic());
    expect(assertAtLineCover(reading)).toContain('at-line cover green');
  });

  it('reproduces the committed file byte for byte from the committed inputs', () => {
    const rendered = JSON.stringify(atLineCover(committedInputs()), null, 2);
    expect(`${rendered}\n`).toBe(readFileSync(COMMITTED, 'utf8'));
    expect(() => assertAtLineCover(committed())).not.toThrow();
  });

  it('refuses a label that names no at-line seat, because a joined sample is not a sample of this bucket', () => {
    const inputs = synthetic();
    inputs.labels.labels.push({ key: 'p1#2', family: 'docs', relation: 'different' });
    expect(() => atLineCover(inputs)).toThrow(/is labelled and is not an at-line absent seat/);
  });

  it('refuses inputs whose counts contradict each other', () => {
    const noRecord = synthetic();
    (noRecord.record as { pulls: Record<string, unknown> }).pulls = {};
    expect(() => atLineCover(noRecord)).toThrow(/holds no pull requests/);

    const disjoint = synthetic();
    (disjoint.record as { pulls: Record<string, unknown> }).pulls = { other: {} };
    expect(() => atLineCover(disjoint)).toThrow(/share no pull request/);

    const noCorpusRow = synthetic();
    noCorpusRow.corpus.entries = noCorpusRow.corpus.entries.filter(
      (entry) => entry.githubPrUrl !== 'p2',
    );
    expect(() => atLineCover(noCorpusRow)).toThrow(/does not carry p2/);

    const noLabels = synthetic();
    noLabels.labels.labels = [];
    expect(() => atLineCover(noLabels)).toThrow(/holds no seat/);

    const wrongGoldens = synthetic();
    wrongGoldens.price.rowSet.goldens = 6;
    expect(() => atLineCover(wrongGoldens)).toThrow(/solved on 6 goldens/);

    const badTarget = synthetic();
    badTarget.price.target = 0;
    expect(() => atLineCover(badTarget)).toThrow(/usable incumbent point/);

    const noSeats = synthetic();
    noSeats.pool.rankedFindings[0]!.matchedGoldens = [0, 1, 2];
    noSeats.pool.rankedFindings[2]!.matchedGoldens = [0, 1];
    expect(() => atLineCover(noSeats)).toThrow(/no at-line bucket/);
  });

  it('refuses a site class that fires on nothing or covers no seat', () => {
    const noArchitecture = synthetic();
    noArchitecture.pool.rankedFindings[0]!.lane = 'security';
    expect(() => atLineCover(noArchitecture)).toThrow(/architecture-led-site fires on no comment/);

    const noSeatOnArchitecture = synthetic();
    noSeatOnArchitecture.pool.rankedFindings = [
      // An architecture comment that covers no absent golden at all: it fires as a site, and the two at-line seats
      // stay where they were, covered by a maintainability comment and a three-concern security comment.
      {
        pr: 'p1',
        path: 'z.ts',
        startLine: 1,
        endLine: 1,
        lane: 'architecture',
        category: 'bug',
        severity: 'high',
        actionable: true,
        foldedConcerns: 1,
        score: 0.9,
        matchedGoldens: [],
      },
      {
        pr: 'p1',
        path: 'a.ts',
        startLine: 10,
        endLine: 12,
        lane: 'maintainability',
        category: 'maintainability',
        severity: 'medium',
        actionable: true,
        foldedConcerns: 2,
        score: 0.5,
        matchedGoldens: [0],
      },
      {
        pr: 'p2',
        path: 'b.ts',
        startLine: 5,
        endLine: 5,
        lane: 'security',
        category: 'security',
        severity: 'low',
        actionable: false,
        foldedConcerns: 3,
        score: 0.4,
        matchedGoldens: [],
      },
    ];
    expect(() => atLineCover(noSeatOnArchitecture)).toThrow(/covers none of the at-line seats/);
  });

  it('refuses a tampered count, share, cross-table, device or prose line', () => {
    const tampered = (mutate: (reading: CoverReading) => void) => {
      const draft = structuredClone(atLineCover(synthetic())) as unknown as Record<string, unknown>;
      mutate(draft as unknown as CoverReading);
      return () => assertAtLineCover(draft);
    };
    expect(
      tampered((reading) => {
        (reading.covering.lanes[0] as { count: number }).count += 1;
      }),
    ).toThrow(/publishes a share|lane rows sum/);
    expect(
      tampered((reading) => {
        const row = reading.covering.lanes[0] as { count: number; share: number };
        row.count += 1;
        row.share = Math.round((row.count / 2) * 10_000) / 10_000;
      }),
    ).toThrow(/lane rows sum/);
    expect(
      tampered((reading) => {
        (reading.covering.lanes[0] as { share: number }).share = 0.9;
      }),
    ).toThrow(/publishes a share/);
    expect(
      tampered((reading) => {
        (reading.crossed.contextByLane[0] as { count: number }).count += 1;
      }),
    ).toThrow(/context by lane table|context .* cross-tab|does not agree/);
    expect(
      tampered((reading) => {
        (reading.price.devices[0] as { creditsRequired: number }).creditsRequired += 1;
      }),
    ).toThrow(/publishes credits/);
    expect(
      tampered((reading) => {
        (reading.price.devices[0] as { reachable: boolean }).reachable = true;
      }),
    ).toThrow(/marked reachable/);
    expect(
      tampered((reading) => {
        (reading.why as string[])[0] = 'the sentence no longer quotes a figure';
      }),
    ).toThrow(/opening sentence does not quote/);
    expect(
      tampered((reading) => {
        (reading.sample.seats[0] as { key: string }).key = '';
      }),
    ).toThrow(/has no key/);
    expect(
      tampered((reading) => {
        (reading as unknown as { version: string }).version = 'wrong';
      }),
    ).toThrow(/not aacr-atline-cover-v1/);
  });

  it('prints its usage and exits 2 when an input is missing', () => {
    const run = (...args: string[]) => {
      try {
        return {
          status: 0,
          output: execFileSync(
            process.execPath,
            [join(ROOT, 'scripts', 'aacr-atline-cover.mjs'), ...args],
            {
              cwd: ROOT,
              encoding: 'utf8',
              stdio: 'pipe',
            },
          ),
        };
      } catch (error) {
        const failure = error as { status?: number; stderr?: string };
        return { status: failure.status ?? 1, output: failure.stderr ?? '' };
      }
    };
    const missing = run('--pool', POOL_PATH);
    expect(missing.status).toBe(2);
    expect(missing.output).toContain('usage: node scripts/aacr-atline-cover.mjs');
  });
});
