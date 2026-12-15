// **The user story:** I own two repositories that depend on each other. Two pull requests are open at once —
// one in each repository — and I want one command to read both patches, build the dependency topology from my
// checkouts (or a topology file), detect the conflict and post a notification on each pull request without a
// duplicate comment when it runs again.
//
// This is end-to-end through the shipped `review cross-repo` command path over a real local HTTP server that
// speaks the GitHub REST endpoints the command calls. The first case uses the real pallets/flask #5499 and
// pallets/werkzeug #3341 patches and the 49 real import edges in `tests/fixtures/cross-repo-coordination-real.json`;
// the second builds its topology from two real checkouts in one call.

import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { executeCoordinateCrossRepoCommand } from '../../packages/cli/src/commands/coordinate-cross-repo.js';

import type { CrossRepoTopology, PullRequestChange } from '@code-analyzer/shared';

interface Fixture {
  readonly pullRequests: readonly PullRequestChange[];
  readonly topology: CrossRepoTopology;
}

const fixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'tests', 'fixtures', 'cross-repo-coordination-real.json'),
    'utf8',
  ),
) as Fixture;
const topologyPath = join(mkdtempSync(join(tmpdir(), 'coordinate-e2e-topology-')), 'topology.json');
writeFileSync(topologyPath, JSON.stringify(fixture.topology));

interface ServedPullRequest {
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly author: string;
  readonly baseRef: string;
  readonly headRef: string;
  readonly files: readonly { readonly path: string; readonly patch: string }[];
}

const served = new Map<string, ServedPullRequest>();
const comments = new Map<string, { id: number; body: string }[]>();
let nextCommentId = 700;

function serve(change: PullRequestChange): void {
  served.set(`${change.repo}#${String(change.number)}`, {
    repo: change.repo,
    number: change.number,
    title: change.title,
    author: change.author,
    baseRef: change.baseRef,
    headRef: change.headRef,
    files: change.files,
  });
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let body = '';
  req.on('data', (chunk: string) => {
    body += chunk;
  });
  req.on('end', () => {
    const path = url.pathname;
    const pullMatch = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(path);
    if (req.method === 'GET' && pullMatch !== null) {
      const key = `${pullMatch[1]}#${pullMatch[2]}`;
      const item = served.get(key);
      if (item === undefined) {
        res.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"Not Found"}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          number: item.number,
          title: item.title,
          user: { login: item.author },
          base: { ref: item.baseRef },
          head: { ref: item.headRef },
        }),
      );
      return;
    }
    const filesMatch = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/files$/.exec(path);
    if (req.method === 'GET' && filesMatch !== null) {
      const key = `${filesMatch[1]}#${filesMatch[2]}`;
      const item = served.get(key);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          (item?.files ?? []).map((file) => ({ filename: file.path, patch: file.patch })),
        ),
      );
      return;
    }
    const commentsMatch = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(path);
    if (commentsMatch !== null) {
      const key = `${commentsMatch[1]}#${commentsMatch[2]}`;
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(comments.get(key) ?? []));
        return;
      }
      if (req.method === 'POST') {
        const parsed = JSON.parse(body) as { body: string };
        const id = nextCommentId++;
        const list = comments.get(key) ?? [];
        list.push({ id, body: parsed.body });
        comments.set(key, list);
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id, body: parsed.body }));
        return;
      }
    }
    const commentMatch = /^\/repos\/([^/]+\/[^/]+)\/issues\/comments\/(\d+)$/.exec(path);
    if (req.method === 'PATCH' && commentMatch !== null) {
      const id = Number(commentMatch[2]);
      const parsed = JSON.parse(body) as { body: string };
      for (const list of comments.values()) {
        const existing = list.find((comment) => comment.id === id);
        if (existing !== undefined) existing.body = parsed.body;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id, body: parsed.body }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"message":"unhandled"}');
  });
});

let baseUrl = '';

beforeAll(async () => {
  await new Promise<void>((resolveServer) => server.listen(0, '127.0.0.1', resolveServer));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const change of fixture.pullRequests) serve(change);
});

afterAll(async () => {
  await new Promise<void>((resolveServer) => server.close(() => resolveServer()));
});

beforeEach(() => {
  comments.clear();
});

describe('concurrent cross-repository pull requests are ingested, analysed and notified in one call', () => {
  it('reads the real flask and werkzeug patches, finds the contract race and posts to both authors once', async () => {
    const outcome = await executeCoordinateCrossRepoCommand({
      pullRequest: ['pallets/flask#5499', 'pallets/werkzeug#3341'],
      topology: topologyPath,
      token: 'test-token',
      apiUrl: baseUrl,
      post: true,
      format: 'json',
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stderr).toBe('');
    const report = JSON.parse(outcome.stdout) as {
      topologyEdges: number;
      checkedPairs: number;
      conflicts: { kind: string; severity: string; evidence: string[] }[];
      notifications: { recipient: string }[];
      delivery: { created: number; updated: number; unchanged: number };
    };
    expect(report.topologyEdges).toBe(49);
    expect(report.checkedPairs).toBe(1);
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]?.kind).toBe('contract_break_race');
    expect(report.conflicts[0]?.severity).toBe('high');
    expect(report.conflicts[0]?.evidence).toContain(
      'pallets/werkzeug#3341 edits Response consumed by pallets/flask over import (src/werkzeug/wrappers/__init__.py -> src/flask/app.py)',
    );
    expect(report.notifications.map((entry) => entry.recipient).sort()).toEqual([
      'Josecespedesant',
      'davidism',
    ]);
    expect(report.delivery).toEqual({ created: 2, updated: 0, unchanged: 0 });

    const posted = [...comments.entries()];
    expect(posted).toHaveLength(2);
    const flaskComment = comments.get('pallets/flask#5499')?.[0]?.body ?? '';
    const werkzeugComment = comments.get('pallets/werkzeug#3341')?.[0]?.body ?? '';
    expect(flaskComment).toContain('@Josecespedesant');
    expect(flaskComment).toContain('pallets/werkzeug#3341');
    expect(flaskComment).not.toContain('@davidism:');
    expect(werkzeugComment).toContain('@davidism');
    expect(werkzeugComment).toContain('pallets/flask#5499');

    // A second run updates nothing and posts nothing: the marker found both comments.
    const second = await executeCoordinateCrossRepoCommand({
      pullRequest: ['pallets/flask#5499', 'pallets/werkzeug#3341'],
      topology: topologyPath,
      token: 'test-token',
      apiUrl: baseUrl,
      post: true,
      format: 'json',
    });
    const again = JSON.parse(second.stdout) as {
      delivery: { created: number; updated: number; unchanged: number };
    };
    expect(again.delivery).toEqual({ created: 0, updated: 0, unchanged: 2 });
    expect([...comments.values()].flatMap((list) => list)).toHaveLength(2);
  });

  it('builds the topology from two local checkouts and notifies both authors of a removed contract', async () => {
    const root = mkdtempSync(join(tmpdir(), 'coordinate-e2e-workspace-'));
    const lib = join(root, 'lib');
    const app = join(root, 'app');
    mkdirSync(join(lib, 'provider'), { recursive: true });
    mkdirSync(join(app, 'src'), { recursive: true });
    writeFileSync(join(lib, 'pyproject.toml'), '[project]\nname = "provider"\n');
    writeFileSync(join(lib, 'provider', '__init__.py'), 'from .mod import Response\n');
    writeFileSync(join(lib, 'provider', 'mod.py'), 'class Response:\n    pass\n');
    writeFileSync(join(app, 'pyproject.toml'), '[project]\nname = "app"\n');
    writeFileSync(
      join(app, 'src', 'app.py'),
      'from provider.mod import Response\n\ndef handle():\n    return Response()\n',
    );

    serve({
      repo: 'acme/lib',
      number: 3,
      title: 'rename the response class',
      author: 'alice',
      baseRef: 'main',
      headRef: 'rename-response',
      files: [
        {
          path: 'provider/mod.py',
          patch: '@@ -1,2 +1,2 @@\n-class Response:\n+class ResponseV2:\n     pass',
        },
      ],
    });
    serve({
      repo: 'acme/app',
      number: 7,
      title: 'use the response helper',
      author: 'bob',
      baseRef: 'main',
      headRef: 'use-response',
      files: [
        {
          path: 'src/app.py',
          patch:
            '@@ -1,4 +1,5 @@\n from provider.mod import Response\n \n def handle():\n-    return Response()\n+    response = Response()\n+    return response',
        },
      ],
    });
    try {
      const outcome = await executeCoordinateCrossRepoCommand({
        pullRequest: ['acme/app#7', 'acme/lib#3'],
        workspace: [`acme/lib=${lib}`, `acme/app=${app}`],
        token: 'test-token',
        apiUrl: baseUrl,
        post: true,
        format: 'json',
      });
      expect(outcome.exitCode).toBe(0);
      const report = JSON.parse(outcome.stdout) as {
        topologyEdges: number;
        conflicts: { kind: string; severity: string }[];
        notifications: { recipient: string }[];
        delivery: { created: number; updated: number; unchanged: number };
      };
      expect(report.topologyEdges).toBe(1);
      expect(report.conflicts).toHaveLength(1);
      expect(report.conflicts[0]?.kind).toBe('contract_break_race');
      expect(report.conflicts[0]?.severity).toBe('critical');
      expect(report.notifications.map((entry) => entry.recipient).sort()).toEqual(['alice', 'bob']);
      expect(report.delivery).toEqual({ created: 2, updated: 0, unchanged: 0 });
      expect(comments.get('acme/lib#3')?.[0]?.body).toContain('@alice');
      expect(comments.get('acme/app#7')?.[0]?.body).toContain('@bob');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
