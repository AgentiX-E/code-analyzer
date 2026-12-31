// @code-analyzer/core — Telemetry attribute rules
//
// Every host-supplied key and every call-site attribute passes through these functions. The rules are
// enforced here rather than trusted to callers: a reserved prefix cannot be overwritten by a host, a
// high-cardinality key cannot reach a metric, overflow is dropped and counted, and nothing throws.

import type { TelemetryAttributeValue, TelemetryAttributes, DiagnosticsState } from './types.js';

/** A valid attribute key: lower-case start, at most 64 characters of `[a-z0-9_.-]`. */
export const ATTRIBUTE_KEY_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;

/** Prefixes owned by the library; a host dimension may not claim one. */
export const RESERVED_ATTRIBUTE_PREFIXES = [
  'code_analyzer.',
  'gen_ai.',
  'mcp.',
  'http.',
  'error.',
] as const;

/** Keys refused on metric points even when a host allowlists them: they are unbounded or content. */
export const FORBIDDEN_METRIC_KEYS: ReadonlySet<string> = new Set([
  'trace.id',
  'span.id',
  'finding.id',
  'file.path',
  'pr.number',
  'user.id',
  'prompt',
  'completion',
  'gen_ai.input.messages',
  'gen_ai.output.messages',
]);

/** Caps applied to every layer. */
export const MAX_METRIC_ATTRIBUTES = 20;
export const MAX_SPAN_ATTRIBUTES = 64;
export const MAX_METRIC_VALUE_LENGTH = 128;
export const MAX_SPAN_VALUE_LENGTH = 1024;
export const MAX_CONTENT_LENGTH = 8192;
export const CONTENT_TRUNCATION_MARKER = '…[truncated]';

/** Attribute keys that carry prompt/completion content and are off unless a host asks for them. */
export const CONTENT_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set([
  'gen_ai.input.messages',
  'gen_ai.output.messages',
]);

/**
 * Full metric name for a call-site name. Names are always prefixed `code_analyzer.` so a shared collector
 * can separate producers; passing an already-qualified name does not double the prefix.
 */
export function qualifyMetricName(name: string): string {
  return name.startsWith('code_analyzer.') ? name : `code_analyzer.${name}`;
}

/** True when a key is syntactically valid. */
export function isAttributeKey(key: string): boolean {
  return ATTRIBUTE_KEY_PATTERN.test(key);
}

/** True when a key sits under a library-reserved prefix. */
export function isReservedAttributeKey(key: string): boolean {
  return RESERVED_ATTRIBUTE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/** Options for one merge pass. */
export interface AttributeLayerOptions {
  readonly layer: 'metric' | 'span';
  /** Call-site (library-owned) attributes may use reserved prefixes; host attributes may not. */
  readonly allowReserved: boolean;
  readonly maxAttributes: number;
  readonly diagnostics: DiagnosticsState;
  /** Whether `gen_ai.*.messages` content keys are carried on spans. */
  readonly captureContent?: boolean;
  /** Host-provided redactor applied to captured content before truncation. */
  readonly redact?: (text: string) => string;
}

function convertValue(
  key: string,
  value: unknown,
  options: AttributeLayerOptions,
): TelemetryAttributeValue | undefined {
  const { diagnostics } = options;
  const isContent = CONTENT_ATTRIBUTE_KEYS.has(key);

  if (isContent) {
    if (options.captureContent !== true || typeof value !== 'string') return undefined;
    const redacted = options.redact ? options.redact(value) : value;
    if (redacted.length > MAX_CONTENT_LENGTH) {
      diagnostics.truncatedValues += 1;
      return `${redacted.slice(0, MAX_CONTENT_LENGTH)}${CONTENT_TRUNCATION_MARKER}`;
    }
    return redacted;
  }

  if (typeof value === 'string') {
    const max = options.layer === 'metric' ? MAX_METRIC_VALUE_LENGTH : MAX_SPAN_VALUE_LENGTH;
    if (value.length > max) {
      diagnostics.truncatedValues += 1;
      return value.slice(0, max);
    }
    return value;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  return undefined;
}

/**
 * Merge one attribute bag into `target`, honouring precedence (existing keys win), key validation,
 * reserved prefixes, forbidden metric keys, value length and the attribute cap. Every rejected entry
 * increments the matching diagnostic counter and nothing throws.
 */
export function mergeAttributes(
  target: Record<string, TelemetryAttributeValue>,
  source: unknown,
  options: AttributeLayerOptions,
): Record<string, TelemetryAttributeValue> {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return target;
  const { diagnostics } = options;

  for (const [key, rawValue] of Object.entries(source as Record<string, unknown>)) {
    if (!isAttributeKey(key)) {
      diagnostics.droppedAttributes += 1;
      continue;
    }
    if (!options.allowReserved && isReservedAttributeKey(key)) {
      diagnostics.droppedAttributes += 1;
      continue;
    }
    if (options.layer === 'metric' && FORBIDDEN_METRIC_KEYS.has(key)) {
      diagnostics.droppedAttributes += 1;
      continue;
    }
    if (key in target) continue;
    if (Object.keys(target).length >= options.maxAttributes) {
      diagnostics.droppedAttributes += 1;
      continue;
    }
    const value = convertValue(key, rawValue, options);
    if (value === undefined) {
      diagnostics.droppedAttributes += 1;
      continue;
    }
    target[key] = value;
  }
  return target;
}

/** Build a fresh validated attribute bag. */
export function sanitizeAttributes(
  source: unknown,
  options: AttributeLayerOptions,
): TelemetryAttributes {
  return Object.freeze(mergeAttributes({}, source, options));
}

/** Normalise and validate host default dimensions (span-layer rules, reserved prefixes refused). */
export function normaliseHostAttributes(
  raw: unknown,
  diagnostics: DiagnosticsState,
  captureContent?: boolean,
  redact?: (text: string) => string,
): TelemetryAttributes {
  return sanitizeAttributes(raw, {
    layer: 'span',
    allowReserved: false,
    maxAttributes: MAX_SPAN_ATTRIBUTES,
    diagnostics,
    captureContent,
    redact,
  });
}

/** Normalise the metric-dimension allowlist; non-array input and non-key entries are ignored. */
export function normaliseMetricDimensions(raw: unknown): ReadonlySet<string> {
  const out = new Set<string>();
  if (!Array.isArray(raw)) return out;
  for (const entry of raw) {
    if (typeof entry === 'string' && isAttributeKey(entry)) out.add(entry);
  }
  return out;
}

/**
 * The host dimensions that may appear on a metric: allowlisted, not forbidden, truncated to the metric
 * value length and capped at the metric attribute count.
 */
export function metricDimensionsOf(
  hostAttributes: TelemetryAttributes,
  allowlist: ReadonlySet<string>,
  diagnostics: DiagnosticsState,
  already: number,
  maxAttributes: number,
): Record<string, TelemetryAttributeValue> {
  const out: Record<string, TelemetryAttributeValue> = {};
  for (const [key, value] of Object.entries(hostAttributes)) {
    if (!allowlist.has(key)) continue;
    if (already + Object.keys(out).length >= maxAttributes) {
      diagnostics.droppedAttributes += 1;
      continue;
    }
    if (typeof value === 'string' && value.length > MAX_METRIC_VALUE_LENGTH) {
      diagnostics.truncatedValues += 1;
      out[key] = value.slice(0, MAX_METRIC_VALUE_LENGTH);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** Parse a W3C `traceparent` header. Returns `undefined` for anything malformed or all-zero. */
export function parseTraceParent(parent: unknown):
  | {
      traceId: string;
      spanId: string;
      flags: string;
    }
  | undefined {
  if (typeof parent !== 'string') return undefined;
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(
    parent.trim().toLowerCase(),
  );
  if (!match) return undefined;
  // The pattern has exactly three capturing groups, so all three are present after a match.
  const traceId = match[1]!;
  const spanId = match[2]!;
  const flags = match[3]!;
  if (/^0+$/.test(traceId) || /^0+$/.test(spanId)) return undefined;
  return { traceId, spanId, flags };
}

/** A short, safe description of an unknown error for a recorded span error. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}
