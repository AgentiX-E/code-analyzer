import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BACKEND_RELEASE_SCHEMA,
  BackendRegistry,
  backendReleasePins,
  makeObligation,
  parseBackendRelease,
  registerBackendRelease,
  verifyBackendRelease,
  verifyWithRegistry,
} from '../index.js';

const SHA_ASSET = 'a'.repeat(64);
const SHA_EXE = 'b'.repeat(64);

function rawRelease(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: BACKEND_RELEASE_SCHEMA,
    id: 'cbmc-6.11.0',
    version: '6.11.0',
    source: 'https://github.com/diffblue/cbmc/releases/tag/cbmc-6.11.0',
    adapter: 'cbmc-fsm',
    asset: {
      name: 'cbmc.deb',
      url: 'https://github.com/diffblue/cbmc/releases/download/cbmc-6.11.0/cbmc.deb',
      sha256: SHA_ASSET,
    },
    executable: { command: 'cbmc', path: '/usr/bin/cbmc', sha256: SHA_EXE },
    routes: [
      { lang: 'typescript', fragment: 'cbmc-switch-state' },
      { lang: 'java', fragment: 'cbmc-switch-state' },
    ],
    ...overrides,
  };
}

function text(value: Record<string, unknown>): string {
  return JSON.stringify(value);
}

const release = parseBackendRelease(text(rawRelease()));

describe('backend release manifest — pinned asset and executable', () => {
  it('parses a valid release and keeps the optional timeout only when declared', () => {
    expect(release).toEqual({
      schema: BACKEND_RELEASE_SCHEMA,
      id: 'cbmc-6.11.0',
      version: '6.11.0',
      source: 'https://github.com/diffblue/cbmc/releases/tag/cbmc-6.11.0',
      adapter: 'cbmc-fsm',
      asset: {
        name: 'cbmc.deb',
        url: 'https://github.com/diffblue/cbmc/releases/download/cbmc-6.11.0/cbmc.deb',
        sha256: SHA_ASSET,
      },
      executable: { command: 'cbmc', path: '/usr/bin/cbmc', sha256: SHA_EXE },
      routes: [
        { lang: 'typescript', fragment: 'cbmc-switch-state' },
        { lang: 'java', fragment: 'cbmc-switch-state' },
      ],
    });
    expect('timeoutMs' in release).toBe(false);
    const timed = parseBackendRelease(text(rawRelease({ timeoutMs: 1500 })));
    expect(timed.timeoutMs).toBe(1500);
  });

  it('parses the shipped CBMC 6.11.0 release manifest', () => {
    const shipped = parseBackendRelease(
      readFileSync(join(__dirname, '../../../../benchmarks/backend-release-cbmc.json'), 'utf8'),
    );
    expect(shipped.id).toBe('cbmc-6.11.0');
    expect(shipped.version).toBe('6.11.0');
    expect(shipped.routes).toHaveLength(8);
    expect(new Set(shipped.routes.map((route) => route.lang)).size).toBe(8);
  });

  it('refuses malformed release manifests with an actionable message', () => {
    expect(() => parseBackendRelease('[]')).toThrow(/backend release must be an object/);
    expect(() => parseBackendRelease(text(rawRelease({ schema: 'other' })))).toThrow(
      /unsupported backend release schema 'other'/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ id: '' })))).toThrow(
      /id must be a non-empty string/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ version: 1 })))).toThrow(
      /version must be a non-empty string/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ source: 'not a url' })))).toThrow(
      /source must be an absolute URL/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ source: 'http://example.com' })))).toThrow(
      /source must use https/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ adapter: 'process' })))).toThrow(
      /unsupported backend release adapter 'process'/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ asset: 'x' })))).toThrow(
      /asset must be an object/,
    );
    expect(() =>
      parseBackendRelease(
        text(rawRelease({ asset: { name: 'x', url: 'https://a', sha256: 'bad' } })),
      ),
    ).toThrow(/asset.sha256 must be a 64-character lowercase hex digest/);
    expect(() => parseBackendRelease(text(rawRelease({ asset: null })))).toThrow(
      /asset must be an object/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ executable: [] })))).toThrow(
      /executable must be an object/,
    );
    expect(() =>
      parseBackendRelease(
        text(rawRelease({ executable: { command: '', path: '/x', sha256: SHA_EXE } })),
      ),
    ).toThrow(/executable.command must be a non-empty string/);
    expect(() =>
      parseBackendRelease(
        text(rawRelease({ executable: { command: 'cbmc', path: '/x', sha256: 'nope' } })),
      ),
    ).toThrow(/executable.sha256 must be a 64-character lowercase hex digest/);
    expect(() => parseBackendRelease(text(rawRelease({ routes: undefined })))).toThrow(
      /missing a non-empty 'routes' array/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ routes: [] })))).toThrow(
      /missing a non-empty 'routes' array/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ routes: [1] })))).toThrow(
      /routes\[0\] must be an object/,
    );
    expect(() =>
      parseBackendRelease(text(rawRelease({ routes: [{ lang: 'rust', fragment: 'x' }] }))),
    ).toThrow(/routes\[0\]\.lang 'rust' has no cbmc-fsm extraction class/);
    expect(() =>
      parseBackendRelease(text(rawRelease({ routes: [{ lang: 'typescript', fragment: '' }] }))),
    ).toThrow(/routes\[0\]\.fragment must be a non-empty string/);
    expect(() =>
      parseBackendRelease(
        text(
          rawRelease({
            routes: [
              { lang: 'typescript', fragment: 'same' },
              { lang: 'typescript', fragment: 'same' },
            ],
          }),
        ),
      ),
    ).toThrow(/duplicate release route 'typescript::same'/);
    expect(() => parseBackendRelease(text(rawRelease({ timeoutMs: 0 })))).toThrow(
      /timeoutMs must be a positive integer/,
    );
    expect(() => parseBackendRelease(text(rawRelease({ timeoutMs: 1.5 })))).toThrow(
      /timeoutMs must be a positive integer/,
    );
  });

  it('pins the release asset and executable and reports missing and mismatched bytes', () => {
    expect(backendReleasePins(release)).toEqual({
      'cbmc-6.11.0:asset': SHA_ASSET,
      'cbmc-6.11.0:executable': SHA_EXE,
    });
    expect(verifyBackendRelease(release, { asset: SHA_ASSET, executable: SHA_EXE })).toEqual({
      ok: true,
      checked: 2,
      missing: [],
      mismatched: [],
    });
    expect(verifyBackendRelease(release, { asset: SHA_ASSET })).toEqual({
      ok: false,
      checked: 2,
      missing: ['cbmc-6.11.0:executable'],
      mismatched: [],
    });
    expect(verifyBackendRelease(release, { executable: SHA_EXE })).toEqual({
      ok: false,
      checked: 2,
      missing: ['cbmc-6.11.0:asset'],
      mismatched: [],
    });
    expect(
      verifyBackendRelease(release, { asset: 'c'.repeat(64), executable: 'd'.repeat(64) }),
    ).toEqual({
      ok: false,
      checked: 2,
      missing: [],
      mismatched: ['cbmc-6.11.0:asset', 'cbmc-6.11.0:executable'],
    });
  });

  it('registers every release route only when both pins match', () => {
    const registry = new BackendRegistry();
    const registered = registerBackendRelease(
      registry,
      release,
      {
        asset: SHA_ASSET,
        executable: SHA_EXE,
      },
      { command: '/usr/bin/cbmc' },
    );
    expect(registered).toMatchObject({
      registered: ['cbmc-6.11.0'],
      refused: [],
      report: { ok: true },
    });
    expect(registry.list()).toEqual([
      {
        lang: 'java',
        fragment: 'cbmc-switch-state',
        adapterId: 'cbmc-6.11.0',
        createdAtKey: 'java::cbmc-switch-state',
      },
      {
        lang: 'typescript',
        fragment: 'cbmc-switch-state',
        adapterId: 'cbmc-6.11.0',
        createdAtKey: 'typescript::cbmc-switch-state',
      },
    ]);

    const defaultCommand = new BackendRegistry();
    expect(
      registerBackendRelease(defaultCommand, release, {
        asset: SHA_ASSET,
        executable: SHA_EXE,
      }).registered,
    ).toEqual(['cbmc-6.11.0']);

    const timed = parseBackendRelease(text(rawRelease({ timeoutMs: 5000 })));
    const timedRegistry = new BackendRegistry();
    expect(
      registerBackendRelease(timedRegistry, timed, {
        asset: SHA_ASSET,
        executable: SHA_EXE,
      }).registered,
    ).toEqual(['cbmc-6.11.0']);
  });

  it('leaves the registry untouched and refuses when the asset or executable is missing or tampered', async () => {
    const obligation = makeObligation({
      subject: { lang: 'typescript', file: 'x.ts', symbol: 'X', hostRegistered: true },
      fragment: 'cbmc-switch-state',
      property: { kind: 'invariant', spec: 'NoDoubleCharge' },
      sourceRef: { file: 'x.ts', line: 1, hash: 'x' },
      semantics: { gaps: ['one fragment'] },
    });

    const both = new BackendRegistry();
    const bothResult = registerBackendRelease(both, release, {});
    expect(bothResult.registered).toEqual([]);
    expect(bothResult.refused).toEqual([
      { id: 'cbmc-6.11.0', reason: 'release asset missing' },
      { id: 'cbmc-6.11.0', reason: 'binary missing' },
    ]);
    expect(both.list()).toEqual([]);

    const noExe = new BackendRegistry();
    expect(registerBackendRelease(noExe, release, { asset: SHA_ASSET }).refused).toEqual([
      { id: 'cbmc-6.11.0', reason: 'binary missing' },
    ]);

    const badAsset = new BackendRegistry();
    expect(
      registerBackendRelease(badAsset, release, {
        asset: 'c'.repeat(64),
        executable: SHA_EXE,
      }).refused,
    ).toEqual([{ id: 'cbmc-6.11.0', reason: 'release asset checksum mismatch' }]);

    const badExe = new BackendRegistry();
    const badResult = registerBackendRelease(badExe, release, {
      asset: SHA_ASSET,
      executable: 'd'.repeat(64),
    });
    expect(badResult.refused).toEqual([{ id: 'cbmc-6.11.0', reason: 'checksum mismatch' }]);
    expect(badExe.list()).toEqual([]);
    expect(await verifyWithRegistry(badExe, obligation)).toMatchObject({ kind: 'skipped' });
  });
});
