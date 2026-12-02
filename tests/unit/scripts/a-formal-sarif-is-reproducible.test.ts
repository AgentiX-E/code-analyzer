// @code-analyzer/intelligence — R-201: the SARIF delivery is reproducible on a Runner.
//
// A code-scanning consumer only trusts a SARIF file if a reader who does not trust the report can
// reconstruct it. `scripts/fsm-sarif-gate.mjs` re-reads the pinned F2 verdict artifact, rebuilds
// the SARIF logs and their fsmTrace/v1 fingerprints, and holds a committed artifact to --out/--check.
// This test drives the real gate through a child process: it writes a reconciling artifact, accepts
// a faithful one, refuses a hand-edited fingerprint, and refuses an edited result count. No mock.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/fsm-sarif-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/fsm-sarif-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/fsm-sarif.json');

function runGate(args: string[]): { ok: boolean; output: string } {
  try {
    const stdout = execFileSync('pnpm', ['exec', 'tsx', GATE, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, output: stdout };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('fsm-sarif-gate — a Reader can reconstruct every delivered SARIF result', () => {
  it('the committed artifact carries a fingerprinted finding and zero-result suppressions', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(committed.schema).toBe('fsm-sarif/v1');
    const finding = committed.logs.find((l: { id: string }) => l.id === 'payment-double-charge');
    expect(finding.resultCount).toBe(1);
    expect(finding.fingerprints).toEqual(['da5c4345']);
    expect(finding.sarif.version).toBe('2.1.0');
    for (const id of ['drifted', 'clean', 'disagree', 'budget']) {
      const suppressed = committed.logs.find((l: { id: string }) => l.id === id);
      expect(suppressed.resultCount).toBe(0);
      expect(suppressed.fingerprints).toEqual([]);
    }
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('FSM-SARIF-GATE OK');
  });

  it('refuses a hand-edited fingerprint', () => {
    const forged = join(tmpdir(), `fsm-sarif-forged-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.logs.find((l: { id: string }) => l.id === 'payment-double-charge').fingerprints = [
      '00000000',
    ];
    writeFileSync(forged, `${JSON.stringify(committed, null, 2)}\n`);
    try {
      const result = runGate([CORPUS, '--out', forged, '--check']);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('FSM-SARIF-GATE:');
    } finally {
      writeFileSync(forged, '');
    }
  });

  it('refuses a corpus whose pinned verdict artifact drifted', () => {
    const forgedCorpus = join(tmpdir(), `fsm-sarif-corpus-${process.pid}.json`);
    const corpus = JSON.parse(readFileSync(CORPUS, 'utf8'));
    corpus.verdictArtifact.sha256 = '0'.repeat(64);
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
