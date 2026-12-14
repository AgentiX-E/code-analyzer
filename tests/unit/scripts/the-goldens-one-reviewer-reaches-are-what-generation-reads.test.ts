/**
 * **The gap a reviewer leaves before it writes a comment is what the next generation change reads.**
 *
 * R-263 priced the ranking and the cap from the pool a run already paid for and found the remaining loss there was
 * noise-sized. The question underneath it is generation: which reference goldens can each reviewer's pool reach at all,
 * and what shapes only the competitor or neither reviewer reaches. These cases pin the partition arithmetic over a pool
 * matrix and the golden metadata the corpus ships, the lane attribution through the same maximum matching the published
 * score uses, and the refusals that keep a corpus disagreeing with its matrix from being read as a gap.
 */
import { describe, expect, it } from 'vitest';

import {
  GENERATION_GAP_VERSION,
  generationGapOf,
  repositoryOf,
} from '../../../scripts/lib/generation-gap.mjs';

import type { JudgeMatrix } from '../../../scripts/lib/judge-matrix.mjs';

const row = (overrides: Record<string, unknown> = {}) => ({
  i: 0,
  text: 'candidate',
  path: 'src/a.ts',
  line: 1,
  lane: 'security',
  severity: 'High',
  severityRank: 3,
  score: 0.8,
  evidence: null,
  emitted: true,
  arrival: 0,
  pathCrowding: 0,
  matches: [],
  unanswered: 0,
  ...overrides,
});

const golden = (text: string, category = 'bug', severity = 'High') => ({
  text,
  category,
  severity,
});

function fixture(): { matrix: JudgeMatrix; goldens: Record<string, ReturnType<typeof golden>[]> } {
  const matrix: JudgeMatrix = {
    version: 'judge-matrix-v1',
    measuredAt: '2026-12-15',
    prs: {
      'https://github.com/o/r/pull/1': {
        goldens: 3,
        tools: {
          ours: {
            ranked: true,
            rows: [
              row({ i: 0, lane: 'security', emitted: true, matches: [0] }),
              row({ i: 1, lane: 'security', emitted: false, matches: [1] }),
              row({ i: 2, lane: 'architecture', emitted: true, matches: [0] }),
              row({ i: 3, lane: 'testing', emitted: true, matches: [] }),
            ],
          },
          rival: {
            ranked: false,
            rows: [row({ i: 0, lane: '', emitted: true, matches: [0, 2] })],
          },
        },
      },
      'https://github.com/o/s/pull/2': {
        goldens: 1,
        tools: {
          ours: {
            ranked: true,
            rows: [row({ i: 0, lane: 'security', emitted: true, matches: [] })],
          },
          rival: {
            ranked: false,
            rows: [row({ i: 0, lane: '', emitted: true, matches: [] })],
          },
        },
      },
    },
  };
  const goldens = {
    'https://github.com/o/r/pull/1': [
      golden('covered by both'),
      golden('only our capped pool reaches', 'doc_defect', 'Low'),
      golden('only the rival reaches', 'style', 'Medium'),
    ],
    'https://github.com/o/s/pull/2': [golden('neither reaches', 'security', 'Critical')],
  };
  return { matrix, goldens };
}

describe('the partition is read from the pool each reviewer produced and nothing else', () => {
  it('counts both, ours-only, competitor-only and neither over the corpus', () => {
    const { matrix, goldens } = fixture();
    const gap = generationGapOf(matrix, goldens, { ours: 'ours', competitor: 'rival' });
    expect(gap.corpus).toEqual({ pullRequests: 2, goldens: 4 });
    expect(gap.coverage.partition).toEqual({
      both: 1,
      oursOnly: 1,
      competitorOnly: 1,
      neither: 1,
    });
  });

  it('separates the loose emission reach from the matched score and counts capped-only goldens', () => {
    const { matrix, goldens } = fixture();
    const gap = generationGapOf(matrix, goldens, { ours: 'ours', competitor: 'rival' });
    expect(gap.coverage.ours).toMatchObject({
      poolRows: 5,
      emittedRows: 4,
      poolReachable: 2,
      emittedReachable: 1,
      emittedScored: 1,
      cappedOnly: 1,
    });
    expect(gap.coverage.competitor).toMatchObject({
      poolRows: 2,
      emittedRows: 2,
      poolReachable: 2,
      emittedReachable: 2,
      // **One comment covers at most one golden**, so the rival's single comment naming goldens 0 and 2 scores one.
      emittedScored: 1,
      cappedOnly: 0,
    });
  });

  it('attributes pool and emission credit to the lane the matching row came from', () => {
    const { matrix, goldens } = fixture();
    const gap = generationGapOf(matrix, goldens, { ours: 'ours', competitor: 'rival' });
    const byLane = Object.fromEntries(gap.lanes.map((lane) => [lane.lane, lane]));
    // **Golden 0 is named by both `security` and `architecture`, golden 1 only by the capped security row**, so
    // matching credits golden 0 to the first row and golden 1 to the capped one, while the architecture row owns none.
    // + the security row on pull 2, which emits with no match.
    expect(byLane['security']).toMatchObject({
      poolRows: 3,
      emittedRows: 2,
      poolReachable: 2,
      poolScored: 2,
      emittedScored: 1,
      exclusivePool: 1,
    });
    expect(byLane['architecture']).toMatchObject({
      poolRows: 1,
      emittedRows: 1,
      poolReachable: 1,
      poolScored: 0,
      emittedScored: 0,
      exclusivePool: 0,
    });
    expect(byLane['testing']).toMatchObject({ poolRows: 1, emittedRows: 1, poolReachable: 0 });
    expect(gap.lanes.reduce((sum, lane) => sum + lane.poolScored, 0)).toBe(2);
    expect(gap.lanes.reduce((sum, lane) => sum + lane.emittedScored, 0)).toBe(1);
  });

  it('groups by repository and by the category the golden corpus itself carries', () => {
    const { matrix, goldens } = fixture();
    const gap = generationGapOf(matrix, goldens, { ours: 'ours', competitor: 'rival' });
    expect(gap.repositories).toEqual([
      {
        repository: 'o/r',
        goldens: 3,
        oursPoolReachable: 2,
        competitorPoolReachable: 2,
        both: 1,
        oursOnly: 1,
        competitorOnly: 1,
        neither: 0,
      },
      {
        repository: 'o/s',
        goldens: 1,
        oursPoolReachable: 0,
        competitorPoolReachable: 0,
        both: 0,
        oursOnly: 0,
        competitorOnly: 0,
        neither: 1,
      },
    ]);
    const categories = Object.fromEntries(gap.categories.map((entry) => [entry.category, entry]));
    expect(categories['bug']).toMatchObject({ goldens: 1, both: 1 });
    expect(categories['style']).toMatchObject({ goldens: 1, competitorOnly: 1 });
    expect(categories['security']).toMatchObject({ goldens: 1, neither: 1 });
    expect(categories['doc_defect']).toMatchObject({ goldens: 1, oursOnly: 1 });
  });

  it('lists the goldens only the competitor reaches and the ones neither reaches, with their source', () => {
    const { matrix, goldens } = fixture();
    const gap = generationGapOf(matrix, goldens, { ours: 'ours', competitor: 'rival' });
    expect(gap.misses.competitorOnly).toEqual([
      {
        pullRequest: 'https://github.com/o/r/pull/1',
        repository: 'o/r',
        index: 2,
        text: 'only the rival reaches',
        category: 'style',
        severity: 'Medium',
      },
    ]);
    expect(gap.misses.neither).toEqual([
      {
        pullRequest: 'https://github.com/o/s/pull/2',
        repository: 'o/s',
        index: 0,
        text: 'neither reaches',
        category: 'security',
        severity: 'Critical',
      },
    ]);
  });

  it('names the version it writes and refuses a corpus that disagrees with the matrix', () => {
    const { matrix, goldens } = fixture();
    expect(GENERATION_GAP_VERSION).toBe('martian-generation-gap-v1');
    expect(repositoryOf('https://github.com/owner/repo/pull/7')).toBe('owner/repo');

    const short = {
      ...goldens,
      'https://github.com/o/r/pull/1': goldens['https://github.com/o/r/pull/1']!.slice(1),
    };
    expect(() => generationGapOf(matrix, short, { ours: 'ours', competitor: 'rival' })).toThrow(
      /2 goldens/,
    );

    const extra = { ...goldens, 'https://github.com/o/r/pull/9': [golden('extra')] };
    expect(() => generationGapOf(matrix, extra, { ours: 'ours', competitor: 'rival' })).toThrow(
      /not in the matrix/,
    );

    const missing = { ...goldens };
    delete (missing as Record<string, unknown>)['https://github.com/o/s/pull/2'];
    expect(() => generationGapOf(matrix, missing, { ours: 'ours', competitor: 'rival' })).toThrow(
      /no golden corpus/,
    );
  });
});
