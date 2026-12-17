// @code-analyzer/server — HITL routes over real TCP
//
// Every assertion here talks to a listening server over fetch, not to an in-process route handle.

import { ToolRegistry } from '@code-analyzer/mcp';
import { afterEach, describe, expect, it } from 'vitest';

import { HitlHub } from '../hitl/hub.js';
import { HitlService } from '../hitl/service.js';
import { HITL_ERRORS } from '../hitl/types.js';
import { createServer, type ServerInstance } from '../http-server.js';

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

async function start(
  options: { service?: HitlService; apiPrefix?: string } = {},
): Promise<Harness> {
  const service = options.service ?? new HitlService();
  const server = await createServer({
    registry: new ToolRegistry(),
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      ...(options.apiPrefix === undefined ? {} : { apiPrefix: options.apiPrefix }),
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
    },
  });
  await server.start();
  servers.push(server);
  const app = server.app as {
    server: { address(): { port: number } | string | null };
  };
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : server.config.port;
  return {
    server,
    base: `http://127.0.0.1:${port}${options.apiPrefix ?? '/api/v1'}/hitl`,
    service,
  };
}

async function json(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(url, init);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

function post(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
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
      {
        path: 'tools/refund-calc/real.js',
        before: 'input.amount',
        after: 'input.amount < 0 ? 0 : input.amount * 2',
      },
    ],
  });
}

describe('HITL HTTP routes — list, get and filters', () => {
  it('lists tasks with status and kind filters and returns one task by id', async () => {
    const { service, base } = await start();
    openReview(service, 'task-open');
    service.hub.open({ id: 'task-ask', kind: 'ask', at: 20 });
    await service.hub.answer('task-ask', {
      answerId: 'a1',
      revision: 1,
      verdict: 'approve',
      by: 'human:a',
    });

    const all = await json(`${base}/tasks`);
    expect(all.status).toBe(200);
    expect((all.body['tasks'] as Array<{ id: string }>).map((task) => task.id)).toEqual([
      'task-open',
      'task-ask',
    ]);

    const openArtifacts = await json(`${base}/tasks?status=open&kind=artifact-review`);
    expect((openArtifacts.body['tasks'] as Array<{ id: string }>).map((task) => task.id)).toEqual([
      'task-open',
    ]);
    const answered = await json(`${base}/tasks?status=answered`);
    expect((answered.body['tasks'] as Array<{ id: string }>).map((task) => task.id)).toEqual([
      'task-ask',
    ]);

    const one = await json(`${base}/tasks/task-open`);
    expect(one.status).toBe(200);
    const task = one.body['task'] as Record<string, unknown>;
    expect(task['id']).toBe('task-open');
    expect(task['revision']).toBe(1);
    expect(task['status']).toBe('open');
  });

  it('honours a custom api prefix and returns 404 for an unknown task', async () => {
    const { service, base } = await start({ apiPrefix: '/custom' });
    service.hub.open({ id: 'prefixed', kind: 'signoff' });
    const listed = await json(`${base}/tasks`);
    expect(listed.status).toBe(200);
    expect((await json(`${base}/tasks/missing`)).status).toBe(404);
    const missingGet = await json(`${base}/tasks/missing`);
    expect(missingGet.body['code']).toBe(HITL_ERRORS.TASK_UNKNOWN);
  });
});

describe('HITL HTTP routes — answer status mapping', () => {
  it('returns annotations 201 and replay from a mid-stream Last-Event-ID ends on RUN_FINISHED', async () => {
    const { service, base } = await start();
    openReview(service, 'stream-task');

    const controller = new AbortController();
    const liveResponse = await fetch(`${base}/tasks/stream-task/events`, {
      signal: controller.signal,
    });
    expect(liveResponse.headers.get('content-type')).toContain('text/event-stream');
    const reader = liveResponse.body!.getReader();
    const initial = await readUntil(reader, '', (text) => text.includes('on_interrupt'));
    const initialEvents = parseSse(initial);
    expect(initialEvents.map((event) => [event.id, event.event])).toEqual([
      [1, 'RUN_STARTED'],
      [2, 'STATE_SNAPSHOT'],
      [3, 'CUSTOM'],
    ]);
    expect(initialEvents[2]?.data['name']).toBe('on_interrupt');
    controller.abort();

    const replayPromise = fetch(`${base}/tasks/stream-task/events`, {
      headers: { 'last-event-id': '2' },
    }).then(async (response) => ({
      status: response.status,
      type: response.headers.get('content-type'),
      body: await response.text(),
    }));

    const answerBody = {
      answerId: 'answer-1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:reviewer',
      at: 20,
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
    };
    const accepted = await json(`${base}/tasks/stream-task/answers`, post(answerBody));
    expect(accepted.status).toBe(201);
    expect(accepted.body).toMatchObject({ duplicate: false, accepted: true, open: false });
    const replay = await json(`${base}/tasks/stream-task/answers`, post(answerBody));
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ duplicate: true, accepted: true, open: false });
    expect(replay.body['task']).toEqual(accepted.body['task']);

    const replayResponse = await replayPromise;
    expect(replayResponse.status).toBe(200);
    expect(replayResponse.type).toContain('text/event-stream');
    const replayed = parseSse(replayResponse.body);
    expect(replayed.length).toBe(4);
    expect(replayed.map((event) => event.id)).toEqual([3, 4, 5, 6]);
    expect(replayed.every((event) => event.id > 2)).toBe(true);
    expect(
      replayed.find((event) => event.event === 'CUSTOM' && event.data['name'] === 'on_answer'),
    ).toBeTruthy();
    expect(replayed.filter((event) => event.event === 'RUN_FINISHED')).toHaveLength(1);
    expect(replayed.find((event) => event.event === 'RUN_FINISHED')?.data['result']).toBe(
      'request-changes',
    );

    const closedStream = await fetch(`${base}/tasks/stream-task/events`);
    const closedText = await closedStream.text();
    expect(closedStream.status).toBe(200);
    expect(parseSse(closedText).map((event) => event.id)).toEqual([1, 2, 3, 4, 5, 6]);

    const queryReplay = await fetch(`${base}/tasks/stream-task/events?lastEventId=5`);
    const queryEvents = parseSse(await queryReplay.text());
    expect(queryEvents.map((event) => event.id)).toEqual([6]);
    const badReplay = await fetch(`${base}/tasks/stream-task/events?lastEventId=not-a-number`);
    expect(parseSse(await badReplay.text())).toHaveLength(6);
    const negativeReplay = await fetch(`${base}/tasks/stream-task/events?lastEventId=-5`);
    expect(parseSse(await negativeReplay.text())).toHaveLength(6);
  });

  it('maps revision conflicts, payload conflicts, closed tasks and invalid bodies', async () => {
    const { service, base } = await start();
    openReview(service, 'mapping');
    const baseBody = {
      answerId: 'a1',
      revision: 1,
      verdict: 'approve',
      by: 'human:a',
      at: 5,
    };
    const wrongRevision = await json(
      `${base}/tasks/mapping/answers`,
      post({ ...baseBody, revision: 2 }),
    );
    expect(wrongRevision.status).toBe(409);
    expect(wrongRevision.body['code']).toBe(HITL_ERRORS.REVISION_CONFLICT);

    const invalidVerdict = await json(
      `${base}/tasks/mapping/answers`,
      post({ ...baseBody, verdict: 'ship' }),
    );
    expect(invalidVerdict.status).toBe(400);
    expect(invalidVerdict.body['code']).toBe(HITL_ERRORS.ANSWER_INVALID);

    const missingAnswerId = await json(`${base}/tasks/mapping/answers`, post({ revision: 1 }));
    expect(missingAnswerId.status).toBe(400);

    const accepted = await json(`${base}/tasks/mapping/answers`, post(baseBody));
    expect(accepted.status).toBe(201);
    const conflict = await json(
      `${base}/tasks/mapping/answers`,
      post({ ...baseBody, verdict: 'reject', reason: 'changed' }),
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body['code']).toBe(HITL_ERRORS.ANSWER_CONFLICT);
    const closed = await json(
      `${base}/tasks/mapping/answers`,
      post({ ...baseBody, answerId: 'a2' }),
    );
    expect(closed.status).toBe(409);
    expect(closed.body['code']).toBe(HITL_ERRORS.CLOSED);
  });

  it('returns 403 for self-approval and unassigned approvers, 410 for expiry and 404 for unknown', async () => {
    const { service, base } = await start();
    openReview(service, 'policy', {
      requestedBy: 'agent:planner',
      assignment: { forbidSelf: true, approvers: ['human:alice'] },
    });
    const baseBody = {
      answerId: 'p1',
      revision: 1,
      verdict: 'approve',
      by: 'agent:planner',
      at: 5,
    };
    const self = await json(`${base}/tasks/policy/answers`, post(baseBody));
    expect(self.status).toBe(403);
    expect(self.body['code']).toBe(HITL_ERRORS.SELF_APPROVAL);
    const unassigned = await json(
      `${base}/tasks/policy/answers`,
      post({ ...baseBody, by: 'mallory' }),
    );
    expect(unassigned.status).toBe(403);
    expect(unassigned.body['code']).toBe(HITL_ERRORS.NOT_ASSIGNED);

    openReview(service, 'expiring', { expiresAt: 50 });
    const expired = await json(
      `${base}/tasks/expiring/answers`,
      post({ ...baseBody, by: 'human:alice', at: 100 }),
    );
    expect(expired.status).toBe(410);
    expect(expired.body['code']).toBe(HITL_ERRORS.EXPIRED);
    const afterExpiry = await json(
      `${base}/tasks/expiring/answers`,
      post({ ...baseBody, answerId: 'p2', by: 'human:alice', at: 1 }),
    );
    expect(afterExpiry.status).toBe(409);
    expect(afterExpiry.body['code']).toBe(HITL_ERRORS.CLOSED);

    const unknownGet = await json(`${base}/tasks/unknown`);
    const unknownAnswer = await json(`${base}/tasks/unknown/answers`, post(baseBody));
    const unknownEvents = await json(`${base}/tasks/unknown/events`);
    const unknownCancel = await json(`${base}/tasks/unknown/cancel`, post({}));
    const unknownReview = await json(`${base}/tasks/unknown/review`);
    const unknownAnnotation = await json(`${base}/tasks/unknown/annotations`, post({}));
    for (const response of [
      unknownGet,
      unknownAnswer,
      unknownEvents,
      unknownCancel,
      unknownReview,
      unknownAnnotation,
    ]) {
      expect(response.status).toBe(404);
      expect(response.body['code']).toBe(HITL_ERRORS.TASK_UNKNOWN);
    }
  });

  it('returns 400 for invalid inline annotations and leaves the task open', async () => {
    const { service, base } = await start();
    openReview(service, 'annotations');
    const body = {
      answerId: 'bad',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:a',
      annotations: [
        {
          path: 'skills/refund-ops/SKILL.md',
          startLine: 1,
          endLine: 1,
          quote: '# refund-ops',
          body: 'x',
        },
      ],
    };
    const cases = [
      { ...body, annotations: undefined },
      { ...body, annotations: [] },
      {
        ...body,
        annotations: [
          { path: 'unknown.ts', startLine: 1, endLine: 1, quote: 'x', body: 'unknown path' },
        ],
      },
      {
        ...body,
        annotations: [
          {
            path: 'skills/refund-ops/SKILL.md',
            startLine: 900,
            endLine: 901,
            quote: 'x',
            body: 'out of range',
          },
        ],
      },
      {
        ...body,
        annotations: [
          {
            path: 'skills/refund-ops/SKILL.md',
            startLine: 1,
            endLine: 1,
            quote: 'invented quote',
            body: 'invented quote',
          },
        ],
      },
    ];
    for (const requestBody of cases) {
      const response = await json(`${base}/tasks/annotations/answers`, post(requestBody));
      expect(response.status).toBe(400);
      expect(response.body['code']).toBe(HITL_ERRORS.ANSWER_INVALID);
    }
    expect((await json(`${base}/tasks/annotations`)).body['task']).toMatchObject({
      status: 'open',
    });
  });

  it('returns 400 for a request-changes answer with no annotations', async () => {
    const { service, base } = await start();
    openReview(service, 'empty-annotations');
    const response = await json(
      `${base}/tasks/empty-annotations/answers`,
      post({
        answerId: 'no-annotations',
        revision: 1,
        verdict: 'request-changes',
        by: 'human:a',
      }),
    );
    expect(response.status).toBe(400);
    expect(response.body['code']).toBe(HITL_ERRORS.ANSWER_INVALID);
  });
});

describe('HITL HTTP routes — cancel, review snapshot and external annotations', () => {
  it('cancels a task, rejects a second cancel and rejects answers afterwards', async () => {
    const { service, base } = await start();
    service.hub.open({ id: 'cancel', kind: 'signoff' });
    const cancelled = await json(
      `${base}/tasks/cancel/cancel`,
      post({ by: 'human:a', reason: 'never mind', at: 30 }),
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body['task']).toMatchObject({
      status: 'cancelled',
      cancelReason: { by: 'human:a', reason: 'never mind' },
    });
    const again = await json(`${base}/tasks/cancel/cancel`, post({}));
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe(HITL_ERRORS.CLOSED);
    const invalid = await json(`${base}/tasks/cancel/cancel`, post({ by: 7 }));
    expect(invalid.status).toBe(409);

    openReview(service, 'cancel-invalid');
    const badCancel = await json(`${base}/tasks/cancel-invalid/cancel`, post({ by: 7 }));
    expect(badCancel.status).toBe(400);
    expect(badCancel.body['code']).toBe(HITL_ERRORS.ANSWER_INVALID);
  });

  it('returns the review snapshot and streams external annotations tagged by source', async () => {
    const { service, base } = await start();
    openReview(service, 'external');

    const snapshot = await json(`${base}/tasks/external/review`);
    expect(snapshot.status).toBe(200);
    const review = snapshot.body['review'] as {
      files: Array<{ path: string; diff: string; parsed: unknown[] }>;
      annotations: unknown[];
    };
    expect(review.files).toHaveLength(2);
    expect(review.files[0]?.diff).toContain('+Refund by doubling non-negative amounts.');
    expect(review.files[0]?.parsed).toHaveLength(1);

    const controller = new AbortController();
    const stream = await fetch(`${base}/tasks/external/events`, { signal: controller.signal });
    const reader = stream.body!.getReader();
    const intro = await readUntil(reader, '', (text) => text.includes('on_interrupt'));

    const added = await json(
      `${base}/tasks/external/annotations`,
      post({
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        quote: 'Refund by doubling non-negative amounts.',
        body: 'Spell out the validation rule.',
        source: 'eslint',
        at: 12,
      }),
    );
    expect(added.status).toBe(201);
    expect(added.body['annotation']).toMatchObject({
      source: 'eslint',
      author: 'source:eslint',
      status: 'open',
    });
    const updated = await readUntil(reader, intro, (text) => text.includes('on_annotation'));
    const events = parseSse(updated);
    expect(events.some((event) => event.event === 'STATE_DELTA')).toBe(true);
    expect(
      events.some((event) => event.event === 'CUSTOM' && event.data['name'] === 'on_annotation'),
    ).toBe(true);
    controller.abort();

    const invalid = await json(
      `${base}/tasks/external/annotations`,
      post({ path: 'missing.ts', body: 'x' }),
    );
    expect(invalid.status).toBe(400);
    expect(invalid.body['code']).toBe(HITL_ERRORS.ANSWER_INVALID);

    await service.hub.answer('external', {
      answerId: 'done',
      revision: 1,
      verdict: 'approve',
      by: 'human:a',
    });
    const closed = await json(
      `${base}/tasks/external/annotations`,
      post({
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        quote: 'Refund by doubling non-negative amounts.',
        body: 'late',
      }),
    );
    expect(closed.status).toBe(409);
    expect(closed.body['code']).toBe(HITL_ERRORS.CLOSED);

    const reviewless = await json(`${base}/tasks/no-review-route/review`);
    expect(reviewless.status).toBe(404);
  });

  it('returns a named 404 review error for a task that has no review document', async () => {
    const { service, base } = await start();
    service.hub.open({ id: 'plain-review', kind: 'signoff' });
    const response = await json(`${base}/tasks/plain-review/review`);
    expect(response.status).toBe(404);
    expect(response.body['code']).toBe(HITL_ERRORS.TASK_UNKNOWN);
  });

  it('maps a non-Error listener failure to 500 with its string message', async () => {
    const failing = new HitlService({
      hub: new HitlHub({
        onDecision: () => {
          throw Object('offline text');
        },
      }),
    });
    const { base } = await start({ service: failing });
    openReview(failing, 'failing-string');
    const response = await json(
      `${base}/tasks/failing-string/answers`,
      post({ answerId: 'a', revision: 1, verdict: 'approve', by: 'human:a' }),
    );
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ code: 'E_HITL_INTERNAL', message: 'offline text' });
  });

  it('maps an unexpected listener failure to 500 with a HITL internal code', async () => {
    const failing = new HitlService({
      hub: new HitlHub({
        onDecision: () => {
          throw new Error('storage offline');
        },
      }),
    });
    const { base } = await start({ service: failing });
    openReview(failing, 'failing');
    const response = await json(
      `${base}/tasks/failing/answers`,
      post({ answerId: 'a', revision: 1, verdict: 'approve', by: 'human:a' }),
    );
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ code: 'E_HITL_INTERNAL', message: 'storage offline' });
  });
});
