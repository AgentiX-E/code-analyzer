/**
 * **As a runner, a tool is fetched from the registry, checked against the registry's own published hash, and only then
 * installed from the file that was checked.** (R-348, §153 — registered as #44)
 *
 * `scripts/install-pinned.mjs` is the installer every competitor-figure job calls. This case runs its command line
 * against a local registry and a recording `npm` on `PATH`: the good package's bytes are copied to the installer as the
 * checked file and the temporary tarball is gone afterwards; a tarball whose hash is not the published one refuses
 * before `npm` is called at all; an optional probe continues from a 404 while a required one fails; and a `--registry`
 * without a URL is a usage error.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..', '..');
const execFileAsync = promisify(execFile);
const CLI = join(ROOT, 'scripts', 'install-pinned.mjs');
const BYTES = Buffer.from('verified package bytes\n');
const INTEGRITY = `sha512-${createHash('sha512').update(BYTES).digest('base64')}`;
const WRONG_INTEGRITY = `sha512-${createHash('sha512').update('other bytes').digest('base64')}`;

let origin = '';
const served: string[] = [];
let server: ReturnType<typeof createServer>;

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url ?? '/';
    served.push(path);
    const json = (body: unknown) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (path === '/demo-tool/1.0.0')
      json({
        name: 'demo-tool',
        version: '1.0.0',
        dist: { tarball: `${origin}/demo-tool/1.0.0.tgz`, integrity: INTEGRITY },
      });
    else if (path === '/demo-tool/1.0.0.tgz') {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(BYTES);
    } else if (path === '/bad-tool/1.0.0')
      json({
        name: 'bad-tool',
        version: '1.0.0',
        dist: { tarball: `${origin}/bad-tool/1.0.0.tgz`, integrity: WRONG_INTEGRITY },
      });
    else if (path === '/bad-tool/1.0.0.tgz') {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(BYTES);
    } else {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'Not found' }));
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

/** Run the installer with a recording `npm` first on `PATH`, asynchronously so the local registry can answer. */
async function install(args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'install-pinned-e2e-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const argvLog = join(dir, 'npm-argv.txt');
  const copy = join(dir, 'installed.tgz');
  const npm = join(bin, 'npm');
  writeFileSync(
    npm,
    [
      '#!/bin/sh',
      'printf \'%s\\n\' "$@" >> "$NPM_ARGV_LOG"',
      'last=""',
      'for arg in "$@"; do last="$arg"; done',
      'cp "$last" "$NPM_TARBALL_COPY"',
      'exit 0',
    ].join('\n'),
  );
  chmodSync(npm, 0o755);
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env['PATH'] ?? ''}`,
    NPM_ARGV_LOG: argvLog,
    NPM_TARBALL_COPY: copy,
  };
  let status = 0;
  let stdout = '';
  let stderr = '';
  try {
    const result = await execFileAsync(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      env,
      encoding: 'utf8',
      timeout: 30_000,
    });
    stdout = result.stdout;
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; code?: number | string };
    status = typeof failure.code === 'number' ? failure.code : 1;
    stdout = failure.stdout ?? '';
    stderr = failure.stderr ?? '';
  }
  return { status, stdout, stderr, dir, argvLog, copy };
}

describe('an install is verified against its published hash before it runs', () => {
  it('installs from the bytes it checked under the published hash and removes the temporary tarball', async () => {
    const run = await install(['demo-tool@1.0.0', '--registry', origin]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(
      `install-pinned: demo-tool@1.0.0 · ${String(BYTES.length)} bytes · ${INTEGRITY} verified`,
    );
    const argv = readFileSync(run.argvLog, 'utf8').trim().split('\n');
    expect(argv.slice(0, 4)).toEqual(['install', '-g', '--no-fund', '--no-audit']);
    const file = argv[4] ?? '';
    expect(file.endsWith('demo-tool-1.0.0.tgz')).toBe(true);
    // **The bytes handed to npm are the verified bytes**, and the file they came from did not outlive the install.
    expect(readFileSync(run.copy).equals(BYTES)).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  it('refuses a tarball whose hash is not the published one, before npm is invoked', async () => {
    const refused = await install(['bad-tool@1.0.0', '--registry', origin]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      'install-pinned: bad-tool@1.0.0 failed - the tarball hashes to sha512-',
    );
    expect(refused.stderr).toContain('and the registry published');
    expect(existsSync(refused.argvLog)).toBe(false);
    expect(existsSync(refused.copy)).toBe(false);
  });

  it('continues from a 404 only when the probe is optional, and never installs anything for it', async () => {
    const optional = await install(['missing-tool@1.0.0', '--optional', '--registry', origin]);
    expect(optional.status).toBe(0);
    expect(optional.stdout).toContain(
      'install-pinned: missing-tool@1.0.0 is not published under that name - skipped (optional)',
    );
    expect(existsSync(optional.argvLog)).toBe(false);
    const required = await install(['missing-tool@1.0.0', '--registry', origin]);
    expect(required.status).toBe(1);
    expect(required.stderr).toContain('the registry answered 404');
    expect(existsSync(required.argvLog)).toBe(false);
  });

  it('refuses a --registry with no URL and a spec with nothing in it', async () => {
    const missing = await install(['demo-tool@1.0.0', '--registry']);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('--registry needs a URL');
    const empty = await install([]);
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain('install-pinned: (no spec) failed - the install spec is empty');
  });

  it('asked the registry for both the version document and the tarball it names', () => {
    expect(served).toContain('/demo-tool/1.0.0');
    expect(served).toContain('/demo-tool/1.0.0.tgz');
    expect(served).toContain('/bad-tool/1.0.0.tgz');
  });
});
