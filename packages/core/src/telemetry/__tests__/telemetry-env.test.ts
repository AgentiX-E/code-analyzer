import { describe, it, expect, vi } from 'vitest';

import { telemetryConfigFromEnv } from '../env.js';

describe('telemetry environment contract', () => {
  it('returns an empty config when nothing is set', () => {
    expect(telemetryConfigFromEnv({})).toEqual({});
  });

  it('accepts every documented mode, trimmed and case-insensitive', () => {
    for (const mode of ['off', 'metrics', 'traces', 'logs', 'all'] as const) {
      expect(telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY: mode })).toEqual({ mode });
    }
    expect(telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY: '  ALL ' })).toEqual({
      mode: 'all',
    });
  });

  it('reports an invalid mode once and ignores the key', () => {
    const warnings: string[] = [];
    const config = telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY: 'verbose' }, (message) =>
      warnings.push(message),
    );
    expect(config).toEqual({});
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('CODE_ANALYZER_TELEMETRY');
    expect(warnings[0]).toContain('off|metrics|traces|logs|all');
  });

  it('parses a JSON attribute object and converts scalar values to strings', () => {
    const warnings: string[] = [];
    const config = telemetryConfigFromEnv(
      {
        CODE_ANALYZER_TELEMETRY_ATTRIBUTES:
          '{"tenant.id":"acme","env":42,"canary":true,"nested":{"a":1},"list":[1],"nothing":null}',
      },
      (message) => warnings.push(message),
    );
    expect(config.attributes).toEqual({ 'tenant.id': 'acme', env: '42', canary: 'true' });
    expect(warnings).toHaveLength(3);
    for (const key of ['nested', 'list', 'nothing']) {
      expect(warnings.join('\n')).toContain(key);
    }
  });

  it('ignores malformed, blank or non-object attribute payloads', () => {
    const warnings: string[] = [];
    const report = (message: string): void => {
      warnings.push(message);
    };
    expect(
      telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY_ATTRIBUTES: '{not json' }, report),
    ).toEqual({});
    expect(telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY_ATTRIBUTES: '[1,2]' }, report)).toEqual(
      {},
    );
    expect(telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY_ATTRIBUTES: 'null' }, report)).toEqual(
      {},
    );
    expect(telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY_ATTRIBUTES: '   ' }, report)).toEqual(
      {},
    );
    expect(telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY_ATTRIBUTES: '{}' }, report)).toEqual(
      {},
    );
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain('not valid JSON');
    expect(warnings[1]).toContain('JSON object');
    expect(warnings[2]).toContain('JSON object');
  });

  it('splits metric dimensions on commas and ignores empty entries', () => {
    expect(
      telemetryConfigFromEnv({
        CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS: ' tenant.id , env ,, ',
      }),
    ).toEqual({ metricDimensions: ['tenant.id', 'env'] });
    expect(telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY_METRIC_DIMENSIONS: ' , , ' })).toEqual(
      {},
    );
  });

  it('writes warnings to stderr by default', () => {
    const spy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    telemetryConfigFromEnv({ CODE_ANALYZER_TELEMETRY: 'nope' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0]?.[0])).toContain('CODE_ANALYZER_TELEMETRY');
    spy.mockRestore();
  });
});
