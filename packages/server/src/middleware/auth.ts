// @code-analyzer/server — Auth Middleware
// API key-based authentication for protected routes.

import type { AuthConfig, AuthIdentity, AuthPrincipal } from '../server-config.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    /** Identity resolved from the API key; null while auth is disabled or before auth runs. */
    authPrincipal: AuthPrincipal | null;
  }
}

/** Identity used for a bare key in `apiKeys` that has no `principals` entry. */
const FALLBACK_IDENTITY: AuthIdentity = { id: 'api-key', roles: ['admin'] };

/** Identity handed to a bare key that has no matching principal entry. */
export function defaultPrincipalOf(auth: AuthConfig): AuthIdentity {
  return auth.defaultPrincipal ?? FALLBACK_IDENTITY;
}

/** The configured principal bound to a key, or null when the key has no principal entry. */
export function resolveAuthPrincipal(auth: AuthConfig, apiKey: string): AuthPrincipal | null {
  const principal = (auth.principals ?? []).find((candidate) => candidate.apiKey === apiKey);
  if (!principal) return null;
  return { apiKey: principal.apiKey, id: principal.id, roles: [...principal.roles] };
}

/** Whether a key is accepted at all: either a bare key or the key of a configured principal. */
export function isAcceptedApiKey(auth: AuthConfig, apiKey: string): boolean {
  if (auth.apiKeys.includes(apiKey)) return true;
  return (auth.principals ?? []).some((candidate) => candidate.apiKey === apiKey);
}

/** Identity a key acts as: its principal entry when it has one, the default identity otherwise. */
export function principalForKey(auth: AuthConfig, apiKey: string): AuthIdentity {
  const principal = resolveAuthPrincipal(auth, apiKey);
  if (principal) return { id: principal.id, roles: principal.roles };
  return defaultPrincipalOf(auth);
}

/**
 * Register authentication middleware on a Fastify instance.
 * When enabled, validates x-api-key or Authorization header against allowed keys and binds the
 * request to the identity that key represents.
 */
export function registerAuth(app: FastifyInstance, config: AuthConfig): void {
  app.decorateRequest('authPrincipal', null);
  if (!config.enabled) return;

  app.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    // Skip auth for health and OPTIONS
    const url = request.url;
    if (url.startsWith('/health') || url === '/api/v1/health' || request.method === 'OPTIONS') {
      return;
    }

    // The default lives in `DEFAULT_CONFIG`; resolving it here keeps the fallback visible at the point
    // that depends on it rather than implying the value is always present.
    const headerName = config.headerName ?? 'x-api-key';
    const apiKey = extractApiKey(request, headerName);
    if (!apiKey) {
      return reply.status(401).send({
        error: 'Unauthorized',
        message: `Missing authentication. Provide '${headerName}' header.`,
      });
    }

    if (!isAcceptedApiKey(config, apiKey)) {
      return reply.status(403).send({
        error: 'Forbidden',
        message: 'Invalid API key.',
      });
    }

    request.authPrincipal = resolveAuthPrincipal(config, apiKey) ?? {
      apiKey,
      ...principalForKey(config, apiKey),
    };
  });
}

/**
 * Extract API key from request headers.
 * Checks custom header first, then Authorization Bearer token.
 */
function extractApiKey(request: FastifyRequest, headerName: string): string | null {
  // Check custom header
  const customKey = request.headers[headerName];
  if (typeof customKey === 'string' && customKey.length > 0) {
    return customKey;
  }

  // Check Authorization: Bearer <key>
  const auth = request.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7);
  }

  return null;
}
