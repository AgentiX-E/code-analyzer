// @code-analyzer/core — Promise Timeout Utility

import { TimeoutError } from '../errors/hierarchy.js';

/**
 * Execute a promise with a timeout, rejecting if it does not settle in time.
 *
 * The timer handle is always assigned before it is cleared: the `Promise`
 * executor runs synchronously, so `setTimeout` has already returned by the time
 * `Promise.race` is awaited. Node's `setTimeout` always returns a truthy `Timeout`
 * object, and clearing an already-fired timer is a no-op, so the `finally` block
 * can clear unconditionally.
 *
 * @param promise - The promise to bound
 * @param ms - Timeout in milliseconds
 * @param timeoutMessage - Error message used when the timeout wins the race
 * @returns The resolved value of `promise`
 *
 * **The rejection is a `TimeoutError` (`CA_TIMEOUT_ERROR`) with the caller's message.** The message is the one every
 * caller already passed and printed; the code is what a host needs to tell an expired deadline from a crash, which a
 * bare `Error` could not say. `timeoutMs` travels in the context so a log line can state the budget that was exceeded.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(timeoutMessage, { timeoutMs: ms })), ms);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
