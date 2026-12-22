/**
 * Contract tests for the API embedding backend.
 *
 * **Why these exist rather than a note that the path works.** The backend that this one replaces **could not run on any
 * machine** — `@agentix-e/embed-code-node` declares `files: ['dist', 'models']` and ships no `models/` — and **three
 * reports described that as "intermittent"** until a probe printed the error. **So this path is tested against a mocked
 * transport**, with the cases that matter being the ones where it must *refuse*:
 *
 *   - no key -> null with a reason, not a throw;
 *   - a rejected probe -> null with the endpoint's own message;
 *   - a response with the wrong number of vectors -> a failure, because **pairing the wrong vector with a text
 *     produces a number nobody can trace back to that pairing**;
 *   - vectors returned out of order -> ordered by `index`.
 *
 * **And one case about the credential itself**: **the key must travel in the header and never in the URL**, because a
 * URL is logged by every proxy on the way.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiEmbedderUnavailableReason, loadApiEmbedder } from '../embed-api.js';

const KEY = 'test-key-not-a-credential';

interface Call {
  url: string;
  headers: Record<string, string>;
  body: { model?: string; input?: string | string[]; dimensions?: number };
}

let calls: Call[] = [];

/** Install a fetch that answers with the given vectors, and record every request it received. */
function mockFetch(
  handler: (body: { input?: string | string[] }) => {
    status?: number;
    payload?: unknown;
    text?: string;
    headers?: Record<string, string>;
  },
) {
  vi.stubGlobal(
    'fetch',
    async (url: string, init: RequestInit & { headers?: Record<string, string> }) => {
      const body = JSON.parse(String(init.body)) as { input?: string | string[] };
      calls.push({
        url: String(url),
        headers: (init.headers ?? {}) as Record<string, string>,
        body,
      });
      const { status = 200, payload, text, headers = {} } = handler(body);
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: new Headers(headers),
        json: async () => payload,
        text: async () => text ?? '',
      } as unknown as Response;
    },
  );
}

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the API embedding backend', () => {
  it('retries a rate limit instead of reporting the backend as unavailable', async () => {
    // **A 429 is a delay, not an answer.** The first real indexing run against this endpoint would have declared "no
    // backend" the moment the provider's per-minute limit was reached, and the figure it then published would have
    // measured the rate limiter. The second attempt here succeeds, and the probe with it.
    let attempts = 0;
    mockFetch(() => {
      attempts += 1;
      return attempts === 1
        ? { status: 429, text: 'rate limit exceeded', headers: { 'retry-after': '0' } }
        : { payload: { data: [{ embedding: Array(768).fill(0.1), index: 0 }] } };
    });

    const loaded = await loadApiEmbedder({ ZHIPU_API_KEY: 'key' });

    expect(loaded).not.toBeNull();
    expect(attempts).toBe(2);
  }, 15_000);

  it('backs off on a rate limit with no usable header, and gives up after six attempts', async () => {
    let attempts = 0;
    const waits: number[] = [];
    mockFetch(() => {
      attempts += 1;
      return { status: 429, text: 'rate limit exceeded' };
    });

    const loaded = await loadApiEmbedder(
      { ZHIPU_API_KEY: 'key', ZHIPU_EMBEDDING_MIN_INTERVAL_MS: '0' },
      { sleep: async (ms) => void waits.push(ms), random: () => 0 },
    );

    expect(loaded).toBeNull();
    // **Bounded**: a provider that never relents must not hang the run, and the number of attempts is the bound.
    expect(attempts).toBe(6);
    // **The schedule is the contract**: one second doubling to a cap, five waits for six attempts.
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000]);
    expect(apiEmbedderUnavailableReason()).toContain('429');
  });

  it('honours Retry-After - delta-seconds and HTTP-date - and clamps it to the ceiling', async () => {
    const now = Date.UTC(2026, 0, 1, 0, 0, 0);
    for (const header of ['2', new Date(now + 3_000).toUTCString(), '999']) {
      const waits: number[] = [];
      mockFetch(() => ({
        status: 429,
        text: 'rate limit exceeded',
        headers: { 'retry-after': header },
      }));

      const loaded = await loadApiEmbedder(
        { ZHIPU_API_KEY: 'key', ZHIPU_EMBEDDING_MIN_INTERVAL_MS: '0' },
        { sleep: async (ms) => void waits.push(ms), now: () => now },
      );

      expect(loaded).toBeNull();
      const expected = header === '2' ? 2_000 : header === '999' ? 30_000 : 3_000;
      expect(waits).toEqual(Array.from({ length: 5 }, () => expected));
    }
  });

  it('uses the default jitter source when none is injected, within the downward band', async () => {
    let attempts = 0;
    const waits: number[] = [];
    mockFetch(() => {
      attempts += 1;
      return attempts === 1
        ? { status: 503, text: 'temporarily unavailable' }
        : { payload: { data: [{ embedding: Array(768).fill(0.1), index: 0 }] } };
    });

    const loaded = await loadApiEmbedder(
      { ZHIPU_API_KEY: 'key', ZHIPU_EMBEDDING_MIN_INTERVAL_MS: '0' },
      { sleep: async (ms) => void waits.push(ms) },
    );

    expect(loaded).not.toBeNull();
    expect(attempts).toBe(2);
    expect(waits).toHaveLength(1);
    // Downward jitter: the first backoff is 1000 ms minus up to a quarter of it, never more.
    expect(waits[0]).toBeGreaterThanOrEqual(750);
    expect(waits[0]).toBeLessThanOrEqual(1_000);
  });

  it('retries a server error with the same bounded schedule, then succeeds', async () => {
    let attempts = 0;
    const waits: number[] = [];
    mockFetch(() => {
      attempts += 1;
      return attempts === 1
        ? { status: 503, text: 'temporarily unavailable' }
        : { payload: { data: [{ embedding: Array(768).fill(0.1), index: 0 }] } };
    });

    const loaded = await loadApiEmbedder(
      { ZHIPU_API_KEY: 'key', ZHIPU_EMBEDDING_MIN_INTERVAL_MS: '0' },
      { sleep: async (ms) => void waits.push(ms), random: () => 0 },
    );

    expect(loaded).not.toBeNull();
    expect(attempts).toBe(2);
    expect(waits).toEqual([1_000]);
  });

  it('does not retry a rejection, because 401 is an answer', async () => {
    let attempts = 0;
    mockFetch(() => {
      attempts += 1;
      return { status: 401, text: 'invalid api key' };
    });

    expect(await loadApiEmbedder({ ZHIPU_API_KEY: 'key' })).toBeNull();
    expect(attempts).toBe(1);
  });

  it('returns null with a reason when the key is absent, rather than throwing', async () => {
    const result = await loadApiEmbedder({} as NodeJS.ProcessEnv);
    expect(result).toBeNull();
    expect(apiEmbedderUnavailableReason()).toContain('ZHIPU_API_KEY');
  });

  it('returns null and keeps the endpoint message when the probe is rejected', async () => {
    mockFetch(() => ({ status: 401, text: 'invalid api key' }));
    const result = await loadApiEmbedder({ ZHIPU_API_KEY: KEY } as NodeJS.ProcessEnv);
    expect(result).toBeNull();
    expect(apiEmbedderUnavailableReason()).toContain('401');
    expect(apiEmbedderUnavailableReason()).toContain('invalid api key');
  });

  it('never places the key in the request URL', async () => {
    mockFetch((body) => ({
      payload: {
        data: (Array.isArray(body.input) ? body.input : [body.input]).map((_, i) => ({
          embedding: [1, 0],
          index: i,
        })),
      },
    }));
    const loaded = await loadApiEmbedder({
      ZHIPU_API_KEY: KEY,
      ZHIPU_EMBEDDING_DIMENSIONS: '2',
    } as unknown as NodeJS.ProcessEnv);
    expect(loaded).not.toBeNull();
    for (const call of calls) {
      expect(call.url).not.toContain(KEY);
      expect(call.headers['authorization']).toBe(`Bearer ${KEY}`);
    }
  });

  it('normalises every vector to unit length', async () => {
    mockFetch((body) => ({
      payload: {
        data: (Array.isArray(body.input) ? body.input : [body.input]).map((_, i) => ({
          embedding: [3, 4],
          index: i,
        })),
      },
    }));
    const loaded = await loadApiEmbedder({
      ZHIPU_API_KEY: KEY,
      ZHIPU_EMBEDDING_DIMENSIONS: '2',
    } as unknown as NodeJS.ProcessEnv);
    const [first] = await loaded!.embedder.embedBatch(['x']);
    const norm = Math.sqrt([...first!].reduce((sum, v) => sum + v * v, 0));
    expect(norm).toBeCloseTo(1, 5);
  });

  it('orders vectors by index when the response is out of order', async () => {
    // **The first version of this test asserted a count mismatch while its name promised ordering**, so it proved
    // nothing about ordering - a test named after a behaviour it does not exercise. **This one sends two texts, gets
    // their vectors back in the opposite order, and checks which vector belongs to which text.**
    const embeddings: Record<string, number[]> = { alpha: [1, 0], beta: [0, 1] };
    mockFetch((body) => {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      const ordered = inputs
        .map((text, i) => ({ embedding: embeddings[String(text)] ?? [1, 1], index: i }))
        // **Reversed on the wire**, which is the condition under test.
        .reverse();
      return { payload: { data: ordered } };
    });
    const loaded = await loadApiEmbedder({
      ZHIPU_API_KEY: KEY,
      ZHIPU_EMBEDDING_DIMENSIONS: '2',
    } as unknown as NodeJS.ProcessEnv);
    expect(loaded).not.toBeNull();
    const [first, second] = await loaded!.embedder.embedBatch(['alpha', 'beta']);
    // A unit-normalised `[1,0]` is `[1,0]` and `[0,1]` is `[0,1]`, so the first component identifies the text.
    expect(first![0]).toBeCloseTo(1, 5);
    expect(second![0]).toBeCloseTo(0, 5);
  });

  it('fails when the response carries a different number of vectors than were sent', async () => {
    mockFetch(() => ({ payload: { data: [{ embedding: [1, 0], index: 0 }] } }));
    const result = await loadApiEmbedder({
      ZHIPU_API_KEY: KEY,
      ZHIPU_EMBEDDING_DIMENSIONS: '2',
    } as unknown as NodeJS.ProcessEnv);
    // The probe sends one text and receives one, so the probe succeeds; the failure appears on a larger batch.
    expect(result).not.toBeNull();
    await expect(result!.embedder.embedBatch(['a', 'b'])).rejects.toThrow('expected 2');
  });

  it('batches rather than sending an unbounded request', async () => {
    mockFetch((body) => ({
      payload: {
        data: (Array.isArray(body.input) ? body.input : [body.input]).map((_, i) => ({
          embedding: [1, 0],
          index: i,
        })),
      },
    }));
    const loaded = await loadApiEmbedder({
      ZHIPU_API_KEY: KEY,
      ZHIPU_EMBEDDING_DIMENSIONS: '2',
    } as unknown as NodeJS.ProcessEnv);
    calls = [];
    const texts = Array.from({ length: 33 }, (_, i) => `t${i}`);
    const vectors = await loaded!.embedder.embedBatch(texts);
    expect(vectors).toHaveLength(33);
    // 33 texts at a maximum of 16 per request is three requests, and the last one carries one.
    expect(calls.map((c) => (c.body.input as string[]).length)).toEqual([16, 16, 1]);
  });

  it('requests the width the graph holds, and refuses an answer of a different one', async () => {
    // **This case exists because the real endpoint returned 2048 floats against a graph of 768**, and the failure
    // surfaced one layer up as `Vector dimension mismatch: 2048 vs 768` - **a message that names the symptom and not
    // the request that caused it.** So the width is requested, checked here, and the check is tested.
    mockFetch((body) => {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      // **Three floats rather than 768**, so the assertion is about the check rather than about vector size.
      return { payload: { data: inputs.map((_, i) => ({ embedding: [1, 0, 0], index: i })) } };
    });
    const result = await loadApiEmbedder({ ZHIPU_API_KEY: KEY } as NodeJS.ProcessEnv);
    expect(result).toBeNull();
    expect(apiEmbedderUnavailableReason()).toContain('3 floats');
    expect(apiEmbedderUnavailableReason()).toContain('768');
  });

  it('asks the endpoint for 768 dimensions, because that is what the graph holds', async () => {
    mockFetch((body) => {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      const width = (body as { dimensions?: number }).dimensions ?? 3;
      return {
        payload: {
          data: inputs.map((_, i) => ({
            embedding: new Array(width).fill(0).map((_, j) => (j === 0 ? 1 : 0)),
            index: i,
          })),
        },
      };
    });
    const loaded = await loadApiEmbedder({ ZHIPU_API_KEY: KEY } as NodeJS.ProcessEnv);
    expect(loaded).not.toBeNull();
    expect((calls[0]!.body as { dimensions?: number }).dimensions).toBe(768);
  });

  it('sends the configured model and endpoint on every request', async () => {
    mockFetch((body) => ({
      payload: {
        data: (Array.isArray(body.input) ? body.input : [body.input]).map((_, i) => ({
          embedding: [1, 0],
          index: i,
        })),
      },
    }));
    await loadApiEmbedder({
      ZHIPU_API_KEY: KEY,
      ZHIPU_EMBEDDING_ENDPOINT: 'https://example.invalid/embeddings',
      ZHIPU_EMBEDDING_MODEL: 'a-model',
    } as unknown as NodeJS.ProcessEnv);
    expect(calls[0]!.url).toBe('https://example.invalid/embeddings');
    expect(calls[0]!.body.model).toBe('a-model');
  });
});
