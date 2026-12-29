// @code-analyzer/web — cross-repo API wrapper tests
// Story: the wrappers behind the Cross-Repo and Repo Groups tabs unwrap the server's tool reply, keep the fields the
// tools promise, and read a missing or malformed field as its empty value rather than as a crash.
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  addRepoToGroup,
  createRepoGroup,
  describeError,
  deleteRepoGroup,
  discoverRelatedRepos,
  listProjectStandards,
  listRepoGroups,
  removeRepoFromGroup,
  searchAcrossRepos,
  syncGroupContracts,
} from '../api/cross-repo';
import { parseToolReply } from '../api/tool-reply';

import type { ToolCallResponse } from '../api/client';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? 'OK' : 'Error',
    json: async () => body,
  } as Response;
}

function textReply(payload: unknown): Response {
  return jsonResponse({
    tool: 'x',
    success: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  });
}

interface Seen {
  tool: string;
  args: Record<string, unknown>;
}

function stub(handler: (args: Record<string, unknown>) => Response): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        tool?: string;
        args?: Record<string, unknown>;
      };
      const args = body.args ?? {};
      seen.push({ tool: body.tool ?? '', args });
      return handler(args);
    }),
  );
  return seen;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('listRepoGroups', () => {
  it("normalises the tool's rows and skips malformed ones", async () => {
    const seen = stub(() =>
      textReply({
        groups: [
          { groupId: 'g1', name: 'core', description: 'd', repos: ['a', 'b'], repoCount: 2 },
          null,
          { groupId: '', name: 'x' },
          { groupId: 'g2', repos: ['a', 5, 'b'] },
          'nope',
        ],
      }),
    );
    const groups = await listRepoGroups();
    expect(groups).toEqual([
      { groupId: 'g1', name: 'core', description: 'd', repos: ['a', 'b'], repoCount: 2 },
      { groupId: 'g2', name: 'g2', description: '', repos: ['a', 'b'], repoCount: 2 },
    ]);
    expect(seen).toEqual([{ tool: 'manage_repo_group', args: { action: 'list' } }]);
  });

  it('lets a refused call throw so a panel can tell refusal from an empty list', async () => {
    stub(() => jsonResponse({ message: 'groups down' }, false, 500));
    await expect(listRepoGroups()).rejects.toThrow('groups down');
  });

  it('returns an empty list for a non-JSON or malformed reply', async () => {
    stub(() => jsonResponse({ content: [{ type: 'text', text: 'not-json' }] }));
    expect(await listRepoGroups()).toEqual([]);
    vi.unstubAllGlobals();
    stub(() => textReply({ groups: 'not-an-array' }));
    expect(await listRepoGroups()).toEqual([]);
    vi.unstubAllGlobals();
    stub(() => textReply({}));
    expect(await listRepoGroups()).toEqual([]);
  });
});

describe('repo group actions', () => {
  it('report the created group id, a bare success and the tool refusal', async () => {
    stub((args) => textReply({ action: args['action'], groupId: 'g9', created: true }));
    expect(await createRepoGroup('core', 'desc')).toEqual({ ok: true, groupId: 'g9' });

    vi.unstubAllGlobals();
    stub(() => textReply({ created: true }));
    expect(await addRepoToGroup('g1', 'org/api')).toEqual({ ok: true });

    vi.unstubAllGlobals();
    stub(() => textReply({ error: 'name is taken' }));
    expect(await createRepoGroup('core', 'desc')).toEqual({ ok: false, error: 'name is taken' });

    vi.unstubAllGlobals();
    stub(() => textReply({ deleted: true }));
    expect(await removeRepoFromGroup('g1', 'org/api')).toEqual({ ok: true });
  });

  it('report an unreachable server as a refusal with a readable sentence', async () => {
    stub(() => jsonResponse({ message: 'down' }, false, 500));
    expect(await deleteRepoGroup('g1')).toEqual({
      ok: false,
      error: 'The server did not answer the repo group call.',
    });
  });
});

describe('syncGroupContracts', () => {
  it('normalises contract details and fills absent fields', async () => {
    stub(() =>
      textReply({
        syncDetails: [
          { contract: 'GET:/items', status: 'synced' },
          null,
          { contract: '' },
          { contract: 'POST:/orders' },
        ],
      }),
    );
    expect(await syncGroupContracts('g1')).toEqual({
      groupId: 'g1',
      direction: 'bidirectional',
      synced: 2,
      conflicts: 0,
      syncDetails: [
        { contract: 'GET:/items', status: 'synced' },
        { contract: 'POST:/orders', status: 'synced' },
      ],
      status: 'no-changes',
    });
  });

  it('keeps the tool counts when there are no details and returns null on no reply', async () => {
    const seen = stub(() =>
      textReply({
        groupId: 'g2',
        direction: 'upstream',
        synced: 3,
        conflicts: 1,
        status: 'success',
      }),
    );
    expect(await syncGroupContracts('g2')).toEqual({
      groupId: 'g2',
      direction: 'upstream',
      synced: 3,
      conflicts: 1,
      syncDetails: [],
      status: 'success',
    });
    expect(seen[0]).toEqual({ tool: 'sync_contracts', args: { groupId: 'g2' } });

    vi.unstubAllGlobals();
    stub(() => jsonResponse({ content: [{ type: 'text', text: 'not-json' }] }));
    expect(await syncGroupContracts('g2')).toBeNull();
  });
});

describe('discoverRelatedRepos', () => {
  it('normalises related-repository rows and skips malformed ones', async () => {
    const seen = stub(() =>
      textReply({
        relatedRepos: [
          { repo: 'lib', relationType: 'strong', sharedSymbols: ['a'], relevance: 0.5 },
          null,
          { repo: '' },
          { repo: 'r2' },
        ],
      }),
    );
    expect(await discoverRelatedRepos('p1')).toEqual([
      { repo: 'lib', relationType: 'strong', sharedSymbols: ['a'], relevance: 0.5 },
      { repo: 'r2', relationType: 'related', sharedSymbols: [], relevance: 0 },
    ]);
    expect(seen[0]).toEqual({ tool: 'discover_related_repos', args: { projectId: 'p1' } });
  });

  it('returns an empty list for an absent list or a non-JSON reply', async () => {
    stub(() => textReply({}));
    expect(await discoverRelatedRepos('p1')).toEqual([]);
    vi.unstubAllGlobals();
    stub(() => textReply({ relatedRepos: 'x' }));
    expect(await discoverRelatedRepos('p1')).toEqual([]);
    vi.unstubAllGlobals();
    stub(() => jsonResponse({ content: [{ type: 'text', text: 'not-json' }] }));
    expect(await discoverRelatedRepos('p1')).toEqual([]);
  });
});

describe('searchAcrossRepos', () => {
  it('normalises hits with their file, line and optional snippet', async () => {
    const seen = stub(() =>
      textReply({
        items: [
          {
            repo: 'r',
            symbol: 's',
            qualifiedName: 'q',
            filePath: 'f.ts',
            startLine: 2,
            relevance: 0.5,
            snippet: 'const s = 1;',
          },
          { repo: 'r2', symbol: 's2' },
          { repo: 'r3' },
          null,
        ],
        reposSearched: ['a', 1],
      }),
    );
    expect(await searchAcrossRepos('s')).toEqual({
      query: 's',
      totalResults: 2,
      items: [
        {
          repo: 'r',
          symbol: 's',
          qualifiedName: 'q',
          filePath: 'f.ts',
          startLine: 2,
          relevance: 0.5,
          snippet: 'const s = 1;',
        },
        {
          repo: 'r2',
          symbol: 's2',
          qualifiedName: 's2',
          filePath: '',
          startLine: 0,
          relevance: 0,
        },
      ],
      reposSearched: ['a'],
    });
    expect(seen[0]).toEqual({ tool: 'cross_repo_search', args: { query: 's' } });
  });

  it('returns empty items for a malformed list and null on no reply', async () => {
    stub(() => textReply({ query: 'q', totalResults: 0, items: 'nope' }));
    expect(await searchAcrossRepos('q')).toEqual({
      query: 'q',
      totalResults: 0,
      items: [],
      reposSearched: [],
    });
    vi.unstubAllGlobals();
    stub(() => jsonResponse({ content: [{ type: 'text', text: 'not-json' }] }));
    expect(await searchAcrossRepos('q')).toBeNull();
  });
});

describe('listProjectStandards', () => {
  it('normalises standards and totals', async () => {
    const seen = stub(() =>
      textReply({
        standards: [
          {
            standardId: 's1',
            name: 'A',
            category: 'custom',
            description: 'd',
            rules: [{}, {}],
          },
          { name: 'B' },
          null,
          { name: '' },
        ],
      }),
    );
    expect(await listProjectStandards('p1')).toEqual({
      projectId: 'p1',
      standards: [
        {
          standardId: 's1',
          name: 'A',
          category: 'custom',
          description: 'd',
          rules: [{}, {}],
        },
        { name: 'B', category: 'custom' },
      ],
      total: 2,
      builtInCount: 0,
      customCount: 0,
    });
    expect(seen[0]).toEqual({ tool: 'list_standards', args: { projectId: 'p1' } });
  });

  it('returns a null for a non-JSON reply and an empty list for a malformed one', async () => {
    stub(() => jsonResponse({ content: [{ type: 'text', text: 'not-json' }] }));
    expect(await listProjectStandards('p1')).toBeNull();
    vi.unstubAllGlobals();
    stub(() => textReply({ standards: 'nope' }));
    expect(await listProjectStandards('p1')).toEqual({
      projectId: 'p1',
      standards: [],
      total: 0,
      builtInCount: 0,
      customCount: 0,
    });
  });
});

describe('describeError', () => {
  it('reads the message of an Error and the text of anything else', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
    expect(describeError('plain refusal')).toBe('plain refusal');
  });
});

describe('parseToolReply', () => {
  it('returns the first text payload that parses as JSON', () => {
    expect(
      parseToolReply<{ a: number }>({
        content: [
          { type: 'text' },
          { type: 'text', text: 'not json' },
          { type: 'text', text: '{"a":1}' },
        ],
      } as ToolCallResponse),
    ).toEqual({ a: 1 });
  });

  it('returns null when a reply carries no content or no JSON text', () => {
    expect(parseToolReply({} as ToolCallResponse)).toBeNull();
    expect(
      parseToolReply({ content: [{ type: 'text', text: 'still not json' }] } as ToolCallResponse),
    ).toBeNull();
  });
});
