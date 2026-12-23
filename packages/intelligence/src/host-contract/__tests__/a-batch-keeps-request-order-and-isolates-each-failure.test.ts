// **A host integrating review, localization and indexing runs them over a change set, and one malformed request must
// not hide the other twenty-nine answers.** The batch method is the boundary's own orchestration: results come back in
// request order whatever the completion order, a failure is a value with a stable code rather than a rejected batch,
// and the provider is never called for a task whose envelope is not a contract call.

import { TimeoutError, UnsupportedLanguageError, withTimeout } from '@code-analyzer/core';
import { describe, expect, it } from 'vitest';

import {
  HOST_BATCH_ERROR_CODES,
  HostContractError,
  analyzeBatch,
  createReferenceProvider,
} from '../index.js';

import type { HostProvider } from '../index.js';

function delayingProvider(): HostProvider {
  const base = createReferenceProvider();
  return {
    ...base,
    async reviewPullRequest(request) {
      if (request.prNumber === 1) await new Promise((resolve) => setTimeout(resolve, 20));
      return base.reviewPullRequest(request);
    },
  };
}

describe('a batch keeps request order and isolates each failure', () => {
  it('returns outcomes in request order even when later requests finish first', async () => {
    const outcomes = await analyzeBatch(
      delayingProvider(),
      [
        { kind: 'review', request: { repository: 'acme/slow', prNumber: 1 } },
        { kind: 'review', request: { repository: 'acme/fast', prNumber: 2 } },
        { kind: 'localize', request: { repository: 'acme/fast', symptom: 'crash' } },
        { kind: 'index', request: { repository: 'acme/fast', files: [] } },
      ],
      { concurrency: 4 },
    );

    expect(outcomes.map((outcome) => [outcome.index, outcome.kind, outcome.ok])).toEqual([
      [0, 'review', true],
      [1, 'review', true],
      [2, 'localize', true],
      [3, 'index', true],
    ]);
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    const [first, second] = outcomes;
    if (
      first?.ok === true &&
      first.kind === 'review' &&
      second?.ok === true &&
      second.kind === 'review'
    ) {
      expect(first.result.repository).toBe('acme/slow');
      expect(second.result.repository).toBe('acme/fast');
    }
  });

  it('isolates a provider refusal, naming its stable code, beside a successful item', async () => {
    const outcomes = await analyzeBatch(createReferenceProvider(), [
      { kind: 'review', request: { repository: '' } },
      { kind: 'review', request: { repository: 'acme/fine' } },
    ]);

    expect(outcomes[0]).toEqual({
      ok: false,
      index: 0,
      kind: 'review',
      error: {
        code: 'E_CODE_ANALYZER_INPUT',
        message: 'repository must be a non-empty string',
      },
    });
    expect(outcomes[1]?.ok).toBe(true);
  });

  it('refuses malformed task envelopes per item without calling the provider', async () => {
    let calls = 0;
    const provider = createReferenceProvider();
    const counting: HostProvider = {
      ...provider,
      async reviewPullRequest(request) {
        calls += 1;
        return provider.reviewPullRequest(request);
      },
    };

    const outcomes = await analyzeBatch(counting, [
      null,
      { kind: 'explain', request: { repository: 'acme/x' } },
      { kind: 'review', request: null },
      { kind: 'review', request: { repository: 'acme/x' } },
    ] as never);

    expect(calls).toBe(1);
    expect(outcomes.map((outcome) => outcome.ok)).toEqual([false, false, false, true]);
    expect(outcomes.map((outcome) => (outcome.ok ? null : outcome.kind))).toEqual([
      null,
      null,
      null,
      null,
    ]);
    for (const outcome of outcomes.slice(0, 3)) {
      if (outcome.ok) throw new Error('expected failure');
      expect(outcome.error.code).toBe(HOST_BATCH_ERROR_CODES.input);
      expect(outcome.error.message.length).toBeGreaterThan(0);
    }
  });

  it('keeps the code of a foreign coded error and masks an uncoded throw as internal', async () => {
    const provider = createReferenceProvider();
    const throwing: HostProvider = {
      ...provider,
      async reviewPullRequest(request) {
        if (request.repository === 'acme/coded') {
          throw Object.assign(new Error('rate limited'), { code: 'CA_RATE_LIMIT_ERROR' });
        }
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error value
        if (request.repository === 'acme/codless') throw { toString: () => 'odd' };
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error value
        if (request.repository === 'acme/blank') throw { code: 42, message: '' };
        throw new HostContractError('E_CODE_ANALYZER_INPUT', 'bad request');
      },
      async localizeFault(request) {
        if (request.repository === 'acme/number') {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error value
          throw 42;
        }
        if (request.repository === 'acme/null') {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error value
          throw null;
        }
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error value
        throw 'plain failure';
      },
    };

    const outcomes = await analyzeBatch(throwing, [
      { kind: 'review', request: { repository: 'acme/coded' } },
      { kind: 'review', request: { repository: 'acme/codless' } },
      { kind: 'review', request: { repository: 'acme/blank' } },
      { kind: 'review', request: { repository: 'acme/host' } },
      { kind: 'localize', request: { repository: 'acme/plain' } },
      { kind: 'localize', request: { repository: 'acme/number' } },
      { kind: 'localize', request: { repository: 'acme/null' } },
    ]);

    expect(outcomes.map((outcome) => (outcome.ok ? 'ok' : outcome.error))).toEqual([
      { code: 'CA_RATE_LIMIT_ERROR', message: 'rate limited' },
      { code: HOST_BATCH_ERROR_CODES.internal, message: 'error object without a message' },
      { code: HOST_BATCH_ERROR_CODES.internal, message: 'error object without a message' },
      { code: 'E_CODE_ANALYZER_INPUT', message: 'bad request' },
      { code: HOST_BATCH_ERROR_CODES.internal, message: 'plain failure' },
      { code: HOST_BATCH_ERROR_CODES.internal, message: '42' },
      { code: HOST_BATCH_ERROR_CODES.internal, message: 'non-error failure' },
    ]);
  });

  it('reports the engine timeout and unsupported-language codes unchanged in the batch outcome', async () => {
    // **The two codes a host used to receive as `E_CODE_ANALYZER_INTERNAL`.** A deadline was a bare `Error` and a file
    // with no parser was dropped before anything could throw, so both reached a host with no code of their own. The
    // timeout now comes from the real `withTimeout`; the language refusal from the real class; the contract adds
    // nothing, it keeps what the engine threw.
    const provider = createReferenceProvider();
    const failing: HostProvider = {
      ...provider,
      async indexRepository() {
        return withTimeout(new Promise<never>(() => {}), 5, 'indexer exceeded its 5ms budget');
      },
      async localizeFault() {
        throw new UnsupportedLanguageError('no parser for language "pdf"', {
          language: 'pdf',
          filePath: 'docs/spec.pdf',
        });
      },
    };

    const outcomes = await analyzeBatch(failing, [
      { kind: 'index', request: { repository: 'acme/host', files: [] } },
      { kind: 'localize', request: { repository: 'acme/host', symptom: 'crash' } },
    ]);

    expect(outcomes).toEqual([
      {
        ok: false,
        index: 0,
        kind: 'index',
        error: { code: 'CA_TIMEOUT_ERROR', message: 'indexer exceeded its 5ms budget' },
      },
      {
        ok: false,
        index: 1,
        kind: 'localize',
        error: {
          code: 'CA_LANGUAGE_UNSUPPORTED',
          message: 'no parser for language "pdf"',
        },
      },
    ]);
    expect(new TimeoutError('x').code).toBe('CA_TIMEOUT_ERROR');
  });

  it('accepts an empty batch and refuses a non-array or an impossible concurrency', async () => {
    const provider = createReferenceProvider();
    await expect(analyzeBatch(provider, [])).resolves.toEqual([]);
    await expect(analyzeBatch(provider, null as never)).rejects.toMatchObject({
      code: 'E_CODE_ANALYZER_INPUT',
    });
    for (const concurrency of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(analyzeBatch(provider, [], { concurrency })).rejects.toMatchObject({
        code: 'E_CODE_ANALYZER_INPUT',
      });
    }
  });
});
