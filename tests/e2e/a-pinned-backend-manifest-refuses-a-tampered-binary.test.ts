// @code-analyzer/verify E2E — R-302 user story: a team pins an external checker by SHA-256 in a
// manifest, registers it over the process adapter only while the binary matches, and gets an
// explicit refusal when the binary is tampered with or missing.
//
// The checker is a real Node child process written to a temporary directory; the digest is computed
// from the real bytes on disk. No mocks.

import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  BACKEND_MANIFEST_SCHEMA,
  BackendRegistry,
  makeObligation,
  parseBackendManifest,
  registerPinnedBackends,
  verifyWithRegistry,
} from '@code-analyzer/verify';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function digestOfFile(path: string): string | undefined {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return undefined;
  }
}

const CHECKER = [
  "let raw='';",
  "process.stdin.on('data',(c)=>{raw+=c});",
  "process.stdin.on('end',()=>{",
  '  const request=JSON.parse(raw);',
  "  const finding=request.context.source.includes('done');",
  "  console.log(JSON.stringify(finding ? {kind:'confirmed-finding',evidence:{trace:['idle','paying','done']}} : {kind:'holds',evidence:{}}));",
  '});',
].join('');

const obligation = makeObligation({
  subject: { lang: 'rust', file: 'src/payment.rs', symbol: 'Payment', hostRegistered: true },
  fragment: 'rust-fsm',
  property: { kind: 'invariant', spec: 'NoDoubleCharge' },
  sourceRef: { file: 'src/payment.rs', line: 12, hash: 'sha' },
  semantics: { gaps: ['external checker covers the declared fragment only'] },
});

describe('a pinned backend manifest registers a checker only while its bytes match', () => {
  it('registers the matching binary, refuses tampering and missing binaries, and routes the decision', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ca-manifest-'));
    dirs.push(dir);
    const checkerPath = join(dir, 'checker.js');
    writeFileSync(checkerPath, CHECKER, 'utf8');
    const pinned = digestOfFile(checkerPath) as string;

    const manifestPath = join(dir, 'manifest.json');
    writeFileSync(
      manifestPath,
      JSON.stringify({
        schema: BACKEND_MANIFEST_SCHEMA,
        entries: [
          {
            id: 'node-fsm-checker',
            lang: 'rust',
            fragment: 'rust-fsm',
            source: 'tmp checker.js',
            command: process.execPath,
            args: [checkerPath],
            protocol: 'code-analyzer/backend-protocol/1',
            sha256: pinned,
          },
        ],
      }),
      'utf8',
    );

    const manifest = parseBackendManifest(readFileSync(manifestPath, 'utf8'));
    const registry = new BackendRegistry();
    const current = registerPinnedBackends(registry, manifest, () => digestOfFile(checkerPath));
    expect(current.registered).toEqual(['node-fsm-checker']);
    expect(current.refused).toEqual([]);
    expect(current.report.ok).toBe(true);

    const decision = await verifyWithRegistry(registry, obligation, {
      source: 'fn transition() { /* done reachable */ }',
      initial: 'idle',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    });
    expect(decision).toMatchObject({
      kind: 'confirmed-finding',
      evidence: { trace: ['idle', 'paying', 'done'] },
    });

    // One appended byte changes the digest: the entry is refused and the route stays unregistered.
    writeFileSync(checkerPath, `${CHECKER}\n`, 'utf8');
    const tamperedRegistry = new BackendRegistry();
    const tampered = registerPinnedBackends(tamperedRegistry, manifest, () =>
      digestOfFile(checkerPath),
    );
    expect(tampered.registered).toEqual([]);
    expect(tampered.refused).toEqual([{ id: 'node-fsm-checker', reason: 'checksum mismatch' }]);
    expect(tampered.report.mismatched).toEqual(['node-fsm-checker']);
    expect(tamperedRegistry.list()).toEqual([]);
    expect(await verifyWithRegistry(tamperedRegistry, obligation)).toMatchObject({
      kind: 'skipped',
    });

    // A missing binary is `missing`, also refused and never registered.
    const missingRegistry = new BackendRegistry();
    const missing = registerPinnedBackends(missingRegistry, manifest, () => undefined);
    expect(missing.refused).toEqual([{ id: 'node-fsm-checker', reason: 'binary missing' }]);
    expect(missing.report.missing).toEqual(['node-fsm-checker']);
  });
});
