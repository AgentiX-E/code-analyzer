// @code-analyzer/cli E2E — R-304 user story: a CI job reruns `formal verify` over the same spec,
// source and backend. Files live in a real temporary directory and the command is driven through
// the real commander surface; no mocks. The first run stores a no-defect delivery, the second
// reuses it with an identical delivery and SARIF, editing the source or bumping the backend
// version invalidates it, a confirmed finding is never stored, and a run that exceeds its
// wall-clock ceiling is a recorded timeout that writes nothing.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createFormalCommand } from '../../packages/cli/src/commands/formal.js';

import type { FormalCommandIo } from '../../packages/cli/src/commands/formal.js';

const SOURCE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface RunOutcome {
  readonly out: string;
  readonly err: string;
  readonly code: number | undefined;
}

async function cli(args: string[], clock?: () => number): Promise<RunOutcome> {
  let out = '';
  let err = '';
  let code: number | undefined;
  const io: FormalCommandIo = {
    exists: (path) => existsSync(path),
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, bytes) => writeFileSync(path, bytes, 'utf8'),
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    exit: (value) => {
      code = value;
    },
    ...(clock === undefined ? {} : { now: clock }),
  };
  const command = createFormalCommand(io);
  await command.parseAsync(['node', 'formal', 'verify', ...args]);
  return { out, err, code };
}

function specFor(
  sourcePath: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment.ts',
    sourcePath,
    initial: 'idle',
    invariants: [{ id: 'NoGhost', forbidden: ['ghost'] }],
    invariantSentences: { NoGhost: 'no ghost state is reachable' },
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  };
}

interface CliJson {
  cache?: { hit: boolean; stored: boolean };
  exitCode: number;
  hasDefect: boolean;
  error?: string;
  delivery?: { report: string; sarif: { runs: { results: unknown[] }[] } };
}

describe('a repeated verification reuses its cache and records a timeout', () => {
  it('stores, hits byte-identically, invalidates on change and refuses to cache a finding or timeout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ca-cache-e2e-'));
    dirs.push(dir);
    const sourcePath = join(dir, 'payment.ts');
    const specPath = join(dir, 'spec.json');
    const cachePath = join(dir, 'verify-cache.json');
    const timeoutCache = join(dir, 'timeout-cache.json');
    writeFileSync(sourcePath, SOURCE, 'utf8');
    writeFileSync(specPath, JSON.stringify(specFor(sourcePath)), 'utf8');

    // 1. Cold run through the CLI: wrong subcommand is a file-not-found error, the real spec holds,
    //    exits 0 and stores.
    const typo = await cli(['spec.json', '--format', 'json']);
    expect(typo.code).toBe(1);
    expect(typo.err).toContain('spec file not found');
    const first = await cli([specPath, '--cache', cachePath, '--format', 'json']);
    expect(first.err).toBe('');
    expect(first.code).toBe(0);
    const coldJson = JSON.parse(first.out) as CliJson;
    expect(coldJson.cache).toEqual({ hit: false, stored: true });
    expect(coldJson.delivery?.sarif.runs[0]?.results).toEqual([]);
    expect(existsSync(cachePath)).toBe(true);

    // 2. Warm run: same delivery, same SARIF, cache is a hit.
    const cachedSarif = await cli([specPath, '--cache', cachePath, '--format', 'sarif']);
    const freshSarif = await cli([specPath, '--format', 'sarif']);
    expect(cachedSarif.out).toBe(freshSarif.out);
    const warm = JSON.parse(
      (await cli([specPath, '--cache', cachePath, '--format', 'json'])).out,
    ) as CliJson;
    expect(warm.cache).toEqual({ hit: true, stored: false });
    expect(warm.delivery).toEqual(coldJson.delivery);

    // 3. Editing the source bytes is a miss and rewrites the entry.
    writeFileSync(sourcePath, `${SOURCE}\n// edited during review\n`, 'utf8');
    const afterEdit = JSON.parse(
      (await cli([specPath, '--cache', cachePath, '--format', 'json'])).out,
    ) as CliJson;
    expect(afterEdit.cache).toEqual({ hit: false, stored: true });
    writeFileSync(sourcePath, SOURCE, 'utf8');

    // 4. Bumping the declared backend version is a miss as well.
    writeFileSync(specPath, JSON.stringify(specFor(sourcePath, { toolVersion: '2.0.0' })), 'utf8');
    const afterBackend = JSON.parse(
      (await cli([specPath, '--cache', cachePath, '--format', 'json'])).out,
    ) as CliJson;
    expect(afterBackend.cache).toEqual({ hit: false, stored: true });
    writeFileSync(specPath, JSON.stringify(specFor(sourcePath)), 'utf8');

    // 5. A confirmed finding is refuted, never stored, and leaves the cache file untouched.
    const findingSpec = JSON.stringify(
      specFor(sourcePath, {
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
        invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
      }),
    );
    writeFileSync(specPath, findingSpec, 'utf8');
    const beforeFinding = readFileSync(cachePath, 'utf8');
    const finding = await cli([specPath, '--cache', cachePath, '--format', 'text']);
    expect(finding.code).toBe(2);
    expect(finding.out).toContain('REFUTED');
    expect(finding.out).toContain('cache: miss (finding, not stored)');
    expect(readFileSync(cachePath, 'utf8')).toBe(beforeFinding);

    // 6. Exceeding --budget-ms is a recorded timeout: exit 1, no verdict, nothing stored.
    writeFileSync(specPath, JSON.stringify(specFor(sourcePath)), 'utf8');
    let tick = 0;
    const overBudget = await cli(
      [specPath, '--cache', timeoutCache, '--budget-ms', '50', '--format', 'text'],
      () => (tick++ === 0 ? 5000 : 5080),
    );
    expect(overBudget.code).toBe(1);
    expect(overBudget.out).toContain('ERROR: verification exceeded budget: 80ms > 50ms ceiling');
    expect(existsSync(timeoutCache)).toBe(false);
    let withinTick = 0;
    const withinBudget = await cli(
      [specPath, '--cache', cachePath, '--budget-ms', '50', '--format', 'json'],
      () => (withinTick++ === 0 ? 5000 : 5050),
    );
    expect(withinBudget.code).toBe(0);

    // 7. A corrupt cache file is refused and never silently overwritten.
    const corruptPath = join(dir, 'corrupt.json');
    writeFileSync(corruptPath, '{ "schema": "broken"', 'utf8');
    const corrupt = await cli([specPath, '--cache', corruptPath]);
    expect(corrupt.code).toBe(1);
    expect(corrupt.err).toContain('[code-analyzer] invalid cache:');
    expect(readFileSync(corruptPath, 'utf8')).toBe('{ "schema": "broken"');

    // 8. A tampered stored entry claiming a defect is refused.
    const realBytes = readFileSync(cachePath, 'utf8');
    writeFileSync(cachePath, realBytes.replace('"hasDefect": false', '"hasDefect": true'), 'utf8');
    const tampered = await cli([specPath, '--cache', cachePath]);
    expect(tampered.code).toBe(1);
    expect(tampered.err).toContain('is not a no-defect delivery');
  });
});
