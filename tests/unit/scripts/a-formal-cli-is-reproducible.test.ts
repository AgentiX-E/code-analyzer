// @code-analyzer/cli — R-204: the `formal verify` CLI surface is held to a hand-enumerated golden, and
// a reader who does not trust it can reconstruct every case from the pinned source fixtures.
// `scripts/formal-cli-gate.mjs` re-reads the SHA-pinned fixtures, drives the real command action for
// text/json/sarif and holds a committed artifact to --out/--check. This test drives the real gate
// through a child process: it accepts a faithful artifact, refuses a hand-edited one, and refuses a
// drifted fixture SHA. No mock.
//
// The child process runs tsx with `--tsconfig tsconfig.tests.json` so `@code-analyzer/intelligence`
// resolves to its SOURCE, not `dist/index.js`. A fresh CI checkout has no built dist; without this
// the gate fails on a MODULE_NOT_FOUND that has nothing to do with the verdict contract.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/formal-cli-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/formal-cli-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/formal-cli.json');

function runGate(args: string[]): { ok: boolean; output: string } {
  try {
    const stdout = execFileSync(
      'pnpm',
      ['exec', 'tsx', '--tsconfig', resolve(ROOT, 'tsconfig.tests.json'), GATE, ...args],
      {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    return { ok: true, output: stdout };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('formal-cli-gate — a Reader can reconstruct the CLI verdict in every format', () => {
  it('the committed artifact carries one REFUTED case and two PROVED downgrades', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(committed.schema).toBe('formal-cli/v1');
    const refuted = committed.cases.find((c: { id: string }) => c.id === 'grounded-refuted');
    expect(refuted.exitCode).toBe(2);
    expect(refuted.hasDefect).toBe(true);
    expect(refuted.text).toContain('REFUTED');
    expect(refuted.text).toContain('fingerprint: da5c4345');
    expect(refuted.sarif.runs[0].results).toHaveLength(1);
    expect(refuted.json.delivery.verdict.kind).toBe('confirmed-finding');
    for (const id of ['clean-proved', 'drift-proved-downgrade']) {
      const proved = committed.cases.find((c: { id: string }) => c.id === id);
      expect(proved.exitCode).toBe(0);
      expect(proved.hasDefect).toBe(false);
      expect(proved.text).toContain('PROVED');
      expect(proved.text).not.toContain('REFUTED');
      expect(proved.sarif.runs[0].results).toEqual([]);
      expect(proved.json.delivery.hasDefect).toBe(false);
    }
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('--check OK');
  });

  it('refuses a hand-edited case', () => {
    const forged = join(tmpdir(), `formal-cli-forged-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.cases.find((c: { id: string }) => c.id === 'grounded-refuted').text =
      'PROVED %% fabricated clean bill';
    writeFileSync(forged, `${JSON.stringify(committed, null, 2)}\n`);
    try {
      const result = runGate([CORPUS, '--out', forged, '--check']);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('FORMAL-CLI-GATE:');
    } finally {
      writeFileSync(forged, '');
    }
  });

  it('refuses a corpus whose pinned fixture SHA drifted', () => {
    const forgedCorpus = join(tmpdir(), `formal-cli-corpus-${process.pid}.json`);
    const corpus = JSON.parse(readFileSync(CORPUS, 'utf8'));
    corpus.fixtures.payment.sha256 = '0'.repeat(64);
    writeFileSync(forgedCorpus, `${JSON.stringify(corpus, null, 2)}\n`);
    try {
      const result = runGate([forgedCorpus, '--out', ARTIFACT, '--check']);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('sha256');
    } finally {
      writeFileSync(forgedCorpus, '');
    }
  });
});
