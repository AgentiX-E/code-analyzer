// @code-analyzer/web — telemetry snapshot API client
//
// The Telemetry tab reads what the server's own telemetry port recorded: its recent spans, metric points and
// events, the port's diagnostics counters, and — when the server keeps no recorder — an explicit `recording: false`
// payload the panel renders as an explanation rather than an error.

// @ts-expect-error Vite provides import.meta.env at build time; the env object is an index signature
const configuredBase: unknown = import.meta.env?.VITE_API_BASE;
const API_BASE: string =
  typeof configuredBase === 'string' && configuredBase.length > 0 ? configuredBase : '/api/v1';

/** One event inside a recorded span. */
export interface TelemetrySpanEvent {
  name: string;
  attributes: Record<string, unknown>;
  time: number;
}

/** A finished span as the recorder kept it. */
export interface TelemetrySpan {
  name: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  kind: string;
  attributes: Record<string, unknown>;
  events: TelemetrySpanEvent[];
  errors: string[];
  status?: 'ok' | 'error';
  statusMessage?: string;
  startTime: number;
  endTime: number;
  durationMs: number;
}

/** One metric sample: a counter increment, a histogram observation or a gauge reading. */
export interface TelemetryPoint {
  kind: 'counter' | 'histogram' | 'gauge';
  name: string;
  value: number;
  attributes: Record<string, unknown>;
  unit?: string;
  time: number;
}

/** One structured event. */
export interface TelemetryEventRecord {
  name: string;
  level: string;
  attributes: Record<string, unknown>;
  time: number;
}

/** The port's own counters. */
export interface TelemetryDiagnostics {
  droppedAttributes: number;
  truncatedValues: number;
  droppedPoints: number;
  sinkErrors: number;
}

/** The server's answer to `GET {prefix}/telemetry/snapshot`. */
export interface TelemetrySnapshot {
  enabled: boolean;
  recording: boolean;
  attributes: Record<string, unknown>;
  diagnostics: TelemetryDiagnostics | null;
  limit: number;
  totals: { spans: number; points: number; events: number };
  evicted: { spans: number; points: number; events: number };
  spans: TelemetrySpan[];
  points: TelemetryPoint[];
  events: TelemetryEventRecord[];
}

/** Thrown when the snapshot route answers with a non-OK status or a body that is not a snapshot. */
export class TelemetryApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'TelemetryApiError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/** Read the snapshot, asking for at most `limit` entries per family. Throws `TelemetryApiError` on a bad answer. */
export async function getTelemetrySnapshot(limit = 500): Promise<TelemetrySnapshot> {
  const response = await fetch(`${API_BASE}/telemetry/snapshot?limit=${String(limit)}`);
  if (!response.ok) {
    throw new TelemetryApiError(
      response.status,
      `HTTP ${String(response.status)}: ${response.statusText}`,
    );
  }
  const body: unknown = await response.json();
  if (!isRecord(body) || typeof body['recording'] !== 'boolean' || !Array.isArray(body['spans'])) {
    throw new TelemetryApiError(
      response.status,
      'The snapshot response did not have the expected shape',
    );
  }
  return body as unknown as TelemetrySnapshot;
}
