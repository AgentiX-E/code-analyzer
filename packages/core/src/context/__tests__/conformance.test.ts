// The host-port conformance check: a host adapter lives outside this repository, so the port contract is
// checkable from outside too. An in-memory provider and sink pass every rule; each rule has a negative control
// that fails it and only it, so a report names the rule an adapter breaks instead of returning a boolean.

import { describe, expect, it } from 'vitest';

import {
  CONFORMANCE_PROBE_PREFIX,
  DEFAULT_CONFORMANCE_TIMEOUT_MS,
  NOOP_CONTEXT_PROVIDER,
  NOOP_FEEDBACK_SINK,
  checkContextProvider,
  checkFeedbackSink,
  type ContextProvider,
  type ContextResult,
  type FeedbackEvent,
  type FeedbackSink,
} from '../index.js';

interface Entry {
  readonly id: string;
  readonly text: string;
}

/** A small in-memory provider: entries mentioning the query's first word are rendered and clipped to budget. */
function inMemoryProvider(entries: readonly Entry[]): ContextProvider {
  return {
    name: 'in-memory',
    async provide(request) {
      const word = (request.text.split(/\s+/u)[0] ?? '').toLowerCase();
      const matched = entries.filter((entry) => entry.text.toLowerCase().includes(word));
      const rendered = matched
        .map((entry) => entry.text)
        .join('\n')
        .slice(0, Math.max(0, request.budgetChars));
      return {
        text: rendered,
        ids: rendered.length === 0 ? [] : matched.map((entry) => entry.id),
        decision: rendered.length === 0 ? 'empty' : 'served',
        provider: 'in-memory',
      };
    },
  };
}

/** A sink that keeps events in a list, and ignores a key it has already seen. */
function inMemorySink(): FeedbackSink & { readonly kept: FeedbackEvent[] } {
  const kept: FeedbackEvent[] = [];
  const keys = new Set<string>();
  return {
    name: 'in-memory-sink',
    kept,
    async record(event) {
      if (keys.has(event.idempotencyKey)) return;
      keys.add(event.idempotencyKey);
      kept.push(event);
    },
  };
}

function providerReturning(result: unknown, name = 'probe'): ContextProvider {
  return {
    name,
    provide: async () => result as ContextResult,
  };
}

function checksOf(report: {
  checks: readonly { name: string; passed: boolean }[];
}): Record<string, boolean> {
  return Object.fromEntries(report.checks.map((check) => [check.name, check.passed]));
}

describe('checkContextProvider', () => {
  it('passes an in-memory provider and names every rule it checked', async () => {
    const provider = inMemoryProvider([{ id: 'rule-1', text: 'conformance probe rule text' }]);
    const report = await checkContextProvider(provider);
    expect(report.port).toBe('context');
    expect(report.name).toBe('in-memory');
    expect(report.passed).toBe(true);
    expect(report.checks.map((check) => check.name)).toEqual([
      'named',
      'answers-within-timeout',
      'respects-budget',
      'ids-are-non-empty-strings',
      'ids-cite-text',
      'provider-matches-name',
    ]);
    expect(report.checks.every((check) => check.detail.length > 0)).toBe(true);
    expect(CONFORMANCE_PROBE_PREFIX).toBe('conformance');
  });

  it('passes the no-op provider, whose name and empty text satisfy the same rules', async () => {
    const report = await checkContextProvider(NOOP_CONTEXT_PROVIDER);
    expect(report.passed).toBe(true);
    expect(report.checks.find((check) => check.name === 'ids-cite-text')?.detail).toBe(
      'no ids were cited',
    );
  });

  it('fails only the name rule for a name outside the receipt alphabet', async () => {
    const provider = providerReturning({ text: 'x', ids: [], provider: 'bad name!' }, 'bad name!');
    const report = await checkContextProvider(provider);
    expect(report.name).toBe('unnamed');
    expect(checksOf(report)).toEqual({
      named: false,
      'answers-within-timeout': true,
      'respects-budget': false,
      'ids-are-non-empty-strings': true,
      'ids-cite-text': true,
      'provider-matches-name': true,
    });
  });

  it('rejects a non-string name without throwing', async () => {
    const provider = providerReturning(
      { text: 'x', ids: [], provider: 'other' },
      42 as unknown as string,
    );
    const report = await checkContextProvider(provider);
    expect(checksOf(report)['named']).toBe(false);
    expect(checksOf(report)['provider-matches-name']).toBe(false);
  });

  it('fails the dependent rules when the provider throws a non-Error', async () => {
    const provider: ContextProvider = {
      name: 'thrower',
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      provide: () => Promise.reject('not an error object'),
    };
    const report = await checkContextProvider(provider);
    expect(report.passed).toBe(false);
    expect(checksOf(report)).toEqual({
      named: true,
      'answers-within-timeout': false,
      'respects-budget': false,
      'ids-are-non-empty-strings': false,
      'ids-cite-text': false,
      'provider-matches-name': false,
    });
    expect(report.checks.find((check) => check.name === 'answers-within-timeout')?.detail).toBe(
      'not an error object',
    );
  });

  it('fails within the timeout when the provider never answers', async () => {
    const provider: ContextProvider = {
      name: 'hang',
      provide: () => new Promise<ContextResult>(() => undefined),
    };
    const report = await checkContextProvider(provider, { timeoutMs: 20 });
    expect(checksOf(report)['answers-within-timeout']).toBe(false);
    expect(
      report.checks.find((check) => check.name === 'answers-within-timeout')?.detail,
    ).toContain('no answer within 20 ms');
    expect(DEFAULT_CONFORMANCE_TIMEOUT_MS).toBe(2000);
  });

  it('rejects a non-object result and an ids field that is not an array', async () => {
    const nonObject = await checkContextProvider(providerReturning(null));
    expect(checksOf(nonObject)['answers-within-timeout']).toBe(false);
    const nonArray = await checkContextProvider(
      providerReturning({ text: 'x', ids: 'a', provider: 'probe' }),
    );
    expect(nonArray.checks.find((check) => check.name === 'answers-within-timeout')?.detail).toBe(
      'result must be an object with a string text and an array ids',
    );
    const wrongType = await checkContextProvider(providerReturning({ ids: [] }));
    expect(checksOf(wrongType)['answers-within-timeout']).toBe(false);
  });

  it('fails the budget rule when a 64-character or zero-character budget is exceeded', async () => {
    const over = await checkContextProvider(
      providerReturning({ text: 'x'.repeat(65), ids: [], provider: 'probe' }),
    );
    expect(checksOf(over)).toMatchObject({
      'answers-within-timeout': true,
      'respects-budget': false,
    });
    const zero = await checkContextProvider(
      providerReturning({ text: 'still here', ids: [], provider: 'probe' }),
    );
    expect(checksOf(zero)['respects-budget']).toBe(false);
    const notText = await checkContextProvider(providerReturning({ ids: [] }, 'probe'));
    expect(checksOf(notText)['respects-budget']).toBe(false);
  });

  it('fails the id rules for empty ids and for ids cited without text', async () => {
    const badIds = await checkContextProvider(
      providerReturning({ text: 'x', ids: ['a', ''], provider: 'probe' }),
    );
    expect(checksOf(badIds)).toMatchObject({
      'ids-are-non-empty-strings': false,
      'ids-cite-text': true,
    });
    const uncited = await checkContextProvider(
      providerReturning({ text: 'x', ids: [7], provider: 'probe' }),
    );
    expect(checksOf(uncited)['ids-are-non-empty-strings']).toBe(false);
    const cited = await checkContextProvider(
      providerReturning({ text: '', ids: ['a'], provider: 'probe' }),
    );
    expect(checksOf(cited)).toMatchObject({
      'ids-are-non-empty-strings': true,
      'ids-cite-text': false,
    });
    expect(cited.checks.find((check) => check.name === 'ids-cite-text')?.detail).toBe(
      'ids were cited but no text was returned',
    );
  });

  it('fails only the provider-name rule when result.provider disagrees with provider.name', async () => {
    const report = await checkContextProvider(
      providerReturning({ text: 'x', ids: ['a'], provider: 'someone-else' }),
    );
    expect(checksOf(report)).toMatchObject({
      'provider-matches-name': false,
      'ids-cite-text': true,
    });
  });
});

describe('checkFeedbackSink', () => {
  it('passes an in-memory sink, keeps one copy of a redelivered key and accepts every kind', async () => {
    const sink = inMemorySink();
    const report = await checkFeedbackSink(sink);
    expect(report.port).toBe('feedback');
    expect(report.name).toBe('in-memory-sink');
    expect(report.passed).toBe(true);
    expect(report.checks.map((check) => check.name)).toEqual([
      'named',
      'accepts-minimal-event',
      'accepts-every-kind',
      'idempotent-redelivery',
    ]);
    // The probes carry the conformance prefix and the redelivered key was kept once.
    expect(sink.kept.every((event) => event.taskId.startsWith(CONFORMANCE_PROBE_PREFIX))).toBe(
      true,
    );
    const ratingKeys = sink.kept
      .filter((event) => event.kind === 'rating')
      .map((event) => event.idempotencyKey);
    expect(new Set(ratingKeys).size).toBe(ratingKeys.length);
  });

  it('passes the no-op sink', async () => {
    const report = await checkFeedbackSink(NOOP_FEEDBACK_SINK);
    expect(report.passed).toBe(true);
    expect(report.checks.find((check) => check.name === 'accepts-every-kind')?.detail).toBe(
      'all 6 kinds resolved',
    );
  });

  it('rejects an unnamed sink and a non-string name', async () => {
    const unnamed: FeedbackSink = { name: '', record: async () => undefined };
    expect(checksOf(await checkFeedbackSink(unnamed))['named']).toBe(false);
    const numeric: FeedbackSink = { name: 9 as unknown as string, record: async () => undefined };
    const report = await checkFeedbackSink(numeric);
    expect(checksOf(report)['named']).toBe(false);
    expect(report.name).toBe('unnamed');
  });

  it('names the kind a sink refuses', async () => {
    const sink: FeedbackSink = {
      name: 'partial',
      record: (event) =>
        event.kind === 'clarification'
          ? Promise.reject(new Error('unknown kind'))
          : Promise.resolve(),
    };
    const report = await checkFeedbackSink(sink);
    expect(checksOf(report)).toEqual({
      named: true,
      'accepts-minimal-event': true,
      'accepts-every-kind': false,
      'idempotent-redelivery': true,
    });
    expect(report.checks.find((check) => check.name === 'accepts-every-kind')?.detail).toBe(
      'kind clarification failed: unknown kind',
    );
  });

  it('fails every check when the sink rejects everything with a non-Error', async () => {
    const sink: FeedbackSink = {
      name: 'closed',
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      record: () => Promise.reject('closed for maintenance'),
    };
    const report = await checkFeedbackSink(sink);
    expect(checksOf(report)).toEqual({
      named: true,
      'accepts-minimal-event': false,
      'accepts-every-kind': false,
      'idempotent-redelivery': false,
    });
    expect(report.checks.find((check) => check.name === 'idempotent-redelivery')?.detail).toContain(
      'closed for maintenance',
    );
  });

  it('fails the redelivery rule when a second delivery of the same key errors', async () => {
    const seen = new Set<string>();
    const sink: FeedbackSink = {
      name: 'one-shot',
      record: (event) => {
        if (seen.has(event.idempotencyKey)) return Promise.reject(new Error('duplicate key'));
        seen.add(event.idempotencyKey);
        return Promise.resolve();
      },
    };
    const report = await checkFeedbackSink(sink);
    expect(checksOf(report)).toMatchObject({
      'accepts-every-kind': true,
      'idempotent-redelivery': false,
    });
    expect(report.checks.find((check) => check.name === 'idempotent-redelivery')?.detail).toBe(
      'a repeated idempotency key failed: duplicate key',
    );
  });

  it('fails within the timeout when the sink never settles', async () => {
    const sink: FeedbackSink = {
      name: 'stalled',
      record: () => new Promise<void>(() => undefined),
    };
    const report = await checkFeedbackSink(sink, { timeoutMs: 20 });
    expect(checksOf(report)).toMatchObject({
      'accepts-minimal-event': false,
      'accepts-every-kind': false,
      'idempotent-redelivery': false,
    });
    expect(report.checks.find((check) => check.name === 'accepts-minimal-event')?.detail).toBe(
      'no answer within 20 ms',
    );
  });
});
