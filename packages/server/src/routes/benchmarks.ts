// @code-analyzer/server — Published dead-code record route
//
// **A read-only view of a record the operator points at, never a measurement this server runs.** The Dead Code
// panel draws the published per-corpus record (our findings, the reference tool's, precision and recall over the
// oracle's decidable universe) beside the live scan, so a reader can see what the claim rests on without opening
// the repository. The file is chosen by configuration (`benchmarks.deadCodePath`); this server neither evaluates
// anything nor lets the record influence a scan — the route only reads and normalises a JSON document.

import { readFileSync } from 'node:fs';

import type { ServerConfig } from '../server-config.js';
import type { FastifyInstance } from 'fastify';

/** Why the scorecard carries no rows: served, not configured, unreadable, or not a dead-code record. */
export type DeadCodeRecordReason = 'served' | 'not-configured' | 'unreadable' | 'malformed';

/** One measured corpus in the published record. */
export interface DeadCodeScorecardRow {
  readonly repo: string;
  readonly language: string;
  readonly package: string;
  readonly findings: number;
  readonly published: number;
  readonly oracleUniverse: number;
  readonly oracleDead: number;
  readonly precision: number | null;
  readonly recall: number | null;
  readonly competitor: string;
  readonly competitorFindings: number;
  readonly competitorPrecision: number | null;
  readonly competitorRecall: number | null;
}

/** The JSON body of `GET {prefix}/benchmarks/dead-code`. */
export interface DeadCodeScorecard {
  /** True only when a record was read and held at least one corpus. */
  readonly available: boolean;
  readonly reason: DeadCodeRecordReason;
  readonly measuredAt: string | null;
  readonly languages: readonly string[];
  readonly assertionLoad: {
    readonly ours: number;
    readonly competitor: number;
    readonly ratio: number;
  } | null;
  readonly rows: readonly DeadCodeScorecardRow[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function rate(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function scorecardRow(raw: unknown): DeadCodeScorecardRow | null {
  if (!isRecord(raw) || typeof raw['repo'] !== 'string' || raw['repo'].length === 0) return null;
  const decidable = isRecord(raw['decidable']) ? raw['decidable'] : {};
  const ours = isRecord(decidable['ours']) ? decidable['ours'] : {};
  const competitor = isRecord(decidable['competitor']) ? decidable['competitor'] : {};
  return {
    repo: raw['repo'],
    language: text(raw['language']),
    package: text(raw['package']),
    findings: count(raw['oursDead']),
    published: count(raw['publishedRescued']),
    oracleUniverse: count(decidable['universe']),
    oracleDead: count(decidable['oracleDead']),
    precision: rate(ours['precision']),
    recall: rate(ours['recall']),
    competitor: text(raw['competitor']),
    competitorFindings: count(raw['competitorTotal']),
    competitorPrecision: rate(competitor['precision']),
    competitorRecall: rate(competitor['recall']),
  };
}

function emptyScorecard(reason: DeadCodeRecordReason): DeadCodeScorecard {
  return {
    available: false,
    reason,
    measuredAt: null,
    languages: [],
    assertionLoad: null,
    rows: [],
  };
}

/**
 * Read a published dead-code record from disk and normalise it for the browser.
 *
 * An unreadable or malformed file is a `200` with `available: false` and a reason, not an error: the panel says
 * which of the four states it is in instead of showing a failed request.
 */
export function readDeadCodeScorecard(path: string): DeadCodeScorecard {
  if (path.length === 0) return emptyScorecard('not-configured');
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return emptyScorecard('unreadable');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return emptyScorecard('malformed');
  }
  if (!isRecord(parsed) || !Array.isArray(parsed['rows'])) return emptyScorecard('malformed');
  const rows = parsed['rows']
    .map(scorecardRow)
    .filter((row): row is DeadCodeScorecardRow => row !== null);
  if (rows.length === 0) return emptyScorecard('malformed');
  const languages = [
    ...new Set(rows.map((row) => row.language).filter((name) => name.length > 0)),
  ].sort();
  const load = parsed['assertionLoad'];
  return {
    available: true,
    reason: 'served',
    measuredAt: typeof parsed['measuredAt'] === 'string' ? parsed['measuredAt'] : null,
    languages,
    assertionLoad: isRecord(load)
      ? {
          ours: count(load['ours']),
          competitor: count(load['competitor']),
          ratio: rate(load['ratio']) ?? 0,
        }
      : null,
    rows,
  };
}

/** Register `GET {prefix}/benchmarks/dead-code`, always answered from configuration. */
export function registerBenchmarkRoutes(app: FastifyInstance, config: ServerConfig): void {
  app.get(`${config.apiPrefix}/benchmarks/dead-code`, async (_request, reply) => {
    return reply.status(200).send(readDeadCodeScorecard(config.benchmarks.deadCodePath));
  });
}
