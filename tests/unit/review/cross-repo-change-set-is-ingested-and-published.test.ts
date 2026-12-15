// @code-analyzer — Cross-repository coordination ingestion and notification delivery (R-274)
//
// The GitHub REST surface is exercised over a real local HTTP server, so the client's URLs, headers, body
// handling and error mapping are measured rather than mocked. The pure conversion and publisher branches
// are driven directly.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  GitHubCoordinationClient,
  GitHubCoordinationError,
  crossRepoNotificationMarker,
  formatCrossRepoNotification,
  ingestCrossRepoPullRequests,
  parsePullRequestReference,
  publishCrossRepoNotifications,
  pullRequestChangeFromGitHub,
} from '@code-analyzer/intelligence';

import type { GitHubPullRequestFile, GitHubPullRequestPayload } from '@code-analyzer/intelligence';
import type { CrossRepoNotification } from '@code-analyzer/shared';

interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | undefined;
  readonly body: string;
}

const requests: RecordedRequest[] = [];
const comments = new Map<number, { id: number; body: string | null }[]>();
let nextCommentId = 100;

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk: string) => {
    body += chunk;
  });
  req.on('end', () => {
    requests.push({
      method: req.method ?? '',
      url: req.url ?? '',
      authorization: req.headers.authorization,
      body,
    });
    const url = req.url ?? '';
    if (req.method === 'GET' && url === '/repos/acme/app/pulls/7') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          number: 7,
          title: 'add response helper',
          user: { login: 'alice' },
          base: { ref: 'main' },
          head: { ref: 'feature' },
        }),
      );
      return;
    }
    if (req.method === 'GET' && url === '/repos/acme/app/pulls/7/files?per_page=100') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([{ filename: 'src/app.py', patch: '+def helper():' }]));
      return;
    }
    if (req.method === 'GET' && url === '/repos/acme/lib/issues/3/comments?per_page=100') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(comments.get(3) ?? []));
      return;
    }
    if (req.method === 'POST' && url === '/repos/acme/lib/issues/3/comments') {
      const parsed = JSON.parse(body) as { body: string };
      const id = nextCommentId++;
      const list = comments.get(3) ?? [];
      list.push({ id, body: parsed.body });
      comments.set(3, list);
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id, body: parsed.body }));
      return;
    }
    if (req.method === 'PATCH' && url.startsWith('/repos/acme/lib/issues/comments/')) {
      const id = Number(url.slice(url.lastIndexOf('/') + 1));
      const parsed = JSON.parse(body) as { body: string };
      const list = comments.get(3) ?? [];
      const existing = list.find((comment) => comment.id === id);
      if (existing !== undefined) existing.body = parsed.body;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id, body: parsed.body }));
      return;
    }
    if (url === '/repos/acme/missing/pulls/9') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Not Found' }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: 'unhandled' }));
  });
});

let baseUrl = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function notification(overrides: Partial<CrossRepoNotification> = {}): CrossRepoNotification {
  return {
    recipient: 'alice',
    recipientPr: { repo: 'acme/lib', number: 3, title: 'lib change', author: 'alice' },
    counterpart: { repo: 'acme/app', number: 7, title: 'app change', author: 'bob' },
    kind: 'contract_break_race',
    severity: 'high',
    message: '@alice: your PR acme/lib#3 conflicts with acme/app#7 by @bob (contract_break_race).',
    evidence: ['acme/lib#3 edits Response', 'acme/app#7 touches src/app.py'],
    suggestedAction: 'Coordinate the rollout.',
    ...overrides,
  };
}

describe('the GitHub coordination client reads pull requests and writes comments', () => {
  it('refuses an empty token and defaults to the public API when no base URL is given', () => {
    expect(() => new GitHubCoordinationClient({ token: '  ' })).toThrow(
      'GitHub token is required for cross-repository coordination',
    );
    expect(() => new GitHubCoordinationClient({ token: 't' })).not.toThrow();
  });

  it('reads a pull request, its files, its comments and creates and updates a comment over HTTP', async () => {
    const client = new GitHubCoordinationClient({ token: 'secret-token', baseUrl });
    const payload = await client.getPullRequest('acme/app', 7);
    expect(payload.title).toBe('add response helper');
    const files = await client.listPullRequestFiles('acme/app', 7);
    expect(files).toEqual([{ filename: 'src/app.py', patch: '+def helper():' }]);
    expect(await client.listIssueComments('acme/lib', 3)).toEqual([]);
    const created = await client.createIssueComment('acme/lib', 3, 'first body');
    expect(created.id).toBe(100);
    const patched = await client.updateIssueComment('acme/lib', created.id, 'second body');
    expect(patched.body).toBe('second body');
    expect(await client.listIssueComments('acme/lib', 3)).toEqual([
      { id: created.id, body: 'second body' },
    ]);
    expect(requests.every((req) => req.authorization === 'Bearer secret-token')).toBe(true);
    const post = requests.find((req) => req.method === 'POST');
    expect(post?.body).toBe(JSON.stringify({ body: 'first body' }));
    const patch = requests.find((req) => req.method === 'PATCH');
    expect(patch?.url).toBe('/repos/acme/lib/issues/comments/100');
    expect(patch?.body).toBe(JSON.stringify({ body: 'second body' }));
  });

  it('trims any number of trailing slashes from the base URL without a backtracking regex', async () => {
    const client = new GitHubCoordinationClient({ token: 't', baseUrl: `${baseUrl}///` });
    await client.getPullRequest('acme/app', 7);
    // The server saw one clean slash between the port and /repos, never a doubled one.
    expect(requests.at(-1)?.url).toBe('/repos/acme/app/pulls/7');
  });

  it('maps a non-2xx response to a GitHubCoordinationError with the status and detail', async () => {
    const client = new GitHubCoordinationClient({ token: 't', baseUrl });
    await expect(client.getPullRequest('acme/missing', 9)).rejects.toMatchObject({
      name: 'GitHubCoordinationError',
      status: 404,
    });
    const failure = await client.getPullRequest('acme/missing', 9).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GitHubCoordinationError);
    expect((failure as GitHubCoordinationError).message).toContain('Not Found');
  });
});

describe('pull request references and payloads become the engine change shape', () => {
  it('parses a valid reference and refuses malformed ones', () => {
    expect(parsePullRequestReference(' acme/app#12 ')).toEqual({ repo: 'acme/app', number: 12 });
    for (const bad of ['acme/app', 'acme/app#0', '#3', 'acme/app#x', 'acme#1', 'acme/app#01x']) {
      expect(() => parsePullRequestReference(bad)).toThrow('expected owner/name#number');
    }
  });

  it('converts a complete payload including a missing patch and rejects missing fields', () => {
    const payload: GitHubPullRequestPayload = {
      number: 7,
      title: 'add response helper',
      user: { login: 'alice' },
      base: { ref: 'main' },
      head: { ref: 'feature' },
    };
    const files: GitHubPullRequestFile[] = [
      { filename: 'src/app.py', patch: '+def helper():' },
      { filename: 'docs/notes.md' },
    ];
    expect(pullRequestChangeFromGitHub('acme/app', payload, files)).toEqual({
      repo: 'acme/app',
      number: 7,
      title: 'add response helper',
      author: 'alice',
      baseRef: 'main',
      headRef: 'feature',
      files: [
        { path: 'src/app.py', patch: '+def helper():' },
        { path: 'docs/notes.md', patch: '' },
      ],
    });
    expect(() => pullRequestChangeFromGitHub('acme/app', payload, [])).toThrow('no changed files');
    for (const badPayload of [
      { ...payload, user: undefined },
      { ...payload, user: { login: '  ' } },
      { ...payload, base: undefined },
      { ...payload, base: { ref: ' ' } },
      { ...payload, head: undefined },
      { ...payload, head: { ref: '' } },
    ]) {
      expect(() => pullRequestChangeFromGitHub('acme/app', badPayload, files)).toThrow();
    }
    expect(() =>
      pullRequestChangeFromGitHub('acme/app', payload, [{ filename: ' ', patch: 'x' }]),
    ).toThrow('changed file has no filename');
  });

  it('ingests referenced pull requests in order through the reader interface', async () => {
    const client = new GitHubCoordinationClient({ token: 't', baseUrl });
    const changes = await ingestCrossRepoPullRequests(client, [{ repo: 'acme/app', number: 7 }]);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.repo).toBe('acme/app');
    expect(changes[0]?.files).toEqual([{ path: 'src/app.py', patch: '+def helper():' }]);
  });
});

describe('notifications are rendered with a stable marker and published idempotently', () => {
  it('formats the marker and the evidence bullets', () => {
    const item = notification();
    expect(crossRepoNotificationMarker(item)).toBe(
      '<!-- code-analyzer:cross-repo-coordination:acme/lib#3:contract_break_race:acme/app#7 -->',
    );
    const body = formatCrossRepoNotification(item);
    expect(body).toContain(item.message);
    expect(body).toContain('- acme/lib#3 edits Response');
    expect(body).toContain(`Suggested action: ${item.suggestedAction}`);
  });

  it('creates, leaves unchanged, updates and reuses one conversation listing per PR', async () => {
    const client = new GitHubCoordinationClient({ token: 't', baseUrl });
    comments.set(3, [{ id: 54, body: 'unrelated comment' }]);
    const listingCount = (): number =>
      requests.filter((req) => req.method === 'GET' && req.url.includes('/issues/3/comments'))
        .length;
    const before = listingCount();
    const first = notification();
    // Two notifications on one PR share one comment listing and one create; the second sees the comment just posted.
    const outcome = await publishCrossRepoNotifications(client, [first, first]);
    expect(outcome).toEqual({ created: 1, updated: 0, unchanged: 1 });
    expect(listingCount()).toBe(before + 1);
    expect(comments.get(3)).toHaveLength(2);

    const repeat = await publishCrossRepoNotifications(client, [first]);
    expect(repeat).toEqual({ created: 0, updated: 0, unchanged: 1 });
    expect(listingCount()).toBe(before + 2);

    const changed = notification({ message: 'new wording for the same conflict' });
    const updated = await publishCrossRepoNotifications(client, [changed]);
    expect(updated).toEqual({ created: 0, updated: 1, unchanged: 0 });
    expect(comments.get(3)?.[1]?.body).toContain('new wording for the same conflict');

    // A comment with a null body does not carry the marker, so a fresh one is created.
    comments.set(3, [{ id: 55, body: null }]);
    const withoutBody = await publishCrossRepoNotifications(client, [
      notification({ message: 'fresh body after an unrelated comment' }),
    ]);
    expect(withoutBody).toEqual({ created: 1, updated: 0, unchanged: 0 });
  });

  it('returns zero counts when there is nothing to publish', async () => {
    const client = new GitHubCoordinationClient({ token: 't', baseUrl });
    expect(await publishCrossRepoNotifications(client, [])).toEqual({
      created: 0,
      updated: 0,
      unchanged: 0,
    });
  });
});
