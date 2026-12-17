// @code-analyzer/server — HITL protocol hub tests

import { describe, it, expect } from 'vitest';

import { HitlHub, statusForHitlCode } from '../hitl/hub.js';
import { HITL_ERRORS, HitlError } from '../hitl/types.js';

import type { HitlEvent, HitlTaskOpenInput } from '../hitl/types.js';

function openBasic(hub: HitlHub, input: Partial<HitlTaskOpenInput> = {}) {
  return hub.open({
    id: input.id ?? 'hitl_test',
    kind: input.kind ?? 'signoff',
    title: input.title ?? 'Approve deploy',
    ...input,
  });
}

async function codeOf(operation: () => unknown): Promise<string | null> {
  try {
    await operation();
    return null;
  } catch (error) {
    return error instanceof HitlError ? error.code : `NOT_HITL:${String(error)}`;
  }
}

describe('HitlHub — task lifecycle', () => {
  it('opens a task with the three AG-UI cold-start events and dense per-task ids', () => {
    const hub = new HitlHub();
    const first = openBasic(hub, { id: 'task-a', at: 10 });
    const second = openBasic(hub, { id: 'task-b', at: 20 });

    expect(first.status).toBe('open');
    expect(first.revision).toBe(1);
    expect(first.requestedBy).toBeNull();
    expect(first.answer).toBeNull();
    expect(second.id).toBe('task-b');

    const firstEvents = hub.eventsOf('task-a');
    expect(firstEvents.map((event) => [event.id, event.type])).toEqual([
      [1, 'RUN_STARTED'],
      [2, 'STATE_SNAPSHOT'],
      [3, 'CUSTOM'],
    ]);
    expect(firstEvents[2]?.['name']).toBe('on_interrupt');
    expect(hub.eventsOf('task-b').map((event) => event.id)).toEqual([1, 2, 3]);
    expect(hub.eventsOf('task-a', { after: 2 }).map((event) => event.id)).toEqual([3]);
  });

  it('defaults ids, titles, binding, prompt, schema and assignment', () => {
    const hub = new HitlHub();
    const first = hub.open({ kind: 'ask' });
    const second = hub.open({ kind: 'release' });

    expect(first.id).toBe('hitl_0001');
    expect(second.id).toBe('hitl_0002');
    expect(first.title).toBe('ask');
    expect(first.binding).toEqual({});
    expect(first.prompt).toEqual({});
    expect(first.assignment).toEqual({});
    expect(first.decisionSchema).toEqual({
      allowed: ['approve', 'reject'],
      reasonRequiredFor: ['reject'],
      annotationsRequiredFor: [],
      approvalVerdicts: ['approve'],
    });
    const custom = hub.open({
      kind: 'ask',
      binding: { artifact: 'a1' },
      prompt: { question: 'ship?' },
      subjectDigest: 'sha256:abc',
      revision: 4,
      expiresAt: 99,
    });
    expect(custom.binding).toEqual({ artifact: 'a1' });
    expect(custom.prompt).toEqual({ question: 'ship?' });
    expect(custom.subjectDigest).toBe('sha256:abc');
    expect(custom.revision).toBe(4);
    expect(custom.expiresAt).toBe(99);
  });

  it('refuses an unknown kind, a duplicate id and exposes a cloned public task', () => {
    const hub = new HitlHub();
    expect(() => hub.open({ kind: 'bogus' as HitlTaskOpenInput['kind'] })).toThrow(
      /unknown HITL kind/,
    );
    const task = openBasic(hub);
    expect(() => hub.open({ id: task.id, kind: 'signoff' })).toThrow(/already exists/);
    const publicTask = hub.get(task.id);
    publicTask.title = 'mutated';
    expect(hub.get(task.id).title).toBe('Approve deploy');
  });

  it('lists tasks by status and kind and throws a named error for an unknown task', async () => {
    const hub = new HitlHub();
    openBasic(hub, { id: 'a', kind: 'ask' });
    openBasic(hub, { id: 'b', kind: 'release' });
    expect(hub.list().map((task) => task.id)).toEqual(['a', 'b']);
    expect(hub.list({ kind: 'release' }).map((task) => task.id)).toEqual(['b']);
    expect(hub.list({ status: 'answered' })).toEqual([]);
    expect(hub.list({ status: 'open', kind: 'ask' }).map((task) => task.id)).toEqual(['a']);
    expect(await codeOf(() => hub.get('missing'))).toBe(HITL_ERRORS.TASK_UNKNOWN);
    expect(await codeOf(() => hub.eventsOf('missing'))).toBe(HITL_ERRORS.TASK_UNKNOWN);
    expect(await codeOf(() => hub.subscribe('missing', () => undefined))).toBe(
      HITL_ERRORS.TASK_UNKNOWN,
    );
  });

  it('emits a null at for an unopened task id and starts its log at one', () => {
    const hub = new HitlHub();
    const event = hub.emit('raw-task', 'STATE_DELTA');
    expect(event.id).toBe(1);
    expect(event.at).toBeNull();
    expect(hub.events.get('raw-task')).toHaveLength(1);
  });

  it('delivers live events to subscribers and stops after unsubscribe', () => {
    const hub = new HitlHub();
    const seen: HitlEvent[] = [];
    openBasic(hub, { id: 'live' });
    const unsubscribe = hub.subscribe('live', (event) => seen.push(event));
    hub.emit('live', 'STATE_DELTA', { patch: [], at: 5 });
    unsubscribe();
    hub.emit('live', 'RUN_FINISHED', { result: 'cancelled' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.type).toBe('STATE_DELTA');
    expect(seen[0]?.at).toBe(5);
  });

  it('maps every protocol error code to an HTTP status', () => {
    expect(statusForHitlCode(HITL_ERRORS.TASK_UNKNOWN)).toBe(404);
    expect(statusForHitlCode(HITL_ERRORS.CLOSED)).toBe(409);
    expect(statusForHitlCode(HITL_ERRORS.REVISION_CONFLICT)).toBe(409);
    expect(statusForHitlCode(HITL_ERRORS.ANSWER_INVALID)).toBe(400);
    expect(statusForHitlCode(HITL_ERRORS.ANSWER_CONFLICT)).toBe(409);
    expect(statusForHitlCode(HITL_ERRORS.SELF_APPROVAL)).toBe(403);
    expect(statusForHitlCode(HITL_ERRORS.EXPIRED)).toBe(410);
    expect(statusForHitlCode(HITL_ERRORS.NOT_ASSIGNED)).toBe(403);
    expect(statusForHitlCode('E_SOMETHING_ELSE')).toBe(400);
  });
});

describe('HitlHub — answer transaction', () => {
  it('commits an answer once and publishes STATE_DELTA, CUSTOM(on_answer), RUN_FINISHED', async () => {
    const hub = new HitlHub();
    openBasic(hub, { id: 'answer-me', at: 1 });
    const result = await hub.answer('answer-me', {
      answerId: 'a1',
      revision: 1,
      verdict: 'approve',
      by: 'human:bob',
      at: 50,
      payload: { note: 'ok' },
      comments: [{ body: 'ship it' }],
      annotations: [],
    });

    expect(result).toMatchObject({ duplicate: false, accepted: true, open: false });
    expect(result.task.status).toBe('answered');
    expect(result.task.answer?.by).toBe('human:bob');
    expect(result.task.answer?.reason).toBeNull();
    expect(result.task.approvals).toEqual([]);
    const events = hub.eventsOf('answer-me').slice(3);
    expect(events.map((event) => event.type)).toEqual(['STATE_DELTA', 'CUSTOM', 'RUN_FINISHED']);
    expect(events[1]?.['name']).toBe('on_answer');
    expect(events[2]?.['result']).toBe('approve');
  });

  it('treats an identical replay as a duplicate and a changed payload as a conflict', async () => {
    const hub = new HitlHub();
    openBasic(hub, { id: 'idempotent' });
    const body = { answerId: 'same', revision: 1, verdict: 'approve', by: 'human:a', at: 3 };
    const first = await hub.answer('idempotent', body);
    const replay = await hub.answer('idempotent', body);
    expect(first.duplicate).toBe(false);
    expect(replay).toMatchObject({ duplicate: true, accepted: true, open: false });
    expect(
      await codeOf(() =>
        hub.answer('idempotent', { ...body, verdict: 'reject', reason: 'changed' }),
      ),
    ).toBe(HITL_ERRORS.ANSWER_CONFLICT);
  });

  it('refuses each malformed answer field with a named code', async () => {
    const hub = new HitlHub();
    openBasic(hub, { id: 'validation' });
    expect(await codeOf(() => hub.answer('unknown-task', {}))).toBe(HITL_ERRORS.TASK_UNKNOWN);
    expect(await codeOf(() => hub.answer('validation', null))).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(await codeOf(() => hub.answer('validation', { answerId: '' }))).toBe(
      HITL_ERRORS.ANSWER_INVALID,
    );
    expect(
      await codeOf(() => hub.answer('validation', { answerId: 'a', annotations: 'nope' })),
    ).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(await codeOf(() => hub.answer('validation', { answerId: 'a', comments: {} }))).toBe(
      HITL_ERRORS.ANSWER_INVALID,
    );
    expect(await codeOf(() => hub.answer('validation', { answerId: 'a', payload: [] }))).toBe(
      HITL_ERRORS.ANSWER_INVALID,
    );
    expect(
      await codeOf(() =>
        hub.answer('validation', {
          answerId: 'a',
          revision: 1,
          verdict: 'approve',
          by: '',
        }),
      ),
    ).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(
      await codeOf(() =>
        hub.answer('validation', {
          answerId: 'b',
          revision: 2,
          verdict: 'approve',
          by: 'human:a',
        }),
      ),
    ).toBe(HITL_ERRORS.REVISION_CONFLICT);
    expect(await codeOf(() => hub.answer('validation', { answerId: 'undefined-fields' }))).toBe(
      HITL_ERRORS.REVISION_CONFLICT,
    );
    expect(
      await codeOf(() =>
        hub.answer('validation', {
          answerId: 'c',
          revision: 1,
          verdict: 'approve',
          by: 'human:a',
        }),
      ),
    ).toBeNull();
    expect(
      await codeOf(() =>
        hub.answer('validation', {
          answerId: 'd',
          revision: 1,
          verdict: 'approve',
          by: 'human:a',
        }),
      ),
    ).toBe(HITL_ERRORS.CLOSED);
  });

  it('enforces verdict schema, reason, annotation requirement and self-approval policy', async () => {
    const hub = new HitlHub();
    openBasic(hub, {
      id: 'policy',
      requestedBy: 'agent:planner',
      assignment: { forbids: true, forbidSelf: true, approvers: ['human:alice'] },
      decisionSchema: {
        allowed: ['approve', 'reject', 'request-changes'],
        reasonRequiredFor: ['reject'],
        annotationsRequiredFor: ['request-changes'],
        approvalVerdicts: ['approve'],
      },
    });
    const base = { answerId: 'x', revision: 1, by: 'human:alice', at: 1 };
    expect(await codeOf(() => hub.answer('policy', { ...base, verdict: 'nope' }))).toBe(
      HITL_ERRORS.ANSWER_INVALID,
    );
    expect(await codeOf(() => hub.answer('policy', { ...base, verdict: 'reject' }))).toBe(
      HITL_ERRORS.ANSWER_INVALID,
    );
    expect(
      await codeOf(() => hub.answer('policy', { ...base, verdict: 'reject', reason: '   ' })),
    ).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(await codeOf(() => hub.answer('policy', { ...base, verdict: 'request-changes' }))).toBe(
      HITL_ERRORS.ANSWER_INVALID,
    );
    expect(
      await codeOf(() =>
        hub.answer('policy', {
          ...base,
          by: 'agent:planner',
          verdict: 'approve',
        }),
      ),
    ).toBe(HITL_ERRORS.SELF_APPROVAL);
    expect(
      await codeOf(() =>
        hub.answer('policy', {
          ...base,
          by: 'mallory',
          verdict: 'approve',
        }),
      ),
    ).toBe(HITL_ERRORS.NOT_ASSIGNED);
    const accepted = await hub.answer('policy', {
      ...base,
      verdict: 'reject',
      reason: 'missing test',
    });
    expect(accepted.task.answer?.reason).toBe('missing test');
  });

  it('expires a task at the deadline and never reopens it', async () => {
    const hub = new HitlHub();
    openBasic(hub, { id: 'expiring', expiresAt: 100 });
    const expired = await codeOf(() =>
      hub.answer('expiring', {
        answerId: 'late',
        revision: 1,
        verdict: 'approve',
        by: 'human:a',
        at: 5000,
      }),
    );
    expect(expired).toBe(HITL_ERRORS.EXPIRED);
    expect(hub.get('expiring').status).toBe('expired');
    expect(
      hub
        .eventsOf('expiring')
        .slice(-2)
        .map((event) => event.type),
    ).toEqual(['STATE_DELTA', 'RUN_FINISHED']);
    expect(
      await codeOf(() =>
        hub.answer('expiring', {
          answerId: 'later',
          revision: 1,
          verdict: 'approve',
          by: 'human:a',
          at: 1,
        }),
      ),
    ).toBe(HITL_ERRORS.CLOSED);
  });

  it('commits a quorum only when distinct approvers reach the minimum', async () => {
    const hub = new HitlHub();
    openBasic(hub, {
      id: 'quorum',
      assignment: { minApprovers: 2 },
    });
    const first = await hub.answer('quorum', {
      answerId: 'q1',
      revision: 1,
      verdict: 'approve',
      by: 'human:alice',
      at: 10,
    });
    expect(first).toMatchObject({
      duplicate: false,
      open: true,
      quorum: { have: 1, need: 2 },
    });
    const repeat = await hub.answer('quorum', {
      answerId: 'q1-second-id',
      revision: 1,
      verdict: 'approve',
      by: 'human:alice',
      at: 11,
    });
    expect(repeat.quorum).toEqual({ have: 1, need: 2 });
    const done = await hub.answer('quorum', {
      answerId: 'q2',
      revision: 1,
      verdict: 'approve',
      by: 'human:bob',
      at: 12,
    });
    expect(done.open).toBe(false);
    expect(done.task.answer?.approvals).toEqual([
      { by: 'human:alice', answerId: 'q1', at: 10 },
      { by: 'human:bob', answerId: 'q2', at: 12 },
    ]);
  });

  it('lets a decision listener refuse an answer without committing anything', async () => {
    const seen: string[] = [];
    const hub = new HitlHub({
      onDecision: async (task, answer) => {
        seen.push(`${task.id}:${answer.answerId}`);
        throw new HitlError(HITL_ERRORS.ANSWER_INVALID, 'review refused');
      },
    });
    openBasic(hub, { id: 'listener' });
    expect(
      await codeOf(() =>
        hub.answer('listener', {
          answerId: 'a1',
          revision: 1,
          verdict: 'approve',
          by: 'human:a',
        }),
      ),
    ).toBe(HITL_ERRORS.ANSWER_INVALID);
    expect(seen).toEqual(['listener:a1']);
    expect(hub.get('listener').status).toBe('open');
    expect(hub.get('listener').answer).toBeNull();
    expect(hub.eventsOf('listener')).toHaveLength(3);
  });

  it('coerces an absent at to zero and accepts non-string reason as null', async () => {
    const hub = new HitlHub();
    openBasic(hub, { id: 'coerce' });
    const result = await hub.answer('coerce', {
      answerId: 'c1',
      revision: 1,
      verdict: 'approve',
      by: 'human:a',
      at: 'not-a-number',
      reason: 42,
    });
    expect(result.task.answer?.at).toBe(0);
    expect(result.task.answer?.reason).toBeNull();
  });
});

describe('HitlHub — cancellation', () => {
  it('cancels an open task, records the reason and closes it to answers', async () => {
    const hub = new HitlHub();
    openBasic(hub, { id: 'cancel-me' });
    const cancelled = hub.cancel('cancel-me', { by: 'human:a', reason: 'never mind', at: 30 });
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelReason).toEqual({ by: 'human:a', reason: 'never mind' });
    expect(
      hub
        .eventsOf('cancel-me')
        .slice(-2)
        .map((event) => event.type),
    ).toEqual(['STATE_DELTA', 'RUN_FINISHED']);
    expect(
      await codeOf(() =>
        hub.answer('cancel-me', {
          answerId: 'a',
          revision: 1,
          verdict: 'approve',
          by: 'human:a',
        }),
      ),
    ).toBe(HITL_ERRORS.CLOSED);
    expect(await codeOf(() => hub.cancel('cancel-me', {}))).toBe(HITL_ERRORS.CLOSED);
  });

  it('refuses unknown tasks and non-string cancel fields, and allows an empty cancel body', () => {
    const hub = new HitlHub();
    expect(() => hub.cancel('missing')).toThrow(HitlError);
    openBasic(hub, { id: 'empty-cancel' });
    expect(() => hub.cancel('empty-cancel', { by: 4 })).toThrow(/by must be a string/);
    expect(() => hub.cancel('empty-cancel', { reason: 4 })).toThrow(/reason must be a string/);
    const task = hub.cancel('empty-cancel', null);
    expect(task.cancelReason).toEqual({ by: null, reason: null });
  });
});
