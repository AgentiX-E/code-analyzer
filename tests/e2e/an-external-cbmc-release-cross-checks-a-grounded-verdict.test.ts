// @code-analyzer/verify E2E — R-307 user story: a team installs the pinned CBMC 6.11.0 release,
// registers its eight language routes only while the distribution asset and the executable match
// their SHA-256 pins, and gets grounded verdicts from the real external model checker. Clean
// fixtures hold, defect fixtures yield confirmed findings with a grounded state trace, a drifted
// replay downgrades to model-false-positive, and missing or tampered bytes leave the registry empty.
//
// The release asset and executable are real bytes on disk; the checker is the real CBMC binary.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  BackendRegistry,
  makeObligation,
  parseBackendRelease,
  registerBackendRelease,
  verifyWithRegistry,
} from '@code-analyzer/verify';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const release = parseBackendRelease(
  readFileSync(resolve(ROOT, 'benchmarks/backend-release-cbmc.json'), 'utf8'),
);
const assetPath = process.env['CBMC_DEB'] ?? '/tmp/cbmc.deb';
const cbmcPath = process.env['CBMC_BIN'] ?? release.executable.path;

function digest(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function obligation(lang: string, spec: string, file: string) {
  return makeObligation({
    subject: { lang, file, symbol: 'Fixture', hostRegistered: true },
    fragment: 'cbmc-switch-state',
    property: { kind: 'invariant', spec },
    sourceRef: { file, line: 1, hash: 'fixture' },
    semantics: { gaps: ['cbmc-switch-state fragment only'] },
  });
}

function fixture(name: string, ext: string): string {
  return readFileSync(join(ROOT, 'benchmarks', 'formal-fixtures', `${name}.${ext}`), 'utf8');
}

describe('a pinned external CBMC release cross-checks grounded verdicts for eight languages', () => {
  it('registers only the pinned asset and executable, then proves, finds and grounds real verdicts', async () => {
    const assetSha = digest(assetPath);
    const executableSha = digest(cbmcPath);
    expect(assetSha, `release asset missing at ${assetPath}`).toBe(release.asset.sha256);
    expect(executableSha, `cbmc missing at ${cbmcPath}`).toBe(release.executable.sha256);

    const registry = new BackendRegistry();
    const registered = registerBackendRelease(
      registry,
      release,
      { asset: assetSha as string, executable: executableSha as string },
      { command: cbmcPath },
    );
    expect(registered.registered).toEqual(['cbmc-6.11.0']);
    expect(registered.refused).toEqual([]);
    expect(
      registry
        .list()
        .map((route) => route.lang)
        .sort(),
    ).toEqual(['arkts', 'groovy', 'java', 'javascript', 'kotlin', 'python', 'swift', 'typescript']);

    const clean = fixture('clean-terminal', 'ts');
    const cleanObligation = obligation('typescript', 'NoChargeback', 'clean-terminal.ts');
    expect(
      await verifyWithRegistry(registry, cleanObligation, {
        source: clean,
        initial: 'idle',
        invariants: [{ id: 'NoChargeback', forbidden: ['ghost'] }],
      }),
    ).toEqual({
      kind: 'holds',
      evidence: { backend: 'cbmc-6.11.0', states: 3, steps: 3 },
    });

    const bad = fixture('payment-double-charge', 'py');
    const badObligation = obligation('python', 'NoDoubleCharge', 'payment-double-charge.py');
    const found = await verifyWithRegistry(registry, badObligation, {
      source: bad,
      initial: 'IDLE',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
    });
    expect(found).toEqual({
      kind: 'confirmed-finding',
      evidence: {
        backend: 'cbmc-6.11.0',
        invariantId: 'NoDoubleCharge',
        trace: ['IDLE', 'PAYING', 'DONE'],
      },
    });
  });

  it('downgrades a drifted replay and refuses tampered or missing release bytes', async () => {
    const registry = new BackendRegistry();
    registerBackendRelease(
      registry,
      release,
      {
        asset: release.asset.sha256,
        executable: release.executable.sha256,
      },
      { command: cbmcPath },
    );
    const bad = fixture('payment-double-charge', 'ts');
    const drifted = bad.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'idle'; break;",
    );
    const driftObligation = obligation('typescript', 'NoDoubleCharge', 'drift.ts');
    expect(
      await verifyWithRegistry(registry, driftObligation, {
        source: bad,
        replaySource: drifted,
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      }),
    ).toMatchObject({ kind: 'model-false-positive' });

    const tamperedAsset = new BackendRegistry();
    expect(
      registerBackendRelease(tamperedAsset, release, {
        asset: '0'.repeat(64),
        executable: release.executable.sha256,
      }).refused,
    ).toEqual([{ id: 'cbmc-6.11.0', reason: 'release asset checksum mismatch' }]);

    const tamperedExe = new BackendRegistry();
    expect(
      registerBackendRelease(tamperedExe, release, {
        asset: release.asset.sha256,
        executable: '0'.repeat(64),
      }).refused,
    ).toEqual([{ id: 'cbmc-6.11.0', reason: 'checksum mismatch' }]);
    expect(tamperedExe.list()).toEqual([]);
    expect(
      await verifyWithRegistry(tamperedExe, obligation('typescript', 'NoDoubleCharge', 'x.ts')),
    ).toMatchObject({ kind: 'skipped' });

    const missing = new BackendRegistry();
    expect(
      registerBackendRelease(missing, release, { asset: release.asset.sha256 }).refused,
    ).toEqual([{ id: 'cbmc-6.11.0', reason: 'binary missing' }]);
    expect(missing.list()).toEqual([]);
  });

  it('refuses missing context and unsupported languages instead of guessing', async () => {
    const registry = new BackendRegistry();
    registerBackendRelease(
      registry,
      release,
      {
        asset: release.asset.sha256,
        executable: release.executable.sha256,
      },
      { command: cbmcPath },
    );
    expect(
      await verifyWithRegistry(registry, obligation('typescript', 'NoDoubleCharge', 'x.ts')),
    ).toEqual({ kind: 'refused', reason: 'source context is required for the cbmc-fsm adapter' });
    const rust = makeObligation({
      subject: { lang: 'rust', file: 'x.rs', symbol: 'X', hostRegistered: true },
      fragment: 'cbmc-switch-state',
      property: { kind: 'invariant', spec: 'NoDoubleCharge' },
      sourceRef: { file: 'x.rs', line: 1, hash: 'fixture' },
      semantics: { gaps: ['none'] },
    });
    expect(
      await verifyWithRegistry(registry, rust, {
        source: fixture('payment-double-charge', 'ts'),
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      }),
    ).toEqual({ kind: 'skipped', reason: 'no backend registered for rust/cbmc-switch-state' });

    const adapter = registry.resolve(obligation('typescript', 'NoDoubleCharge', 'x.ts'));
    expect(adapter).not.toBe('no-backend');
    if (adapter === 'no-backend') return;
    expect(
      await adapter.verify(rust, {
        source: fixture('payment-double-charge', 'ts'),
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      }),
    ).toEqual({ kind: 'refused', reason: "no cbmc-fsm extraction class for 'rust'" });
  });
});
