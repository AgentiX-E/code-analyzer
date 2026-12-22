// The embedding backend that needs a key rather than a model file.
//
// **Why this exists, and why it is not a second copy of the ONNX path.** `loadRealEmbedder` reads the ONNX model out of
// `@agentix-e/embed-code-node`, and **that package declares `files: ['dist', 'models']` while shipping no `models/`** —
// so `createFromPackage()` **throws on every machine**, and every report written on top of it called the result
// "intermittent" until a probe printed the error. **A backend that cannot run is not a fallback; it is an absence.**
//
// **This one needs `ZHIPU_API_KEY` and nothing else** — no ~137MB model, no native runtime, no per-platform build — and
// **the protocol is the one `scripts/validate-embeddings.ts` already exercised end to end**, so it is reused rather
// than re-invented:
//
//     POST https://open.bigmodel.cn/api/paas/v4/embeddings
//     { "model": "embedding-3", "input": "<text>" | ["<text>", ...], "dimensions": 768 }
//     -> { "data": [ { "embedding": [...], "index": 0 } ] }
//
// **And `dimensions` is sent, because the default is not what the graph holds.** A first run against the real endpoint
// returned **2048** floats and the search engine refused them against the graph's **768** — `Vector dimension
// mismatch: 2048 vs 768` — which is **a defect the mock could not surface and only the real endpoint did.** **So the
// width is requested explicitly and then checked**, because **a provider that ignores the parameter would otherwise
// produce vectors of the wrong shape much further downstream.**
//
// **And it returns null rather than throwing when the key is absent**, because the caller's question is "which backend
// should this run use", and **a missing key is an answer to it rather than an exception.**
//
// **A 429 is a delay, not an unavailable backend.** The retry loop here used three attempts inside six seconds and
// ignored the provider's `Retry-After`, which is the same mistake the benchmark judge made once: three refusals
// inside one rate-limit window are one refusal seen three times, and recording it as "no backend" publishes the rate
// limiter as a property of the retriever. The wait arithmetic now comes from `@code-analyzer/shared`
// (`parseRetryAfterMs`, `exponentialBackoffMs`), the loop honours `Retry-After` in both of its wire forms, backs off
// with downward jitter from a one-second base, and spaces request starts by a pacing interval so the window is not
// reached as often. When the budget is exhausted the caller still gets `null` and a reason naming the status, and
// `embed.ts` falls back to the deterministic space with that reason attached.

import {
  createRequestPacer,
  exponentialBackoffMs,
  parseRetryAfterMs,
  type RequestPacer,
} from '@code-analyzer/shared';

import type { Embedder } from './embed.js';

/** The endpoint `validate-embeddings.ts` verified, kept as the default so a caller overrides only deliberately. */
const DEFAULT_ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/embeddings';
const DEFAULT_MODEL = 'embedding-3';
/** **The width the graph holds.** Requested from the endpoint and then verified, because the default is 2048. */
const DEFAULT_DIMENSIONS = 768;
/** Zhipu accepts a batch, and a bounded one keeps a single request inside the timeout. */
const MAX_BATCH = 16;
const TIMEOUT_MS = 30_000;
/**
 * How many times one batch is attempted before it is declared failed.
 *
 * **Six attempts with the schedule below is a little over a minute of waiting**, which is the contract the benchmark
 * judge's retry helper already uses (`DEFAULT_ATTEMPTS = 6` in `.github/scripts/lib/retry-after.mjs`). Three attempts
 * inside six seconds is one rate-limit window counted three times as a refusal.
 */
const MAX_ATTEMPTS = 6;
/** The base of the exponential backoff when no `Retry-After` header is usable. */
const RETRY_BASE_MS = 1_000;
/** The longest a single wait may be, whatever the header or the curve asks for. */
const RETRY_CAP_MS = 30_000;
/** The fraction of the backoff removed at random, so concurrent workers do not retry in the same instant. */
const RETRY_JITTER = 0.25;
/**
 * **The floor between request starts, in milliseconds.** A per-minute request ceiling multiplied out over batches of
 * sixteen is a pacing problem before it is a retry problem: at 250 ms a client sends at most four requests a second
 * and four hundred a minute, and an operator whose plan allows less can raise it (or set `0` to disable pacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 250;

/** Whether this status is worth another attempt. **429 and 5xx are; 400 and 401 are answers rather than delays.** */
function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/** One entry of the response's `data` array, as the endpoint returns it. */
interface EmbeddingDatum {
  embedding?: number[];
  index?: number;
}

interface EmbeddingResponse {
  data?: EmbeddingDatum[];
  error?: { message?: string };
}

/**
 * The injectable effects of the retry loop.
 *
 * **The clock, sleep and random source are seams**, so a test can assert the schedule (how long it waited, how often)
 * without spending a minute in `setTimeout` - and a test that needed to wait a minute is a test nobody runs.
 */
export interface EmbedApiIo {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

/**
 * Why the last API embedder could not be built, or `null` when it could.
 *
 * **The same shape as `embedderUnavailableReason`, and for the same reason**: a caller that knows only *that* there was
 * no embedder will explain the absence rather than read it.
 */
let lastApiFailure: string | null = null;

export function apiEmbedderUnavailableReason(): string | null {
  return lastApiFailure;
}

/** Normalise to unit length, so a cosine comparison is a dot product and the vectors are comparable with the ONNX ones. */
function normalize(vector: number[]): Float32Array {
  const out = Float32Array.from(vector);
  let sum = 0;
  for (const v of out) sum += v * v;
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let i = 0; i < out.length; i += 1) out[i] = out[i]! / norm;
  return out;
}

/** Everything one request needs, resolved once per embedder rather than at every batch. */
interface EmbedRequest {
  key: string;
  endpoint: string;
  model: string;
  dimensions: number;
  pacer: RequestPacer;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  random?: () => number;
}

async function embedWithKey(texts: string[], request: EmbedRequest): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (let start = 0; start < texts.length; start += MAX_BATCH) {
    const batch = texts.slice(start, start + MAX_BATCH);
    let response: Response | null = null;
    let failure = '';
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await request.pacer.next();
      response = await fetch(request.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${request.key}`,
        },
        body: JSON.stringify({
          model: request.model,
          input: batch,
          dimensions: request.dimensions,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) break;
      const body = await response.text().catch(() => '');
      failure = `HTTP ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`;
      if (!isRetryable(response.status) || attempt === MAX_ATTEMPTS) {
        throw new Error(failure);
      }
      // **`Retry-After` wins when it is legible**, in seconds or as an HTTP date; the capped exponential curve is
      // the fallback when the provider sends no usable header. Both are clamped to the same ceiling so a header of
      // one hour cannot turn an indexing run into an hour of sleep.
      const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'), request.now());
      const wait =
        retryAfter ??
        exponentialBackoffMs(attempt - 1, {
          baseMs: RETRY_BASE_MS,
          capMs: RETRY_CAP_MS,
          jitter: RETRY_JITTER,
          ...(request.random ? { random: request.random } : {}),
        });
      await request.sleep(Math.min(Math.max(0, wait), RETRY_CAP_MS));
    }
    // **`response` cannot be null here**: the loop either broke on a successful answer or threw.
    const ok = response!;
    const payload = (await ok.json()) as EmbeddingResponse;
    if (payload.error?.message) throw new Error(payload.error.message);
    const data = payload.data ?? [];
    if (data.length !== batch.length) {
      // **A response with the wrong number of vectors is a failure rather than a partial success**, because pairing the
      // wrong vector with a text produces a number nobody can trace back to this line.
      throw new Error(`expected ${batch.length} embeddings and received ${data.length}`);
    }
    // **Ordered by `index` when it is present**, because the API is not obliged to return them in request order - and
    // **when every entry carries one, the comparator does not need a fallback**: `?? 0` inside it would compare a value
    // the test on the line above has already established is a number.
    const indexed = data.every((d) => typeof d.index === 'number');
    const ordered = indexed ? [...data].sort((a, b) => a.index! - b.index!) : data;
    for (const datum of ordered) {
      if (!Array.isArray(datum.embedding) || datum.embedding.length === 0) {
        throw new Error('an embedding in the response was empty');
      }
      // **The width is checked here rather than at the search call**, because this is where the provider's answer can
      // still be attributed to the provider. **The first run against the real endpoint failed one layer up**, in the
      // search engine, with `Vector dimension mismatch: 2048 vs 768` - **a message that names the symptom and not the
      // request that caused it.**
      if (datum.embedding.length !== request.dimensions) {
        throw new Error(
          `the endpoint returned ${datum.embedding.length} floats and ${request.dimensions} were requested — ` +
            'the model may not support a dimensions parameter, and the graph holds 768',
        );
      }
      out.push(normalize(datum.embedding));
    }
  }
  return out;
}

/**
 * A non-negative millisecond value from the environment, or the default when the variable is absent, blank or not a
 * finite number.
 *
 * **A typo is not zero**: reading `ZHIPU_EMBEDDING_MIN_INTERVAL_MS=abc` as `NaN` and passing it to a timer would
 * disable pacing silently, so an unusable value falls back to the default the operator did not override.
 */
function millisFromEnv(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * The endpoint, model, width and pacing interval a run should use, with the verified defaults filled in.
 *
 * **A function rather than three `??` expressions inline**, because the defaults are a fact worth asserting: the
 * endpoint is the one `validate-embeddings.ts` exercised, the model is the one whose width is 768, and **a default
 * that changes without a test changing is a silent change of what every published measurement means**.
 */
export function resolveApiConfig(env: NodeJS.ProcessEnv): {
  endpoint: string;
  model: string;
  dimensions: number;
  minIntervalMs: number;
} {
  return {
    endpoint: env['ZHIPU_EMBEDDING_ENDPOINT'] ?? DEFAULT_ENDPOINT,
    model: env['ZHIPU_EMBEDDING_MODEL'] ?? DEFAULT_MODEL,
    dimensions: Number(env['ZHIPU_EMBEDDING_DIMENSIONS'] ?? DEFAULT_DIMENSIONS),
    minIntervalMs: millisFromEnv(env['ZHIPU_EMBEDDING_MIN_INTERVAL_MS'], DEFAULT_MIN_INTERVAL_MS),
  };
}

/**
 * Build an API-backed embedder, or return `null` with a reason when it cannot be built.
 *
 * **`backend` is reported rather than assumed**, so an artifact can say which embedder produced its vectors — **which
 * is the field whose absence let a lexical figure be quoted as a semantic one.**
 */
export async function loadApiEmbedder(
  env: NodeJS.ProcessEnv = process.env,
  io: EmbedApiIo = {},
): Promise<{ embedder: Embedder; backend: 'api' } | null> {
  const key = env['ZHIPU_API_KEY'];
  if (!key || key.trim() === '') {
    lastApiFailure = 'ZHIPU_API_KEY is not set';
    return null;
  }
  const { endpoint, model, dimensions, minIntervalMs } = resolveApiConfig(env);
  const sleep =
    io.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = io.now ?? Date.now;
  const request: EmbedRequest = {
    key,
    endpoint,
    model,
    dimensions,
    pacer: createRequestPacer({ minIntervalMs, now, sleep }),
    sleep,
    now,
    ...(io.random ? { random: io.random } : {}),
  };

  // **A probe request rather than a promise of one**, because a key that is present and rejected must read as a failure
  // here rather than as a failure halfway through an indexing run - **and the probe checks the width for the same
  // reason: a wrong shape discovered after indexing is a wrong shape discovered too late.**
  try {
    await embedWithKey(['probe'], request);
  } catch (error) {
    // **`error` is an `Error`, and that is a fact about this file rather than an assumption about the network**:
    // `embedWithKey` throws `new Error(...)` at every one of its failure sites, and `fetch` rejects with a `TypeError`
    // or an `AbortError` - both `Error`s. The `instanceof` fallback that stood here was an arm nothing could take,
    // and an arm nothing can take reads as if a string could arrive from a place that never sends one.
    lastApiFailure = `the embedding endpoint rejected the probe: ${(error as Error).message}`;
    return null;
  }

  lastApiFailure = null;
  const embedder: Embedder = {
    embed: async (text: string) => (await embedWithKey([text], request))[0]!,
    embedBatch: (texts: string[]) => embedWithKey(texts, request),
    dispose: async () => undefined,
  };
  return { embedder, backend: 'api' };
}
