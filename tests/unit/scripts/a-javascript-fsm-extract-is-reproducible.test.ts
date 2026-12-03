// @code-analyzer/intelligence — R-211: the SEVENTH extraction class is reproducible on a Runner.
//
// The capability is only credible if a reader who does not trust the report can reconstruct every
// verdict. `scripts/javascript-fsm-extract-gate.mjs` re-reads the JavaScript fixture bytes,
// re-extracts the machine, re-runs the SAME R-200 crossCheck + replay oracle (guarded in R-207,
// re-reading both the quoted case label line and the assignment line), and holds a committed artifact
// to --out/--check. This test drives the real gate through a child process and asserts: it writes a
// reconciling artifact, accepts a faithful one, refuses a hand-edited verdict, and refuses a forged
// source SHA. No mock, no skip.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/javascript-fsm-extract-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/javascript-fsm-extract-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/javascript-fsm-extract.json');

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

describe('javascript-fsm-extract-gate — a Reader can reconstruct every R-211 JavaScript verdict', () => {
  it('the committed artifact carries a grounded JavaScript finding with guarded hops and two refusals', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(committed.schema).toBe('javascript-fsm-extract/v1');
    const payment = committed.cases.find(
      (c: { id: string }) => c.id === 'payment-double-charge-javascript',
    );
    expect(payment.kind).toBe('confirmed-finding');
    const finding = payment.violations.find(
      (v: { invariantId: string }) => v.invariantId === 'NoDoubleCharge',
    );
    expect(finding.counterexample).toEqual(['idle', 'paying', 'done']);
    expect(finding.groundedHops).toHaveLength(2);
    // The assignment line is the primary anchor; the separate quoted case is its guard.
    expect(finding.groundedHops[0].anchor.line).toBe(4);
    expect(finding.groundedHops[0].anchor.guard.line).toBe(3);
    expect(finding.groundedHops[0].anchor.guard.text).toBe("case 'idle':");
    const clean = committed.cases.find((c: { id: string }) => c.id === 'clean-terminal-javascript');
    expect(clean.kind).toBe('holds');
    expect(committed.negativeControls).toHaveLength(2);
    for (const control of committed.negativeControls) {
      expect(control.kind).toBe('model-false-positive');
    }
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('JAVASCRIPT-FSM-EXTRACT-GATE OK');
  });

  it('refuses a hand-edited verdict', () => {
    const forged = join(tmpdir(), `javascript-fsm-extract-forged-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.cases[0].kind = 'holds';
    writeFileSync(forged, JSON.stringify(committed), 'utf8');
    const result = runGate([CORPUS, '--out', forged, '--check']);
    expect(result.ok).toBe(false);
    expect(result.output).toContain('case verdicts drifted');
  });

  it('refuses a forged source SHA', () => {
    const forged = join(tmpdir(), `javascript-fsm-extract-sha-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.source.sha256 = '0'.repeat(64);
    writeFileSync(forged, JSON.stringify(committed), 'utf8');
    const result = runGate([CORPUS, '--out', forged, '--check']);
    expect(result.ok).toBe(false);
    expect(result.output).toContain('corpus sha256 drifted');
  });
});
