// @code-analyzer/intelligence — R-202: the three report/test-generation artefacts are reproducible
// on a Runner. A maintainer only trusts a rendered report, chart and replay if a reader who does
// not trust them can reconstruct them from the pinned verdict. `scripts/fsm-report-gate.mjs`
// re-reads the pinned F2 verdict artifact, rebuilds all three renderings and holds a committed
// artifact to --out/--check. This test drives the real gate through a child process: it accepts a
// faithful artifact, refuses a hand-edited rendering, and refuses a drifted verdict SHA. No mock.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/fsm-report-gate.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/fsm-report-corpus.json');
const ARTIFACT = resolve(ROOT, 'benchmarks/fsm-report.json');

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

describe('fsm-report-gate — a Reader can reconstruct every rendered artefact', () => {
  it('the committed artifact carries a grounded rendering and zero-defect downgrades', () => {
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(committed.schema).toBe('fsm-report/v1');
    const finding = committed.renderings.find(
      (r: { id: string }) => r.id === 'payment-double-charge',
    );
    expect(finding.hasDefect).toBe(true);
    expect(finding.report).toContain('idle → paying → done');
    expect(finding.chart).toContain('class done breaks');
    expect(finding.replay).toContain("expect(visited).toEqual(['paying', 'done'])");
    for (const id of ['drifted', 'clean', 'disagree', 'budget']) {
      const downgrade = committed.renderings.find((r: { id: string }) => r.id === id);
      expect(downgrade.hasDefect).toBe(false);
      expect(downgrade.chart).not.toContain('class done breaks');
    }
  });

  it('accepts the committed artifact with --check', () => {
    const result = runGate([CORPUS, '--out', ARTIFACT, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('FSM-REPORT-GATE OK');
  });

  it('refuses a hand-edited rendering', () => {
    const forged = join(tmpdir(), `fsm-report-forged-${process.pid}.json`);
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    committed.renderings.find((r: { id: string }) => r.id === 'payment-double-charge').report =
      'a fabricated clean bill of health';
    writeFileSync(forged, `${JSON.stringify(committed, null, 2)}\n`);
    try {
      const result = runGate([CORPUS, '--out', forged, '--check']);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('FSM-REPORT-GATE:');
    } finally {
      writeFileSync(forged, '');
    }
  });

  it('refuses a corpus whose pinned verdict artifact drifted', () => {
    const forgedCorpus = join(tmpdir(), `fsm-report-corpus-${process.pid}.json`);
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
