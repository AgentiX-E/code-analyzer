// @code-analyzer/intelligence — R-208: the FOURTH extraction class is reproducible on a Runner.
//
// The capability is only credible if a reader who does not trust the report can reconstruct every
// verdict. `scripts/groovy-fsm-extract-gate.mjs` re-reads the Groovy fixture bytes, re-extracts the
// machine, re-runs the SAME R-200 crossCheck + replay oracle (guarded in R-207, re-reading both the
// double-quoted case line and the assignment line), and holds a committed artifact to --out/--check.
// This test drives the real gate through a child process and asserts: it writes a reconciling
// artifact, accepts a faithful one, refuses a hand-edited verdict, and refuses a forged source SHA.
// No mock, no skip.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/groovy-fsm-extract-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/groovy-fsm-extract-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/groovy-fsm-extract.json');

function runGate(args: string[]): { ok: boolean; output: string } {
  try {
    const stdout = execFileSync(
      'pnpm',
      ['exec', 'tsx', '--tsconfig', 'tsconfig.tests.json', GATE, ...args],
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

describe('groovy-fsm-extract-gate — a Reader can reconstruct every R-208 Groovy verdict', () => {
  it('the committed artifact carries a grounded Groovy finding with guarded hops and two refusals', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(committed.schema).toBe('groovy-fsm-extract/v1');
    const payment = committed.cases.find(
      (c: { id: string }) => c.id === 'payment-double-charge-groovy',
    );
    expect(payment.kind).toBe('confirmed-finding');
    const finding = payment.violations.find(
      (v: { invariantId: string }) => v.invariantId === 'NoDoubleCharge',
    );
    expect(finding.counterexample).toEqual(['IDLE', 'PAYING', 'DONE']);
    expect(finding.groundedHops).toHaveLength(2);
    // The assignment line is the primary anchor; the separate double-quoted case line is its guard.
    expect(finding.groundedHops[0].anchor.line).toBe(7);
    expect(finding.groundedHops[0].anchor.guard.line).toBe(6);
    expect(finding.groundedHops[0].anchor.guard.text).toBe('case "IDLE":');
    const clean = committed.cases.find((c: { id: string }) => c.id === 'clean-terminal-groovy');
    expect(clean.kind).toBe('holds');
    expect(committed.negativeControls).toHaveLength(2);
    for (const control of committed.negativeControls) {
      expect(control.kind).toBe('model-false-positive');
    }
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('GROOVY-FSM-EXTRACT-GATE OK');
  });

  it('refuses a hand-edited verdict', () => {
    const forged = join(tmpdir(), `groovy-fsm-extract-forged-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.cases[0].kind = 'holds';
    writeFileSync(forged, JSON.stringify(committed), 'utf8');
    const result = runGate([CORPUS, '--out', forged, '--check']);
    expect(result.ok).toBe(false);
    expect(result.output).toContain('case verdicts drifted');
  });

  it('refuses a forged source SHA', () => {
    const forged = join(tmpdir(), `groovy-fsm-extract-sha-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.source.sha256 = '0'.repeat(64);
    writeFileSync(forged, JSON.stringify(committed), 'utf8');
    const result = runGate([CORPUS, '--out', forged, '--check']);
    expect(result.ok).toBe(false);
    expect(result.output).toContain('corpus sha256 drifted');
  });
});
