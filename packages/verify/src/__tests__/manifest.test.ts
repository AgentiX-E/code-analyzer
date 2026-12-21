import { describe, expect, it } from 'vitest';

import {
  BACKEND_MANIFEST_SCHEMA,
  BackendRegistry,
  parseBackendManifest,
  PROCESS_PROTOCOL,
  registerPinnedBackends,
  verifyBackendManifest,
} from '../index.js';

const SHA = 'a'.repeat(64);

function entry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'kani',
    lang: 'rust',
    fragment: 'switch-state',
    source: 'kani 0.56.0',
    command: 'kani',
    args: ['--json'],
    protocol: PROCESS_PROTOCOL,
    sha256: SHA,
    ...overrides,
  };
}

function manifestText(...entries: Record<string, unknown>[]): string {
  return JSON.stringify({ schema: BACKEND_MANIFEST_SCHEMA, entries });
}

describe('pinned backend manifest', () => {
  it('parses a valid manifest and exposes every pinned field', () => {
    const manifest = parseBackendManifest(manifestText(entry()));
    expect(manifest.schema).toBe(BACKEND_MANIFEST_SCHEMA);
    expect(manifest.entries).toEqual([
      {
        id: 'kani',
        lang: 'rust',
        fragment: 'switch-state',
        source: 'kani 0.56.0',
        command: 'kani',
        args: ['--json'],
        protocol: PROCESS_PROTOCOL,
        sha256: SHA,
      },
    ]);
    expect(parseBackendManifest(manifestText(entry({ args: [] }))).entries[0]?.args).toEqual([]);
  });

  it('refuses malformed manifests with an actionable message', () => {
    expect(() => parseBackendManifest('[]')).toThrow(/must be a JSON object/);
    expect(() => parseBackendManifest('"x"')).toThrow(/must be a JSON object/);
    expect(() => parseBackendManifest(JSON.stringify({ schema: 'other', entries: [] }))).toThrow(
      /unsupported backend manifest schema 'other'/,
    );
    expect(() => parseBackendManifest(JSON.stringify({ schema: BACKEND_MANIFEST_SCHEMA }))).toThrow(
      /missing array 'entries'/,
    );
    expect(() =>
      parseBackendManifest(manifestText(1 as unknown as Record<string, unknown>)),
    ).toThrow(/entries\[0\] must be an object/);
    expect(() => parseBackendManifest(manifestText(entry({ id: '' })))).toThrow(
      /entries\[0\]\.id must be a non-empty string/,
    );
    expect(() => parseBackendManifest(manifestText(entry({ sha256: 'not-hex' })))).toThrow(
      /entries\[0\]\.sha256 must be a 64-character lowercase hex digest/,
    );
    expect(() => parseBackendManifest(manifestText(entry({ args: 'x' })))).toThrow(
      /entries\[0\]\.args must be a string array/,
    );
    expect(() => parseBackendManifest(manifestText(entry({ args: ['ok', 1] })))).toThrow(
      /entries\[0\]\.args must be a string array/,
    );
    expect(() => parseBackendManifest(manifestText(entry(), entry()))).toThrow(
      /duplicate backend id 'kani'/,
    );
  });

  it('compares each entry against the environment digest and sorts the report', () => {
    const manifest = parseBackendManifest(
      manifestText(entry(), entry({ id: 'cbmc', sha256: 'b'.repeat(64) }), entry({ id: 'verus' })),
    );
    const report = verifyBackendManifest(manifest, (item) => {
      if (item.id === 'kani') return SHA;
      if (item.id === 'cbmc') return 'c'.repeat(64);
      return undefined;
    });
    expect(report).toEqual({
      ok: false,
      checked: 3,
      missing: ['verus'],
      mismatched: ['cbmc'],
    });
  });

  it('registers only entries whose binary digest and protocol are pinned', () => {
    const manifest = parseBackendManifest(
      manifestText(
        entry(),
        entry({ id: 'cbmc', lang: 'c', fragment: 'f', sha256: 'b'.repeat(64) }),
        entry({ id: 'verus', lang: 'rust', fragment: 'g' }),
        entry({ id: 'stainless', lang: 'scala', fragment: 'h', protocol: 'other/1' }),
      ),
    );
    const registry = new BackendRegistry();
    const result = registerPinnedBackends(registry, manifest, (item) => {
      if (item.id === 'kani') return SHA;
      if (item.id === 'cbmc') return 'd'.repeat(64);
      if (item.id === 'stainless') return SHA;
      return undefined;
    });
    expect(result.registered).toEqual(['kani']);
    expect(result.refused).toEqual([
      { id: 'cbmc', reason: 'checksum mismatch' },
      { id: 'verus', reason: 'binary missing' },
      { id: 'stainless', reason: "unsupported protocol 'other/1'" },
    ]);
    expect(result.report.ok).toBe(false);
    expect(registry.list()).toEqual([
      {
        lang: 'rust',
        fragment: 'switch-state',
        adapterId: 'kani',
        createdAtKey: 'rust::switch-state',
      },
    ]);
  });

  it('reports ok when every pinned entry registers', () => {
    const manifest = parseBackendManifest(manifestText(entry()));
    const registry = new BackendRegistry();
    const result = registerPinnedBackends(registry, manifest, () => SHA);
    expect(result).toMatchObject({ registered: ['kani'], refused: [], report: { ok: true } });
  });
});
