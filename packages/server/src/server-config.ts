// @code-analyzer/server — Server Configuration
// Configuration types and defaults for the HTTP + SSE MCP server.

import type { MtlsConfig } from './middleware/mtls.js';
import type { RateLimitConfig } from './middleware/rate-limit.js';
import type { RoleName } from '@code-analyzer/core';

/** Full server configuration. All fields have sensible defaults. */
export interface ServerConfig {
  /** Host to bind to (default: '0.0.0.0') */
  host: string;
  /** Port to listen on (default: 3000) */
  port: number;
  /** API prefix for all routes (default: '/api/v1') */
  apiPrefix: string;
  /** CORS configuration */
  cors: CorsConfig;
  /** Authentication configuration */
  auth: AuthConfig;
  /** Logging configuration */
  logging: LoggingConfig;
  /** Rate limiting configuration */
  rateLimit: RateLimitConfig;
  /** mTLS (Mutual TLS) configuration */
  mtls: MtlsConfig;
  /** Server metadata returned by /health */
  metadata: ServerMetadata;
  /** Maximum request body size in bytes (default: 1MB) */
  maxBodySize: number;
  /** Connection keep-alive timeout in ms (default: 61000) */
  keepAliveTimeout: number;
  /** SSE heartbeat interval in ms (default: 15000) */
  sseHeartbeatMs: number;
  /** Maximum concurrent connections (default: 0 = unlimited) */
  maxConnections: number;
}

export interface CorsConfig {
  /** Allowed origins. '*' means all. Use array for specific origins. */
  origin: string | string[];
  /** Allowed HTTP methods */
  methods: string[];
  /** Allowed request headers */
  allowedHeaders: string[];
  /** Whether to expose headers to the client */
  exposedHeaders: string[];
  /** Whether credentials are allowed */
  credentials: boolean;
  /** Preflight cache duration in seconds */
  maxAge: number;
}

/**
 * The identity a request acts as once its API key is accepted.
 *
 * `id` is what HITL answers record in `by` and what annotations record in `author`; `roles` are the
 * RBAC roles that grant permissions (`viewer`, `developer`, `reviewer`, `ci-bot`, `admin`, or a role
 * defined on the RBAC engine). One principal can hold several roles.
 */
export interface AuthIdentity {
  id: string;
  roles: RoleName[];
}

/**
 * An API key bound to one identity. A key listed here does not need to repeat in `apiKeys`: the
 * principal list is itself a list of accepted keys.
 */
export interface AuthPrincipal extends AuthIdentity {
  apiKey: string;
}

export interface AuthConfig {
  /** Whether authentication is enabled */
  enabled: boolean;
  /** API keys that are allowed access (header: x-api-key) */
  apiKeys: string[];
  /**
   * Header name for the API key. Optional because `DEFAULT_CONFIG` supplies `'x-api-key'` and the
   * config is assembled by spreading it — a caller that omits this field gets the documented default.
   * Requiring it here made seven tests that rely on that default fail to typecheck.
   */
  headerName?: string;
  /**
   * Principal-scoped keys. When a request authenticates with one of these keys, its HITL identity
   * (`by`, `author`) is bound to the principal and every HITL action is checked against the
   * principal's RBAC roles.
   */
  principals?: AuthPrincipal[];
  /**
   * Identity handed to a key that appears in `apiKeys` without a matching `principals` entry.
   * Defaults to `{ id: 'api-key', roles: ['admin'] }` so an existing deployment keeps full access
   * after upgrading; set it to a narrower identity to make bare keys read-only.
   */
  defaultPrincipal?: AuthIdentity;
}

export interface LoggingConfig {
  /** Whether request logging is enabled */
  enabled: boolean;
  /** Log level: 'silent' | 'error' | 'warn' | 'info' | 'debug' */
  level: 'silent' | 'error' | 'warn' | 'info' | 'debug';
  /** Whether to include request body in logs */
  includeBody: boolean;
  /** Whether to pretty-print logs */
  pretty: boolean;
}

export interface ServerMetadata {
  /** Server name */
  name: string;
  /** Server version */
  version: string;
  /** Environment description */
  environment: string;
}

/** Default server configuration. Override via createServer() options. */
export const DEFAULT_CONFIG: ServerConfig = {
  host: '0.0.0.0',
  port: 3000,
  apiPrefix: '/api/v1',
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key'],
    exposedHeaders: ['x-request-id', 'x-response-time'],
    credentials: false,
    maxAge: 86400,
  },
  auth: {
    enabled: false,
    apiKeys: [],
    headerName: 'x-api-key',
  },
  logging: {
    enabled: true,
    level: 'info',
    includeBody: false,
    pretty: false,
  },
  metadata: {
    name: 'code-analyzer',
    version: '0.1.0',
    environment: 'production',
  },
  rateLimit: {
    enabled: false,
    windowMs: 60_000,
    maxRequests: 100,
    addHeaders: true,
  },
  mtls: {
    enabled: false,
    caCerts: [],
    requireCert: false,
    skipHealthEndpoints: true,
    failureMode: 'reject',
  },
  maxBodySize: 1_048_576,
  keepAliveTimeout: 61_000,
  sseHeartbeatMs: 15_000,
  maxConnections: 0,
};

/**
 * A partial view of a config tree, one level down for each nested object.
 *
 * `Partial<ServerConfig>` only makes the top level optional, so `cors: { origin }` was rejected even though
 * the merge below spreads `DEFAULT_CONFIG.cors` first and therefore supports it — the tests were relying on
 * documented behaviour. This is what the deep merge actually accepts.
 *
 * Arrays and functions are passed through **unchanged**: mapping over either produces nonsense. A
 * `string[]` becomes a set of optional array methods, and a callback such as `keyGenerator` becomes `{}` —
 * which is how the first version of this type broke the `RateLimitConfig` default it was meant to describe.
 */
export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends (...args: never[]) => unknown
    ? T
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T;

/**
 * Merge the auth segment with its defaults.
 *
 * `DeepPartial` recursively makes every field optional, which turns the principal list into entries
 * with optional ids and roles; auth is a plain config segment whose arrays and principals pass
 * through whole, so the shallow view is the accurate one here.
 */
function resolveAuth(overrides?: DeepPartial<AuthConfig>): AuthConfig {
  if (!overrides) return { ...DEFAULT_CONFIG.auth };
  return { ...DEFAULT_CONFIG.auth, ...(overrides as Partial<AuthConfig>) };
}

/**
 * Merge user-provided config with defaults. Deep merges nested objects.
 */
export function resolveConfig(overrides?: DeepPartial<ServerConfig>): ServerConfig {
  if (!overrides) {
    return {
      ...DEFAULT_CONFIG,
      cors: { ...DEFAULT_CONFIG.cors },
      auth: resolveAuth(),
      logging: { ...DEFAULT_CONFIG.logging },
      rateLimit: { ...DEFAULT_CONFIG.rateLimit },
      metadata: { ...DEFAULT_CONFIG.metadata },
    };
  }

  return {
    host: overrides.host ?? DEFAULT_CONFIG.host,
    port: overrides.port ?? DEFAULT_CONFIG.port,
    apiPrefix: overrides.apiPrefix ?? DEFAULT_CONFIG.apiPrefix,
    cors: overrides.cors
      ? { ...DEFAULT_CONFIG.cors, ...overrides.cors }
      : { ...DEFAULT_CONFIG.cors },
    auth: resolveAuth(overrides.auth),
    logging: overrides.logging
      ? { ...DEFAULT_CONFIG.logging, ...overrides.logging }
      : { ...DEFAULT_CONFIG.logging },
    rateLimit: overrides.rateLimit
      ? { ...DEFAULT_CONFIG.rateLimit, ...overrides.rateLimit }
      : { ...DEFAULT_CONFIG.rateLimit },
    mtls: overrides.mtls
      ? { ...DEFAULT_CONFIG.mtls, ...overrides.mtls }
      : { ...DEFAULT_CONFIG.mtls },
    metadata: overrides.metadata
      ? { ...DEFAULT_CONFIG.metadata, ...overrides.metadata }
      : { ...DEFAULT_CONFIG.metadata },
    maxBodySize: overrides.maxBodySize ?? DEFAULT_CONFIG.maxBodySize,
    keepAliveTimeout: overrides.keepAliveTimeout ?? DEFAULT_CONFIG.keepAliveTimeout,
    sseHeartbeatMs: overrides.sseHeartbeatMs ?? DEFAULT_CONFIG.sseHeartbeatMs,
    maxConnections: overrides.maxConnections ?? DEFAULT_CONFIG.maxConnections,
  };
}
