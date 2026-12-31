// @code-analyzer/server — Server Configuration
// Configuration types and defaults for the HTTP + SSE MCP server.

import type { MtlsConfig } from './middleware/mtls.js';
import type { RateLimitConfig } from './middleware/rate-limit.js';
import type { RoleName, TelemetryMode } from '@code-analyzer/core';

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
  /** Telemetry port settings; off by default. */
  telemetry: TelemetryServerConfig;
  /** Published records this server may serve read-only to the web dashboard; empty by default. */
  benchmarks: BenchmarksServerConfig;
}

/**
 * Published record settings for the HTTP server.
 *
 * **A record is pointed at, never measured here.** `deadCodePath` names a published dead-code record on disk; when
 * set, `GET {prefix}/benchmarks/dead-code` serves a normalised view of it for the Dead Code panel. It is read-only
 * and never consulted by any scan, so the product's answers cannot depend on it.
 */
export interface BenchmarksServerConfig {
  /** Path to the published dead-code record; empty means the route answers `available: false`. */
  deadCodePath: string;
}

/**
 * Telemetry settings for the HTTP server.
 *
 * **Every signal is off unless the deployment asks for it.** `mode` takes precedence over `enabled`; an unset mode
 * defers to `enabled` (all families) and then to `CODE_ANALYZER_TELEMETRY`. The Prometheus scrape route is a
 * separate switch: it is registered only when `prometheus.enabled` is true, and turning it on with telemetry off
 * records metrics so the route has something to expose.
 *
 * `snapshot.enabled` keeps a bounded in-memory copy of what the port recorded (`GET {prefix}/telemetry/snapshot`),
 * which is what the web Telemetry tab draws. It is off by default and independent of the scrape route; when it is
 * on, the recorder also feeds the Prometheus sink so a scrape and a snapshot describe the same traffic.
 */
export interface TelemetryServerConfig {
  /** Convenience switch: `true` means all families when `mode` is unset. */
  enabled: boolean;
  /** Signal mode; `off` defers to `enabled` and then the environment. */
  mode: TelemetryMode;
  /** Host default dimensions attached to spans and events, and to metrics when allowlisted. */
  attributes: Record<string, string>;
  /** Keys from `attributes` that may appear on metric points. */
  metricDimensions: string[];
  /** Optional Prometheus text bridge. */
  prometheus: {
    /** Expose `GET /metrics`. Default false. */
    enabled: boolean;
  };
  /** Bounded in-memory recorder behind `GET {prefix}/telemetry/snapshot`. */
  snapshot: {
    /** Keep a bounded ring of recent spans, points and events. Default false. */
    enabled: boolean;
  };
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
  telemetry: {
    enabled: false,
    mode: 'off',
    attributes: {},
    metricDimensions: [],
    prometheus: {
      enabled: false,
    },
    snapshot: {
      enabled: false,
    },
  },
  benchmarks: {
    deadCodePath: '',
  },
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
      telemetry: {
        ...DEFAULT_CONFIG.telemetry,
        attributes: { ...DEFAULT_CONFIG.telemetry.attributes },
        metricDimensions: [...DEFAULT_CONFIG.telemetry.metricDimensions],
        prometheus: { ...DEFAULT_CONFIG.telemetry.prometheus },
        snapshot: { ...DEFAULT_CONFIG.telemetry.snapshot },
      },
      benchmarks: { ...DEFAULT_CONFIG.benchmarks },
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
    telemetry: {
      enabled: overrides.telemetry?.enabled ?? DEFAULT_CONFIG.telemetry.enabled,
      mode: overrides.telemetry?.mode ?? DEFAULT_CONFIG.telemetry.mode,
      attributes: {
        ...DEFAULT_CONFIG.telemetry.attributes,
        ...((overrides.telemetry?.attributes as Record<string, string> | undefined) ?? {}),
      },
      metricDimensions:
        overrides.telemetry?.metricDimensions !== undefined
          ? [...overrides.telemetry.metricDimensions]
          : [...DEFAULT_CONFIG.telemetry.metricDimensions],
      prometheus: {
        enabled:
          overrides.telemetry?.prometheus?.enabled ?? DEFAULT_CONFIG.telemetry.prometheus.enabled,
      },
      snapshot: {
        enabled:
          overrides.telemetry?.snapshot?.enabled ?? DEFAULT_CONFIG.telemetry.snapshot.enabled,
      },
    },
    benchmarks: {
      deadCodePath: overrides.benchmarks?.deadCodePath ?? DEFAULT_CONFIG.benchmarks.deadCodePath,
    },
  };
}
