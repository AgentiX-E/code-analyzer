// @code-analyzer/intelligence — R-200: the F2 verdict is reproducible on a Runner.
//
// The capability is only credible if a reader who does not trust the report can reconstruct every
// number. `scripts/fsm-extract-gate.mjs` re-reads the fixture bytes, re-extracts the machine,
// re-runs crossCheck and replay, and holds a committed artifact to --out/--check. This test drives
// the real gate through a child process and asserts: it writes a reconciling artifact, accepts a
// faithful one, refuses a hand-edited verdict, and refuses a forged source SHA. No mock.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/fsm-extract-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/fsm-extract-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/fsm-extract.json');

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

describe('fsm-extract-gate — a Reader can reconstruct every F2 verdict', () => {
  it('the committed artifact carries grounded findings and refused negative controls', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(committed.schema).toBe('fsm-extract/v1');
    const payment = committed.cases.find((c: { id: string }) => c.id === 'payment-double-charge');
    expect(payment.kind).toBe('confirmed-finding');
    const finding = payment.violations.find(
      (v: { invariantId: string }) => v.invariantId === 'NoDoubleCharge',
    );
    expect(finding.counterexample).toEqual(['idle', 'paying', 'done']);
    expect(finding.groundedHops).toHaveLength(2);
    const clean = committed.cases.find((c: { id: string }) => c.id === 'clean-terminal');
    expect(clean.kind).toBe('holds');
    expect(committed.negativeControls).toHaveLength(2);
    for (const control of committed.negativeControls) {
      expect(control.kind).toBe('model-false-positive');
    }
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('FSM-EXTRACT-GATE OK');
  });

  it('refuses a hand-edited verdict', () => {
    const forged = join(tmpdir(), `fsm-extract-forged-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    const payment = committed.cases.find((c: { id: string }) => c.id === 'payment-double-charge');
    payment.kind = 'holds';
    writeFileSync(forged, `${JSON.stringify(committed, null, 2)}\n`);
    try {
      const result = runGate([CORPUS, '--out', forged, '--check']);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('FSM-EXTRACT-GATE:');
    } finally {
      writeFileSync(forged, '');
    }
  });

  it('refuses a corpus whose source fixture drifted', () => {
    const forgedCorpus = join(tmpdir(), `fsm-extract-corpus-${process.pid}.json`);
    const corpus = JSON.parse(readFileSync(CORPUS, 'utf8'));
    // Forge one fixture SHA; the gate must refuse before trusting any verdict.
    const first = corpus.cases[0];
    first.source.sha256 = '0'.repeat(64);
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
