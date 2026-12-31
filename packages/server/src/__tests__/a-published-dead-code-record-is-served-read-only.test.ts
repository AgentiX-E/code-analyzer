// @code-analyzer/server — the published dead-code record route is read-only and never an evaluation
//
// The Dead Code panel draws a record the operator points at (`benchmarks.deadCodePath`). The route reads and
// normalises that file and nothing else: unconfigured, unreadable and malformed files are explicit `200`
// payloads with a reason, and no scan ever consults the record.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';

import { readDeadCodeScorecard, registerBenchmarkRoutes } from '../routes/benchmarks.js';
import { resolveConfig } from '../server-config.js';

const SCRATCH = mkdtempSync(join(tmpdir(), 'code-analyzer-benchmarks-'));

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function writeRecord(name: string, content: string): string {
  const path = join(SCRATCH, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

const FULL_ROW = {
  repo: 'pallets/flask',
  language: 'python',
  package: 'src/flask',
  oursDead: 2,
  publishedRescued: 5,
  competitor: 'vulture',
  competitorTotal: 12,
  decidable: {
    universe: 100,
    oracleDead: 2,
    ours: { precision: 1, recall: 1 },
    competitor: { precision: 0.5, recall: 1 },
  },
};

const RECORD = {
  measuredAt: '2026-12-30T07:49:26.754Z',
  rows: [
    FULL_ROW,
    { repo: 'JodaOrg/joda-time', language: 'java', package: 'src/main/java', oursDead: 0 },
    { repo: 'minimal/repo', language: 7 },
    { noRepo: true },
    'not a row',
  ],
  assertionLoad: { ours: 4, competitor: 372, ratio: 0.0108 },
};

describe('a published dead-code record is served read-only', () => {
  it('defaults to unconfigured and takes a configured path', () => {
    expect(resolveConfig().benchmarks.deadCodePath).toBe('');
    expect(
      resolveConfig({ benchmarks: { deadCodePath: '/tmp/record.json' } }).benchmarks.deadCodePath,
    ).toBe('/tmp/record.json');
  });

  it('answers not-configured for an empty path and unreadable for a missing file', () => {
    expect(readDeadCodeScorecard('')).toEqual({
      available: false,
      reason: 'not-configured',
      measuredAt: null,
      languages: [],
      assertionLoad: null,
      rows: [],
    });
    expect(readDeadCodeScorecard(join(SCRATCH, 'does-not-exist.json'))).toMatchObject({
      available: false,
      reason: 'unreadable',
    });
  });

  it('answers malformed for text that is not JSON, not an object, or has no usable rows', () => {
    const cases = [
      'not json',
      '[]',
      '{"rows": "none"}',
      '{"rows": []}',
      '{"rows": [{"noRepo": true}, 7, "x", {"repo": ""}]}',
    ];
    for (const [index, content] of cases.entries()) {
      const path = writeRecord(`malformed-${String(index)}.json`, content);
      expect(readDeadCodeScorecard(path)).toMatchObject({ available: false, reason: 'malformed' });
    }
  });

  it('normalises rows and keeps only valid repositories', () => {
    const path = writeRecord('full.json', JSON.stringify(RECORD));
    const scorecard = readDeadCodeScorecard(path);
    expect(scorecard.available).toBe(true);
    expect(scorecard.reason).toBe('served');
    expect(scorecard.measuredAt).toBe('2026-12-30T07:49:26.754Z');
    expect(scorecard.languages).toEqual(['java', 'python']);
    expect(scorecard.assertionLoad).toEqual({ ours: 4, competitor: 372, ratio: 0.0108 });
    expect(scorecard.rows).toHaveLength(3);
    expect(scorecard.rows[0]).toEqual({
      repo: 'pallets/flask',
      language: 'python',
      package: 'src/flask',
      findings: 2,
      published: 5,
      oracleUniverse: 100,
      oracleDead: 2,
      precision: 1,
      recall: 1,
      competitor: 'vulture',
      competitorFindings: 12,
      competitorPrecision: 0.5,
      competitorRecall: 1,
    });
    expect(scorecard.rows[1]).toEqual({
      repo: 'JodaOrg/joda-time',
      language: 'java',
      package: 'src/main/java',
      findings: 0,
      published: 0,
      oracleUniverse: 0,
      oracleDead: 0,
      precision: null,
      recall: null,
      competitor: '',
      competitorFindings: 0,
      competitorPrecision: null,
      competitorRecall: null,
    });
    expect(scorecard.rows[2]).toMatchObject({ repo: 'minimal/repo', language: '', package: '' });
  });

  it('drops non-numeric counts to zero and a non-numeric assertion ratio to zero', () => {
    const path = writeRecord(
      'typed.json',
      JSON.stringify({
        measuredAt: 12,
        rows: [
          {
            repo: 'a/b',
            language: 'python',
            oursDead: 'many',
            competitorTotal: null,
            decidable: { universe: 'x', oracleDead: 1, ours: { precision: 'p' }, competitor: 7 },
          },
        ],
        assertionLoad: { ours: 'x', competitor: 1, ratio: 'bad' },
      }),
    );
    const scorecard = readDeadCodeScorecard(path);
    expect(scorecard.measuredAt).toBeNull();
    expect(scorecard.rows[0]).toMatchObject({
      findings: 0,
      competitorFindings: 0,
      oracleUniverse: 0,
      oracleDead: 1,
      precision: null,
      competitorPrecision: null,
    });
    expect(scorecard.assertionLoad).toEqual({ ours: 0, competitor: 1, ratio: 0 });
  });

  it('answers a missing assertionLoad as null', () => {
    const path = writeRecord('no-load.json', JSON.stringify({ rows: [FULL_ROW] }));
    expect(readDeadCodeScorecard(path).assertionLoad).toBeNull();
    expect(readDeadCodeScorecard(path).measuredAt).toBeNull();
  });

  it('serves the record over HTTP and says not-configured when none is set', async () => {
    const path = writeRecord('route.json', JSON.stringify(RECORD));
    const configured = Fastify();
    registerBenchmarkRoutes(
      configured,
      resolveConfig({ apiPrefix: '/api/v1', benchmarks: { deadCodePath: path } }),
    );
    const served = await configured.inject({ method: 'GET', url: '/api/v1/benchmarks/dead-code' });
    expect(served.statusCode).toBe(200);
    const body = served.json<{ available: boolean; rows: { repo: string }[] }>();
    expect(body.available).toBe(true);
    expect(body.rows.map((row) => row.repo)).toEqual([
      'pallets/flask',
      'JodaOrg/joda-time',
      'minimal/repo',
    ]);

    const defaulted = Fastify();
    registerBenchmarkRoutes(defaulted, resolveConfig());
    const empty = await defaulted.inject({ method: 'GET', url: '/api/v1/benchmarks/dead-code' });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toMatchObject({ available: false, reason: 'not-configured' });
  });
});
