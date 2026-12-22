// The arithmetic every outbound client shares when a provider says "slow down". Tested here rather than through a
// client, because the three callers depend on the same two answers: how long a `Retry-After` header asks for, and how
// long the exponential schedule waits when there is no header. The clock, sleep and random source are injected so
// the schedule is asserted exactly, without waiting a minute or asserting a random number.

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_BACKOFF_BASE_MS,
  DEFAULT_BACKOFF_CAP_MS,
  createRequestPacer,
  exponentialBackoffMs,
  parseRetryAfterMs,
} from '../http/rate-limit.js';

describe('parseRetryAfterMs', () => {
  it('reads delta-seconds as seconds, including zero', () => {
    expect(parseRetryAfterMs('30')).toBe(30_000);
    expect(parseRetryAfterMs('0')).toBe(0);
    expect(parseRetryAfterMs('  7  ')).toBe(7_000);
  });

  it('reads an HTTP date as the interval until that instant', () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    expect(parseRetryAfterMs(new Date(now + 7_000).toUTCString(), now)).toBe(7_000);
    expect(parseRetryAfterMs(new Date(now - 5_000).toUTCString(), now)).toBe(0);
  });

  it('answers null for an absent or illegible header, so the caller backs off itself', () => {
    expect(parseRetryAfterMs(undefined)).toBeNull();
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs('')).toBeNull();
    expect(parseRetryAfterMs('   ')).toBeNull();
    expect(parseRetryAfterMs('soon')).toBeNull();
    // Numeric but not delta-seconds: a decimal and a negative value are not dates either.
    expect(parseRetryAfterMs('1.5')).toBeNull();
    expect(parseRetryAfterMs('-3')).toBeNull();
  });
});

describe('exponentialBackoffMs', () => {
  it('doubles from the default base and stops at the default cap', () => {
    expect(DEFAULT_BACKOFF_BASE_MS).toBe(1_000);
    expect(DEFAULT_BACKOFF_CAP_MS).toBe(30_000);
    expect(exponentialBackoffMs(0)).toBe(1_000);
    expect(exponentialBackoffMs(1)).toBe(2_000);
    expect(exponentialBackoffMs(2)).toBe(4_000);
    expect(exponentialBackoffMs(5)).toBe(30_000);
  });

  it('honours a custom base and cap', () => {
    expect(exponentialBackoffMs(2, { baseMs: 100, capMs: 500 })).toBe(400);
    expect(exponentialBackoffMs(9, { baseMs: 100, capMs: 500 })).toBe(500);
  });

  it('treats a negative or non-finite attempt as the first attempt', () => {
    expect(exponentialBackoffMs(-1)).toBe(1_000);
    expect(exponentialBackoffMs(Number.NaN)).toBe(1_000);
  });

  it('removes jitter from the top of the wait rather than adding it', () => {
    expect(exponentialBackoffMs(2, { jitter: 0.5, random: () => 0 })).toBe(4_000);
    expect(exponentialBackoffMs(2, { jitter: 0.5, random: () => 1 })).toBe(2_000);
    expect(exponentialBackoffMs(2, { jitter: 0.5, random: () => 0.5 })).toBe(3_000);
  });

  it('clamps the random draw and ignores a non-finite one', () => {
    expect(exponentialBackoffMs(1, { jitter: 0.5, random: () => 3 })).toBe(1_000);
    expect(exponentialBackoffMs(1, { jitter: 0.5, random: () => -2 })).toBe(2_000);
    expect(exponentialBackoffMs(1, { jitter: 0.5, random: () => Number.NaN })).toBe(2_000);
    // Clamped jitter above one is the whole wait, not more than it.
    expect(
      exponentialBackoffMs(0, { baseMs: 100, capMs: 10_000, jitter: 2, random: () => 1 }),
    ).toBe(0);
  });
});

describe('createRequestPacer', () => {
  it('never waits when the interval is zero or unusable', async () => {
    const waits: number[] = [];
    const pacer = createRequestPacer({
      minIntervalMs: 0,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(await pacer.next()).toBe(0);
    expect(await pacer.next()).toBe(0);
    expect(waits).toEqual([]);

    const invalid = createRequestPacer({
      minIntervalMs: Number.NaN,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(await invalid.next()).toBe(0);
    expect(waits).toEqual([]);
  });

  it('spaces starts by the interval even when the clock is fixed', async () => {
    const clock = 1_000;
    const waits: number[] = [];
    const pacer = createRequestPacer({
      minIntervalMs: 200,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(await pacer.next()).toBe(0);
    expect(await pacer.next()).toBe(200);
    expect(await pacer.next()).toBe(400);
    expect(waits).toEqual([200, 400]);
  });

  it('waits only for what is left of the interval when the clock has moved', async () => {
    let clock = 1_000;
    const waits: number[] = [];
    const pacer = createRequestPacer({
      minIntervalMs: 250,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    expect(await pacer.next()).toBe(0);
    clock += 100;
    expect(await pacer.next()).toBe(150);
    clock += 300;
    expect(await pacer.next()).toBe(0);
    expect(waits).toEqual([150]);
  });

  it('works with the real clock and timer when no seam is supplied', async () => {
    // **The assertion is elapsed time, not a positive second wait.** With a 1 ms floor the second `next()` call can
    // arrive after the millisecond has already passed on a fast runner (CI did: `expected 0 to be greater than 0`),
    // so a test that requires `wait > 0` measures the scheduler rather than the pacer. A 50 ms floor and the real
    // timer make the elapsed wall clock the property under test: the first call starts immediately and the pacer
    // never lets the second start before the interval has elapsed, whether the wait happened inside `sleep` or was
    // already covered by the time between the two calls.
    const start = Date.now();
    const pacer = createRequestPacer({ minIntervalMs: 50 });
    expect(await pacer.next()).toBe(0);
    const second = await pacer.next();
    expect(second).toBeLessThanOrEqual(50);
    expect(Date.now() - start).toBeGreaterThanOrEqual(40);
  });
});
