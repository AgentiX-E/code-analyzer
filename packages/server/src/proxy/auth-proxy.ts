// @code-analyzer/server — same-origin reverse proxy for an authenticated browser surface
//
// A browser page cannot attach an API-key header to EventSource, and shipping a key in the page bytes
// would hand it to every visitor. This proxy serves a built static bundle and forwards `/api/*` to the
// API origin with the configured credential injected server-side. Any credential the browser sent is
// removed before the request is forwarded, so a page cannot forge or downgrade the reviewer identity.
// The key is written only onto the upstream request; no response or static byte contains it.

import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { extname, resolve } from 'node:path';

import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Header name used by the server middleware when no override is configured. */
export const AUTH_PROXY_HEADER = 'x-api-key';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

const CREDENTIAL_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization']);

export interface AuthProxyOptions {
  /** Origin of the API server, e.g. `http://127.0.0.1:3001`. */
  readonly apiOrigin: string;
  /** Directory holding the built static bundle (`index.html`, assets). */
  readonly webRoot: string;
  /** Credential injected on every forwarded API request. Never sent to the browser. */
  readonly apiKey: string;
  /** Header the API server reads; defaults to `x-api-key`. */
  readonly headerName?: string;
  /** Bind address; defaults to `127.0.0.1`. */
  readonly host?: string;
  /** Bind port; `0` picks a free port. */
  readonly port?: number;
}

export interface AuthProxy {
  readonly server: Server;
  /** Start listening and return the browser-facing origin. */
  listen(): Promise<string>;
  /** Close the listener and destroy connections kept open by SSE streams. */
  close(): Promise<void>;
}

function jsonError(status: number, error: string, message: string): string {
  return JSON.stringify({ error, message, statusCode: status });
}

function safeDecode(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

/** Create the proxy server. Nothing is bound until `listen()` is called. */
export function createAuthProxy(options: AuthProxyOptions): AuthProxy {
  if (options.apiKey.length === 0) {
    throw new Error('auth proxy requires a non-empty apiKey');
  }
  const target = new URL(options.apiOrigin);
  const webRoot = resolve(options.webRoot);
  const headerName = (options.headerName ?? AUTH_PROXY_HEADER).toLowerCase();
  const port = options.port ?? 0;
  const host = options.host ?? '127.0.0.1';

  const server = createHttpServer((request, response) => {
    // IncomingMessage.url is always set for HTTP server requests; the URL parser needs a string.
    const url = new URL(request.url as string, 'http://proxy.local');
    const pathname = url.pathname;

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const headers: IncomingHttpHeaders = {};
      for (const [key, value] of Object.entries(request.headers)) {
        const lower = key.toLowerCase();
        if (
          lower === headerName ||
          lower === AUTH_PROXY_HEADER ||
          lower === 'host' ||
          CREDENTIAL_HEADERS.has(lower)
        ) {
          continue;
        }
        headers[key] = value;
      }
      headers['host'] = target.host;
      headers[headerName] = options.apiKey;
      const fail = (): void => {
        if (response.headersSent) {
          response.destroy();
          return;
        }
        response.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
        response.end(jsonError(502, 'Bad Gateway', 'API origin unreachable'));
      };
      const upstream = httpRequest(
        {
          hostname: target.hostname,
          port:
            target.port.length > 0 ? Number(target.port) : target.protocol === 'https:' ? 443 : 80,
          path: `${pathname}${url.search}`,
          method: request.method,
          headers,
          agent: false,
        },
        (upstreamResponse) => {
          upstreamResponse.on('error', fail);
          // A response event always carries its status code; the 502 fallback exists only for the type.
          response.writeHead(upstreamResponse.statusCode as number, upstreamResponse.headers);
          upstreamResponse.pipe(response);
        },
      );
      upstream.on('error', fail);
      // A browser that closes an SSE stream must not leave the upstream request running: abort it.
      response.on('close', () => {
        if (!response.writableFinished) upstream.destroy();
      });
      request.pipe(upstream);
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { 'content-type': 'application/json; charset=utf-8' });
      response.end(jsonError(405, 'Method Not Allowed', 'static bundle accepts GET and HEAD'));
      return;
    }

    const decoded = safeDecode(pathname);
    if (decoded === null) {
      response.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      response.end(jsonError(400, 'Bad Request', 'malformed path encoding'));
      return;
    }
    if (/\.\.|\\|\0/.test(decoded)) {
      response.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
      response.end(jsonError(403, 'Forbidden', 'path traversal refused'));
      return;
    }
    const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const file = resolve(webRoot, relative);
    let body: Buffer;
    try {
      body = readFileSync(file);
    } catch {
      response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
      response.end(jsonError(404, 'Not Found', 'static file not found'));
      return;
    }
    const type = MIME_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    response.writeHead(200, {
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  });

  return {
    server,
    listen: () =>
      new Promise<string>((resolveListen, reject) => {
        const onError = (error: Error): void => {
          reject(error);
        };
        server.once('error', onError);
        server.listen(port, host, () => {
          server.off('error', onError);
          const address = server.address() as AddressInfo;
          resolveListen(`http://${host}:${String(address.port)}`);
        });
      }),
    close: () =>
      new Promise<void>((resolveClose) => {
        server.closeAllConnections();
        server.close(() => {
          resolveClose();
        });
      }),
  };
}
