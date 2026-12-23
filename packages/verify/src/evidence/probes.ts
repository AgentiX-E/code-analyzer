// @code-analyzer/verify — the versioned probe set, threshold table and deterministic evidence report
// requested by issue #102. A probe set names fixtures and expected labels; a threshold table turns
// measured figures into an accept/refuse decision; the report is canonical JSON with a digest over
// its own content so two runs can be compared byte for byte.

import { createHash } from 'node:crypto';

export const PROBE_SCHEMA = 'code-analyzer-probe-set/v1';
export const EVIDENCE_SCHEMA = 'code-analyzer-evidence/v1';

export interface ProbeDecision {
  readonly gate: string;
  readonly allow: boolean;
  readonly code: string;
}

export interface ProbeCase {
  readonly id: string;
  readonly fixture: string;
  readonly relevant: readonly string[];
  readonly gains: Readonly<Record<string, number>>;
  readonly decision: ProbeDecision | null;
}

export interface ProbeSet {
  readonly schema: typeof PROBE_SCHEMA;
  readonly cases: readonly ProbeCase[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Return every problem in a candidate probe set; an empty list means it is valid. */
export function probeSetProblems(input: unknown): readonly string[] {
  const problems: string[] = [];
  if (!isRecord(input)) return ['probe set must be an object'];
  if (input['schema'] !== PROBE_SCHEMA) problems.push(`schema must be "${PROBE_SCHEMA}"`);
  const cases = input['cases'];
  if (!Array.isArray(cases) || cases.length === 0) {
    problems.push('cases must be a non-empty array');
    return problems;
  }
  const seen = new Set<string>();
  cases.forEach((entry: unknown, index: number) => {
    const at = `cases[${index}]`;
    if (!isRecord(entry)) {
      problems.push(`${at} must be an object`);
      return;
    }
    if (!nonEmptyString(entry['id'])) problems.push(`${at}.id must be a non-empty string`);
    else if (seen.has(entry['id'])) problems.push(`${at}.id "${entry['id']}" is duplicated`);
    else seen.add(entry['id']);
    if (!nonEmptyString(entry['fixture']))
      problems.push(`${at}.fixture must be a non-empty string`);
    const relevant = entry['relevant'];
    if (relevant !== undefined) {
      if (!Array.isArray(relevant)) problems.push(`${at}.relevant must be an array of ids`);
      else {
        const ids = new Set<string>();
        relevant.forEach((id: unknown, i: number) => {
          if (!nonEmptyString(id)) problems.push(`${at}.relevant[${i}] must be a non-empty string`);
          else if (ids.has(id)) problems.push(`${at}.relevant[${i}] "${id}" is duplicated`);
          else ids.add(id);
        });
      }
    }
    const gains = entry['gains'];
    if (gains !== undefined) {
      if (!isRecord(gains)) problems.push(`${at}.gains must be an object of non-negative numbers`);
      else {
        for (const [id, gain] of Object.entries(gains)) {
          if (!nonEmptyString(id)) problems.push(`${at}.gains has an empty id`);
          if (typeof gain !== 'number' || !Number.isFinite(gain) || gain < 0) {
            problems.push(`${at}.gains["${id}"] must be a finite non-negative number`);
          }
        }
      }
    }
    const decision = entry['decision'];
    if (decision !== undefined) {
      if (!isRecord(decision)) problems.push(`${at}.decision must be an object`);
      else {
        if (!nonEmptyString(decision['gate']))
          problems.push(`${at}.decision.gate must be a non-empty string`);
        if (typeof decision['allow'] !== 'boolean')
          problems.push(`${at}.decision.allow must be a boolean`);
        if (!nonEmptyString(decision['code']))
          problems.push(`${at}.decision.code must be a non-empty string`);
      }
    }
  });
  return problems;
}

/** Parse and validate a probe set; any problem throws with all of them joined into the message. */
export function parseProbeSet(input: unknown): ProbeSet {
  const problems = probeSetProblems(input);
  if (problems.length > 0) throw new Error(`invalid probe set: ${problems.join('; ')}`);
  const record = input as { cases: unknown[] };
  const cases = record.cases.map((raw): ProbeCase => {
    const entry = raw as Record<string, unknown>;
    const relevant = Array.isArray(entry['relevant']) ? (entry['relevant'] as string[]) : [];
    const gainsRecord = isRecord(entry['gains']) ? (entry['gains'] as Record<string, number>) : {};
    const gains: Record<string, number> = {};
    for (const key of Object.keys(gainsRecord).sort()) gains[key] = gainsRecord[key] as number;
    const decisionRaw = entry['decision'];
    const decision: ProbeDecision | null = isRecord(decisionRaw)
      ? {
          gate: decisionRaw['gate'] as string,
          allow: decisionRaw['allow'] as boolean,
          code: decisionRaw['code'] as string,
        }
      : null;
    return {
      id: entry['id'] as string,
      fixture: entry['fixture'] as string,
      relevant,
      gains,
      decision,
    };
  });
  return { schema: PROBE_SCHEMA, cases };
}

export interface ThresholdRule {
  readonly min?: number;
  readonly max?: number;
  /** Code written on a refusal; defaults to `BELOW_MIN` / `ABOVE_MAX`. */
  readonly code?: string;
}

export type ThresholdTable = Readonly<Record<string, ThresholdRule>>;

export interface ThresholdDecision {
  readonly metric: string;
  readonly value: number | null;
  readonly accepted: boolean;
  readonly code: string;
  readonly min?: number;
  readonly max?: number;
}

export interface ThresholdReport {
  readonly accepted: boolean;
  readonly decisions: readonly ThresholdDecision[];
}

/** Evaluate every threshold by sorted metric name; a missing metric is refused, never skipped. */
export function evaluateThresholds(
  metrics: Readonly<Record<string, number>>,
  thresholds: ThresholdTable,
): ThresholdReport {
  const decisions: ThresholdDecision[] = [];
  const ordered = Object.entries(thresholds).sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [metric, rule] of ordered) {
    const value = metrics[metric];
    const bounds: { min?: number; max?: number } = {};
    if (rule.min !== undefined) bounds.min = rule.min;
    if (rule.max !== undefined) bounds.max = rule.max;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      decisions.push({ metric, value: null, accepted: false, code: 'MISSING_METRIC', ...bounds });
      continue;
    }
    if (rule.min !== undefined && value < rule.min) {
      decisions.push({ metric, value, accepted: false, code: rule.code ?? 'BELOW_MIN', ...bounds });
      continue;
    }
    if (rule.max !== undefined && value > rule.max) {
      decisions.push({ metric, value, accepted: false, code: rule.code ?? 'ABOVE_MAX', ...bounds });
      continue;
    }
    decisions.push({ metric, value, accepted: true, code: 'OK', ...bounds });
  }
  return { accepted: decisions.every((d) => d.accepted), decisions };
}

/** Canonical JSON: object keys sorted at every depth, no whitespace, arrays kept in order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

/** SHA-256 over the canonical JSON of `value`, with the repository's `sha256:` prefix. */
export function digestOf(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`;
}

export interface EvidenceGroup {
  readonly cases: number;
  readonly metrics: Readonly<Record<string, number>>;
}

export interface EvidenceInput {
  readonly probeSet: ProbeSet;
  readonly metrics: Readonly<Record<string, number>>;
  readonly thresholds: ThresholdTable;
  readonly groups?: Readonly<Record<string, EvidenceGroup>>;
}

export interface EvidenceReport {
  readonly schema: typeof EVIDENCE_SCHEMA;
  readonly probes: string;
  readonly metrics: Readonly<Record<string, number>>;
  readonly thresholds: ThresholdReport;
  readonly groups: Readonly<Record<string, EvidenceGroup>> | null;
  readonly digest: string;
}

function sortedMetrics(metrics: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of Object.keys(metrics).sort()) out[key] = metrics[key] as number;
  return out;
}

/**
 * Build a deterministic evidence report: no timestamps, paths, pids or iteration-order fields.
 * The digest covers schema, probe digest, metrics, threshold decisions and groups — not itself.
 */
export function buildEvidenceReport(input: EvidenceInput): EvidenceReport {
  const metrics = sortedMetrics(input.metrics);
  const groups: Record<string, EvidenceGroup> | null =
    input.groups === undefined
      ? null
      : Object.fromEntries(
          Object.entries(input.groups)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([name, group]) => [
              name,
              { cases: group.cases, metrics: sortedMetrics(group.metrics) },
            ]),
        );
  const body: Omit<EvidenceReport, 'digest'> = {
    schema: EVIDENCE_SCHEMA,
    probes: digestOf(input.probeSet),
    metrics,
    thresholds: evaluateThresholds(metrics, input.thresholds),
    groups,
  };
  return { ...body, digest: digestOf(body) };
}
