// @code-analyzer/server — Telemetry snapshot route
//
// **What this server recorded, read back over HTTP.** The web Telemetry tab draws the server's own spans, metric
// points and events from here; a deployment that does not keep a snapshot gets an explicit `recording: false`
// payload rather than a 404, so the panel can say why the page is empty instead of showing a request error.
//
// The snapshot is bounded at the port and at the route: the ring buffer keeps the newest entries, and `?limit=`
// caps how many of each family one response carries while `totals` still reports the full buffer size.

import type { ServerConfig } from '../server-config.js';
import type {
  MetricPoint,
  RecordedEvent,
  RecordedEvictions,
  RecordedSpan,
  Telemetry,
  TelemetryAttributes,
  TelemetryDiagnostics,
  TelemetrySnapshot,
} from '@code-analyzer/core';
import type { FastifyInstance } from 'fastify';

/** Default number of entries per family returned when `?limit=` is absent. */
export const DEFAULT_SNAPSHOT_LIMIT = 500;

/** Largest number of entries per family one response may carry. */
export const MAX_SNAPSHOT_LIMIT = 2000;

/** The JSON body of `GET {prefix}/telemetry/snapshot`. */
export interface TelemetrySnapshotResponse {
  /** True when the telemetry port is enabled at all. */
  readonly enabled: boolean;
  /** True when a recorder answered — the arrays below are only meaningful when this is true. */
  readonly recording: boolean;
  /** Host default dimensions the port attaches to spans and events. */
  readonly attributes: TelemetryAttributes;
  /** The port's own counters, or null when the port exposes none. */
  readonly diagnostics: TelemetryDiagnostics | null;
  /** The per-family cap applied to this response. */
  readonly limit: number;
  /** Sizes of the recorder's buffers before slicing. */
  readonly totals: { readonly spans: number; readonly points: number; readonly events: number };
  /** Entries the ring buffers have evicted since the recorder started; they are no longer in the snapshot. */
  readonly evicted: RecordedEvictions;
  readonly spans: readonly RecordedSpan[];
  readonly points: readonly MetricPoint[];
  readonly events: readonly RecordedEvent[];
}

/** A recorder is a port that can produce a snapshot; the base `Telemetry` interface does not require it. */
type SnapshotCapable = Telemetry & { snapshot?: () => TelemetrySnapshot };

/** Read `?limit=`: absent or unparseable means the default, anything else is clamped to 1..MAX. */
export function parseSnapshotLimit(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_SNAPSHOT_LIMIT;
  const value = Number(raw);
  if (!Number.isFinite(value)) return DEFAULT_SNAPSHOT_LIMIT;
  return Math.min(MAX_SNAPSHOT_LIMIT, Math.max(1, Math.floor(value)));
}

/** Build the snapshot payload from a port, whether or not it keeps a recorder. */
export function buildTelemetrySnapshot(
  telemetry: Telemetry,
  rawLimit?: unknown,
): TelemetrySnapshotResponse {
  const limit = parseSnapshotLimit(rawLimit);
  const capable = telemetry as SnapshotCapable;
  const snapshot = typeof capable.snapshot === 'function' ? capable.snapshot() : null;
  const diagnostics = telemetry.diagnostics?.() ?? null;
  const base = {
    enabled: telemetry.enabled,
    attributes: { ...telemetry.attributes },
    diagnostics,
    limit,
  };
  if (snapshot === null) {
    return {
      ...base,
      recording: false,
      totals: { spans: 0, points: 0, events: 0 },
      evicted: { spans: 0, points: 0, events: 0 },
      spans: [],
      points: [],
      events: [],
    };
  }
  return {
    ...base,
    recording: true,
    totals: {
      spans: snapshot.spans.length,
      points: snapshot.points.length,
      events: snapshot.events.length,
    },
    evicted: snapshot.evicted,
    spans: snapshot.spans.slice(-limit),
    points: snapshot.points.slice(-limit),
    events: snapshot.events.slice(-limit),
  };
}

/**
 * Register `GET {prefix}/telemetry/snapshot`.
 *
 * The route is always registered: without a recorder it answers `recording: false`, which is a state the panel
 * renders deliberately.
 */
export function registerTelemetryRoutes(
  app: FastifyInstance,
  config: ServerConfig,
  getTelemetry: () => Telemetry,
): void {
  app.get(`${config.apiPrefix}/telemetry/snapshot`, async (request, reply) => {
    const query = request.query as { limit?: unknown };
    return reply.status(200).send(buildTelemetrySnapshot(getTelemetry(), query.limit));
  });
}
