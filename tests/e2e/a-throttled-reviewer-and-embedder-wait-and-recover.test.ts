// The user story (R-309): a reviewer or indexer that meets a throttling provider waits out the window it was told
// about and keeps the work it was doing.
//
// A 429 used to be an immediate `LLMRateLimitError` from the transport and an "unavailable backend" after three tries
// from the embedding client. That turned a per-minute window into a failed lane, a missing finding or a deterministic
// vector space published under a semantic label — the rate limiter measured as if it were the product. The story
// here is proved against real HTTP servers on loopback ports: the chat endpoint refuses twice and then answers; an
// embedding endpoint that never clears exhausts its six-attempt budget and the product falls back to the
// deterministic space with the refusal attached; and a paced run spaces request starts by its configured interval.

import { createServer } from 'node:http';

import { generateEmbeddings, loadApiEmbedder, loadEmbedder } from '@code-analyzer/analyzer';
import { CostLedger, DeepSeekProvider, LLMRateLimitError } from '@code-analyzer/intelligence';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { KnowledgeGraph } from '@code-analyzer/shared';

let servers: Server[] = [];
const savedKey = process.env['DEEPSEEK_API_KEY'];

beforeEach(() => {
  process.env['DEEPSEEK_API_KEY'] = 'test-key';
});

afterEach(async () => {
  for (const server of servers) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  servers = [];
  if (savedKey === undefined) delete process.env['DEEPSEEK_API_KEY'];
  else process.env['DEEPSEEK_API_KEY'] = savedKey;
});

interface Recorded {
  at: number;
  body: string;
}

function startServer(
  handler: (req: IncomingMessage, res: ServerResponse, index: number) => void,
): Promise<{ url: string; recorded: Recorded[] }> {
  const recorded: Recorded[] = [];
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += String(chunk);
      });
      req.on('end', () => {
        recorded.push({ at: Date.now(), body });
        handler(req, res, recorded.length - 1);
      });
    });
    servers.push(server);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${String(port)}`, recorded });
    });
  });
}

const CHAT_ANSWER = JSON.stringify({
  model: 'deepseek-chat',
  choices: [{ message: { role: 'assistant', content: '{"findings":[]}' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
});

function vectorsResponse(count: number): string {
  return JSON.stringify({
    data: Array.from({ length: count }, (_, i) => ({
      index: i,
      embedding: Array.from({ length: 768 }, (_unused, j) => (j === i ? 1 : 0)),
    })),
  });
}

function graphWithTwoNodes(): KnowledgeGraph {
  const node = (id: number, name: string) => ({
    id,
    projectId: 'p',
    label: 'Function',
    name,
    qualifiedName: `p:src/a.ts:${name}`,
    filePath: 'src/a.ts',
    startLine: 1,
    endLine: 2,
    language: 'TypeScript',
    properties: {},
  });
  return {
    nodes: new Map([
      [1, node(1, 'alpha')],
      [2, node(2, 'beta')],
    ]),
    edges: new Map(),
  } as unknown as KnowledgeGraph;
}

describe('a throttled reviewer waits and keeps its work', () => {
  it('returns the answer after two refusals, and records each refused attempt', async () => {
    const { url, recorded } = await startServer((_req, res, index) => {
      if (index < 2) {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
        res.end('{"error":"slow down"}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(CHAT_ANSWER);
    });

    const ledger = new CostLedger();
    const provider = new DeepSeekProvider({ baseUrl: url, timeout: 2_000, ledger });
    const result = await provider.complete('review this diff', { tag: 'review:security' });

    expect(result.content).toBe('{"findings":[]}');
    expect(recorded).toHaveLength(3);
    expect(ledger.entries.map((entry) => [entry.attempt, entry.outcome, entry.tag])).toEqual([
      [0, 'error', 'review:security'],
      [1, 'error', 'review:security'],
      [2, 'ok', 'review:security'],
    ]);
  });

  it('surfaces the refusal with its Retry-After once the budget is spent', async () => {
    const { url, recorded } = await startServer((_req, res) => {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3' });
      res.end('{"error":"slow down"}');
    });

    const provider = new DeepSeekProvider({ baseUrl: url, timeout: 2_000, rateLimitRetries: 1 });
    // The refusal after the last allowed wait is surfaced, not swallowed: a caller still learns which header the
    // provider sent, and the request count proves the single wait actually happened.
    const error = await provider
      .complete('review this diff')
      .then(() => null)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LLMRateLimitError);
    expect((error as LLMRateLimitError).retryAfter).toBe('3');
    expect(recorded).toHaveLength(2);
  }, 10_000);
});

describe('a throttled embedding backend recovers or falls back loudly', () => {
  it('paces request starts, retries a 429, and returns the api space', async () => {
    const { url, recorded } = await startServer((_req, res, index) => {
      if (index === 0) {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
        res.end('{"error":"rate limit exceeded"}');
        return;
      }
      // The handler answers as many vectors as the request asked for, so the width check the client performs is
      // exercised against a real response rather than a fixed fixture.
      const asked = (JSON.parse(recordedAtBody(recorded, index) ?? '{}') as { input?: unknown[] })
        .input;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(vectorsResponse(asked?.length ?? 1));
    });

    const loaded = await loadApiEmbedder({
      ZHIPU_API_KEY: 'test-key',
      ZHIPU_EMBEDDING_ENDPOINT: url,
      ZHIPU_EMBEDDING_MIN_INTERVAL_MS: '150',
    });

    expect(loaded?.backend).toBe('api');
    expect(recorded).toHaveLength(2);
    // The second request started at least one pacing interval after the first; the refused attempt did not reset it.
    expect(recorded[1]!.at - recorded[0]!.at).toBeGreaterThanOrEqual(100);
    expect(loaded!.embedder).toBeDefined();
  });

  it('exhausts its budget and falls back to the deterministic space with the 429 reason attached', async () => {
    const { url, recorded } = await startServer((_req, res) => {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
      res.end('{"error":"rate limit exceeded"}');
    });

    const outcome = await generateEmbeddings(graphWithTwoNodes().nodes, () =>
      loadEmbedder(
        async () => null,
        () =>
          loadApiEmbedder({
            ZHIPU_API_KEY: 'test-key',
            ZHIPU_EMBEDDING_ENDPOINT: url,
            ZHIPU_EMBEDDING_MIN_INTERVAL_MS: '0',
          }),
      ),
    );

    // Six attempts were made against the endpoint before the backend was declared unavailable.
    expect(recorded).toHaveLength(6);
    expect(outcome.backend).toBe('deterministic');
    expect(outcome.reason).toMatch(/429/);
    expect(outcome.results).toHaveLength(2);
    expect(outcome.results.every((row) => row.backend === 'deterministic')).toBe(true);
  });
});

/** The body of the request at a recorded position, for a handler that needs the batch size. */
function recordedAtBody(recorded: Recorded[], index: number): string | undefined {
  return recorded[index]?.body;
}
