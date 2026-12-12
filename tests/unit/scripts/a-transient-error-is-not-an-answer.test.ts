// **A dropped connection is not an answer about a pull request.**
//
// The Martian competitor arm of 2026-12-12 reviewed the first of fifty pull requests, printed `findings=10 declared=10`,
// and then died with `fetch failed` - Node's message for a connection that never completed. **One transient fault cost
// forty-nine rows**, and the run before it had already lost the same board to a timeout (§152). A purchase that a proxy's
// bad minute can cancel is not a measurement of a reviewer.
//
// So the request is retried before it is read as an answer, and the distinction the retries respect is the one that matters:
//
// | the answer        | what it means                            | retried |
// | ----------------- | ---------------------------------------- | ------- |
// | `fetch` rejects   | the connection did not carry the request | yes     |
// | `5xx`             | the server could not answer now          | yes     |
// | `404`, `403`, ... | the server answered, and this is it      | no      |
//
// **The test uses a real server on a real socket**, because the thing under test is what happens to a real connection:
// a stub of `fetch` would prove that the loop runs twice and nothing about whether a closed connection reaches it.

import { createServer } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { answer } from '../../../scripts/lib/martian-harness.mjs';

const open: { close: () => Promise<void> }[] = [];

afterEach(async () => {
  for (const server of open.splice(0)) await server.close();
});

/** A server that answers the first `failures` requests with `status`, and every request after that with `200`. */
async function server(
  failures: number,
  status = 502,
): Promise<{ url: string; hits: () => number }> {
  let hits = 0;
  const http = createServer((_request, response) => {
    hits += 1;
    if (hits <= failures) {
      response.writeHead(status, { 'content-type': 'text/plain' });
      response.end('not now');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ base: { sha: 'a' }, head: { sha: 'b' } }));
  });
  await new Promise<void>((ready) => http.listen(0, '127.0.0.1', ready));
  const address = http.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  open.push({
    close: () =>
      new Promise<void>((done) => {
        http.closeAllConnections();
        http.close(() => done());
      }),
  });
  return { url: `http://127.0.0.1:${String(address.port)}/pull`, hits: () => hits };
}

describe('a transient error is not an answer', () => {
  it('asks again after a server that could not answer, and reads the answer it finally gets', async () => {
    const { url, hits } = await server(2);
    const res = await answer(url, 'application/vnd.github+json', 'token');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ base: { sha: 'a' }, head: { sha: 'b' } });
    // **Three requests for one answer**: two that were not answers, and the one that was.
    expect(hits()).toBe(3);
  });

  it('reads a `404` as the answer it is, without asking four times', async () => {
    const { url, hits } = await server(99, 404);
    const res = await answer(url, 'application/vnd.github+json', 'token');
    expect(res.status).toBe(404);
    // **A pull request that does not exist will not exist on the fourth try**, and retrying it would turn a fact into a
    // delay: the retry is for a failure of the transport, not for a failure to find.
    expect(hits()).toBe(1);
  });

  it('gives up after the attempts it states, and says what it last heard', async () => {
    const { url, hits } = await server(99, 503);
    // Two attempts rather than four, so the backoff is part of the arithmetic and not a wait in a test.
    await expect(answer(url, 'application/vnd.github+json', 'token', 2)).rejects.toThrow(
      /did not answer .* in 2 attempts: HTTP 503/u,
    );
    expect(hits()).toBe(2);
  });

  it('gives up on a connection that never completes, naming the reason it heard', async () => {
    // **A port nothing is listening on** is the cheapest real transport failure: the connection is refused rather than the
    // request answered, which is the shape of the error that cost the board.
    await expect(
      answer('http://127.0.0.1:9/pull', 'application/vnd.github+json', 'token', 2),
    ).rejects.toThrow(/did not answer/u);
  });
});
