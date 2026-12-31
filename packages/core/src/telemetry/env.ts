// @code-analyzer/core — Telemetry environment contract
//
// Deployment-time configuration for hosts that run the CLI or the server:
//
//   CODE_ANALYZER_TELEMETRY=off|metrics|traces|logs|all          (default off)
//   CODE_ANALYZER_TELEMETRY_ATTRIBUTES='{"tenant.id":"acme"}'    (JSON object of scalar values)
//   CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS='tenant.id,env'    (comma-separated allowlist)
//
// A malformed value is reported once to stderr and that key is ignored; env parsing never throws.

import { isTelemetryMode } from './types.js';

import type { TelemetryConfig } from './types.js';

/** Minimal environment shape so callers can pass `process.env` or a fixture. */
export type TelemetryEnvironment = Readonly<Record<string, string | undefined>>;

/** Default reporter: one line to stderr per ignored value. */
function writeStderr(message: string): void {
  process.stderr.write(`${message}\n`);
}

/**
 * Read the telemetry environment contract. Returns only the keys that were present and valid; the caller
 * merges the result over any programmatic configuration.
 */
export function telemetryConfigFromEnv(
  env: TelemetryEnvironment = process.env,
  warn: (message: string) => void = writeStderr,
): TelemetryConfig {
  const config: TelemetryConfig = {};

  const rawMode = env['CODE_ANALYZER_TELEMETRY'];
  if (rawMode !== undefined) {
    const mode = rawMode.trim().toLowerCase();
    if (isTelemetryMode(mode)) {
      config.mode = mode;
    } else {
      warn(
        `code-analyzer: ignoring CODE_ANALYZER_TELEMETRY=${JSON.stringify(rawMode)} (expected off|metrics|traces|logs|all)`,
      );
    }
  }

  const rawAttributes = env['CODE_ANALYZER_TELEMETRY_ATTRIBUTES'];
  if (rawAttributes !== undefined && rawAttributes.trim() !== '') {
    const attributes = parseAttributes(rawAttributes, warn);
    if (Object.keys(attributes).length > 0) config.attributes = attributes;
  }

  const rawDimensions = env['CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS'];
  if (rawDimensions !== undefined) {
    const dimensions = rawDimensions
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== '');
    if (dimensions.length > 0) config.metricDimensions = dimensions;
  }

  return config;
}

function parseAttributes(raw: string, warn: (message: string) => void): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warn('code-analyzer: ignoring CODE_ANALYZER_TELEMETRY_ATTRIBUTES (not valid JSON)');
    return {};
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    warn('code-analyzer: ignoring CODE_ANALYZER_TELEMETRY_ATTRIBUTES (expected a JSON object)');
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = String(value);
    } else {
      warn(
        `code-analyzer: ignoring CODE_ANALYZER_TELEMETRY_ATTRIBUTES entry ${JSON.stringify(key)} (value must be a string, number or boolean)`,
      );
    }
  }
  return out;
}
