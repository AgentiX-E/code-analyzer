// @code-analyzer/server — task creation and regeneration routes over real TCP
//
// The agent-facing half of the HITL contract: an authenticated caller opens a review task with a
// revision snapshot, a reviewer annotates it, and a client reads the deterministic regeneration
// request. Every case uses the real Fastify server, the real HitlService and real fetch.

import { ToolRegistry } from '@code-analyzer/mcp';
import { afterEach, describe, expect, it } from 'vitest';

import { HitlService } from '../hitl/service.js';
import { HITL_ERRORS } from '../hitl/types.js';
import { createServer, type ServerInstance } from '../http-server.js';

import type { AuthPrincipal } from '../server-config.js';

interface Harness {
  server: ServerInstance;
  base: string;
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
  { apiKey: 'key-agent', id: 'agent:review-bot', roles: ['ci-bot'] },
  { apiKey: 'key-dev', id: 'human:dev', roles: ['developer'] },
  { apiKey: 'key-rev', id: 'human:reviewer', roles: ['reviewer'] },
  { apiKey: 'key-view', id: 'human:viewer', roles: ['viewer'] },
  { apiKey: 'key-ghost', id: 'human:ghost', roles: ['not-a-role'] },
];

async function start(authEnabled = true): Promise<Harness> {
  const service = new HitlService();
  const server = await createServer({
    registry: new ToolRegistry(),
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      ...(authEnabled
        ? { auth: { enabled: true, apiKeys: ['bare-key'], principals: PRINCIPALS } }
        : {}),
    },
  });
  await server.start();
  servers.push(server);
  const app = server.app as { server: { address(): { port: number } | null } };
  const address = app.server.address();
  const port = address ? address.port : server.config.port;
  return { server, base: `http://127.0.0.1:${port}/api/v1/hitl`, service };
}

function post(key: string | null, body: unknown): RequestInit {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (key !== null) headers['x-api-key'] = key;
  return { method: 'POST', headers, body: JSON.stringify(body) };
}

async function call(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(url, init);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function validFiles(): Array<Record<string, unknown>> {
  return [
    {
      path: 'skills/refund-ops/SKILL.md',
      role: 'skill-md',
      before: '# refund-ops\n\nRefund by doubling.\n',
      after: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
    },
  ];
}

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { title: 'Review refund-ops skill', files: validFiles(), ...overrides };
}

describe('POST /hitl/tasks — agent opens a durable review task', () => {
  it('creates a review task with a snapshot, default schema and principal-bound requestedBy', async () => {
    const { base } = await start();
    const created = await call(`${base}/tasks`, post('key-agent', validBody()));
    expect(created.status).toBe(201);
    const task = created.body['task'] as Record<string, unknown>;
    expect(task['id']).toBe('hitl_0001');
    expect(task['kind']).toBe('artifact-review');
    expect(task['title']).toBe('Review refund-ops skill');
    expect(task['requestedBy']).toBe('agent:review-bot');
    expect(task['status']).toBe('open');
    expect(task['decisionSchema']).toEqual({
      allowed: ['approve', 'reject', 'request-changes'],
      reasonRequiredFor: ['reject'],
      annotationsRequiredFor: ['request-changes'],
      approvalVerdicts: ['approve'],
    });
    const review = created.body['review'] as Record<string, unknown>;
    const files = review['files'] as Array<Record<string, unknown>>;
    expect(files).toHaveLength(1);
    expect(files[0]?.['path']).toBe('skills/refund-ops/SKILL.md');
    expect(files[0]?.['role']).toBe('skill-md');
    expect(String(files[0]?.['diff'])).toContain('-Refund by doubling.');
    expect(String(files[0]?.['diff'])).toContain('+Refund by doubling non-negative amounts.');
    const changeSet = created.body['changeSet'] as Record<string, unknown>;
    expect(changeSet['id']).toBe('hitl_0001');
    expect(changeSet['annotations']).toEqual([]);
  });

  it('accepts every optional task field and normalizes omitted files fields', async () => {
    const { base } = await start();
    const created = await call(
      `${base}/tasks`,
      post(
        'key-agent',
        validBody({
          id: 'review-explicit',
          kind: 'signoff',
          revision: 2,
          subjectDigest: 'sha256:abc',
          changeSetId: 'cs-1',
          binding: { repo: 'acme/refund' },
          prompt: { summary: 'Check the guard' },
          assignment: { approvers: ['human:reviewer'], forbidSelf: true },
          decisionSchema: {
            allowed: ['approve', 'reject'],
            reasonRequiredFor: ['reject'],
            annotationsRequiredFor: [],
            approvalVerdicts: ['approve'],
          },
          files: [
            { path: 'a.ts', before: null, after: 'one\n', role: 'source' },
            { path: 'b.ts', before: 'old\n', after: null },
            { path: 'c.ts' },
          ],
        }),
      ),
    );
    expect(created.status).toBe(201);
    const task = created.body['task'] as Record<string, unknown>;
    expect(task['id']).toBe('review-explicit');
    expect(task['kind']).toBe('signoff');
    expect(task['revision']).toBe(2);
    expect(task['subjectDigest']).toBe('sha256:abc');
    expect(task['binding']).toEqual({ repo: 'acme/refund' });
    expect(task['prompt']).toEqual({ summary: 'Check the guard' });
    expect(task['assignment']).toEqual({ approvers: ['human:reviewer'], forbidSelf: true });
    expect(task['decisionSchema']).toEqual({
      allowed: ['approve', 'reject'],
      reasonRequiredFor: ['reject'],
      annotationsRequiredFor: [],
      approvalVerdicts: ['approve'],
    });
    expect((created.body['changeSet'] as Record<string, unknown>)['id']).toBe('cs-1');
    const files = (created.body['review'] as Record<string, unknown>)['files'] as Array<
      Record<string, unknown>
    >;
    expect(files.map((file) => file['path'])).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(files[0]?.['before']).toBeNull();
    expect(files[1]?.['after']).toBe('');
    expect(files[2]?.['after']).toBe('');
  });

  it('accepts a partial decision schema and fills the remaining defaults', async () => {
    const { base } = await start();
    const created = await call(
      `${base}/tasks`,
      post(
        'key-agent',
        validBody({
          id: 'partial-schema',
          decisionSchema: { allowed: ['approve', 'reject'] },
        }),
      ),
    );
    expect(created.status).toBe(201);
    expect((created.body['task'] as Record<string, unknown>)['decisionSchema']).toEqual({
      allowed: ['approve', 'reject'],
      reasonRequiredFor: ['reject'],
      annotationsRequiredFor: [],
      approvalVerdicts: ['approve'],
    });
  });

  it('migrates annotations when a later revision names a change set and previous revision', async () => {
    const { base } = await start();
    const first = await call(
      `${base}/tasks`,
      post('key-agent', validBody({ id: 'rev-1', changeSetId: 'cs-review' })),
    );
    expect(first.status).toBe(201);
    const annotated = await call(
      `${base}/tasks/rev-1/annotations`,
      post('key-agent', {
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        quote: 'Refund by doubling non-negative amounts.',
        body: 'Say non-negative explicitly.',
        source: 'review-bot',
      }),
    );
    expect(annotated.status).toBe(201);

    const second = await call(
      `${base}/tasks`,
      post(
        'key-agent',
        validBody({
          id: 'rev-2',
          revision: 2,
          changeSetId: 'cs-review',
          previousRevision: 1,
          files: [
            {
              path: 'skills/refund-ops/SKILL.md',
              before: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
              after: '# refund-ops\n\nRefund by doubling only non-negative amounts.\n',
            },
          ],
        }),
      ),
    );
    expect(second.status).toBe(201);
    const review = second.body['review'] as Record<string, unknown>;
    const annotations = review['annotations'] as Array<Record<string, unknown>>;
    expect(annotations).toHaveLength(1);
    expect(annotations[0]?.['status']).toBe('orphaned');
    expect(annotations[0]?.['orphanReason']).toBe('quote-missing');
    expect(annotations[0]?.['carriedFrom']).toBe('ann_1');
  });

  it('refuses a duplicate task id', async () => {
    const { base, service } = await start();
    const first = await call(`${base}/tasks`, post('key-agent', validBody({ id: 'same-id' })));
    expect(first.status).toBe(201);
    const second = await call(`${base}/tasks`, post('key-agent', validBody({ id: 'same-id' })));
    expect(second.status).toBe(400);
    expect(second.body['code']).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(service.hub.list()).toHaveLength(1);
  });

  it('enforces create permission and principal binding', async () => {
    const { base, service } = await start();
    const missing = await call(`${base}/tasks`, post(null, validBody()));
    expect(missing.status).toBe(401);

    const viewer = await call(`${base}/tasks`, post('key-view', validBody()));
    expect(viewer.status).toBe(403);
    expect(viewer.body['code']).toBe(HITL_ERRORS.FORBIDDEN);

    const mismatch = await call(
      `${base}/tasks`,
      post('key-agent', validBody({ requestedBy: 'human:someone-else' })),
    );
    expect(mismatch.status).toBe(403);
    expect(mismatch.body['code']).toBe(HITL_ERRORS.IDENTITY_MISMATCH);
    expect(service.hub.list()).toHaveLength(0);

    const explicit = await call(
      `${base}/tasks`,
      post('key-agent', validBody({ requestedBy: 'agent:review-bot' })),
    );
    expect(explicit.status).toBe(201);

    for (const key of ['key-dev', 'key-rev']) {
      const allowed = await call(`${base}/tasks`, post(key, validBody()));
      expect(allowed.status).toBe(201);
    }

    const ghostList = await call(`${base}/tasks`, { headers: { 'x-api-key': 'key-ghost' } });
    expect(ghostList.status).toBe(403);
    expect(ghostList.body['code']).toBe(HITL_ERRORS.FORBIDDEN);
  });

  it('accepts requestedBy null and rejects a non-string or empty requestedBy without auth', async () => {
    const { base, service } = await start(false);
    const noActor = await call(`${base}/tasks`, post(null, validBody()));
    expect(noActor.status).toBe(201);
    expect((noActor.body['task'] as Record<string, unknown>)['requestedBy']).toBeNull();

    const nullActor = await call(`${base}/tasks`, post(null, validBody({ requestedBy: null })));
    expect(nullActor.status).toBe(201);
    expect((nullActor.body['task'] as Record<string, unknown>)['requestedBy']).toBeNull();

    const numericActor = await call(`${base}/tasks`, post(null, validBody({ requestedBy: 7 })));
    expect(numericActor.status).toBe(400);

    const emptyActor = await call(`${base}/tasks`, post(null, validBody({ requestedBy: '  ' })));
    expect(emptyActor.status).toBe(400);

    const arrayBody = await call(`${base}/tasks`, post(null, []));
    expect(arrayBody.status).toBe(400);
    expect(service.hub.list()).toHaveLength(2);
  });

  it('rejects every malformed create body with a 400 answer-invalid error', async () => {
    const { base, service } = await start();
    const invalidBodies: unknown[] = [
      null,
      [],
      { files: validFiles() },
      { title: '   ', files: validFiles() },
      { title: 7, files: validFiles() },
      validBody({ id: '' }),
      validBody({ id: 7 }),
      validBody({ kind: 7 }),
      validBody({ kind: 'not-a-kind' }),
      validBody({ revision: 0 }),
      validBody({ revision: 1.5 }),
      validBody({ revision: '1' }),
      validBody({ subjectDigest: 7 }),
      validBody({ binding: [] }),
      validBody({ prompt: 'text' }),
      validBody({ assignment: [] }),
      validBody({ decisionSchema: [] }),
      validBody({ decisionSchema: { allowed: 'approve' } }),
      validBody({ decisionSchema: { allowed: ['approve', 7] } }),
      validBody({ files: 'not-an-array' }),
      validBody({ files: [] }),
      validBody({ files: ['not-an-object'] }),
      validBody({ files: [{ before: 'x' }] }),
      validBody({ files: [{ path: 'a.ts', before: 7 }] }),
      validBody({ files: [{ path: 'a.ts', after: 7 }] }),
      validBody({ files: [{ path: 'a.ts', role: 7 }] }),
      validBody({ changeSetId: '' }),
      validBody({ previousRevision: 1 }),
      validBody({ changeSetId: 'cs-1', previousRevision: 0 }),
    ];
    for (const body of invalidBodies) {
      const response = await call(`${base}/tasks`, post('key-agent', body));
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body['code'], JSON.stringify(body)).toBe(HITL_ERRORS.ANSWER_INVALID);
    }
    expect(service.hub.list()).toHaveLength(0);
  });
});

describe('GET /hitl/tasks/:taskId/regeneration', () => {
  it('returns the deterministic regeneration request to a reader', async () => {
    const { base } = await start();
    const created = await call(
      `${base}/tasks`,
      post('key-agent', validBody({ id: 'regen-task', changeSetId: 'cs-regen' })),
    );
    expect(created.status).toBe(201);
    await call(
      `${base}/tasks/regen-task/annotations`,
      post('key-agent', {
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        quote: 'Refund by doubling non-negative amounts.',
        body: 'Name the guard explicitly.',
        suggestion: 'Refund by doubling only non-negative amounts.',
      }),
    );

    const response = await fetch(`${base}/tasks/regen-task/regeneration`, {
      headers: { 'x-api-key': 'key-view' },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    const request = body['request'] as Record<string, unknown>;
    expect(request['reviewId']).toBe('regen-task');
    expect(request['changeSetId']).toBe('cs-regen');
    expect(request['revision']).toBe(1);
    expect(String(request['text'])).toContain('Revise revision 1 of change set cs-regen.');
    expect(String(request['text'])).toContain('1. skills/refund-ops/SKILL.md:3-3');
    expect(request['annotations']).toHaveLength(1);
    const second = await fetch(`${base}/tasks/regen-task/regeneration`, {
      headers: { 'x-api-key': 'key-view' },
    });
    expect(await second.text()).toBe(JSON.stringify(body));
  });

  it('returns 404 for an unknown task or a task without a review', async () => {
    const { base, service } = await start();
    const unknown = await call(`${base}/tasks/missing/regeneration`, {
      headers: { 'x-api-key': 'key-view' },
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body['code']).toBe(HITL_ERRORS.TASK_UNKNOWN);

    service.hub.open({ id: 'plain-ask', kind: 'ask', title: 'Plain ask' });
    const noReview = await call(`${base}/tasks/plain-ask/regeneration`, {
      headers: { 'x-api-key': 'key-view' },
    });
    expect(noReview.status).toBe(404);
    expect(noReview.body['code']).toBe(HITL_ERRORS.TASK_UNKNOWN);
  });

  it('requires an authenticated reader', async () => {
    const { base } = await start();
    const missing = await call(`${base}/tasks/any/regeneration`);
    expect(missing.status).toBe(401);
    const read = await call(`${base}/tasks/any/regeneration`, {
      headers: { 'x-api-key': 'key-view' },
    });
    expect(read.status).toBe(404);
  });
});
