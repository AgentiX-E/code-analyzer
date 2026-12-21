// An agent opens a HITL review task from the MCP surface, a human reviews it, and the agent reads
// the deterministic regeneration request back.
//
// This is a user-story end-to-end test: a real HTTP server listens on TCP with principal keys, the
// MCP tools run through the real ToolRegistry and ToolContextImpl, and every request crosses real
// HTTP to the single HITL task model the browser panel also uses.

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { HitlBridge, createToolRegistry } from '@code-analyzer/mcp';
import { HitlService, createServer } from '@code-analyzer/server';
import type { ServerInstance } from '@code-analyzer/server';
import { afterEach, describe, expect, it } from 'vitest';

import { ToolContextImpl } from '@code-analyzer/mcp';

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

interface Harness {
  root: string;
  hitl: string;
  server: ServerInstance;
}

async function startServer(): Promise<Harness> {
  const service = new HitlService();
  const server = await createServer({
    registry: createToolRegistry(),
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      auth: {
        enabled: true,
        apiKeys: [],
        principals: [
          { apiKey: 'agent-key', id: 'agent:skill-lens', roles: ['ci-bot'] },
          { apiKey: 'reviewer-key', id: 'human:reviewer', roles: ['reviewer'] },
          { apiKey: 'viewer-key', id: 'human:viewer', roles: ['viewer'] },
        ],
      },
    },
  });
  await server.start();
  servers.push(server);
  const app = server.app as { server: { address(): { port: number } | null } };
  const address = app.server.address();
  const port = address ? address.port : server.config.port;
  const root = `http://127.0.0.1:${port}`;
  return { root, hitl: `${root}/api/v1/hitl`, server };
}

function contextFor(root: string, apiKey: string): ToolContextImpl {
  return new ToolContextImpl(new InMemoryGraphStore(), {
    hitl: new HitlBridge({ baseUrl: root, apiKey }),
  });
}

function parse(result: {
  content: Array<{ type: string; text?: string }>;
}): Record<string, unknown> {
  return JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>;
}

describe('agent ↔ human HITL loop over MCP review task tools', () => {
  it('opens a review task, annotates it, records a human request-changes and returns the regeneration request', async () => {
    const { root, hitl, server } = await startServer();
    const tools = createToolRegistry();
    const agent = contextFor(root, 'agent-key');
    const actor = { profile: 'analysis', readOnly: false } as const;

    const opened = await tools.execute(
      'review_task_open',
      {
        id: 'review-r1',
        title: 'Artifact review: refund-ops 1.0.0',
        changeSetId: 'cs-refund-1',
        binding: { repo: 'acme/refund-ops' },
        prompt: { summary: 'Check the guard and the multiplier' },
        assignment: { approvers: ['human:reviewer'], forbidSelf: true },
        files: [
          {
            path: 'skills/refund-ops/SKILL.md',
            role: 'skill-md',
            before: '# refund-ops\n\nRefund by doubling.\n',
            after: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
          },
          {
            path: 'tools/refund-calc/real.js',
            role: 'real-code',
            before: 'input.amount',
            after: 'input.amount * 2',
          },
        ],
      },
      agent,
      actor,
    );
    expect(opened.isError).toBeUndefined();
    expect(opened.metadata?.['taskId']).toBe('review-r1');
    const created = parse(opened);
    const task = created['task'] as Record<string, unknown>;
    expect(task['status']).toBe('open');
    expect(task['requestedBy']).toBe('agent:skill-lens');
    expect(task['assignment']).toEqual({ approvers: ['human:reviewer'], forbidSelf: true });
    expect(server.hitl.hub.list()).toHaveLength(1);

    const annotated = await tools.execute(
      'review_task_annotate',
      {
        taskId: 'review-r1',
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        quote: 'Refund by doubling non-negative amounts.',
        body: 'Name the guard explicitly.',
        suggestion: 'Refund by doubling only non-negative amounts.',
        source: 'review-bot',
      },
      agent,
      actor,
    );
    expect(annotated.isError).toBeUndefined();
    const annotation = parse(annotated)['annotation'] as Record<string, unknown>;
    expect(annotation['author']).toBe('agent:skill-lens');
    expect(annotation['source']).toBe('review-bot');
    expect(annotation['status']).toBe('open');

    const answerResponse = await fetch(`${hitl}/tasks/review-r1/answers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'reviewer-key' },
      body: JSON.stringify({
        answerId: 'answer-1',
        revision: 1,
        verdict: 'request-changes',
        at: 200,
        annotations: [
          {
            path: 'tools/refund-calc/real.js',
            startLine: 1,
            endLine: 1,
            quote: 'input.amount * 2',
            body: 'Handle negative amounts before doubling.',
          },
        ],
      }),
    });
    expect(answerResponse.status).toBe(201);

    const feedback = await tools.execute('review_task_feedback', { taskId: 'review-r1' }, agent, {
      profile: 'analysis',
      readOnly: true,
    });
    expect(feedback.isError).toBeUndefined();
    const body = parse(feedback);
    const answeredTask = body['task'] as Record<string, unknown>;
    expect(answeredTask['status']).toBe('answered');
    expect((answeredTask['answer'] as Record<string, unknown>)['by']).toBe('human:reviewer');
    expect((answeredTask['answer'] as Record<string, unknown>)['verdict']).toBe('request-changes');
    const review = body['review'] as Record<string, unknown>;
    expect((review['annotations'] as unknown[]).length).toBe(2);
    const regeneration = body['regeneration'] as Record<string, unknown>;
    expect(regeneration['reviewId']).toBe('review-r1');
    expect(regeneration['changeSetId']).toBe('cs-refund-1');
    expect(regeneration['revision']).toBe(1);
    expect(regeneration['annotations']).toEqual([
      {
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        quote: 'Refund by doubling non-negative amounts.',
        comment: 'Name the guard explicitly.',
        suggestion: 'Refund by doubling only non-negative amounts.',
      },
      {
        path: 'tools/refund-calc/real.js',
        startLine: 1,
        endLine: 1,
        quote: 'input.amount * 2',
        comment: 'Handle negative amounts before doubling.',
        suggestion: null,
      },
    ]);
    expect(regeneration['text']).toBe(
      [
        'Revise revision 1 of change set cs-refund-1.',
        'Address every annotation below. Unchanged files must stay unchanged.',
        '1. skills/refund-ops/SKILL.md:3-3',
        '   quote: "Refund by doubling non-negative amounts."',
        '   comment: Name the guard explicitly.',
        '   suggestion: Refund by doubling only non-negative amounts.',
        '2. tools/refund-calc/real.js:1-1',
        '   quote: "input.amount * 2"',
        '   comment: Handle negative amounts before doubling.',
      ].join('\n'),
    );

    const secondRead = await tools.execute(
      'review_task_feedback',
      { taskId: 'review-r1' },
      agent,
      actor,
    );
    expect(parse(secondRead)['regeneration']).toEqual(regeneration);
  });

  it('migrates annotations into revision 2 and regenerates only from open annotations', async () => {
    const { root } = await startServer();
    const tools = createToolRegistry();
    const agent = contextFor(root, 'agent-key');
    const actor = { profile: 'analysis', readOnly: false } as const;

    await tools.execute(
      'review_task_open',
      {
        id: 'review-r1',
        title: 'Artifact review: refund-ops 1.0.0',
        changeSetId: 'cs-refund-2',
        files: [
          {
            path: 'skills/refund-ops/SKILL.md',
            before: '# refund-ops\n\nRefund by doubling.\n',
            after: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
          },
          {
            path: 'tools/refund-calc/real.js',
            before: 'input.amount',
            after: 'input.amount * 2',
          },
        ],
      },
      agent,
      actor,
    );
    await tools.execute(
      'review_task_annotate',
      {
        taskId: 'review-r1',
        path: 'skills/refund-ops/SKILL.md',
        startLine: 3,
        endLine: 3,
        quote: 'Refund by doubling non-negative amounts.',
        body: 'Name the guard explicitly.',
      },
      agent,
      actor,
    );
    await tools.execute(
      'review_task_annotate',
      {
        taskId: 'review-r1',
        path: 'tools/refund-calc/real.js',
        startLine: 1,
        endLine: 1,
        quote: 'input.amount * 2',
        body: 'Handle negative amounts before doubling.',
      },
      agent,
      actor,
    );

    const revised = await tools.execute(
      'review_task_open',
      {
        id: 'review-r2',
        title: 'Artifact review: refund-ops 1.0.1',
        changeSetId: 'cs-refund-2',
        revision: 2,
        previousRevision: 1,
        files: [
          {
            path: 'skills/refund-ops/SKILL.md',
            before: '# refund-ops\n\nRefund by doubling non-negative amounts.\n',
            after: '# refund-ops\n\nRefund by doubling only non-negative amounts.\n',
          },
          {
            path: 'tools/refund-calc/real.js',
            before: 'input.amount',
            after: 'input.amount * 2',
          },
        ],
      },
      agent,
      actor,
    );
    expect(revised.isError).toBeUndefined();
    const review = parse(revised)['review'] as Record<string, unknown>;
    const annotations = review['annotations'] as Array<Record<string, unknown>>;
    expect(annotations.map((entry) => entry['status'])).toEqual(['orphaned', 'carried']);
    expect(annotations[0]?.['orphanReason']).toBe('quote-missing');
    expect(annotations[1]?.['carriedFrom']).toBe('ann_2');

    const beforeNewAnnotation = await tools.execute(
      'review_task_feedback',
      { taskId: 'review-r2' },
      agent,
      { profile: 'analysis', readOnly: true },
    );
    const emptyRegeneration = parse(beforeNewAnnotation)['regeneration'] as Record<string, unknown>;
    expect(emptyRegeneration['annotations']).toEqual([]);

    const fresh = await tools.execute(
      'review_task_annotate',
      {
        taskId: 'review-r2',
        path: 'tools/refund-calc/real.js',
        startLine: 1,
        endLine: 1,
        quote: 'input.amount * 2',
        body: 'Handle negative amounts before doubling.',
      },
      agent,
      actor,
    );
    expect(fresh.isError).toBeUndefined();

    const feedback = await tools.execute('review_task_feedback', { taskId: 'review-r2' }, agent, {
      profile: 'analysis',
      readOnly: true,
    });
    const regeneration = parse(feedback)['regeneration'] as Record<string, unknown>;
    expect(regeneration['revision']).toBe(2);
    const requested = regeneration['annotations'] as Array<Record<string, unknown>>;
    expect(requested).toEqual([
      {
        path: 'tools/refund-calc/real.js',
        startLine: 1,
        endLine: 1,
        quote: 'input.amount * 2',
        comment: 'Handle negative amounts before doubling.',
        suggestion: null,
      },
    ]);
    expect(String(regeneration['text'])).toContain('Revise revision 2 of change set cs-refund-2.');
  });

  it('refuses task creation for a viewer and for a missing key through the MCP tool', async () => {
    const { root, server } = await startServer();
    const tools = createToolRegistry();
    const actor = { profile: 'analysis', readOnly: false } as const;

    const viewer = await tools.execute(
      'review_task_open',
      { title: 'Viewer attempt', files: [{ path: 'a.ts', after: 'x' }] },
      contextFor(root, 'viewer-key'),
      actor,
    );
    expect(viewer.isError).toBe(true);
    expect(viewer.metadata).toEqual({ status: 403, code: 'E_HITL_FORBIDDEN' });

    const wrongKey = await tools.execute(
      'review_task_open',
      { title: 'Wrong key attempt', files: [{ path: 'a.ts', after: 'x' }] },
      contextFor(root, 'wrong-key'),
      actor,
    );
    expect(wrongKey.isError).toBe(true);
    expect(wrongKey.metadata).toEqual({ status: 403, code: null });

    const unauthenticated = new ToolContextImpl(new InMemoryGraphStore(), {
      hitl: new HitlBridge({ baseUrl: root }),
    });
    const missingKey = await tools.execute(
      'review_task_open',
      { title: 'Missing key attempt', files: [{ path: 'a.ts', after: 'x' }] },
      unauthenticated,
      actor,
    );
    expect(missingKey.isError).toBe(true);
    expect(missingKey.metadata).toEqual({ status: 401, code: null });
    expect(server.hitl.hub.list()).toHaveLength(0);
  });
});
