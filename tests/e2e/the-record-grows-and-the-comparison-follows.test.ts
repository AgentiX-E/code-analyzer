// **The operator's story, end to end, through the commands and not through the libraries.**
//
// The competitor's verdicts are bought once per pull request, which is what makes a two-reviewer benchmark affordable.
// This case drives the whole of that story the way a person does after a paid dispatch lands:
//
//   1. two record-mode artifacts arrive (`--add ... --run ...`), and
//   2. the record is grown (`aacr-competitor-merge.mjs`), then
//   3. the record is priced against a run's slice, and the pricing has to rebuild the figure that run published
//      (`competitor-cut.mjs --guard-from`), then
//   4. the comparison is redrawn on the grown record (`aacr-head-to-head-pool.mjs`).
//
// **Every step is a separate process**, because the defects this suite is here to catch are joins: a merge that writes a
// file the pricing cannot read, a pricing whose denominator disagrees with the figure it checks, a comparison drawn from
// a record one step behind. Each component passing on its own is exactly what would not catch those.
//
// The fixture is three pull requests and six reference comments, small enough that every number below is checkable by
// hand: `A` holds three goldens and two findings, `B` holds two and one, `C` holds one and nothing.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const A = 'https://example.test/a/pull/1';
const B = 'https://example.test/b/pull/2';
const C = 'https://example.test/c/pull/3';

const CORPUS = [
  { githubPrUrl: A, comments: [{ category: 'bug' }, { category: 'bug' }, { category: 'style' }] },
  { githubPrUrl: B, comments: [{ category: 'bug' }, { category: 'style' }] },
  { githubPrUrl: C, comments: [{ category: 'bug' }] },
];

/** One recorded row: `matches` positionally aligned with `keep`, goldens counted. */
const recordedRow = (
  goldens: number,
  matches: number[][],
  keep: boolean[],
  fingerprint: string,
) => ({
  matches,
  goldens,
  keep,
  detail: matches.map((_, at) => ({ path: `f${String(at)}.ts`, startLine: 1 + at })),
  unanswered: 0,
  findings: matches.length,
  fingerprint,
});

/** What a record-mode artifact looks like: the same file shape, one shard's rows. */
function shard(pulls: Record<string, unknown>, recordedAt: string) {
  return {
    version: 1,
    recordedAt,
    corpus: {
      fingerprint: 'sha256:fixture',
      judge: { model: 'deepseek-chat', prompt: 'aacr-judge-v1' },
    },
    competitor: { tool: 'open-code-review' },
    provenance: {
      measuredAt: recordedAt.slice(0, 10),
      origins: [],
      knownAbsences: { pulls: [], reason: 'none' },
    },
    pulls,
  };
}

/** Our own pool: the same three pull requests, ranked, with the goldens each finding matched. */
const POOL = {
  rankedFindings: [
    // Two findings on `A`, one of them credited with two goldens.
    {
      pr: A,
      path: 'f0.ts',
      startLine: 1,
      endLine: 2,
      matchedGoldens: [0, 1],
      score: 0.9,
      actionable: true,
    },
    {
      pr: A,
      path: 'f1.ts',
      startLine: 1,
      endLine: 2,
      matchedGoldens: [],
      score: 0.4,
      actionable: true,
    },
    // Two on `B`, one credited with each of its goldens.
    {
      pr: B,
      path: 'f0.ts',
      startLine: 1,
      endLine: 2,
      matchedGoldens: [0],
      score: 0.8,
      actionable: true,
    },
    {
      pr: B,
      path: 'f1.ts',
      startLine: 1,
      endLine: 2,
      matchedGoldens: [1],
      score: 0.6,
      actionable: true,
    },
    // One on `C`, credited with its only golden - which the competitor never saw.
    {
      pr: C,
      path: 'f0.ts',
      startLine: 1,
      endLine: 2,
      matchedGoldens: [0],
      score: 0.7,
      actionable: true,
    },
  ],
  goldensByPull: { [A]: 3, [B]: 2, [C]: 1 },
  pullRequestsReviewed: 3,
  corpusRows: 3,
};

function run(argv: string[]): { out: string; code: number } {
  try {
    return { out: execFileSync('node', argv, { encoding: 'utf8' }), code: 0 };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { out: `${failed.stdout ?? ''}${failed.stderr ?? ''}`, code: failed.status ?? 1 };
  }
}

describe('a paid record is merged, priced against the run that bought it, and redrawn', () => {
  it('carries two shards into one record, prices it, and redraws the comparison', () => {
    const directory = mkdtempSync(join(tmpdir(), 'aacr-record-e2e-'));
    const base = join(directory, 'base.json');
    writeFileSync(base, JSON.stringify(shard({}, '2026-11-20')));
    const first = join(directory, 'run-a.json');
    writeFileSync(
      first,
      JSON.stringify(
        shard({ [A]: recordedRow(3, [[0, 1], []], [true, true], 'sha256:aaa') }, '2026-12-10'),
      ),
    );
    const second = join(directory, 'run-b.json');
    writeFileSync(
      second,
      JSON.stringify(shard({ [B]: recordedRow(2, [[0]], [true], 'sha256:bbb') }, '2026-12-11')),
    );
    const pool = join(directory, 'pool.json');
    writeFileSync(pool, JSON.stringify(POOL));
    const corpus = join(directory, 'corpus.json');
    writeFileSync(corpus, JSON.stringify(CORPUS));
    const merged = join(directory, 'merged.json');

    // **1. The merge**, and it says what each run contributed rather than how many rows it held.
    const merge = run([
      'scripts/aacr-competitor-merge.mjs',
      '--base',
      base,
      '--add',
      first,
      '--run',
      '48930704244',
      '--add',
      second,
      '--run',
      '48930706855',
      '--selection',
      pool,
      '--out',
      merged,
      '--run-date',
      '2026-12-12',
    ]);
    expect(merge.code).toBe(0);
    expect(merge.out).toContain('2 rows of a 3-pull-request selection');
    expect(merge.out).toContain('(run 48930704244): 1 row(s) contributed');
    expect(merge.out).toContain('(run 48930706855): 1 row(s) contributed');
    expect(merge.out).toContain('1 hole(s) named');

    // **2. The pricing against a run's slice, with the guard reading that run's own artifact.** The corpus protocol is a
    // matching between comments and reference comments, so `A`'s finding that claims two goldens is credited with one of
    // them: the competitor's three findings credit two of five, which is `P 0.6667 / R 0.4000 / F1 0.5000`. `C` is in
    // the slice with no row and named as a hole, so the pricing charges its golden (six) while the guard rebuilds the
    // run's own denominator (five) - **two denominators, both right, and the check is that the guard reproduces the
    // published figure on its own**.
    const artifact = join(directory, 'run-a-artifact.json');
    writeFileSync(
      artifact,
      JSON.stringify({
        secondReviewer: {
          coveredKeys: [A, B],
          unread: [],
          missing: [
            { key: C, goldens: 1, reason: 'the competitor produced nothing usable on this one' },
          ],
          precision: 0.6667,
          recall: 0.4,
          f1: 0.5,
        },
        coverage: { byPullRequest: [{ pr: A }, { pr: B }, { pr: C }] },
      }),
    );
    const pricing = run([
      'scripts/competitor-cut.mjs',
      '--baseline',
      merged,
      '--corpus',
      corpus,
      '--selection',
      artifact,
      '--guard-from',
      artifact,
      '--json',
      join(directory, 'pricing.json'),
    ]);
    expect(pricing.code).toBe(0);
    expect(pricing.out).toContain('the guard rebuilds P/R/F1 exactly');
    expect(pricing.out).toContain('emitted 3  tp 2  P 0.6667  R 0.3333  F1 0.4444');
    // **The guard's own denominator is the two rows the run held**, so it rebuilds the five goldens those rows carry.
    // **And the pricing's denominator is the slice's**, which charges the silent hole: six.
    expect(pricing.out).toContain('goldens 6');

    // **3. The comparison on the grown record.** `C` is a pull request only this repository has a row for, so it leaves
    // both denominators and the figure is drawn on the two shared pull requests: this repository credits three of five
    // with one wrong finding beside them (`0.6667`), the competitor credits two (`0.5000`). **The fixture is not chosen
    // to flatter either side** - the arithmetic is the subject, and the difference is one finding on `B` that the
    // competitor did not emit.
    const reading = run([
      'scripts/aacr-head-to-head-pool.mjs',
      '--pool',
      pool,
      '--baseline',
      merged,
      '--out',
      join(directory, 'reading.json'),
    ]);
    expect(reading.code).toBe(0);
    const drawn = JSON.parse(readFileSync(join(directory, 'reading.json'), 'utf8')) as {
      pullRequests: number;
      goldens: number;
      sides: Array<{ side: string; f1: number }>;
      gapF1: number;
    };
    expect(drawn.pullRequests).toBe(2);
    expect(drawn.goldens).toBe(5);
    expect(drawn.gapF1).toBe(Number((drawn.sides[0]!.f1 - drawn.sides[1]!.f1).toFixed(4)));
    // **And the comparison is redrawn from the merged record rather than from the shard it was given**: the
    // competitor's side is over both runs' rows, which is the property that makes the merge worth doing.
    expect(drawn.sides[0]!.f1).toBeCloseTo(0.6667, 4);
    expect(drawn.sides[1]!.f1).toBeCloseTo(0.5, 4);
    expect(drawn.gapF1).toBeCloseTo(0.1667, 4);
  });
});
