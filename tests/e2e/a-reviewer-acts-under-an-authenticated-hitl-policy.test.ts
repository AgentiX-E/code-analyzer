// An organisation that hands each actor its own API key and lets the HITL service enforce who may
// read, annotate, answer and cancel.
//
// This is a user-story end-to-end test: a real HTTP server listens on TCP with authentication
// enabled, a viewer audits, CI lints, two reviewers clear a quorum, and an impersonation attempt is
// refused without touching the durable task.

import { afterEach, describe, expect, it } from 'vitest';

import { ToolRegistry } from '@code-analyzer/mcp';
import { HitlService, createServer } from '@code-analyzer/server';
import type { AuthPrincipal, ServerInstance } from '@code-analyzer/server';

const servers: ServerInstance[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    try {
      await server.stop();
    } catch {
      // already closed by a failed assertion
    }
  }
});

const PRINCIPALS: AuthPrincipal[] = [
  { apiKey: 'alice-key', id: 'human:alice', roles: ['reviewer'] },
  { apiKey: 'bob-key', id: 'human:bob', roles: ['reviewer'] },
  { apiKey: 'vic-key', id: 'human:vic', roles: ['viewer'] },
  { apiKey: 'lint-key', id: 'ci:lint', roles: ['ci-bot'] },
];

async function startServer(service: HitlService): Promise<{ base: string }> {
  const server = await createServer({
    registry: new ToolRegistry(),
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      auth: {
        enabled: true,
        apiKeys: ['operator-key'],
        principals: PRINCIPALS,
      },
    },
  });
  await server.start();
  servers.push(server);
  const app = server.app as { server: { address(): { port: number } | string | null } };
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : server.config.port;
  return { base: `http://127.0.0.1:${port}/api/v1/hitl` };
}

async function getJson(
  url: string,
  key: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(url, { headers: { 'x-api-key': key, ...headers } });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function postJson(
  url: string,
  key: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify(body),
  });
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
      title: 'Artifact review: refund-ops 1.0.0',
      requestedBy: 'agent:skill-lens',
      assignment: { approvers: ['human:alice'], forbidSelf: true },
      at: 100,
      ...overrides,
    },
    files: [
      {
        path: 'skills/refund-ops/SKILL.md',
        role: 'skill-md',
        before: '# refund-ops\n\nRefund by doubling the amount.\n',
        after: '# refund-ops\n\nRefund by doubling the amount.\n',
      },
      {
        path: 'tools/refund-calc/real.js',
        role: 'tool',
        before: 'input.amount',
        after: 'input.amount < 0 ? 0 : input.amount * 2',
      },
    ],
  });
}

describe('an organisation runs HITL review behind per-principal API keys', () => {
  it('lets a viewer audit, CI annotate, an assigned reviewer request changes and refuses impersonation', async () => {
    const service = new HitlService();
    const { base } = await startServer(service);
    openReview(service, 'review-r1');

    // The viewer can see the queue and the review snapshot, but cannot answer.
    const listed = await getJson(`${base}/tasks?status=open`, 'vic-key');
    expect(listed.status).toBe(200);
    expect((listed.body['tasks'] as Array<{ id: string }>).map((task) => task.id)).toEqual([
      'review-r1',
    ]);
    expect((await getJson(`${base}/tasks/review-r1/review`, 'vic-key')).status).toBe(200);
    const viewerAnswer = await postJson(`${base}/tasks/review-r1/answers`, 'vic-key', {
      answerId: 'vic-1',
      revision: 1,
      verdict: 'approve',
      at: 110,
    });
    expect(viewerAnswer.status).toBe(403);
    expect(viewerAnswer.body['code']).toBe('E_HITL_FORBIDDEN');

    // CI posts an external lint finding; the author is filled from its key.
    const lint = await postJson(`${base}/tasks/review-r1/annotations`, 'lint-key', {
      path: 'tools/refund-calc/real.js',
      startLine: 1,
      endLine: 1,
      body: 'Prefer Math.max for the zero floor.',
      at: 120,
    });
    expect(lint.status).toBe(201);
    expect(lint.body['annotation']).toMatchObject({
      author: 'ci:lint',
      source: 'external',
      body: 'Prefer Math.max for the zero floor.',
    });

    // Replaying the stream with the viewer key shows the external annotation event.
    const controller = new AbortController();
    const stream = await fetch(`${base}/tasks/review-r1/events`, {
      headers: { 'x-api-key': 'vic-key' },
      signal: controller.signal,
    });
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('on_annotation')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();
    expect(text).toContain('"name":"on_annotation"');
    expect(text).toContain('"author":"ci:lint"');

    // Bob is a reviewer but not the assigned approver and tries to answer as Alice.
    const impersonated = await postJson(`${base}/tasks/review-r1/answers`, 'bob-key', {
      answerId: 'bob-1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:alice',
      at: 130,
      annotations: [
        {
          path: 'tools/refund-calc/real.js',
          startLine: 1,
          endLine: 1,
          quote: 'input.amount < 0 ? 0 : input.amount * 2',
          body: 'Handle negative amounts explicitly.',
          suggestion: 'Math.max(0, input.amount) * 2',
        },
      ],
    });
    expect(impersonated.status).toBe(403);
    expect(impersonated.body).toMatchObject({
      code: 'E_HITL_IDENTITY_MISMATCH',
      details: { field: 'by', principal: 'human:bob', claimed: 'human:alice' },
    });

    // Answering honestly as Bob reaches the assignment rule: he is not on the approver list.
    const notAssigned = await postJson(`${base}/tasks/review-r1/answers`, 'bob-key', {
      answerId: 'bob-2',
      revision: 1,
      verdict: 'approve',
      at: 131,
    });
    expect(notAssigned.status).toBe(403);
    expect(notAssigned.body['code']).toBe('E_HITL_NOT_ASSIGNED');
    expect(service.hub.get('review-r1').status).toBe('open');

    // Alice answers without a `by` field; the server records her principal.
    const answer = {
      answerId: 'alice-1',
      revision: 1,
      verdict: 'request-changes',
      at: 140,
      annotations: [
        {
          path: 'skills/refund-ops/SKILL.md',
          startLine: 3,
          endLine: 3,
          quote: 'Refund by doubling the amount.',
          body: 'State the non-negative precondition.',
          suggestion: 'Refund by doubling non-negative amounts.',
        },
      ],
    };
    const accepted = await postJson(`${base}/tasks/review-r1/answers`, 'alice-key', answer);
    expect(accepted.status).toBe(201);
    const task = accepted.body['task'] as Record<string, unknown>;
    expect((task['answer'] as Record<string, unknown>)['by']).toBe('human:alice');

    // Retrying the same body (still without `by`) is an idempotent replay under the same principal.
    const replay = await postJson(`${base}/tasks/review-r1/answers`, 'alice-key', answer);
    expect(replay.status).toBe(200);
    expect(replay.body['duplicate']).toBe(true);

    const review = (await getJson(`${base}/tasks/review-r1/review`, 'vic-key')).body[
      'review'
    ] as Record<string, unknown>;
    expect(review['decisions']).toEqual([
      expect.objectContaining({ answerId: 'alice-1', by: 'human:alice' }),
    ]);
    const stored = review['annotations'] as Array<Record<string, unknown>>;
    expect(stored.map((annotation) => [annotation['source'], annotation['author']])).toEqual([
      ['external', 'ci:lint'],
      ['human', 'human:alice'],
    ]);
    expect((await getJson(`${base}/tasks/review-r1`, 'vic-key')).status).toBe(200);
    expect(service.hub.get('review-r1').status).toBe('answered');
  });

  it('counts distinct authenticated principals for quorum, records cancel actors and keeps bare keys working', async () => {
    const service = new HitlService();
    const { base } = await startServer(service);
    openReview(service, 'review-q', {
      assignment: { approvers: ['human:alice', 'human:bob'], minApprovers: 2 },
      decisionSchema: {
        allowed: ['approve', 'reject'],
        reasonRequiredFor: ['reject'],
        annotationsRequiredFor: [],
        approvalVerdicts: ['approve'],
      },
    });
    service.hub.open({
      id: 'signoff-1',
      kind: 'signoff',
      title: 'Release refund-ops 1.0.0',
      requestedBy: 'agent:release-bot',
      at: 200,
    });
    service.hub.open({
      id: 'ask-1',
      kind: 'ask',
      title: 'Confirm rollout window',
      requestedBy: 'agent:release-bot',
      at: 210,
    });

    const aliceApprove = await postJson(`${base}/tasks/review-q/answers`, 'alice-key', {
      answerId: 'approve-alice',
      revision: 1,
      verdict: 'approve',
      at: 220,
    });
    expect(aliceApprove.status).toBe(201);
    expect(aliceApprove.body).toMatchObject({ open: true, quorum: { have: 1, need: 2 } });

    // Alice cannot inflate the quorum with a second answerId.
    const aliceAgain = await postJson(`${base}/tasks/review-q/answers`, 'alice-key', {
      answerId: 'approve-alice-2',
      revision: 1,
      verdict: 'approve',
      at: 221,
    });
    expect(aliceAgain.body).toMatchObject({ open: true, quorum: { have: 1, need: 2 } });

    const bobApprove = await postJson(`${base}/tasks/review-q/answers`, 'bob-key', {
      answerId: 'approve-bob',
      revision: 1,
      verdict: 'approve',
      at: 222,
    });
    expect(bobApprove.status).toBe(201);
    expect(bobApprove.body).toMatchObject({ open: false });
    expect(service.hub.get('review-q').approvals.map((approval) => approval.by)).toEqual([
      'human:alice',
      'human:bob',
    ]);

    // A viewer cannot cancel; a reviewer cancels and the actor is bound from the key.
    const viewerCancel = await postJson(`${base}/tasks/signoff-1/cancel`, 'vic-key', {
      reason: 'Not authorised',
      at: 230,
    });
    expect(viewerCancel.status).toBe(403);
    expect(viewerCancel.body['code']).toBe('E_HITL_FORBIDDEN');
    const cancelled = await postJson(`${base}/tasks/signoff-1/cancel`, 'alice-key', {
      reason: 'Superseded by the 1.0.1 tag',
      at: 231,
    });
    expect(cancelled.status).toBe(200);
    expect((cancelled.body['task'] as Record<string, unknown>)['cancelReason']).toEqual({
      by: 'human:alice',
      reason: 'Superseded by the 1.0.1 tag',
    });

    // A legacy bare key keeps full access as the default admin identity, recorded as `api-key`.
    const legacy = await postJson(`${base}/tasks/ask-1/answers`, 'operator-key', {
      answerId: 'operator-1',
      revision: 1,
      verdict: 'approve',
      at: 240,
    });
    expect(legacy.status).toBe(201);
    const ask = service.hub.get('ask-1');
    expect(ask.answer?.by).toBe('api-key');
  });
});
