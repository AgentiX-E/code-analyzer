// @code-analyzer/mcp — HITL bridge and review_task_* tool tests
//
// A real HTTP fixture listens on TCP for every case: the bridge sends real requests, parses real
// responses and reports real protocol failures. No fetch is replaced and no handler is mocked.

import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { afterEach, describe, expect, it } from 'vitest';

import { HitlBridge, HitlBridgeError, resolveHitlBridgeFromEnv } from '../tools/hitl-bridge.js';
import { reviewTaskAnnotate, reviewTaskFeedback, reviewTaskOpen } from '../tools/hitl-review.js';
import { ToolContextImpl } from '../tools/tool-context.js';

interface Captured {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

interface Reply {
  status: number;
  text: string;
  contentType?: string;
}

type Handler = (request: Captured) => Reply;

interface Fixture {
  url: string;
  requests: Captured[];
  close(): Promise<void>;
}

const servers: Server[] = [];

function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise<void>((resolve) => server.close(() => resolve()));
}

afterEach(async () => {
  while (servers.length > 0) {
    await closeServer(servers.pop()!);
  }
});

async function fixture(handler: Handler): Promise<Fixture> {
  const requests: Captured[] = [];
  const server = createHttpServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const captured: Captured = {
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(captured);
      const reply = handler(captured);
      response.writeHead(reply.status, {
        'content-type': reply.contentType ?? 'application/json',
      });
      response.end(reply.text);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  servers.push(server);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => closeServer(server),
  };
}

function jsonReply(status: number, payload: unknown): Reply {
  return { status, text: JSON.stringify(payload) };
}

describe('HitlBridge', () => {
  it('normalizes the origin and prefix and rejects an empty base URL', () => {
    const bridge = new HitlBridge({
      baseUrl: ' http://127.0.0.1:9/ ',
      apiPrefix: '/custom/',
      apiKey: 'k',
    });
    expect(bridge.baseUrl).toBe('http://127.0.0.1:9');
    expect(bridge.apiPrefix).toBe('/custom');
    expect(bridge.endpointBase).toBe('http://127.0.0.1:9/custom');
    expect(new HitlBridge({ baseUrl: 'http://127.0.0.1:9' }).apiPrefix).toBe('/api/v1');
    const longSlashes = '/'.repeat(50_000);
    const longBridge = new HitlBridge({
      baseUrl: `http://127.0.0.1:9${longSlashes}`,
      apiPrefix: `/custom${longSlashes}`,
    });
    expect(longBridge.baseUrl).toBe('http://127.0.0.1:9');
    expect(longBridge.apiPrefix).toBe('/custom');
    expect(
      new HitlBridge({ baseUrl: 'http://127.0.0.1:9', apiPrefix: longSlashes }).apiPrefix,
    ).toBe('');
    expect(() => new HitlBridge({ baseUrl: '   ' })).toThrow(
      'HITL baseUrl must be a non-empty string',
    );
  });

  it('opens a task, annotates it and reads feedback over real HTTP with the API key', async () => {
    const fixtureServer = await fixture((request) => {
      if (request.method === 'POST' && request.url === '/api/v1/hitl/tasks') {
        return jsonReply(201, { task: { id: 'hitl_0001' }, review: { reviewId: 'hitl_0001' } });
      }
      if (request.method === 'POST' && request.url === '/api/v1/hitl/tasks/t%2F1/annotations') {
        return jsonReply(201, { annotation: { id: 'ann_1' } });
      }
      if (request.method === 'GET' && request.url === '/api/v1/hitl/tasks/t1') {
        return jsonReply(200, { task: { id: 't1', status: 'open' } });
      }
      if (request.method === 'GET' && request.url === '/api/v1/hitl/tasks/t1/review') {
        return jsonReply(200, { review: { reviewId: 't1', annotations: [] } });
      }
      if (request.method === 'GET' && request.url === '/api/v1/hitl/tasks/t1/regeneration') {
        return jsonReply(200, { request: { reviewId: 't1', text: 'Revise revision 1.' } });
      }
      return jsonReply(404, { code: 'E_HITL_TASK_UNKNOWN', message: 'no task' });
    });
    const bridge = new HitlBridge({ baseUrl: fixtureServer.url, apiKey: 'secret-key' });

    const created = await bridge.openTask({ title: 'Review', files: [{ path: 'a.ts' }] });
    expect(created).toEqual({ task: { id: 'hitl_0001' }, review: { reviewId: 'hitl_0001' } });
    const openRequest = fixtureServer.requests[0]!;
    expect(openRequest.method).toBe('POST');
    expect(openRequest.headers['x-api-key']).toBe('secret-key');
    expect(openRequest.headers['content-type']).toBe('application/json');
    expect(openRequest.headers['accept']).toBe('application/json');
    expect(JSON.parse(openRequest.body)).toEqual({ title: 'Review', files: [{ path: 'a.ts' }] });

    const annotated = await bridge.annotate('t/1', { body: 'Fix this' });
    expect(annotated).toEqual({ annotation: { id: 'ann_1' } });
    expect(fixtureServer.requests[1]!.url).toBe('/api/v1/hitl/tasks/t%2F1/annotations');

    const feedback = await bridge.feedback('t1');
    expect(feedback).toEqual({
      task: { id: 't1', status: 'open' },
      review: { reviewId: 't1', annotations: [] },
      regeneration: { reviewId: 't1', text: 'Revise revision 1.' },
    });
    const getRequest = fixtureServer.requests[2]!;
    expect(getRequest.body).toBe('');
    expect(getRequest.headers['content-type']).toBeUndefined();
  });

  it('honours a custom API prefix and omits the key header when no key is configured', async () => {
    const fixtureServer = await fixture(() => jsonReply(201, { task: { id: 't' } }));
    const bridge = new HitlBridge({
      baseUrl: fixtureServer.url,
      apiPrefix: '/custom',
      apiKey: '',
    });
    await bridge.openTask({ title: 'no key' });
    const request = fixtureServer.requests[0]!;
    expect(request.url).toBe('/custom/hitl/tasks');
    expect(request.headers['x-api-key']).toBeUndefined();
  });

  it('reports protocol errors with status, code, message and details', async () => {
    const fixtureServer = await fixture((request) => {
      const marker = (JSON.parse(request.body) as { path?: string }).path;
      if (marker === 'forbidden') {
        return jsonReply(403, {
          code: 'E_HITL_FORBIDDEN',
          message: 'denied',
          details: { permission: 'hitl:create' },
        });
      }
      if (marker === 'plain') return jsonReply(400, { message: 'no code' });
      if (marker === 'empty') return { status: 500, text: 'not json' };
      if (marker === 'array-error') return { status: 400, text: '[]' };
      return jsonReply(400, {});
    });
    const bridge = new HitlBridge({ baseUrl: fixtureServer.url });

    await expect(bridge.openTask({ path: 'forbidden' })).rejects.toMatchObject({
      name: 'HitlBridgeError',
      status: 403,
      code: 'E_HITL_FORBIDDEN',
      message: 'denied',
      details: { permission: 'hitl:create' },
    });
    await expect(bridge.openTask({ path: 'plain' })).rejects.toMatchObject({
      status: 400,
      code: null,
      message: 'no code',
      details: null,
    });
    await expect(bridge.openTask({ path: 'empty' })).rejects.toMatchObject({
      status: 500,
      code: null,
      message: 'HITL request failed with HTTP 500',
      details: null,
    });
    await expect(bridge.openTask({ path: 'other' })).rejects.toMatchObject({
      message: 'HITL request failed with HTTP 400',
    });
    await expect(bridge.openTask({ path: 'array-error' })).rejects.toMatchObject({
      status: 400,
      code: null,
      message: 'HITL request failed with HTTP 400',
    });
    const error = await bridge.openTask({ path: 'forbidden' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HitlBridgeError);
  });

  it('refuses an empty, malformed or non-object success response', async () => {
    const fixtureServer = await fixture((request) => {
      const marker = (JSON.parse(request.body) as { marker?: string }).marker;
      if (marker === 'array') return { status: 200, text: '[]' };
      if (marker === 'empty') return { status: 200, text: '' };
      if (marker === 'garbage') return { status: 200, text: '{oops' };
      return jsonReply(200, { ok: true });
    });
    const bridge = new HitlBridge({ baseUrl: fixtureServer.url });
    for (const marker of ['array', 'empty', 'garbage']) {
      await expect(bridge.openTask({ marker })).rejects.toMatchObject({
        name: 'HitlBridgeError',
        status: 200,
        code: null,
        message: 'HITL server returned a non-object response',
      });
    }
  });
});

describe('resolveHitlBridgeFromEnv', () => {
  it('returns null without a server URL and builds a bridge with optional settings', () => {
    expect(resolveHitlBridgeFromEnv({})).toBeNull();
    expect(resolveHitlBridgeFromEnv({ CODE_ANALYZER_SERVER_URL: '   ' })).toBeNull();

    const full = resolveHitlBridgeFromEnv({
      CODE_ANALYZER_SERVER_URL: 'http://127.0.0.1:3000/',
      CODE_ANALYZER_API_KEY: 'key',
      CODE_ANALYZER_API_PREFIX: '/v2',
    });
    expect(full?.endpointBase).toBe('http://127.0.0.1:3000/v2');

    const minimal = resolveHitlBridgeFromEnv({
      CODE_ANALYZER_SERVER_URL: 'http://127.0.0.1:3000',
      CODE_ANALYZER_API_KEY: '',
      CODE_ANALYZER_API_PREFIX: '',
    });
    expect(minimal?.endpointBase).toBe('http://127.0.0.1:3000/api/v1');

    const bare = resolveHitlBridgeFromEnv({ CODE_ANALYZER_SERVER_URL: 'http://127.0.0.1:3000' });
    expect(bare?.endpointBase).toBe('http://127.0.0.1:3000/api/v1');
  });
});

describe('ToolContext HITL wiring', () => {
  it('prefers an explicit bridge, honours null and falls back to the environment', () => {
    const store = new InMemoryGraphStore();
    const explicit = new HitlBridge({ baseUrl: 'http://127.0.0.1:1' });
    const withExplicit = new ToolContextImpl(store, { hitl: explicit });
    expect(withExplicit.getHitlBridge()).toBe(explicit);

    const disabled = new ToolContextImpl(store, { hitl: null });
    expect(disabled.getHitlBridge()).toBeNull();

    const previous = process.env['CODE_ANALYZER_SERVER_URL'];
    process.env['CODE_ANALYZER_SERVER_URL'] = 'http://127.0.0.1:2';
    try {
      const fromEnv = new ToolContextImpl(store);
      const first = fromEnv.getHitlBridge();
      expect(first?.baseUrl).toBe('http://127.0.0.1:2');
      expect(fromEnv.getHitlBridge()).toBe(first);
    } finally {
      if (previous === undefined) delete process.env['CODE_ANALYZER_SERVER_URL'];
      else process.env['CODE_ANALYZER_SERVER_URL'] = previous;
    }
  });
});

describe('review_task_* tools', () => {
  it('reports an unconfigured bridge without making a request', async () => {
    const store = new InMemoryGraphStore();
    for (const context of [
      undefined,
      store,
      new ToolContextImpl(store, { hitl: null }),
      { store, getSearchEngine: () => null },
    ]) {
      const opened = await reviewTaskOpen({ title: 'x', files: [] }, context);
      expect(opened.isError).toBe(true);
      expect(opened.content[0]?.text).toContain('CODE_ANALYZER_SERVER_URL');
      const annotated = await reviewTaskAnnotate(
        { taskId: 't', path: 'a.ts', startLine: 1, endLine: 1, quote: 'x', body: 'y' },
        context,
      );
      expect(annotated.isError).toBe(true);
      expect(annotated.content[0]?.text).toContain('CODE_ANALYZER_SERVER_URL');
      const feedback = await reviewTaskFeedback({ taskId: 't' }, context);
      expect(feedback.isError).toBe(true);
      expect(feedback.content[0]?.text).toContain('CODE_ANALYZER_SERVER_URL');
    }
  });

  it('opens a task, forwards optional fields and returns the task metadata', async () => {
    const fixtureServer = await fixture(() =>
      jsonReply(201, { task: { id: 'task-9', status: 'open' }, review: { reviewId: 'task-9' } }),
    );
    const context = new ToolContextImpl(new InMemoryGraphStore(), {
      hitl: new HitlBridge({ baseUrl: fixtureServer.url }),
    });
    const result = await reviewTaskOpen(
      {
        title: 'Review generated skill',
        files: [{ path: 'SKILL.md', before: 'a', after: 'b' }],
        id: 'task-9',
        kind: 'artifact-review',
        revision: 2,
        changeSetId: 'cs-1',
        previousRevision: 1,
        subjectDigest: 'sha256:x',
        binding: { repo: 'acme/app' },
        prompt: { summary: 'check' },
        assignment: { approvers: ['human:reviewer'] },
        decisionSchema: { allowed: ['approve'] },
      },
      context,
    );
    expect(result.isError).toBeUndefined();
    expect(result.metadata).toEqual({
      taskId: 'task-9',
      endpoint: `${fixtureServer.url}/api/v1/hitl/tasks`,
    });
    expect(JSON.parse(result.content[0]?.text ?? '{}')).toMatchObject({
      task: { id: 'task-9' },
    });
    const sent = JSON.parse(fixtureServer.requests[0]!.body) as Record<string, unknown>;
    expect(sent).toMatchObject({
      title: 'Review generated skill',
      files: [{ path: 'SKILL.md', before: 'a', after: 'b' }],
      id: 'task-9',
      kind: 'artifact-review',
      revision: 2,
      changeSetId: 'cs-1',
      previousRevision: 1,
      subjectDigest: 'sha256:x',
      binding: { repo: 'acme/app' },
      prompt: { summary: 'check' },
      assignment: { approvers: ['human:reviewer'] },
      decisionSchema: { allowed: ['approve'] },
    });
  });

  it('returns a created task without an id when the response omits one', async () => {
    const fixtureServer = await fixture(() => jsonReply(201, { review: {} }));
    const context = new ToolContextImpl(new InMemoryGraphStore(), {
      hitl: new HitlBridge({ baseUrl: fixtureServer.url }),
    });
    const result = await reviewTaskOpen({ title: 'No id', files: [] }, context);
    expect(result.isError).toBeUndefined();
    expect(result.metadata).toEqual({ endpoint: `${fixtureServer.url}/api/v1/hitl/tasks` });
    const sent = JSON.parse(fixtureServer.requests[0]!.body) as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['files', 'title']);
  });

  it('surfaces a protocol failure from review_task_open', async () => {
    const fixtureServer = await fixture(() =>
      jsonReply(403, {
        code: 'E_HITL_FORBIDDEN',
        message: 'denied',
        details: { action: 'create' },
      }),
    );
    const context = new ToolContextImpl(new InMemoryGraphStore(), {
      hitl: new HitlBridge({ baseUrl: fixtureServer.url }),
    });
    const result = await reviewTaskOpen({ title: 'x', files: [] }, context);
    expect(result.isError).toBe(true);
    expect(result.metadata).toEqual({ status: 403, code: 'E_HITL_FORBIDDEN' });
    expect(JSON.parse(result.content[0]?.text ?? '{}')).toEqual({
      error: 'denied',
      status: 403,
      code: 'E_HITL_FORBIDDEN',
      details: { action: 'create' },
    });
  });

  it('annotates a task with optional suggestion and source, and without them', async () => {
    const fixtureServer = await fixture((request) =>
      jsonReply(201, {
        annotation: { id: 'ann_1', body: (JSON.parse(request.body) as { body: unknown }).body },
      }),
    );
    const context = new ToolContextImpl(new InMemoryGraphStore(), {
      hitl: new HitlBridge({ baseUrl: fixtureServer.url }),
    });
    const full = await reviewTaskAnnotate(
      {
        taskId: 't1',
        path: 'a.ts',
        startLine: 2,
        endLine: 2,
        quote: 'const x = 1;',
        body: 'Use const.',
        suggestion: 'const x = 2;',
        source: 'review-bot',
      },
      context,
    );
    expect(full.isError).toBeUndefined();
    expect(fixtureServer.requests[0]!.url).toBe('/api/v1/hitl/tasks/t1/annotations');
    expect(JSON.parse(fixtureServer.requests[0]!.body)).toEqual({
      path: 'a.ts',
      startLine: 2,
      endLine: 2,
      quote: 'const x = 1;',
      body: 'Use const.',
      suggestion: 'const x = 2;',
      source: 'review-bot',
    });

    const minimal = await reviewTaskAnnotate(
      {
        taskId: 't1',
        path: 'a.ts',
        startLine: 2,
        endLine: 2,
        quote: 'const x = 1;',
        body: 'Use const.',
      },
      context,
    );
    expect(minimal.isError).toBeUndefined();
    expect(JSON.parse(fixtureServer.requests[1]!.body)).toEqual({
      path: 'a.ts',
      startLine: 2,
      endLine: 2,
      quote: 'const x = 1;',
      body: 'Use const.',
    });
  });

  it('surfaces a protocol failure from review_task_annotate and review_task_feedback', async () => {
    const fixtureServer = await fixture((request) => {
      if (request.method === 'POST') {
        return jsonReply(404, { code: 'E_HITL_TASK_UNKNOWN', message: 'no task 9' });
      }
      return jsonReply(404, { code: 'E_HITL_TASK_UNKNOWN', message: 'missing' });
    });
    const context = new ToolContextImpl(new InMemoryGraphStore(), {
      hitl: new HitlBridge({ baseUrl: fixtureServer.url }),
    });
    const annotate = await reviewTaskAnnotate(
      { taskId: 't9', path: 'a.ts', startLine: 1, endLine: 1, quote: 'x', body: 'y' },
      context,
    );
    expect(annotate.isError).toBe(true);
    expect(annotate.metadata).toEqual({ status: 404, code: 'E_HITL_TASK_UNKNOWN' });

    const feedback = await reviewTaskFeedback({ taskId: 't9' }, context);
    expect(feedback.isError).toBe(true);
    expect(JSON.parse(feedback.content[0]?.text ?? '{}')).toMatchObject({
      status: 404,
      code: 'E_HITL_TASK_UNKNOWN',
    });
  });

  it('returns task, review and regeneration request from review_task_feedback', async () => {
    const fixtureServer = await fixture((request) => {
      if (request.url.endsWith('/review')) return jsonReply(200, { review: { annotations: [1] } });
      if (request.url.endsWith('/regeneration')) {
        return jsonReply(200, { request: { text: 'Revise revision 1.' } });
      }
      return jsonReply(200, { task: { id: 't1', status: 'answered' } });
    });
    const context = new ToolContextImpl(new InMemoryGraphStore(), {
      hitl: new HitlBridge({ baseUrl: fixtureServer.url }),
    });
    const result = await reviewTaskFeedback({ taskId: 't1' }, context);
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]?.text ?? '{}')).toEqual({
      task: { id: 't1', status: 'answered' },
      review: { annotations: [1] },
      regeneration: { text: 'Revise revision 1.' },
    });
    expect(fixtureServer.requests).toHaveLength(3);
  });

  it('returns null fields when the feedback response omits them', async () => {
    const fixtureServer = await fixture(() => jsonReply(200, {}));
    const context = new ToolContextImpl(new InMemoryGraphStore(), {
      hitl: new HitlBridge({ baseUrl: fixtureServer.url }),
    });
    const result = await reviewTaskFeedback({ taskId: 't1' }, context);
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]?.text ?? '{}')).toEqual({
      task: null,
      review: null,
      regeneration: null,
    });
  });

  it('wraps a network failure from the bridge', async () => {
    const fixtureServer = await fixture(() => jsonReply(200, { task: {} }));
    const bridge = new HitlBridge({ baseUrl: fixtureServer.url });
    await fixtureServer.close();
    const context = new ToolContextImpl(new InMemoryGraphStore(), { hitl: bridge });
    const result = await reviewTaskFeedback({ taskId: 't1' }, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('HITL bridge error:');
  });
});
