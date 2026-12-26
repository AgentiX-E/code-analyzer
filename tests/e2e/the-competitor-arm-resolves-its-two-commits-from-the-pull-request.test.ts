/**
 * **As the competitor arm, a pull request with no commits named in the corpus is resolved from the pull request's own
 * JSON — the base commit it is read from and the head commit it is read to.** (R-348, §151.2 — registered as #42)
 *
 * The Martian corpus names no commits, which is why that board never had a competitor row until `pullCommits` asked
 * GitHub for `base.sha` and `head.sha`. This case runs that exported function in a real Node process against a fetch
 * shim standing in for the GitHub API: it checks the URL it asks, the media type and token it sends, the two commits
 * it returns for a pull request, the `null` it returns for a URL that is not one and for an answer that lacks a
 * commit, and the retry an intermittent 5xx gets before the fourth attempt is reported.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..', '..');
const HARNESS = pathToFileURL(join(ROOT, 'scripts', 'lib', 'martian-harness.mjs')).href;

const API = 'https://api.github.com/repos/acme/widget/pulls/';

interface Answer {
  status: number;
  body?: unknown;
}

/** Run `pullCommits` for each case in a child process whose `fetch` is the shim written beside it. */
function runCases(
  cases: Array<{ url: string; token?: string }>,
  responses: Record<string, Answer[]>,
) {
  const dir = mkdtempSync(join(tmpdir(), 'martian-commits-e2e-'));
  const log = join(dir, 'requests.jsonl');
  const config = join(dir, 'config.json');
  writeFileSync(config, JSON.stringify({ log, responses }));
  const shim = join(dir, 'shim.mjs');
  writeFileSync(
    shim,
    [
      "import { appendFileSync, readFileSync } from 'node:fs';",
      'const config = JSON.parse(readFileSync(process.env.SHIM_CONFIG, "utf8"));',
      'const seen = new Map();',
      'globalThis.fetch = async (input, init = {}) => {',
      '  const url = String(input);',
      '  appendFileSync(config.log, JSON.stringify({ url, headers: init.headers ?? {} }) + "\\n");',
      '  const queue = config.responses[url] ?? [];',
      '  const at = seen.get(url) ?? 0;',
      '  seen.set(url, at + 1);',
      '  const answer = queue[Math.min(at, queue.length - 1)];',
      '  if (answer === undefined) return new Response("not found", { status: 404 });',
      '  return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {',
      '    status: answer.status,',
      '    headers: { "content-type": "application/json" },',
      '  });',
      '};',
    ].join('\n'),
  );
  const runner = join(dir, 'runner.mjs');
  writeFileSync(
    runner,
    [
      `import { pullCommits } from ${JSON.stringify(HARNESS)};`,
      'const cases = JSON.parse(process.env.CASES);',
      'const results = [];',
      'for (const one of cases) {',
      '  try {',
      '    results.push({ ok: true, value: await pullCommits(one.url, one.token ?? "") });',
      '  } catch (error) {',
      '    results.push({ ok: false, error: String(error?.message ?? error) });',
      '  }',
      '}',
      'process.stdout.write(JSON.stringify(results));',
    ].join('\n'),
  );
  const stdout = execFileSync(process.execPath, ['--import', pathToFileURL(shim).href, runner], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, SHIM_CONFIG: config, CASES: JSON.stringify(cases) },
  });
  const requests = readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as { url: string; headers: Record<string, string> });
  return {
    results: JSON.parse(stdout) as Array<{ ok: boolean; value?: unknown; error?: string }>,
    requests,
  };
}

describe('the competitor arm resolves its two commits from the pull request', () => {
  it('reads base.sha and head.sha from the pull request, with the GitHub media type and the token when one is given', () => {
    const { results, requests } = runCases(
      [
        { url: 'https://github.com/acme/widget/pull/42', token: 'tok-123' },
        { url: 'https://github.com/acme/widget/issues/42' },
        { url: 'https://github.com/acme/widget/pull/7' },
      ],
      {
        [`${API}42`]: [
          { status: 200, body: { base: { sha: 'base-sha-1' }, head: { sha: 'head-sha-1' } } },
        ],
        [`${API}7`]: [
          { status: 200, body: { base: { sha: 'base-sha-2' }, head: { sha: 'head-sha-2' } } },
        ],
      },
    );
    expect(results[0]).toEqual({ ok: true, value: { source: 'base-sha-1', target: 'head-sha-1' } });
    // **A URL that is not a pull request is not a request at all**, so it cannot spend a rate limit or invent commits.
    expect(results[1]).toEqual({ ok: true, value: null });
    expect(results[2]).toEqual({ ok: true, value: { source: 'base-sha-2', target: 'head-sha-2' } });
    expect(requests.map((request) => request.url)).toEqual([`${API}42`, `${API}7`]);
    expect(requests[0]?.headers['accept']).toBe('application/vnd.github+json');
    expect(requests[0]?.headers['authorization']).toBe('token tok-123');
    expect(requests[0]?.headers['user-agent']).toBe('agentix-e-martian-harness');
    expect(requests[1]?.headers['authorization']).toBeUndefined();
  });

  it('answers null for a pull request the API cannot describe or one whose answer names no head commit', () => {
    const { results } = runCases(
      [
        { url: 'https://github.com/acme/widget/pull/404' },
        { url: 'https://github.com/acme/widget/pull/8' },
      ],
      {
        [`${API}404`]: [{ status: 404, body: { message: 'Not Found' } }],
        [`${API}8`]: [{ status: 200, body: { base: { sha: 'only-base' } } }],
      },
    );
    expect(results).toEqual([
      { ok: true, value: null },
      { ok: true, value: null },
    ]);
  });

  it('retries an intermittent server error and reports the URL when four attempts all fail', () => {
    const { results, requests } = runCases(
      [
        { url: 'https://github.com/acme/widget/pull/500' },
        { url: 'https://github.com/acme/widget/pull/999' },
      ],
      {
        [`${API}500`]: [
          { status: 503, body: { message: 'busy' } },
          { status: 200, body: { base: { sha: 'b2' }, head: { sha: 'h2' } } },
        ],
        [`${API}999`]: [{ status: 502, body: { message: 'bad gateway' } }],
      },
    );
    expect(results[0]).toEqual({ ok: true, value: { source: 'b2', target: 'h2' } });
    expect(results[1]?.ok).toBe(false);
    expect(String(results[1]?.error)).toContain(
      `the GitHub API did not answer ${API}999 in 4 attempts`,
    );
    expect(requests.filter((request) => request.url === `${API}500`)).toHaveLength(2);
    expect(requests.filter((request) => request.url === `${API}999`)).toHaveLength(4);
  });
});
