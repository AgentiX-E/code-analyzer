// @code-analyzer/intelligence — R-198: the formal cross-check artifact is reproducible on a Runner.
//
// The register row 39 capability is only credible if a reader who does not trust the report can
// reconstruct the numbers. `scripts/formal-crosscheck-gate.mjs` recomputes every case and mutation
// from the hand-enumerable corpus and holds a committed artifact to `--out`/`--check`. This test
// drives that command through a child process and asserts the three properties that matter: it
// writes a reconciling artifact, accepts a faithful one, and refuses a hand-edited count or a
// corpus whose bytes drifted. No mock — the real gate, real corpus and real committed artifact run.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/formal-crosscheck-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/formal-crosscheck-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/formal-crosscheck.json');

/** Run the gate via tsx; return stdout and success. A failed gate returns success=false. */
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

const tempFiles: string[] = [];
afterEach(() => {
  for (const f of tempFiles) {
    try {
      writeFileSync(f, '');
    } catch {
      /* best effort */
    }
  }
  tempFiles.length = 0;
});

describe('formal-crosscheck-gate — a Reader can reconstruct every verdict', () => {
  it('the committed artifact reconciles with the hand-enumerable corpus', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    const corpusText = readFileSync(CORPUS, 'utf8');
    expect(committed.schema).toBe('formal-crosscheck/v1');
    expect(committed.source.sha256).toBe(createHash('sha256').update(corpusText).digest('hex'));
    expect(committed.cases).toHaveLength(5);
    expect(committed.mutations).toHaveLength(3);
    // The payment flow's two hand-enumerable violations are in the artifact, not in a paragraph.
    const payment = committed.cases.find((c: { id: string }) => c.id === 'payment-double-charge');
    expect(payment.reachableCount).toBe(5);
    expect(payment.violations.map((v: { invariantId: string }) => v.invariantId)).toEqual([
      'NoDoubleCharge',
      'NoStuck',
    ]);
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('FORMAL-CROSSCHECK-GATE OK');
  });

  it('refuses a hand-edited reachable count', () => {
    const temp = join(tmpdir(), `formal-forged-${process.pid}.json`);
    tempFiles.push(temp);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.cases[0].reachableCount += 1;
    writeFileSync(temp, JSON.stringify(committed, null, 2));
    const result = runGate([CORPUS, '--out', temp, '--check']);
    expect(result.ok).toBe(false);
    expect(result.output).toContain('case verdicts drifted');
  });

  it('refuses a mutation that stopped being caught', () => {
    const corpusTemp = join(tmpdir(), `formal-corpus-${process.pid}.json`);
    const artifactTemp = join(tmpdir(), `formal-artifact-${process.pid}.json`);
    tempFiles.push(corpusTemp, artifactTemp);
    const corpus = JSON.parse(readFileSync(CORPUS, 'utf8'));
    // Make the "mutated" engine agree with the correct one: the cross-check must then fail to
    // write, because a mutation that is not caught is a broken instrument.
    corpus.mutations[0].mutated = JSON.parse(JSON.stringify(corpus.mutations[0].correct));
    writeFileSync(corpusTemp, JSON.stringify(corpus, null, 2));
    const result = runGate([corpusTemp, '--out', artifactTemp]);
    expect(result.ok).toBe(false);
    expect(result.output).toContain('expected disagree');
  });

  it('copies the committed artifact byte-for-byte through a --check round trip', () => {
    const temp = join(tmpdir(), `formal-roundtrip-${process.pid}.json`);
    tempFiles.push(temp);
    copyFileSync(ARTIFACT, temp);
    expect(runGate([CORPUS, '--out', temp, '--check']).ok).toBe(true);
    expect(readFileSync(temp, 'utf8')).toBe(readFileSync(ARTIFACT, 'utf8'));
  });
});
