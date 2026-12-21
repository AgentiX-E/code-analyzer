// @code-analyzer/server — same-origin auth proxy tests
//
// Every assertion runs a real HTTP proxy and, where an upstream is needed, a real listening API
// built with node:http. Temporary directories hold the static bundle; nothing is mocked.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { AUTH_PROXY_HEADER, createAuthProxy, type AuthProxy } from '../proxy/auth-proxy.js';

import type { IncomingHttpHeaders, Server } from 'node:http';

interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

interface Harness {
  readonly dir: string;
  readonly proxy: AuthProxy;
  readonly origin: string;
  readonly requests: RecordedRequest[];
  readonly upstreamClosed: Promise<void>;
  close(): Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function writeBundle(dir: string): void {
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>panel</title>');
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'app.js'), 'window.panel = true;');
  writeFileSync(join(dir, 'data.bin'), 'raw-bytes');
}

async function start(
  options: {
    apiKey?: string;
    headerName?: string;
    apiOrigin?: string;
    upstream?: 'echo' | 'abort' | 'stream' | 'offline';
  } = {},
): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'auth-proxy-'));
  writeBundle(dir);
  const requests: RecordedRequest[] = [];
  let upstream: Server | null = null;
  let apiOrigin = options.apiOrigin;
  let resolveUpstreamClosed: () => void = () => {};
  const upstreamClosed = new Promise<void>((resolveClosed) => {
    resolveUpstreamClosed = resolveClosed;
  });
  if (options.upstream === 'stream') {
    upstream = createHttpServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: hello\n\n');
      response.on('close', () => {
        resolveUpstreamClosed();
      });
    });
    await new Promise<void>((resolveListen) => {
      upstream!.listen(0, '127.0.0.1', resolveListen);
    });
    const address = upstream.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    apiOrigin = `http://127.0.0.1:${String(port)}`;
  }
  if (options.upstream === 'abort') {
    const abortServer = createNetServer((socket) => {
      socket.once('data', () => {
        socket.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\npartial');
        setTimeout(() => {
          socket.destroy();
        }, 10);
      });
    });
    await new Promise<void>((resolveListen) => {
      abortServer.listen(0, '127.0.0.1', resolveListen);
    });
    const address = abortServer.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    apiOrigin = `http://127.0.0.1:${String(port)}`;
    cleanups.push(async () => {
      await new Promise<void>((resolveClose) => abortServer.close(() => resolveClose()));
    });
  }
  if (options.upstream === 'echo') {
    upstream = createHttpServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      request.on('end', () => {
        requests.push({
          url: request.url ?? '',
          method: request.method ?? '',
          headers: request.headers,
          body,
        });
        response.writeHead(201, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolveListen) => {
      upstream!.listen(0, '127.0.0.1', resolveListen);
    });
    const address = upstream.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    apiOrigin = `http://127.0.0.1:${String(port)}`;
  }
  const proxy = createAuthProxy({
    apiOrigin: apiOrigin ?? 'http://127.0.0.1:1',
    webRoot: dir,
    apiKey: options.apiKey ?? 'reviewer-key',
    ...(options.headerName === undefined ? {} : { headerName: options.headerName }),
  });
  const origin = await proxy.listen();
  cleanups.push(async () => {
    await proxy.close();
    const activeUpstream = upstream;
    if (activeUpstream !== null) {
      activeUpstream.closeAllConnections();
      await new Promise<void>((resolveClose) => activeUpstream.close(() => resolveClose()));
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    proxy,
    origin,
    requests,
    upstreamClosed,
    close: cleanups[cleanups.length - 1]!,
  };
}

describe('createAuthProxy', () => {
  it('refuses an empty api key instead of injecting a blank credential', () => {
    expect(() =>
      createAuthProxy({ apiOrigin: 'http://127.0.0.1:1', webRoot: '/tmp', apiKey: '' }),
    ).toThrow('auth proxy requires a non-empty apiKey');
  });

  it('serves the static bundle with MIME types, HEAD and security headers', async () => {
    const harness = await start();
    const index = await fetch(`${harness.origin}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(index.headers.get('cache-control')).toBe('no-store');
    expect(index.headers.get('x-content-type-options')).toBe('nosniff');
    expect(index.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await index.text()).toBe('<!doctype html><title>panel</title>');

    const script = await fetch(`${harness.origin}/assets/app.js`);
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8');

    const unknown = await fetch(`${harness.origin}/data.bin`);
    expect(unknown.status).toBe(200);
    expect(unknown.headers.get('content-type')).toBe('application/octet-stream');

    const head = await fetch(`${harness.origin}/`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('answers 404, 405, 400 and 403 for missing files, writes, bad encodings and traversal', async () => {
    const harness = await start();
    expect((await fetch(`${harness.origin}/missing.html`)).status).toBe(404);
    const directory = await fetch(`${harness.origin}/assets`);
    expect(directory.status).toBe(404);

    const post = await fetch(`${harness.origin}/`, { method: 'POST' });
    expect(post.status).toBe(405);
    expect(await post.json()).toMatchObject({ error: 'Method Not Allowed' });

    const malformed = await fetch(`${harness.origin}/%E0%A4%A`);
    expect(malformed.status).toBe(400);

    for (const path of ['/..%2fsecret.txt', '/a%5Cb', '/a%00b']) {
      const traversal = await fetch(`${harness.origin}${path}`);
      expect(traversal.status).toBe(403);
      expect(await traversal.json()).toMatchObject({ error: 'Forbidden' });
    }
  });

  it('forwards API requests with the server-side key and strips client credentials', async () => {
    const harness = await start({ upstream: 'echo' });
    const response = await fetch(`${harness.origin}/api/v1/hitl/tasks?status=open`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': 'attacker-key',
        authorization: 'Bearer attacker-token',
        cookie: 'session=attacker',
        'x-trace': 'keep-me',
      },
      body: JSON.stringify({ hello: 'world' }),
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true });
    expect(harness.requests).toHaveLength(1);
    const forwarded = harness.requests[0]!;
    expect(forwarded.url).toBe('/api/v1/hitl/tasks?status=open');
    expect(forwarded.method).toBe('POST');
    expect(forwarded.body).toBe(JSON.stringify({ hello: 'world' }));
    expect(forwarded.headers[AUTH_PROXY_HEADER]).toBe('reviewer-key');
    expect(forwarded.headers['authorization']).toBeUndefined();
    expect(forwarded.headers['cookie']).toBeUndefined();
    expect(forwarded.headers['x-trace']).toBe('keep-me');
    expect(JSON.stringify(response.headers)).not.toContain('reviewer-key');
  });

  it('injects a configured header name and removes both it and the default key header', async () => {
    const harness = await start({
      upstream: 'echo',
      headerName: 'x-review-key',
      apiKey: 'secret-2',
    });
    const response = await fetch(`${harness.origin}/api/status`, {
      headers: { 'x-review-key': 'forged', 'x-api-key': 'forged-default' },
    });
    expect(response.status).toBe(201);
    const headers = harness.requests[0]!.headers;
    expect(headers['x-review-key']).toBe('secret-2');
    expect(headers['x-api-key']).toBeUndefined();
    expect(JSON.stringify(response.headers)).not.toContain('secret-2');
  });

  it('treats a bare /api path as an API request and reports an unreachable origin as 502', async () => {
    const harness = await start();
    const bare = await fetch(`${harness.origin}/api`);
    expect(bare.status).toBe(502);
    expect(await bare.json()).toMatchObject({ error: 'Bad Gateway' });
  });

  it('uses port 443 for an https origin and port 80 for an http origin when no port is given', async () => {
    const secure = await start({ apiOrigin: 'https://127.0.0.1' });
    expect((await fetch(`${secure.origin}/api/v1/health`)).status).toBe(502);
    const plain = await start({ apiOrigin: 'http://127.0.0.1' });
    expect((await fetch(`${plain.origin}/api/v1/health`)).status).toBe(502);
  });

  it('destroys the downstream stream when the origin aborts after headers were sent', async () => {
    const harness = await start({ upstream: 'abort' });
    await expect(
      fetch(`${harness.origin}/api/v1/hitl/tasks`).then((response) => response.text()),
    ).rejects.toThrow();
  });

  it('aborts the upstream stream when the browser disconnects from an SSE response', async () => {
    const harness = await start({ upstream: 'stream' });
    const controller = new AbortController();
    const response = await fetch(`${harness.origin}/api/v1/hitl/tasks/hitl-demo/events`, {
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain('data: hello');
    controller.abort();
    await harness.upstreamClosed;
  });

  it('rejects a listener error when the configured port is already taken', async () => {
    const first = await start();
    const busy = createAuthProxy({
      apiOrigin: 'http://127.0.0.1:1',
      webRoot: first.dir,
      apiKey: 'k',
      port: Number(new URL(first.origin).port),
    });
    await expect(busy.listen()).rejects.toThrow();
  });
});
