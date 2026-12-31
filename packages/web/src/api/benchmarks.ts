// @code-analyzer/web — published dead-code record API client
//
// The Dead Code tab reads the published record the server is configured with (`GET {prefix}/benchmarks/dead-code`):
// per-corpus findings next to the reference tool's, precision and recall over the oracle's decidable universe, and
// the assertion load across the whole record. The client is read-only; nothing here runs a measurement.

// @ts-expect-error Vite provides import.meta.env at build time; the env object is an index signature
const configuredBase: unknown = import.meta.env?.VITE_API_BASE;
const API_BASE: string =
  typeof configuredBase === 'string' && configuredBase.length > 0 ? configuredBase : '/api/v1';

/** One measured corpus in the published record. */
export interface DeadCodeScorecardRow {
  repo: string;
  language: string;
  package: string;
  findings: number;
  published: number;
  oracleUniverse: number;
  oracleDead: number;
  precision: number | null;
  recall: number | null;
  competitor: string;
  competitorFindings: number;
  competitorPrecision: number | null;
  competitorRecall: number | null;
}

/** Why the scorecard carries no rows. */
export type DeadCodeRecordReason = 'served' | 'not-configured' | 'unreadable' | 'malformed';

/** The server's answer to `GET {prefix}/benchmarks/dead-code`. */
export interface DeadCodeScorecard {
  available: boolean;
  reason: DeadCodeRecordReason;
  measuredAt: string | null;
  languages: string[];
  assertionLoad: { ours: number; competitor: number; ratio: number } | null;
  rows: DeadCodeScorecardRow[];
}

/** Thrown when the route answers with a non-OK status or a body that is not a dead-code scorecard. */
export class BenchmarksApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'BenchmarksApiError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/** Read the published dead-code record. Throws `BenchmarksApiError` on a bad answer. */
export async function getDeadCodeScorecard(): Promise<DeadCodeScorecard> {
  const response = await fetch(`${API_BASE}/benchmarks/dead-code`);
  if (!response.ok) {
    throw new BenchmarksApiError(
      response.status,
      `HTTP ${String(response.status)}: ${response.statusText}`,
    );
  }
  const body: unknown = await response.json();
  if (
    !isRecord(body) ||
    typeof body['available'] !== 'boolean' ||
    !Array.isArray(body['rows']) ||
    !Array.isArray(body['languages'])
  ) {
    throw new BenchmarksApiError(
      response.status,
      'The dead-code record response did not have the expected shape',
    );
  }
  return body as unknown as DeadCodeScorecard;
}
