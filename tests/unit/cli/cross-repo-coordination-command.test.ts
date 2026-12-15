// @code-analyzer — `review cross-repo` command module (R-274)
//
// Covers the reference/declaration parsers, workspace topology derivation on two real checkouts, the full
// ingestion -> analysis -> comment delivery path over a real local HTTP server, and every refused option.

import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  coordinateCrossRepoAction,
  executeCoordinateCrossRepoCommand,
  formatCoordinateCrossRepoReport,
  parseTopologyDocument,
  parseWorkspaceDeclaration,
  runCoordinateCrossRepo,
  topologyFromWorkspace,
} from '../../../packages/cli/src/commands/coordinate-cross-repo.js';

import type {
  CrossRepoCoordinationReport,
  CrossRepoTopology,
  PullRequestChange,
} from '@code-analyzer/shared';

interface Fixture {
  readonly pullRequests: readonly PullRequestChange[];
  readonly topology: CrossRepoTopology;
}

const fixturePath = resolve(
  process.cwd(),
  'tests',
  'fixtures',
  'cross-repo-coordination-real.json',
);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture;
const topologyPath = join(mkdtempSync(join(tmpdir(), 'coordinate-topology-')), 'topology.json');
writeFileSync(topologyPath, JSON.stringify(fixture.topology));

const comments = new Map<string, { id: number; body: string }[]>();
let nextCommentId = 500;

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
      const change = fixture.pullRequests.find(
        (entry) => `${entry.repo}#${String(entry.number)}` === key,
      );
      if (change === undefined) {
        res.writeHead(404).end('{}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          number: change.number,
          title: change.title,
          user: { login: change.author },
          base: { ref: change.baseRef },
          head: { ref: change.headRef },
        }),
      );
      return;
    }
    const filesMatch = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/files$/.exec(path);
    if (req.method === 'GET' && filesMatch !== null) {
      const key = `${filesMatch[1]}#${filesMatch[2]}`;
      const change = fixture.pullRequests.find(
        (entry) => `${entry.repo}#${String(entry.number)}` === key,
      );
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          (change?.files ?? []).map((file) => ({ filename: file.path, patch: file.patch })),
        ),
      );
      return;
    }
    const conversationMatch = /^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/comments$/.exec(path);
    if (conversationMatch !== null) {
      const key = `${conversationMatch[1]}#${conversationMatch[2]}`;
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
    res.end(JSON.stringify({ message: 'unhandled' }));
  });
});

let baseUrl = '';

beforeAll(async () => {
  await new Promise<void>((resolveServer) => server.listen(0, '127.0.0.1', resolveServer));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolveServer) => server.close(() => resolveServer()));
});

beforeEach(() => {
  comments.clear();
});

function fixtureRefs(): Record<string, unknown> {
  return {
    pullRequest: fixture.pullRequests.map((change) => `${change.repo}#${String(change.number)}`),
    topology: topologyPath,
    token: 'test-token',
    apiUrl: baseUrl,
    format: 'text',
  };
}

function writeWorkspace(): { readonly root: string; readonly declarations: string[] } {
  const root = mkdtempSync(join(tmpdir(), 'coordinate-workspace-'));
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
  return { root, declarations: [`acme/lib=${lib}`, `acme/app=${app}`] };
}

describe('workspace declarations and topology documents', () => {
  it('parses owner/name=path and refuses malformed declarations', () => {
    expect(parseWorkspaceDeclaration(' acme/lib=/tmp/lib ')).toEqual({
      repo: 'acme/lib',
      path: '/tmp/lib',
    });
    for (const bad of ['acme/lib', '=path', 'acme=/tmp', 'acme/lib=', '/tmp']) {
      expect(() => parseWorkspaceDeclaration(bad)).toThrow('expected owner/name=path');
    }
  });

  it('accepts an edges array and refuses other JSON shapes', () => {
    expect(parseTopologyDocument('{"edges":[]}')).toEqual({ edges: [] });
    for (const bad of ['null', '[]', '{"edges":1}', '"x"']) {
      expect(() => parseTopologyDocument(bad)).toThrow(
        'topology must be a JSON object with an edges array',
      );
    }
    expect(() => parseTopologyDocument('{')).toThrow();
  });

  it('derives the cross-repository edge from two real checkouts and refuses an empty workspace', async () => {
    await expect(topologyFromWorkspace([])).rejects.toThrow('at least one --workspace');
    const workspace = writeWorkspace();
    try {
      const topology = await topologyFromWorkspace(workspace.declarations);
      expect(topology.edges).toEqual([
        {
          consumerRepo: 'acme/app',
          providerRepo: 'acme/lib',
          kind: 'import',
          symbols: ['Response'],
          consumerFiles: ['src/app.py'],
          providerFiles: ['provider/mod.py'],
        },
      ]);
    } finally {
      rmSync(workspace.root, { recursive: true, force: true });
    }
  });
});

describe('runCoordinateCrossRepo ingests, analyses and publishes', () => {
  it('refuses missing pull requests, missing tokens and conflicting topology sources', async () => {
    const saved = process.env['GITHUB_TOKEN'];
    delete process.env['GITHUB_TOKEN'];
    try {
      await expect(
        runCoordinateCrossRepo({ pullRequests: [], topologyFile: topologyPath, token: 't' }),
      ).rejects.toThrow('at least one --pull-request');
      await expect(
        runCoordinateCrossRepo({
          pullRequests: ['acme/lib#1'],
          topologyFile: topologyPath,
        }),
      ).rejects.toThrow('a GitHub token is required');
      await expect(
        runCoordinateCrossRepo({
          pullRequests: ['acme/lib#1'],
          topologyFile: topologyPath,
          token: '   ',
        }),
      ).rejects.toThrow('a GitHub token is required');
      await expect(
        runCoordinateCrossRepo({
          pullRequests: ['acme/lib#1'],
          topologyFile: topologyPath,
          workspace: ['acme/lib=/tmp/lib'],
          token: 't',
        }),
      ).rejects.toThrow('pass either --topology or --workspace');
      await expect(
        runCoordinateCrossRepo({ pullRequests: ['acme/lib#1'], token: 't' }),
      ).rejects.toThrow('a topology source is required');
    } finally {
      if (saved !== undefined) process.env['GITHUB_TOKEN'] = saved;
    }
  });

  it('falls back to GITHUB_TOKEN, uses an explicit topology file and a workspace topology', async () => {
    const saved = process.env['GITHUB_TOKEN'];
    process.env['GITHUB_TOKEN'] = 'env-token';
    const workspace = writeWorkspace();
    try {
      const refs = fixture.pullRequests.map((change) => `${change.repo}#${String(change.number)}`);
      const fromFile = await runCoordinateCrossRepo({
        pullRequests: refs,
        topologyFile: topologyPath,
        apiUrl: baseUrl,
      });
      expect(fromFile.report.conflicts).toHaveLength(1);
      expect(fromFile.delivery).toBeNull();
      expect(fromFile.topologyEdges).toBe(49);

      const fromWorkspace = await runCoordinateCrossRepo({
        pullRequests: refs,
        workspace: workspace.declarations,
        apiUrl: baseUrl,
      });
      expect(fromWorkspace.topologyEdges).toBe(1);
      expect(fromWorkspace.report.checkedPairs).toBe(1);
    } finally {
      rmSync(workspace.root, { recursive: true, force: true });
      if (saved === undefined) delete process.env['GITHUB_TOKEN'];
      else process.env['GITHUB_TOKEN'] = saved;
    }
  });

  it('posts one comment per author once and reports unchanged on a second run', async () => {
    const result = await runCoordinateCrossRepo({
      pullRequests: fixture.pullRequests.map((change) => `${change.repo}#${String(change.number)}`),
      topologyFile: topologyPath,
      token: 't',
      apiUrl: baseUrl,
      post: true,
    });
    expect(result.delivery).toEqual({ created: 2, updated: 0, unchanged: 0 });
    expect([...comments.keys()].sort()).toEqual(['pallets/flask#5499', 'pallets/werkzeug#3341']);
    const bodies = [...comments.values()].flatMap((list) => list.map((item) => item.body));
    expect(bodies.some((body) => body.includes('@Josecespedesant'))).toBe(true);
    expect(bodies.some((body) => body.includes('@davidism'))).toBe(true);

    const again = await runCoordinateCrossRepo({
      pullRequests: fixture.pullRequests.map((change) => `${change.repo}#${String(change.number)}`),
      topologyFile: topologyPath,
      token: 't',
      apiUrl: baseUrl,
      post: true,
    });
    expect(again.delivery).toEqual({ created: 0, updated: 0, unchanged: 2 });
  });
});

describe('formatCoordinateCrossRepoReport renders text and JSON', () => {
  function reportFixture(): CrossRepoCoordinationReport {
    return {
      blastRadii: [
        {
          pr: { repo: 'acme/lib', number: 3, title: 'x', author: 'a' },
          changedSymbols: ['Response'],
          propagatedSymbols: ['Response'],
          directImpact: [
            {
              repo: 'acme/app',
              depth: 1,
              viaSymbols: ['Response'],
              score: 0.75,
              chain: ['acme/lib', 'acme/app'],
            },
          ],
          transitiveImpact: [
            {
              repo: 'acme/web',
              depth: 2,
              viaSymbols: ['Response'],
              score: 0.525,
              chain: ['acme/lib', 'acme/app', 'acme/web'],
            },
          ],
          totalAffected: 2,
          severity: 'high',
          criticalPaths: [],
        },
      ],
      conflicts: [
        {
          prA: { repo: 'acme/app', number: 7, title: 'a', author: 'a' },
          prB: { repo: 'acme/lib', number: 3, title: 'b', author: 'b' },
          kind: 'contract_break_race',
          severity: 'high',
          confidence: 0.85,
          evidence: ['acme/lib#3 edits Response'],
          repos: ['acme/app', 'acme/lib'],
          symbols: ['Response'],
          summary: 'x',
          suggestedAction: 'Coordinate.',
        },
      ],
      notifications: [
        {
          recipient: 'alice',
          recipientPr: { repo: 'acme/app', number: 7, title: 'a', author: 'alice' },
          counterpart: { repo: 'acme/lib', number: 3, title: 'b', author: 'bob' },
          kind: 'contract_break_race',
          severity: 'high',
          message: '@alice: conflict',
          evidence: ['acme/lib#3 edits Response'],
          suggestedAction: 'Coordinate.',
        },
      ],
      checkedPairs: 1,
      skippedPairs: [],
    };
  }

  it('renders every section in text and includes delivery when present', () => {
    const result = {
      report: reportFixture(),
      delivery: { created: 1, updated: 2, unchanged: 3 },
      topologyEdges: 4,
    };
    const text = formatCoordinateCrossRepoReport(result, 'text');
    expect(text).toContain('1 pair(s) checked, 1 conflict(s), 1 notification(s) over 4 edge(s)');
    expect(text).toContain('Blast radius acme/lib#3: high (2 affected)');
    expect(text).toContain('acme/app depth 1 score 0.75');
    expect(text).toContain('acme/web depth 2 score 0.525');
    expect(text).toContain('Conflict acme/app#7 <> acme/lib#3: contract_break_race high (0.85)');
    expect(text).toContain('  - acme/lib#3 edits Response');
    expect(text).toContain('  Action: Coordinate.');
    expect(text).toContain('Notify @alice on acme/app#7: @alice: conflict');
    expect(text).toContain('Comments: 1 created, 2 updated, 3 unchanged');
  });

  it('omits the delivery line when nothing was posted and serialises JSON with report fields', () => {
    const result = { report: reportFixture(), delivery: null, topologyEdges: 4 };
    expect(formatCoordinateCrossRepoReport(result, 'text')).not.toContain('Comments:');
    const parsed = JSON.parse(formatCoordinateCrossRepoReport(result, 'json')) as {
      topologyEdges: number;
      delivery: unknown;
      checkedPairs: number;
    };
    expect(parsed.topologyEdges).toBe(4);
    expect(parsed.delivery).toBeNull();
    expect(parsed.checkedPairs).toBe(1);
  });
});

describe('executeCoordinateCrossRepoCommand validates options and writes output', () => {
  it('prints a text report and writes a JSON report to a file', async () => {
    const text = await executeCoordinateCrossRepoCommand(fixtureRefs());
    expect(text.exitCode).toBe(0);
    expect(text.stderr).toBe('');
    expect(text.stdout).toContain('contract_break_race');

    const output = join(mkdtempSync(join(tmpdir(), 'coordinate-out-')), 'report.json');
    const json = await executeCoordinateCrossRepoCommand({
      ...fixtureRefs(),
      format: 'json',
      output,
    });
    expect(json).toEqual({ stdout: '', stderr: `Wrote ${output}\n`, exitCode: 0 });
    const parsed = JSON.parse(readFileSync(output, 'utf8')) as { conflicts: unknown[] };
    expect(parsed.conflicts).toHaveLength(1);
  });

  it('accepts numeric propagation options and ignores non-string optional values', async () => {
    const result = await executeCoordinateCrossRepoCommand({
      ...fixtureRefs(),
      format: undefined,
      maxDepth: '2',
      decay: '0.5',
      topology: '',
    });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('a topology source is required');

    const numeric = await executeCoordinateCrossRepoCommand({
      ...fixtureRefs(),
      maxDepth: '2',
      decay: '0.5',
      output: 42,
    });
    expect(numeric.exitCode).toBe(0);
    expect(numeric.stdout).toContain('contract_break_race');
  });

  it.each([
    [{ format: 'xml' }, '--format xml is not one of text, json'],
    [{ format: 1 }, '--format must be text or json'],
    [{ maxDepth: 'x' }, '--max-depth must be a number'],
    [{ maxDepth: '0' }, '--max-depth must be a positive integer'],
    [{ maxDepth: '1.5' }, '--max-depth must be a positive integer'],
    [{ decay: 'x' }, '--decay must be a number'],
    [{ decay: '0' }, '--decay must be in (0, 1]'],
    [{ decay: '1.5' }, '--decay must be in (0, 1]'],
    [{ workspace: 'acme/lib=/tmp/lib' }, '--workspace must be a list of strings'],
    [{ pullRequest: [1] }, '--pull-request must be a list of strings'],
    [{ pullRequest: [] }, 'at least one --pull-request'],
  ])('refuses invalid options %j', async (override, message) => {
    const result = await executeCoordinateCrossRepoCommand({
      ...fixtureRefs(),
      ...override,
    });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(message);
  });

  it('turns a thrown non-Error into the same stderr contract', async () => {
    const raw = {};
    Object.defineProperty(raw, 'format', {
      enumerable: true,
      get(): string {
        throw 'plain failure';
      },
    });
    const result = await executeCoordinateCrossRepoCommand(raw as Record<string, unknown>);
    expect(result).toEqual({
      stdout: '',
      stderr: '[code-analyzer] plain failure\n',
      exitCode: 2,
    });
  });
});

describe('coordinateCrossRepoAction prints outcome streams and sets the exit code', () => {
  it('writes stdout on success and stderr on refusal', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      process.exitCode = 0;
      await coordinateCrossRepoAction(fixtureRefs());
      expect(stdout).toHaveBeenCalledWith(expect.stringContaining('contract_break_race'));
      expect(stderr).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(0);

      await coordinateCrossRepoAction({ ...fixtureRefs(), format: 'xml' });
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining('--format xml'));
      expect(process.exitCode).toBe(2);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
      process.exitCode = 0;
    }
  });
});
