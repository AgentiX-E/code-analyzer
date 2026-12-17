// A reviewer who reads the generated diff, annotates it inline and hands feedback back to the generator.
//
// This is a user-story end-to-end test: a real HTTP server listens on TCP, the reviewer talks only to the
// HITL routes, and the diff parser, comment positioner and event stream are the product's real code.

import { afterEach, describe, expect, it } from 'vitest';

import { ToolRegistry } from '@code-analyzer/mcp';
import { HitlService, createServer } from '@code-analyzer/server';
import type { ServerInstance } from '@code-analyzer/server';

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

async function startServer(
  service: HitlService,
): Promise<{ base: string; server: ServerInstance }> {
  const server = await createServer({
    registry: new ToolRegistry(),
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
    },
  });
  await server.start();
  servers.push(server);
  const address = server.app.server.address();
  const port = typeof address === 'object' && address ? address.port : server.config.port;
  return { base: `http://127.0.0.1:${port}/api/v1/hitl`, server };
}

async function postJson(url: string, body: unknown): Promise<{ status: number; body: any }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

function parseSse(text: string): Array<{ id: number; event: string; data: any }> {
  return text
    .split('\n\n')
    .filter((block) => block.trim().length > 0)
    .map((block) => {
      const event: Record<string, unknown> = {};
      for (const line of block.split('\n')) {
        const separator = line.indexOf(':');
        const key = line.slice(0, separator).trim();
        const value = line.slice(separator + 1).trim();
        if (key === 'id') event['id'] = Number(value);
        else if (key === 'event') event['event'] = value;
        else if (key === 'data') event['data'] = JSON.parse(value);
      }
      return event as { id: number; event: string; data: any };
    });
}

describe('HITL review — the reviewer user story', () => {
  it('carries a linter annotation, an inline review annotation and a deterministic regeneration request', async () => {
    const service = new HitlService();
    const { base } = await startServer(service);
    service.openReviewTask({
      task: {
        id: 'review-r1',
        kind: 'artifact-review',
        title: 'Artifact review: refund-ops 1.0.0',
        requestedBy: 'agent:skill-lens',
        assignment: { approvers: ['human:reviewer'], forbidSelf: true },
        at: 100,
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
          role: 'real-code',
          before: 'input.amount',
          after: 'input.amount * 2',
        },
      ],
    });

    const listed = await fetch(`${base}/tasks?status=open&kind=artifact-review`);
    expect((await listed.json()).tasks.map((task: { id: string }) => task.id)).toEqual([
      'review-r1',
    ]);

    // A linter streams an annotation into the same open review, tagged by its source.
    const external = await postJson(`${base}/tasks/review-r1/annotations`, {
      path: 'tools/refund-calc/real.js',
      startLine: 1,
      endLine: 1,
      quote: 'input.amount * 2',
      body: 'Lint: guard negative amounts before doubling.',
      source: 'eslint',
      at: 101,
    });
    expect(external.status).toBe(201);
    expect(external.body.annotation.source).toBe('eslint');

    // The reviewer opens the stream, sees the revision snapshot and the live annotation event.
    const controller = new AbortController();
    const stream = await fetch(`${base}/tasks/review-r1/events`, { signal: controller.signal });
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('on_annotation')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    controller.abort();
    const liveEvents = parseSse(text);
    expect(liveEvents.slice(0, 3).map((event) => event.event)).toEqual([
      'RUN_STARTED',
      'STATE_SNAPSHOT',
      'CUSTOM',
    ]);
    expect(liveEvents[1]?.data.snapshot.revision).toBe(1);
    expect(
      liveEvents.some((event) => event.event === 'CUSTOM' && event.data.name === 'on_annotation'),
    ).toBe(true);

    const reviewResponse = await fetch(`${base}/tasks/review-r1/review`);
    const reviewPayload = await reviewResponse.json();
    expect(reviewPayload.review.files[1].parsed[0].changeType).toBe('modified');

    const payload = {
      answerId: 'review-answer-1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:reviewer',
      at: 102,
      annotations: [
        {
          path: 'skills/refund-ops/SKILL.md',
          startLine: 3,
          endLine: 3,
          quote: 'Refund by doubling the amount.',
          body: 'State the negative-amount rule explicitly.',
          suggestion: 'Refund by doubling non-negative amounts; clamp negative input to zero.',
        },
      ],
    };
    const answered = await postJson(`${base}/tasks/review-r1/answers`, payload);
    expect(answered.status).toBe(201);
    expect(answered.body.task.status).toBe('answered');
    const replay = await postJson(`${base}/tasks/review-r1/answers`, payload);
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);

    const request = service.reviews.regenerationRequest('review-r1');
    const secondCall = service.reviews.regenerationRequest('review-r1');
    expect(JSON.stringify(request)).toBe(JSON.stringify(secondCall));
    expect(
      request.annotations.map((annotation) => `${annotation.path}:${annotation.startLine}`),
    ).toEqual(['skills/refund-ops/SKILL.md:3', 'tools/refund-calc/real.js:1']);
    expect(request.text).toContain('1. skills/refund-ops/SKILL.md:3-3');
    expect(request.text).toContain('suggestion: Refund by doubling non-negative amounts');
    expect(request.text).toContain('Lint: guard negative amounts before doubling.');
    expect(service.reviews.reviewForTask('review-r1').decisions).toHaveLength(1);
  });

  it('migrates annotations into revision two and reports carried and orphaned outcomes', async () => {
    const service = new HitlService();
    const { base } = await startServer(service);
    const first = service.openReviewTask({
      task: { id: 'rev-1', kind: 'artifact-review', at: 200 },
      changeSet: { id: 'change-set-1', annotations: [] },
      files: [
        {
          path: 'skills/refund-ops/SKILL.md',
          before: '# refund-ops\n\nKeep this heading.\n',
          after: '# refund-ops\n\nKeep this heading.\n',
        },
        {
          path: 'tools/refund-calc/README.md',
          before: '# refund-calc\n\nLine A\nLine B\n',
          after: '# refund-calc\n\nLine A\nLine B\n',
        },
      ],
    });
    const submitted = await postJson(`${base}/tasks/rev-1/answers`, {
      answerId: 'rc-1',
      revision: 1,
      verdict: 'request-changes',
      by: 'human:reviewer',
      at: 201,
      annotations: [
        {
          path: 'skills/refund-ops/SKILL.md',
          startLine: 3,
          endLine: 3,
          quote: 'Keep this heading.',
          body: 'Keep the heading and add a sentence.',
        },
        {
          path: 'tools/refund-calc/README.md',
          startLine: 4,
          endLine: 4,
          quote: 'Line B',
          body: 'This line goes away.',
        },
      ],
    });
    expect(submitted.status).toBe(201);

    service.openReviewTask({
      task: { id: 'rev-2', kind: 'artifact-review', revision: 2, at: 210 },
      changeSet: first.changeSet,
      previousRevision: 1,
      files: [
        {
          path: 'skills/refund-ops/SKILL.md',
          before: '# refund-ops\n\nKeep this heading.\n',
          after: '# refund-ops\n\nInserted context.\n\nKeep this heading.\n',
        },
      ],
    });
    const response = await fetch(`${base}/tasks/rev-2/review`);
    const payload = await response.json();
    const annotations = payload.review.annotations as Array<Record<string, unknown>>;
    expect(annotations).toHaveLength(2);
    const carried = annotations.find(
      (annotation) => annotation['path'] === 'skills/refund-ops/SKILL.md',
    );
    const orphaned = annotations.find(
      (annotation) => annotation['path'] === 'tools/refund-calc/README.md',
    );
    expect(carried).toMatchObject({
      status: 'carried',
      startLine: 5,
      positionMethod: 'heuristic',
      positionConfidence: 1,
      carriedFrom: 'ann_1',
    });
    expect(orphaned).toMatchObject({
      status: 'orphaned',
      orphanReason: 'file-removed',
      reason: 'file-removed',
      carriedFrom: 'ann_2',
    });
    expect(payload.review.revision).toBe(2);
    expect(payload.review.decisions).toEqual([]);
  });

  it('refuses a late answer after expiry with 410 and closes the stream with an expired result', async () => {
    const service = new HitlService();
    const { base } = await startServer(service);
    service.hub.open({ id: 'expiring', kind: 'release', expiresAt: 100 });
    const late = await postJson(`${base}/tasks/expiring/answers`, {
      answerId: 'late',
      revision: 1,
      verdict: 'approve',
      by: 'human:reviewer',
      at: 101,
    });
    expect(late.status).toBe(410);
    expect(late.body.code).toBe('E_HITL_EXPIRED');
    const stream = await fetch(`${base}/tasks/expiring/events`);
    const events = parseSse(await stream.text());
    expect(events.at(-1)?.event).toBe('RUN_FINISHED');
    expect(events.at(-1)?.data.result).toBe('expired');
    const second = await postJson(`${base}/tasks/expiring/answers`, {
      answerId: 'later',
      revision: 1,
      verdict: 'approve',
      by: 'human:reviewer',
      at: 1,
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('E_HITL_CLOSED');
  });
});
