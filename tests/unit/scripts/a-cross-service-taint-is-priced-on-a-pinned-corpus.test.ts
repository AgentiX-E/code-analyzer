// @code-analyzer/scripts — R-187: the cross-service HTTP-taint device is priced on a pinned corpus and the price is
// held to a check gate. Red first: these cases were written before the gate was trusted.
//
// What the gate protects: (1) the committed artifact describes the recomputed corpus, (2) the oracle is met on every
// case, and (3) a drift in either the corpus or the numbers fails the job. The competitor reference is a labelled
// citation, never a claimed F1 parity — MScan's figures are self-reported under a different pipeline and judge.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const BENCH = resolve(ROOT, 'scripts/cross-service-http-taint-bench.ts');
const TSX = resolve(ROOT, 'node_modules/.bin/tsx');

function run(args: string[]): string {
  const result = spawnSync(TSX, [BENCH, ...args], { cwd: ROOT, encoding: 'utf8' });
  const stdout = String(result.stdout ?? '');
  const stderr = String(result.stderr ?? '');
  if (result.status !== 0) {
    // The gate's refusal text goes to the child's stderr. Assembling it here makes the toThrow assertions portable:
    // `execFileSync` appends stderr to `Error.message` inconsistently across Node versions and runners.
    throw new Error(`command exited ${result.status}: ${stdout}\n${stderr}`);
  }
  return stdout;
}

describe('cross-service HTTP taint is priced on a pinned corpus', () => {
  it('generates an artifact whose aggregate matches the corpus oracle', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cst-bench-'));
    try {
      const out = join(dir, 'artifact.json');
      run(['--out', out]);
      const a = JSON.parse(readFileSync(out, 'utf8'));
      expect(a.corpus.cases).toBe(5);
      expect(a.aggregate.casesPassed).toBe(5);
      expect(a.aggregate.casesTotal).toBe(5);
      expect(a.aggregate.findings).toBe(2);
      expect(a.aggregate.boundaries).toBe(3);
      expect(a.aggregate.precisionOnOracle).toBe(1);
      expect(a.device.cost).toContain('$0');
      expect(a.device.secrets).toBe('none');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the corpus digest is stable across two runs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cst-sha-'));
    try {
      const a = join(dir, 'a.json');
      const b = join(dir, 'b.json');
      run(['--out', a]);
      run(['--out', b]);
      expect(JSON.parse(readFileSync(a, 'utf8')).corpus.sha256).toBe(
        JSON.parse(readFileSync(b, 'utf8')).corpus.sha256,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the check gate accepts a freshly generated artifact', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cst-check-'));
    try {
      const out = join(dir, 'artifact.json');
      run(['--out', out]);
      const text = run(['--check', '--out', out]);
      expect(text).toContain('check green');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the check gate refuses a drifted number', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cst-drift-'));
    try {
      const out = join(dir, 'artifact.json');
      run(['--out', out]);
      const a = JSON.parse(readFileSync(out, 'utf8'));
      a.aggregate.findings = 99;
      writeFileSync(out, JSON.stringify(a));
      expect(() => run(['--check', '--out', out])).toThrow(/artifact drift on findings/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the check gate refuses a drifted corpus digest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cst-sha-drift-'));
    try {
      const out = join(dir, 'artifact.json');
      run(['--out', out]);
      const a = JSON.parse(readFileSync(out, 'utf8'));
      a.corpus.sha256 = 'deadbeef';
      writeFileSync(out, JSON.stringify(a));
      expect(() => run(['--check', '--out', out])).toThrow(/corpus drift/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('records MScan as a reference, explicitly not comparable and not an F1 claim', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cst-ref-'));
    try {
      const out = join(dir, 'artifact.json');
      run(['--out', out]);
      const a = JSON.parse(readFileSync(out, 'utf8'));
      expect(a.competitorReference.tool).toBe('MScan');
      expect(a.competitorReference.comparable).toBe(false);
      expect(a.competitorReference.citation).toContain('S&P 2025');
      expect(a.competitorReference.reason).toContain('no F1 parity');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a missing artifact in check mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cst-missing-'));
    try {
      expect(() => run(['--check', '--out', join(dir, 'nope.json')])).toThrow(/artifact missing/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
