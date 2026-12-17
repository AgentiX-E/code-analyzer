// @code-analyzer/server — HITL routes behind authenticated principals over real TCP
//
// Each key is bound to a principal in the auth config; the server runs with auth enabled and the
// routes are exercised over fetch. The policy is the production one: core RBACEngine + identity
// binding on `by` and `author`.

import { ToolRegistry } from '@code-analyzer/mcp';
import { afterEach, describe, expect, it } from 'vitest';

import { HitlService } from '../hitl/service.js';
import { HITL_ERRORS } from '../hitl/types.js';
import { createServer, type ServerInstance } from '../http-server.js';

import type { AuthPrincipal } from '../server-config.js';

interface Harness {
  server: ServerInstance;
  base: string;
  root: string;
  service: HitlService;
}

const servers: ServerInstance[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    try {
      await server.stop();
    } catch {
      // a failed test may already have closed the listener
    }
  }
});

const PRINCIPALS: AuthPrincipal[] = [
  { apiKey: 'key-alice', id: 'human:alice', roles: ['reviewer'] },
  { apiKey: 'key-bob', id: 'human:bob', roles: ['reviewer'] },
  { apiKey: 'key-vic', id: 'human:vic', roles: ['viewer'] },
  { apiKey: 'key-lint', id: 'ci:lint', roles: ['ci-bot'] },
];

async function start(): Promise<Harness> {
  const service = new HitlService();
  const server = await createServer({
    registry: new ToolRegistry(),
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      auth: {
        enabled: true,
        apiKeys: ['bare-key'],
        principals: PRINCIPALS,
      },
    },
  });
  await server.start();
  servers.push(server);
  const app = server.app as { server: { address(): { port: number } | string | null } };
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : server.config.port;
  return {
    server,
    root: `http://127.0.0.1:${port}`,
    base: `http://127.0.0.1:${port}/api/v1/hitl`,
    service,
  };
}

function auth(key: string): Record<string, string> {
  return { 'x-api-key': key };
}

function post(key: string, body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify(body),
  };
}

async function json(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(url, init);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function openReview(
  service: HitlService,
  id: string,
  overrides: Record<string, unknown> = {},
): void {
  service.openReviewTask({
    task: {
      id,
      kind: 'artifact-review',
      title: 'Review generated skill',
      requestedBy: 'agent:skill-lens',
      at: 10,
      ...overrides,
    },
    files: [
      {
        path: 'skills/refund-ops/SKILL.md',
        before: '# refund-ops\n\nRefund by doubling.\n',
        after: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
      },
    ],
  });
}

function answerBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    answerId: 'answer-1',
    revision: 1,
    verdict: 'request-changes',
    at: 20,
    annotations: [
      {
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        quote: 'Refund by doubling non-negative amounts.',
        body: 'Name the guard explicitly.',
        suggestion: 'Refund by doubling only non-negative amounts.',
      },
    ],
    ...overrides,
  };
}

interface SseEvent {
  id: number;
  event: string;
  data: Record<string, unknown>;
}

function parseSse(text: string): SseEvent[] {
  const events: SseEvent[] = [];
  for (const block of text.split('\n\n')) {
    if (!block.trim()) continue;
    const entry: Partial<SseEvent> & { id?: number } = {};
    for (const line of block.split('\n')) {
      const separator = line.indexOf(':');
      const key = line.slice(0, separator).trim();
      const value = line.slice(separator + 1).trim();
      if (key === 'id') entry.id = Number(value);
      else if (key === 'data') entry.data = JSON.parse(value) as Record<string, unknown>;
      else if (key === 'event') entry.event = value;
    }
    events.push(entry as SseEvent);
  }
  return events;
}

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  text: string,
  predicate: (value: string) => boolean,
): Promise<string> {
  const decoder = new TextDecoder();
  let accumulated = text;
  while (!predicate(accumulated)) {
    const chunk = await reader.read();
    if (chunk.done) break;
    accumulated += decoder.decode(chunk.value, { stream: true });
  }
  return accumulated;
}

describe('HITL authenticated routes — authentication gate', () => {
  it('requires a key on every HITL route and rejects unknown keys', async () => {
    const { service, base, root } = await start();
    openReview(service, 'task-1');

    const routes: Array<[string, string, RequestInit?]> = [
      [`${base}/tasks`, 'GET'],
      [`${base}/tasks/task-1`, 'GET'],
      [`${base}/tasks/task-1/events`, 'GET'],
      [`${base}/tasks/task-1/review`, 'GET'],
      [`${base}/tasks/task-1/answers`, 'POST', { method: 'POST', body: '{}' }],
      [`${base}/tasks/task-1/cancel`, 'POST', { method: 'POST', body: '{}' }],
      [`${base}/tasks/task-1/annotations`, 'POST', { method: 'POST', body: '{}' }],
    ];
    for (const [url, method, init] of routes) {
      const missing = await fetch(url, { method, ...(init ?? {}) });
      expect([url, missing.status]).toEqual([url, 401]);
      const body = (await missing.json()) as Record<string, unknown>;
      expect(body['error']).toBe('Unauthorized');

      const unknown = await fetch(url, {
        method,
        headers: auth('not-a-key'),
        ...(init ?? {}),
      });
      expect([url, unknown.status]).toEqual([url, 403]);
      expect(((await unknown.json()) as Record<string, unknown>)['message']).toBe(
        'Invalid API key.',
      );
    }

    // Health stays public for probes.
    const health = await fetch(`${root}/api/v1/health`);
    expect(health.status).toBe(200);
  });

  it('accepts keys from the custom header and from Authorization Bearer', async () => {
    const { service, base } = await start();
    openReview(service, 'task-1');
    const viaHeader = await json(`${base}/tasks`, { headers: auth('key-vic') });
    expect(viaHeader.status).toBe(200);
    const viaBearer = await json(`${base}/tasks`, {
      headers: { authorization: 'Bearer key-vic' },
    });
    expect(viaBearer.status).toBe(200);
    expect((viaBearer.body['tasks'] as Array<{ id: string }>).map((task) => task.id)).toEqual([
      'task-1',
    ]);
  });
});

describe('HITL authenticated routes — least privilege', () => {
  it('lets a viewer read tasks, reviews and the event stream but forbids every write', async () => {
    const { service, base } = await start();
    openReview(service, 'task-1');

    expect((await json(`${base}/tasks`, { headers: auth('key-vic') })).status).toBe(200);
    expect((await json(`${base}/tasks/task-1`, { headers: auth('key-vic') })).status).toBe(200);
    const review = await json(`${base}/tasks/task-1/review`, { headers: auth('key-vic') });
    expect(review.status).toBe(200);
    expect((review.body['review'] as Record<string, unknown>)['taskId']).toBe('task-1');

    const controller = new AbortController();
    const stream = await fetch(`${base}/tasks/task-1/events`, {
      headers: auth('key-vic'),
      signal: controller.signal,
    });
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    const reader = stream.body!.getReader();
    const initial = await readUntil(reader, '', (text) => text.includes('on_interrupt'));
    expect(parseSse(initial).map((event) => event.event)).toEqual([
      'RUN_STARTED',
      'STATE_SNAPSHOT',
      'CUSTOM',
    ]);
    controller.abort();

    const denied = await json(`${base}/tasks/task-1/answers`, post('key-vic', answerBody()));
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({
      code: HITL_ERRORS.FORBIDDEN,
      details: { action: 'answer', permission: 'hitl:answer', principal: 'human:vic' },
    });

    const cancelDenied = await json(`${base}/tasks/task-1/cancel`, post('key-vic', {}));
    expect(cancelDenied.status).toBe(403);
    expect(cancelDenied.body['code']).toBe(HITL_ERRORS.FORBIDDEN);
    expect((cancelDenied.body['details'] as Record<string, unknown>)['action']).toBe('cancel');

    const annotateDenied = await json(
      `${base}/tasks/task-1/annotations`,
      post('key-vic', {
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        body: 'Lint finding',
      }),
    );
    expect(annotateDenied.status).toBe(403);
    expect((annotateDenied.body['details'] as Record<string, unknown>)['action']).toBe('annotate');

    // Nothing was stored or emitted by the refusals.
    const task = service.hub.get('task-1');
    expect(task.status).toBe('open');
    expect(task.answer).toBeNull();
    expect(service.hub.eventsOf('task-1')).toHaveLength(3);
    expect(service.reviews.reviewForTask('task-1').annotations).toHaveLength(0);
  });

  it('refuses a bare key when the default identity is narrowed', async () => {
    const service = new HitlService();
    openReview(service, 'task-1');
    const server = await createServer({
      registry: new ToolRegistry(),
      hitl: service,
      config: {
        port: 0,
        host: '127.0.0.1',
        logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
        auth: {
          enabled: true,
          apiKeys: ['narrow-key'],
          defaultPrincipal: { id: 'service:reader', roles: ['viewer'] },
        },
      },
    });
    await server.start();
    servers.push(server);
    const app = server.app as { server: { address(): { port: number } | string | null } };
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : server.config.port;
    const base = `http://127.0.0.1:${port}/api/v1/hitl`;

    expect((await json(`${base}/tasks`, { headers: auth('narrow-key') })).status).toBe(200);
    const denied = await json(`${base}/tasks/task-1/answers`, post('narrow-key', answerBody()));
    expect(denied.status).toBe(403);
    expect((denied.body['details'] as Record<string, unknown>)['principal']).toBe('service:reader');
  });
});

describe('HITL authenticated routes — identity binding', () => {
  it('fills an omitted by from the authenticated principal and records it in the decision log', async () => {
    const { service, base } = await start();
    openReview(service, 'task-1', { assignment: { approvers: ['human:alice'] } });

    const accepted = await json(`${base}/tasks/task-1/answers`, post('key-alice', answerBody()));
    expect(accepted.status).toBe(201);
    const task = accepted.body['task'] as Record<string, unknown>;
    const answer = task['answer'] as Record<string, unknown>;
    expect(answer['by']).toBe('human:alice');
    expect(answer['verdict']).toBe('request-changes');
    expect(task['status']).toBe('answered');

    const review = service.reviews.reviewForTask('task-1');
    expect(review.decisions).toEqual([
      expect.objectContaining({
        answerId: 'answer-1',
        by: 'human:alice',
        verdict: 'request-changes',
      }),
    ]);

    const replay = await json(`${base}/tasks/task-1/answers`, post('key-alice', answerBody()));
    expect(replay.status).toBe(200);
    expect(replay.body['duplicate']).toBe(true);
  });

  it('rejects an impersonated by without storing or emitting anything', async () => {
    const { service, base } = await start();
    openReview(service, 'task-1', { assignment: { approvers: ['human:alice', 'human:bob'] } });

    const impersonated = await json(
      `${base}/tasks/task-1/answers`,
      post('key-bob', answerBody({ by: 'human:alice' })),
    );
    expect(impersonated.status).toBe(403);
    expect(impersonated.body).toMatchObject({
      code: HITL_ERRORS.IDENTITY_MISMATCH,
      details: { field: 'by', principal: 'human:bob', claimed: 'human:alice' },
    });
    expect(service.hub.get('task-1').status).toBe('open');
    expect(service.hub.eventsOf('task-1')).toHaveLength(3);

    const honest = await json(`${base}/tasks/task-1/answers`, post('key-bob', answerBody()));
    expect(honest.status).toBe(201);
    const answer = (honest.body['task'] as Record<string, unknown>)['answer'] as Record<
      string,
      unknown
    >;
    expect(answer['by']).toBe('human:bob');
  });

  it('counts distinct principals for a two-person quorum', async () => {
    const { service, base } = await start();
    openReview(service, 'task-q', {
      assignment: { approvers: ['human:alice', 'human:bob'], minApprovers: 2 },
      decisionSchema: {
        allowed: ['approve', 'reject'],
        reasonRequiredFor: ['reject'],
        annotationsRequiredFor: [],
        approvalVerdicts: ['approve'],
      },
    });
    const approve = (answerId: string): RequestInit =>
      post('key-alice', {
        answerId,
        revision: 1,
        verdict: 'approve',
        at: 30,
      });

    const first = await json(`${base}/tasks/task-q/answers`, approve('approve-alice'));
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ open: true, quorum: { have: 1, need: 2 } });

    const aliceAgain = await json(
      `${base}/tasks/task-q/answers`,
      post('key-alice', { answerId: 'approve-alice-2', revision: 1, verdict: 'approve', at: 31 }),
    );
    expect(aliceAgain.status).toBe(201);
    expect(aliceAgain.body).toMatchObject({ open: true, quorum: { have: 1, need: 2 } });

    const second = await json(
      `${base}/tasks/task-q/answers`,
      post('key-bob', { answerId: 'approve-bob', revision: 1, verdict: 'approve', at: 32 }),
    );
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ open: false });
    const task = service.hub.get('task-q');
    expect(task.approvals.map((approval) => approval.by)).toEqual(['human:alice', 'human:bob']);
    expect(task.answer?.by).toBe('human:bob');
  });

  it('binds external annotation authors to the CI principal and streams the event', async () => {
    const { service, base } = await start();
    openReview(service, 'task-1');

    const controller = new AbortController();
    const stream = await fetch(`${base}/tasks/task-1/events`, {
      headers: auth('key-vic'),
      signal: controller.signal,
    });
    const reader = stream.body!.getReader();
    let text = await readUntil(reader, '', (value) => value.includes('on_interrupt'));

    const annotation = await json(
      `${base}/tasks/task-1/annotations`,
      post('key-lint', {
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        body: 'Line exceeds the style budget.',
      }),
    );
    expect(annotation.status).toBe(201);
    const stored = annotation.body['annotation'] as Record<string, unknown>;
    expect(stored['author']).toBe('ci:lint');
    expect(stored['source']).toBe('external');
    expect(stored['status']).toBe('open');

    text = await readUntil(reader, text, (value) => value.includes('on_annotation'));
    controller.abort();
    const events = parseSse(text);
    const live = events.find(
      (event) => event.event === 'CUSTOM' && event.data['name'] === 'on_annotation',
    );
    expect(live?.data['source']).toBe('external');
    expect((live?.data['annotation'] as Record<string, unknown>)['author']).toBe('ci:lint');

    const impersonated = await json(
      `${base}/tasks/task-1/annotations`,
      post('key-lint', {
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        body: 'Looks like a human wrote it.',
        author: 'human:alice',
      }),
    );
    expect(impersonated.status).toBe(403);
    expect(impersonated.body['code']).toBe(HITL_ERRORS.IDENTITY_MISMATCH);
    expect(service.reviews.reviewForTask('task-1').annotations).toHaveLength(1);

    const explicit = await json(
      `${base}/tasks/task-1/annotations`,
      post('key-lint', {
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        body: 'Explicit self identity is accepted.',
        author: 'ci:lint',
      }),
    );
    expect(explicit.status).toBe(201);
    expect((explicit.body['annotation'] as Record<string, unknown>)['author']).toBe('ci:lint');
  });

  it('binds cancel identity and lets a reviewer cancel while a viewer cannot', async () => {
    const { service, base } = await start();
    openReview(service, 'task-1');

    const cancelled = await json(
      `${base}/tasks/task-1/cancel`,
      post('key-alice', { reason: 'Superseded by revision 2', at: 40 }),
    );
    expect(cancelled.status).toBe(200);
    const task = cancelled.body['task'] as Record<string, unknown>;
    expect(task['status']).toBe('cancelled');
    expect(task['cancelReason']).toEqual({ by: 'human:alice', reason: 'Superseded by revision 2' });

    const closed = await json(
      `${base}/tasks/task-1/cancel`,
      post('key-alice', { reason: 'Again', at: 41 }),
    );
    expect(closed.status).toBe(409);
    expect(closed.body['code']).toBe(HITL_ERRORS.CLOSED);
  });

  it('gives a bare apiKeys entry the admin fallback identity', async () => {
    const { service, base } = await start();
    openReview(service, 'task-1');

    expect((await json(`${base}/tasks`, { headers: auth('bare-key') })).status).toBe(200);
    const accepted = await json(`${base}/tasks/task-1/answers`, post('bare-key', answerBody()));
    expect(accepted.status).toBe(201);
    const answer = (accepted.body['task'] as Record<string, unknown>)['answer'] as Record<
      string,
      unknown
    >;
    expect(answer['by']).toBe('api-key');
    expect(service.hub.get('task-1').answer?.by).toBe('api-key');
  });
});
