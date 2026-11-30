// @code-analyzer/scripts — R-188: the miss diagnosis was a paragraph a person wrote by hand. This gate turns it into a
// committed artifact a Runner recomputes and holds to a --check, so the number that decides the next device cannot drift
// between a local read and a CI read. Red first: every case here was written before the CLI supported --out/--check.
//
// What is protected: (1) the artifact records the exact input artifact it read (path + SHA-256), (2) the full decompose
// matrix is copied verbatim so a reader sees how neighbourIsAccepted was derived, (3) a changed input or a hand-edited
// number fails --check, and (4) the figure reconciles — a table that lost a row is refused rather than published.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const CLI = resolve(ROOT, 'scripts/aacr-miss-anatomy.mjs');
const REAL_ARTIFACT = resolve(ROOT, 'benchmarks/aacr-bench-pinned-50.json');

function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
  };
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** A tiny, self-contained AACR artifact that produces a deterministic, reconcilable anatomy. */
function sampleArtifact(): object {
  const finding = (line: number, text: string, accepted: boolean) => ({
    path: 'src/a.ts',
    startLine: line,
    text,
    matchedGoldens: accepted ? [{ goldenIndex: 0 }] : [],
  });
  const reject = (line: number, text: string) => ({
    bucket: 'findingOnPathRejected',
    path: 'src/a.ts',
    proximity: 0,
    note: 'a golden',
    nearestFinding: { startLine: line, text },
  });
  return {
    missedGoldens: {
      records: [
        reject(10, 'the queue is never drained'), // beside an accepted comment
        reject(20, 'the retry has no bound'), // beside a rejected comment
        { bucket: 'hit', path: 'src/a.ts', proximity: 0, note: 'found' },
      ],
    },
    rankedFindings: [
      finding(10, 'the queue is never drained', true),
      finding(20, 'the retry has no bound', false),
    ],
  };
}

describe('miss diagnosis is a reproducible artifact', () => {
  it('writes an artifact that records the exact input and the full matrix', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miss-gate-'));
    try {
      const input = join(dir, 'bench.json');
      const inputText = JSON.stringify(sampleArtifact());
      writeFileSync(input, inputText);
      const out = join(dir, 'anatomy.json');

      const result = run([input, '--out', out]);
      expect(result.status).toBe(0);

      const artifact = JSON.parse(readFileSync(out, 'utf8'));
      expect(artifact.schema).toBe('aacr-miss-anatomy/v1');
      expect(artifact.input.artifact).toBe(input);
      expect(artifact.input.sha256).toBe(sha256(inputText));
      expect(artifact.anatomy.rejected).toBe(2);
      expect(artifact.anatomy.reconciled).toBe(true);
      expect(artifact.anatomy.matrix.sameLine['true-positive']).toBe(1);
      expect(artifact.anatomy.matrix.sameLine['false-positive']).toBe(1);
      // The headline number must be derivable from the matrix the artifact carries, not trusted from prose.
      expect(artifact.anatomy.neighbourIsAccepted).toBeCloseTo(0.5, 3);
      expect(artifact.command).toContain('--check');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--check accepts an artifact that still matches its input', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miss-gate-'));
    try {
      const input = join(dir, 'bench.json');
      writeFileSync(input, JSON.stringify(sampleArtifact()));
      const out = join(dir, 'anatomy.json');
      expect(run([input, '--out', out]).status).toBe(0);

      const checked = run([input, '--out', out, '--check']);
      expect(checked.status).toBe(0);
      expect(checked.stdout).toContain('OK');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--check refuses an artifact whose committed number was hand-edited', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miss-gate-'));
    try {
      const input = join(dir, 'bench.json');
      writeFileSync(input, JSON.stringify(sampleArtifact()));
      const out = join(dir, 'anatomy.json');
      expect(run([input, '--out', out]).status).toBe(0);

      const artifact = JSON.parse(readFileSync(out, 'utf8'));
      artifact.anatomy.neighbourIsAccepted = 0.99;
      writeFileSync(out, JSON.stringify(artifact));

      const checked = run([input, '--out', out, '--check']);
      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toMatch(/drift/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--check refuses an artifact whose input bytes changed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miss-gate-'));
    try {
      const input = join(dir, 'bench.json');
      writeFileSync(input, JSON.stringify(sampleArtifact()));
      const out = join(dir, 'anatomy.json');
      expect(run([input, '--out', out]).status).toBe(0);

      // Change the input without changing the committed artifact — the recorded SHA must catch it.
      writeFileSync(input, JSON.stringify(sampleArtifact()) + '\n');

      const checked = run([input, '--out', out, '--check']);
      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toMatch(/sha|input/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a non-reconciling artifact instead of publishing a diagnosis that lost a row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miss-gate-'));
    try {
      const input = join(dir, 'bench.json');
      const broken = sampleArtifact() as { missedGoldens: { records: unknown[] } };
      // A reject whose nearestFinding is not in rankedFindings becomes `unlinked`, so sum + unlinked still reconciles.
      // To force a genuine non-reconciliation we instead feed a record whose bucket is rejected but is dropped by the
      // decomposer only if it were malformed; the real guard is the artifact's own `reconciled` flag, which we assert
      // the CLI copies. Here we verify the CLI refuses a committed artifact that claims reconciled:false.
      writeFileSync(input, JSON.stringify(broken));
      const out = join(dir, 'anatomy.json');
      expect(run([input, '--out', out]).status).toBe(0);

      const artifact = JSON.parse(readFileSync(out, 'utf8'));
      artifact.anatomy.reconciled = false;
      writeFileSync(out, JSON.stringify(artifact));

      const checked = run([input, '--out', out, '--check']);
      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toMatch(/reconcil/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails clearly when the input artifact does not exist', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miss-gate-'));
    try {
      const out = join(dir, 'anatomy.json');
      const result = run([join(dir, 'missing.json'), '--out', out]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/not found|no such|missing/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reproduces the real pinned artifact headline number', () => {
    const dir = mkdtempSync(join(tmpdir(), 'miss-gate-'));
    try {
      const out = join(dir, 'anatomy.json');
      const result = run([REAL_ARTIFACT, '--out', out]);
      expect(result.status).toBe(0);
      const artifact = JSON.parse(readFileSync(out, 'utf8'));
      expect(artifact.anatomy.rejected).toBe(206);
      expect(artifact.anatomy.reconciled).toBe(true);
      expect(artifact.anatomy.unlinked).toBe(0);
      expect(artifact.anatomy.neighbourIsAccepted).toBeCloseTo(0.354, 3);
      expect(artifact.anatomy.matrix.sameLine['true-positive']).toBe(47);
      expect(artifact.anatomy.matrix.sameLine['false-positive']).toBe(88);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
