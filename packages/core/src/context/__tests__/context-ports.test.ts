// The context and feedback port contract: no-op defaults, frozen answers, and pass-through of a custom
// provider's result. Nothing here touches a store or a network; these are the behavioural promises the
// engine's optional context block will rely on.

import { describe, expect, it } from 'vitest';

import {
  EMPTY_CONTEXT,
  NOOP_CONTEXT_PROVIDER,
  NOOP_EXPERIENCE,
  NOOP_FEEDBACK_SINK,
  type ContextProvider,
  type ContextRequest,
  type ContextResult,
  type FeedbackEvent,
} from '../index.js';

const REQUEST: ContextRequest = {
  task: 'review.pull_request',
  text: 'src/load.ts',
  scope: { repository: 'acme/app', language: 'typescript' },
  budgetChars: 512,
};

describe('the no-op context provider', () => {
  it('answers with an empty, frozen block and no ids', async () => {
    expect(NOOP_CONTEXT_PROVIDER.name).toBe('none');
    const result = await NOOP_CONTEXT_PROVIDER.provide(REQUEST);
    expect(result).toBe(EMPTY_CONTEXT);
    expect(result.text).toBe('');
    expect(result.ids).toEqual([]);
    expect(result.provider).toBe('none');
    expect(result.decision).toBeUndefined();
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.ids)).toBe(true);
    expect(Object.isFrozen(NOOP_CONTEXT_PROVIDER)).toBe(true);
  });

  it('answers every call the same way regardless of the request or signal', async () => {
    const controller = new AbortController();
    const first = await NOOP_CONTEXT_PROVIDER.provide(
      { ...REQUEST, text: 'something else', budgetChars: 1 },
      controller.signal,
    );
    const second = await NOOP_CONTEXT_PROVIDER.provide({ ...REQUEST, task: 'qa.ask' });
    expect(first).toBe(EMPTY_CONTEXT);
    expect(second).toBe(EMPTY_CONTEXT);
  });

  it('honours an already-aborted signal by resolving rather than rejecting', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(NOOP_CONTEXT_PROVIDER.provide(REQUEST, controller.signal)).resolves.toBe(
      EMPTY_CONTEXT,
    );
  });
});

describe('the no-op feedback sink and experience pair', () => {
  const event: FeedbackEvent = {
    idempotencyKey: 'review:1:attempt:1',
    taskId: 'review:acme/app#1',
    task: 'review.pull_request',
    scope: { repository: 'acme/app' },
    kind: 'outcome',
    reasonCode: 'false-positive',
    knowledgeIds: ['rule-1'],
    payload: { path: 'src/load.ts', line: 4 },
    trustCeiling: 0.5,
    actor: { type: 'reviewer', idHash: 'abc123' },
  };

  it('records any feedback event and resolves without keeping it', async () => {
    expect(NOOP_FEEDBACK_SINK.name).toBe('none');
    await expect(NOOP_FEEDBACK_SINK.record(event)).resolves.toBeUndefined();
    await expect(
      NOOP_FEEDBACK_SINK.record({ ...event, idempotencyKey: 'second' }),
    ).resolves.toBeUndefined();
    expect(Object.isFrozen(NOOP_FEEDBACK_SINK)).toBe(true);
  });

  it('pairs both ports under stable names', () => {
    expect(NOOP_EXPERIENCE.context).toBe(NOOP_CONTEXT_PROVIDER);
    expect(NOOP_EXPERIENCE.feedback).toBe(NOOP_FEEDBACK_SINK);
    expect(Object.isFrozen(NOOP_EXPERIENCE)).toBe(true);
  });
});

describe('a host-supplied provider is called through the port unchanged', () => {
  it('receives the request and signal verbatim and its result is returned as given', async () => {
    const seen: ContextRequest[] = [];
    let seenSignal: AbortSignal | undefined;
    const provider: ContextProvider = {
      name: 'test-memory',
      async provide(request, signal) {
        seen.push(request);
        seenSignal = signal;
        const result: ContextResult = {
          text: '<host_context source="test-memory">prior rule</host_context>',
          ids: ['k-1', 'k-2'],
          decision: 'served',
          provider: 'test-memory',
        };
        return result;
      },
    };
    const controller = new AbortController();
    const result = await provider.provide(REQUEST, controller.signal);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(REQUEST);
    expect(seenSignal).toBe(controller.signal);
    expect(result).toEqual({
      text: '<host_context source="test-memory">prior rule</host_context>',
      ids: ['k-1', 'k-2'],
      decision: 'served',
      provider: 'test-memory',
    });
  });
});
