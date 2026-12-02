// @code-analyzer/cli — R-205: the `formal annotate` PR surface is held to a hand-enumerated golden,
// and a reader who does not trust it can reconstruct every case from the pinned source fixtures.
// `scripts/formal-annotation-gate.mjs` re-reads the SHA-pinned fixtures, drives the real command action
// for both workflow and checks formats and holds a committed artifact to --out/--check. This test
// drives the real gate through a child process: it accepts a faithful artifact, refuses a hand-edited
// one, and refuses a drifted fixture SHA. No mock.
//
// The child process runs tsx with `--tsconfig tsconfig.tests.json` so the workspace imports resolve to
// SOURCE, not `dist/index.js`. A fresh CI checkout has no built dist; without this the gate fails on a
// MODULE_NOT_FOUND that has nothing to do with the annotation contract.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/formal-annotation-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/formal-annotation-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/formal-annotation.json');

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

describe('formal-annotation-gate — a Reader can reconstruct the PR annotations', () => {
  it('the committed artifact carries one grounded case and two suppressed downgrades', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(committed.schema).toBe('formal-annotation/v1');
    const grounded = committed.cases.find((c: { id: string }) => c.id === 'grounded-annotated');
    expect(grounded.exitCode).toBe(2);
    expect(grounded.hasDefect).toBe(true);
    expect(grounded.checks.annotations).toHaveLength(1);
    expect(grounded.checks.annotations[0].path).toBe('payment-double-charge.ts');
    expect(grounded.checks.annotations[0].start_line).toBe(11);
    expect(grounded.checks.annotations[0].annotation_level).toBe('error');
    expect(grounded.workflow).toContain('::error file=payment-double-charge.ts,line=11');
    for (const id of ['clean-no-annotation', 'drift-no-annotation']) {
      const down = committed.cases.find((c: { id: string }) => c.id === id);
      expect(down.exitCode).toBe(0);
      expect(down.hasDefect).toBe(false);
      expect(down.checks.annotations).toEqual([]);
      expect(down.workflow.trim()).toBe('');
    }
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('--check OK');
  });

  it('refuses a hand-edited annotation', () => {
    const forged = join(tmpdir(), `formal-annotation-forged-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.cases.find(
      (c: { id: string }) => c.id === 'grounded-annotated',
    ).checks.annotations[0].message = 'PROVED %% fabricated annotation';
    writeFileSync(forged, `${JSON.stringify(committed, null, 2)}\n`);
    try {
      const result = runGate([CORPUS, '--out', forged, '--check']);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('FORMAL-ANNOTATION-GATE:');
    } finally {
      writeFileSync(forged, '');
    }
  });

  it('refuses a corpus whose pinned fixture SHA drifted', () => {
    const forgedCorpus = join(tmpdir(), `formal-annotation-corpus-${process.pid}.json`);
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
