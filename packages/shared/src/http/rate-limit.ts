// @code-analyzer/shared — Retry-After arithmetic, bounded backoff and request pacing
//
// **Why this is one small module and not a setTimeout in three catch blocks.** Three outbound clients in this
// repository wait on a provider that has asked them to slow down - the LLM transport (`review/llm/provider.ts`), the
// embedding endpoint (`analyzer/.../embed-api.ts`) and the reranker (`search/rerank.ts`). Every one of them has to
// answer the same two questions the same way:
//
//   1. **How long did the provider ask us to wait?** `Retry-After` is either a number of seconds or an HTTP date, both
//      appear in the wild, and reading the wrong one turns a courtesy into a retry storm: a date read as `NaN` waits
//      zero milliseconds, and `Retry-After: 30` read as 30 seconds when the caller expects milliseconds (or the
//      reverse) is the same defect with a different sign.
//   2. **How long do we wait when there is no header?** Exponential from a one-second base, capped, with **jitter
//      removed downward** rather than added - so a retry never waits longer than its cap, and a fleet of workers
//      that were all refused in the same minute does not come back in the same second.
//
// **A 429 is a delay, not an answer.** A provider that refused a request because of a per-minute window is reachable;
// treating the refusal as an unavailable backend or a failed review converts a rate limiter into a measurement of
// the rate limiter. The arithmetic lives here so the three callers cannot drift apart on it, and the clock, sleep and
// random source are injectable so a test can assert the schedule without waiting a minute or stubbing a timer.

/** The default base of the exponential schedule: one second, the usual width of a single refusal. */
export const DEFAULT_BACKOFF_BASE_MS = 1_000;
/** The default ceiling for a single wait, so a provider's hour-long header cannot turn one call into an hour. */
export const DEFAULT_BACKOFF_CAP_MS = 30_000;

/**
 * **The wait a `Retry-After` header asks for, in milliseconds - or `null` when it asks for nothing legible.**
 *
 * `now` is passed in rather than read from the clock, because a date branch tested against `Date.now()` is a test
 * whose answer depends on the day it runs - and a test for the date branch that has to wait thirty seconds is a test
 * nobody runs.
 *
 * Delta-seconds are matched first and strictly: `Number(' 30 ') === 30` but `Date.parse('30')` is a real instant in
 * some engines, and only `/^\d+$/` says the header is an interval rather than a date. An empty string, a negative
 * value, a decimal and a date in the past all answer `null`, `null`, `null` and zero respectively - the first three
 * because no legible instruction was given (`null` lets the caller fall back to its own backoff instead of waiting
 * zero), and the last because "retry at a moment that has passed" means "now", and a negative sleep is not a wait.
 */
export function parseRetryAfterMs(
  header: string | null | undefined,
  now: number = Date.now(),
): number | null {
  const text = String(header ?? '').trim();
  if (text === '') return null;
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  // A numeric string that is not a non-negative integer (a decimal or a negative value) is neither a delta-seconds
  // instruction nor a date. It must not reach `Date.parse`, which reads `1.5` as the fifth of January.
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return null;
  const at = Date.parse(text);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - now);
}

/** Options for {@link exponentialBackoffMs}. Every field has a default so a caller states only what it changes. */
export interface BackoffOptions {
  /** The first wait, doubled per attempt. Defaults to {@link DEFAULT_BACKOFF_BASE_MS}. */
  baseMs?: number;
  /** The longest wait the schedule may produce. Defaults to {@link DEFAULT_BACKOFF_CAP_MS}. */
  capMs?: number;
  /** The fraction of the wait that may be removed at random, in `0..1`. Defaults to `0` (exact schedule). */
  jitter?: number;
  /** The random source, injectable so the jittered schedule is testable without asserting a random number. */
  random?: () => number;
}

/**
 * **The exponential wait when no usable `Retry-After` says otherwise.**
 *
 * `attempt` is zero-based: attempt `0` waits `baseMs`, attempt `1` waits `2 * baseMs`, and the result is clamped to
 * `capMs`. A non-finite or negative attempt is treated as `0`, because `2 ** NaN` is `NaN` and `Math.min(cap, NaN)`
 * is `NaN` - which `setTimeout` turns into an immediate retry rather than an error.
 *
 * **Jitter removes time rather than adding it.** The symmetric variant can wait longer than the cap it was handed;
 * this one returns a value in `[raw * (1 - jitter), raw]`, so the cap remains a cap. The random source is clamped to
 * `[0, 1]` and a non-finite draw is treated as `0` for the same reason the attempt is.
 */
export function exponentialBackoffMs(attempt: number, options: BackoffOptions = {}): number {
  const baseMs = options.baseMs ?? DEFAULT_BACKOFF_BASE_MS;
  const capMs = options.capMs ?? DEFAULT_BACKOFF_CAP_MS;
  const step = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  const raw = Math.min(capMs, baseMs * 2 ** step);
  const jitter = Math.min(1, Math.max(0, options.jitter ?? 0));
  if (jitter === 0) return raw;
  const draw = (options.random ?? Math.random)();
  const bounded = Number.isFinite(draw) ? Math.min(1, Math.max(0, draw)) : 0;
  return Math.max(0, Math.round(raw * (1 - jitter * bounded)));
}

/** What a {@link RequestPacer} needs; every field has a default except the interval, which is the whole point. */
export interface RequestPacerOptions {
  /** The minimum number of milliseconds between two request starts. Zero disables pacing. */
  minIntervalMs: number;
  /** The clock, in milliseconds. Defaults to `Date.now`. */
  now?: () => number;
  /** How to wait. Defaults to a real timer; tests inject a clock-advancing recorder. */
  sleep?: (ms: number) => Promise<void>;
}

/** A single-caller gate that spaces request starts. */
export interface RequestPacer {
  /**
   * Wait until the next request may start, reserve that start, and return the milliseconds waited.
   *
   * **Single caller by contract**: a pacer is a sequence of starts, and sharing one between concurrent requests would
   * need a queue. The embedding client awaits one batch at a time, which is the contract this interface states.
   */
  next(): Promise<number>;
}

/**
 * **A minimal interval between request starts.**
 *
 * This is the flow-control half of a rate limit: a provider publishes a per-minute request ceiling, a client that
 * ignores it spends its retry budget on refusals it could have avoided. One request at a time with a floor between
 * starts is the shape the embedding client's batch loop already has, so pacing adds no queue and no second
 * concurrency model.
 *
 * The reservation is computed from the *scheduled* start rather than the clock after the wait, so a fake sleep that
 * does not advance `now()` still yields one wait per interval rather than the same wait twice.
 */
export function createRequestPacer(options: RequestPacerOptions): RequestPacer {
  const interval =
    Number.isFinite(options.minIntervalMs) && options.minIntervalMs > 0 ? options.minIntervalMs : 0;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let nextStart = Number.NEGATIVE_INFINITY;

  return {
    async next(): Promise<number> {
      const current = now();
      if (interval === 0) {
        nextStart = current;
        return 0;
      }
      const start = Number.isFinite(nextStart) ? Math.max(current, nextStart) : current;
      const wait = start - current;
      if (wait > 0) await sleep(wait);
      nextStart = start + interval;
      return wait;
    },
  };
}
