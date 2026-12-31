// The CLI's telemetry switch: off unless `CODE_ANALYZER_TELEMETRY` asks for a signal family.
//
// **Off is the zero-overhead path.** An unset or `off` environment returns a port whose `enabled` is false, so every
// product call site takes the same branch an unconfigured deployment always took. A valid mode returns an enabled
// port carrying the declared attributes and metric dimensions; a malformed mode is ignored with one warning, again
// leaving telemetry off.

import { describe, expect, it } from 'vitest';

import { cliTelemetry } from '../telemetry.js';

describe('cliTelemetry reads the environment contract', () => {
  it('is off when nothing is declared', () => {
    expect(cliTelemetry({}).enabled).toBe(false);
    expect(cliTelemetry({ CODE_ANALYZER_TELEMETRY: 'off' }).enabled).toBe(false);
  });

  it('is enabled with the declared mode, attributes and metric dimensions', () => {
    const telemetry = cliTelemetry({
      CODE_ANALYZER_TELEMETRY: 'all',
      CODE_ANALYZER_TELEMETRY_ATTRIBUTES: '{"tenant.id":"acme"}',
      CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS: 'tenant.id',
    });
    expect(telemetry.enabled).toBe(true);
    expect(telemetry.attributes).toMatchObject({ 'tenant.id': 'acme' });
  });

  it('accepts a mode with no attributes or dimensions declared', () => {
    const telemetry = cliTelemetry({ CODE_ANALYZER_TELEMETRY: 'metrics' });
    expect(telemetry.enabled).toBe(true);
    expect(Object.keys(telemetry.attributes)).toEqual([]);
  });

  it('ignores a malformed mode and stays off', () => {
    const warnings: string[] = [];
    const original = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk: string | Uint8Array) => {
      warnings.push(String(chunk));
      return true;
    };
    try {
      const telemetry = cliTelemetry({ CODE_ANALYZER_TELEMETRY: 'sometimes' });
      expect(telemetry.enabled).toBe(false);
    } finally {
      process.stderr.write = original;
    }
    expect(warnings.join('')).toContain('ignoring CODE_ANALYZER_TELEMETRY');
  });
});
