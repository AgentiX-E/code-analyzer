// @code-analyzer — the Dead Code panel's published record, end to end through the HTTP route.
//
// **A user's story:** "I opened the Dead Code tab of a server whose operator pointed it at the published record — the
// same record the repository commits — and I want to read, per corpus, what the product reports, what the reference
// tool reports, and how many public declarations each kept alive. The route must be read-only, and a server with no
// record must say so instead of failing."
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createToolRegistry } from '@code-analyzer/mcp';
import { createServer } from '@code-analyzer/server';
import { afterAll, describe, expect, it } from 'vitest';

const RECORD_PATH = fileURLToPath(new URL('../../benchmarks/dead-code.json', import.meta.url));
const SCRATCH = mkdtempSync(join(tmpdir(), 'code-analyzer-benchmarks-e2e-'));

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

interface ScorecardBody {
  available: boolean;
  reason: string;
  rows: { repo: string; language: string; findings: number }[];
  languages: string[];
  assertionLoad: { ours: number; competitor: number; ratio: number } | null;
}

describe('the Dead Code panel’s published record', () => {
  it('serves the committed record row for row and refuses a write', async () => {
    const artifact = JSON.parse(readFileSync(RECORD_PATH, 'utf8')) as {
      measuredAt: string;
      languages: string[];
      rows: { repo: string; language: string; oursDead: number }[];
      assertionLoad: { ours: number; competitor: number; ratio: number };
    };
    const server = await createServer({
      registry: createToolRegistry(),
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
        benchmarks: { deadCodePath: RECORD_PATH },
      },
    });
    try {
      const response = await server.app.inject({
        method: 'GET',
        url: '/api/v1/benchmarks/dead-code',
      });
      expect(response.statusCode).toBe(200);
      const body = response.json() as ScorecardBody;
      expect(body.available).toBe(true);
      expect(body.reason).toBe('served');
      expect(body.rows).toHaveLength(artifact.rows.length);
      expect(body.rows.map((row) => row.repo)).toEqual(artifact.rows.map((row) => row.repo));
      expect(body.rows.map((row) => row.findings)).toEqual(
        artifact.rows.map((row) => row.oursDead),
      );
      expect(body.languages).toEqual([...artifact.languages].sort());
      expect(body.assertionLoad).toEqual(artifact.assertionLoad);

      const write = await server.app.inject({
        method: 'POST',
        url: '/api/v1/benchmarks/dead-code',
        payload: { rows: [] },
      });
      expect(write.statusCode).toBe(404);
    } finally {
      await server.stop();
    }
  });

  it('says not-configured with no record and malformed for a file that is not one', async () => {
    const unconfigured = await createServer({
      registry: createToolRegistry(),
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      },
    });
    try {
      const response = await unconfigured.app.inject({
        method: 'GET',
        url: '/api/v1/benchmarks/dead-code',
      });
      expect(response.statusCode).toBe(200);
      expect(response.json() as ScorecardBody).toMatchObject({
        available: false,
        reason: 'not-configured',
        rows: [],
      });
    } finally {
      await unconfigured.stop();
    }

    const badPath = join(SCRATCH, 'not-a-record.json');
    writeFileSync(badPath, '{"rows": "none"}', 'utf8');
    const malformed = await createServer({
      registry: createToolRegistry(),
      config: {
        port: 0,
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
        benchmarks: { deadCodePath: badPath },
      },
    });
    try {
      const response = await malformed.app.inject({
        method: 'GET',
        url: '/api/v1/benchmarks/dead-code',
      });
      expect(response.statusCode).toBe(200);
      expect(response.json() as ScorecardBody).toMatchObject({
        available: false,
        reason: 'malformed',
        rows: [],
      });
    } finally {
      await malformed.stop();
    }
  });
});
