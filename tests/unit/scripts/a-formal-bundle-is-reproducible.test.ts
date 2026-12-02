// @code-analyzer/intelligence — R-203: the four §5.2.9 artefacts are delivered as ONE bundle, and a
// reader who does not trust the bundle can reconstruct it from the pinned source fixtures.
// `scripts/fsm-deliver-gate.mjs` re-reads the SHA-pinned fixtures, rebuilds every bundle and holds
// a committed artifact to --out/--check. This test drives the real gate through a child process: it
// accepts a faithful artifact, refuses a hand-edited bundle, and refuses a drifted fixture SHA.
// No mock.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/fsm-deliver-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/fsm-deliver-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/fsm-deliver.json');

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

describe('fsm-deliver-gate — a Reader can reconstruct every delivered bundle', () => {
  it('the committed artifact carries one grounded bundle and three zero-defect downgrades', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(committed.schema).toBe('fsm-deliver/v1');
    const finding = committed.bundles.find((b: { id: string }) => b.id === 'payment-double-charge');
    expect(finding.hasDefect).toBe(true);
    expect(finding.sarif.runs[0].results).toHaveLength(1);
    expect(finding.report).toContain('idle → paying → done');
    expect(finding.chart).toContain('class done breaks');
    expect(finding.replay).toContain("visited.push('done')");
    expect(finding.fingerprints).toHaveLength(1);
    for (const id of ['payment-drifted', 'clean-terminal', 'budget-exceeded']) {
      const downgrade = committed.bundles.find((b: { id: string }) => b.id === id);
      expect(downgrade.hasDefect).toBe(false);
      expect(downgrade.sarif.runs[0].results).toEqual([]);
      expect(downgrade.chart).not.toContain('class done breaks');
      expect(downgrade.fingerprints).toEqual([]);
    }
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('FSM-DELIVER-GATE OK');
  });

  it('refuses a hand-edited bundle', () => {
    const forged = join(tmpdir(), `fsm-deliver-forged-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.bundles.find((b: { id: string }) => b.id === 'payment-double-charge').chart =
      'stateDiagram-v2 %% fabricated clean bill';
    writeFileSync(forged, `${JSON.stringify(committed, null, 2)}\n`);
    try {
      const result = runGate([CORPUS, '--out', forged, '--check']);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('FSM-DELIVER-GATE:');
    } finally {
      writeFileSync(forged, '');
    }
  });

  it('refuses a corpus whose pinned fixture SHA drifted', () => {
    const forgedCorpus = join(tmpdir(), `fsm-deliver-corpus-${process.pid}.json`);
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
