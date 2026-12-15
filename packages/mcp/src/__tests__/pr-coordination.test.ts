// MCP surface for cross-PR coordination and review precedent reuse.
//
// Both tools are driven through their registered handlers and real SQLite, using the cal.com fixture (MIT) for the
// conflict pair and the review comments. The assertions cover the user-visible answers, validation refusals and
// persistence across two contexts that open the same database file.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { afterEach, describe, expect, it } from 'vitest';

import { createToolRegistry } from '../tools/index.js';
import {
  coordinatePrsHandler,
  coordinatePrsSchema,
  coordinatePrsTool,
  reviewPrecedentTool,
} from '../tools/pr-coordination.js';
import { ToolContextImpl } from '../tools/tool-context.js';

import type { PullRequestChange } from '@code-analyzer/shared';

interface Fixture {
  readonly pullRequests: readonly PullRequestChange[];
  readonly reviewComments: readonly {
    readonly id: string;
    readonly pr: number;
    readonly commenter: string;
    readonly path: string;
    readonly line: number;
    readonly body: string;
    readonly createdAt: string;
    readonly outcome: string;
  }[];
}

const fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'tests', 'fixtures', 'pr-coordination-real.json'), 'utf8'),
) as Fixture;

const dirs: string[] = [];
const contexts: ToolContextImpl[] = [];

afterEach(async () => {
  while (contexts.length > 0) await contexts.pop()!.closeSessionMemories();
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-precedent-'));
  dirs.push(dir);
  return dir;
}

function context(precedentPath: string): ToolContextImpl {
  const value = new ToolContextImpl(new InMemoryGraphStore(), { precedentPath });
  contexts.push(value);
  return value;
}

function bodyOf(result: Awaited<ReturnType<typeof coordinatePrsHandler>>): Record<string, unknown> {
  const text = result.content[0]?.text ?? '{}';
  return JSON.parse(text) as Record<string, unknown>;
}

function comments(): Record<string, unknown>[] {
  return fixture.reviewComments.map((entry) => ({
    id: entry.id,
    repo: 'calcom/cal.com',
    prNumber: entry.pr,
    sourceAuthor: 'emrysal',
    commenter: entry.commenter,
    path: entry.path,
    line: entry.line,
    body: entry.body,
    createdAt: entry.createdAt,
    outcome: entry.outcome,
  }));
}

const laterChange: PullRequestChange = {
  repo: 'calcom/cal.com',
  number: 9100,
  title: 'Async import follow-up',
  author: 'carol',
  baseRef: 'main',
  headRef: 'pr-9100',
  files: [
    {
      path: 'packages/features/bookings/lib/handleCancelBooking.ts',
      patch: [
        '@@ -450,3 +450,6 @@ export async function handleCancelBooking() {',
        ' const bookingRefsFiltered = await load();',
        '+  bookingRefsFiltered.forEach(async (booking) => {',
        '+    await getCalendar(booking);',
        '+  });',
      ].join('\n'),
    },
  ],
};

describe('coordinate_prs', () => {
  it('returns the conflict and both author notifications for the real pair', async () => {
    const result = await coordinatePrsHandler({ pullRequests: fixture.pullRequests });
    expect(result.isError).toBeUndefined();
    const body = bodyOf(result);
    expect(body['checkedPairs']).toBe(1);
    expect(body['notificationCount']).toBe(2);
    expect(body['conflicts']).toHaveLength(1);
    const notifications = body['notifications'] as { recipient: string; message: string }[];
    expect(notifications.map((entry) => entry.recipient).sort()).toEqual([
      'CarinaWolli',
      'emrysal',
    ]);
  });

  it('refuses malformed requests with the offending index', async () => {
    expect(bodyOf(await coordinatePrsHandler({}))).toEqual({
      error: 'pullRequests must be an array',
    });
    expect(bodyOf(await coordinatePrsHandler({ pullRequests: [1] }))).toEqual({
      error: 'pullRequests[0] must be an object',
    });
    const base = {
      repo: 'acme/x',
      number: 1,
      title: 't',
      author: 'a',
      baseRef: 'main',
      headRef: 'h',
      files: [],
    };
    expect(bodyOf(await coordinatePrsHandler({ pullRequests: [{ ...base, title: 3 }] }))).toEqual({
      error: 'pullRequests[0].title must be a string',
    });
    expect(
      bodyOf(await coordinatePrsHandler({ pullRequests: [{ ...base, number: 1.5 }] })),
    ).toEqual({
      error: 'pullRequests[0].number must be an integer',
    });
    expect(
      bodyOf(await coordinatePrsHandler({ pullRequests: [{ ...base, files: 'nope' }] })),
    ).toEqual({
      error: 'pullRequests[0].files must be an array',
    });
    expect(
      bodyOf(await coordinatePrsHandler({ pullRequests: [{ ...base, files: [{ path: 'a' }] }] })),
    ).toEqual({
      error: 'pullRequests[0].files[0] must have string path and patch',
    });
  });

  it('is registered as a read analysis tool', () => {
    const registry = createToolRegistry();
    expect(registry.get(coordinatePrsTool.name)).toMatchObject({
      profile: 'analysis',
      effect: 'read',
    });
    expect(coordinatePrsSchema.required).toEqual(['pullRequests']);
  });
});

describe('review_precedent', () => {
  const tool = reviewPrecedentTool;

  it('learns, lists, counts and applies the real precedents', async () => {
    const path = join(tempDir(), 'precedents.sqlite');
    const ctx = context(path);
    const learned = bodyOf(await tool.handler({ action: 'learn', comments: comments() }, ctx));
    expect(learned['learned']).toBe(4);
    expect(learned['precedents']).toHaveLength(4);

    const listed = bodyOf(await tool.handler({ action: 'list', repo: 'calcom/cal.com' }, ctx));
    expect(listed['count']).toBe(4);
    const filtered = bodyOf(await tool.handler({ action: 'list', outcome: 'rejected' }, ctx));
    expect(filtered['count']).toBe(0);
    const stats = bodyOf(await tool.handler({ action: 'stats' }, ctx));
    expect(stats['total']).toBe(4);
    expect(stats['byCategory']).toEqual({ 'async-fire-and-forget': 4 });

    const applied = bodyOf(
      await tool.handler(
        { action: 'apply', repo: 'calcom/cal.com', prNumber: 9100, change: laterChange },
        ctx,
      ),
    );
    const suggestions = applied['suggestions'] as {
      path: string;
      comment: string;
      standard: string;
    }[];
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions[0]!.path).toBe('packages/features/bookings/lib/handleCancelBooking.ts');
    expect(suggestions[0]!.comment).toContain('@ron-x5labs flagged this on PR #8087');
    expect(suggestions[0]!.standard).toContain('forEach(async');

    const reopened = context(path);
    const persisted = bodyOf(await tool.handler({ action: 'list' }, reopened));
    expect(persisted['count']).toBe(4);

    const minimal = bodyOf(
      await tool.handler(
        {
          action: 'learn',
          comments: [
            {
              repo: 'calcom/cal.com',
              prNumber: 8088,
              sourceAuthor: 'emrysal',
              commenter: 'ron-x5labs',
              path: 'packages/app-store/index.ts',
              line: null,
              body: '**[Blocking] `forEach(async)` is fire-and-forget.** Replace with `await Promise.all(...)`.',
              createdAt: '2026-08-22T00:00:00Z',
              outcome: 'accepted',
            },
          ],
          projectId: 'calcom',
        },
        ctx,
      ),
    );
    expect(minimal['learned']).toBe(1);
    expect((minimal['precedents'] as { id: string }[])[0]!.id).toBe(
      'calcom/cal.com#8088:packages/app-store/index.ts:0:ron-x5labs',
    );
    expect(bodyOf(await tool.handler({ action: 'list', projectId: 'calcom' }, ctx))['count']).toBe(
      5,
    );
  });

  it('validates every field on learn and refuses malformed comments', async () => {
    const ctx = context(':memory:');
    const one = comments()[0]!;
    const cases: Record<string, unknown>[] = [
      { ...one, repo: 1 },
      { ...one, prNumber: 'x' },
      { ...one, outcome: 'maybe' },
      { ...one, line: 'x' },
      { ...one, id: {} },
    ];
    for (const broken of cases) {
      const result = await tool.handler({ action: 'learn', comments: [broken] }, ctx);
      expect(result.isError).toBe(true);
    }
    expect(bodyOf(await tool.handler({ action: 'learn' }, ctx))).toEqual({
      error: 'comments must be an array',
    });
    expect(bodyOf(await tool.handler({ action: 'learn', comments: [null] }, ctx))).toEqual({
      error: 'comments[0] must be an object',
    });
  });

  it('validates apply and list parameters', async () => {
    const ctx = context(':memory:');
    expect(bodyOf(await tool.handler({}, ctx))).toEqual({ error: 'action is required' });
    expect(bodyOf(await tool.handler({ action: 'apply' }, ctx))).toEqual({
      error: 'repo is required to apply precedents',
    });
    expect(bodyOf(await tool.handler({ action: 'apply', repo: 'a/b' }, ctx))).toEqual({
      error: 'prNumber must be an integer',
    });
    expect(
      bodyOf(await tool.handler({ action: 'apply', repo: 'a/b', prNumber: 1, change: null }, ctx)),
    ).toEqual({ error: 'change must be an object' });
    expect(bodyOf(await tool.handler({ action: 'list', repo: 1 }, ctx))).toEqual({
      error: 'repo must be a string',
    });
    expect(bodyOf(await tool.handler({ action: 'list', outcome: 'nope' }, ctx))).toEqual({
      error: 'outcome must be one of accepted, resolved, closed, rejected, open',
    });
  });

  it('requires a context that can open a precedent store', async () => {
    expect(bodyOf(await tool.handler({ action: 'stats' }))).toEqual({
      error: 'review_precedent needs a tool context with a precedent store',
    });
    const bare = {
      store: new InMemoryGraphStore(),
      getSearchEngine: () => null,
    };
    expect(bodyOf(await tool.handler({ action: 'stats' }, bare))).toEqual({
      error: 'review_precedent is not available in this tool context',
    });
    const broken = context(tempDir());
    const result = await tool.handler({ action: 'stats' }, broken);
    expect(result.isError).toBe(true);
    expect(String(bodyOf(result)['error'])).toContain('precedent store could not be opened');

    const throwing = {
      store: new InMemoryGraphStore(),
      getSearchEngine: () => null,
      getPrecedentStore: () => {
        throw new TypeError('context store failed');
      },
    };
    expect(bodyOf(await tool.handler({ action: 'stats' }, throwing))['error']).toContain(
      'context store failed',
    );
  });

  it('rejects an unknown action and caches one store per path', async () => {
    const ctx = context(':memory:');
    expect(bodyOf(await tool.handler({ action: 'destroy' }, ctx))).toEqual({
      error: 'unknown action "destroy"',
    });
    expect(ctx.getPrecedentStore('anything')).toBe(ctx.getPrecedentStore('anything'));
  });

  it('defaults to the project root database and is registered as a write analysis tool', async () => {
    const dir = tempDir();
    const ctx = new ToolContextImpl(new InMemoryGraphStore());
    contexts.push(ctx);
    ctx.setProjectRoot('proj', dir);
    const first = ctx.getPrecedentStore('proj');
    expect(ctx.getPrecedentStore('proj')).toBe(first);
    const registry = createToolRegistry();
    expect(registry.get(tool.name)).toMatchObject({ profile: 'analysis', effect: 'write' });
    expect(registry.size).toBe(55);
  });
});
