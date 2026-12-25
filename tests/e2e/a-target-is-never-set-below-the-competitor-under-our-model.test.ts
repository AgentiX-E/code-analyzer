/**
 * **As a researcher, I read the target gate over the registry and the artifacts it names.**
 * (capability #60)
 *
 * `scripts/target-gate.mjs` refuses a target set below the competitor measured under our own LLM, and refuses a
 * baseline that is not the number its artifact carries. Every target in `benchmarks/targets.json` is re-read from the
 * committed artifacts on each run, so neither a copied sentence nor a stale document can move the bar.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'target-gate.mjs');
const REGISTRY = join(ROOT, 'benchmarks', 'targets.json');

interface GateRecord {
  ok: boolean;
  failures: string[];
  checks: Array<{ id: string; field: string; value: number; from: string }>;
  targets: Array<{ id: string; target: number; competitor: number }>;
}

function run(args: string[]): {
  status: number;
  stdout: string;
  stderr: string;
  json?: GateRecord;
} {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
    return {
      status: 0,
      stdout,
      stderr: '',
      ...(stdout.trim().startsWith('{') ? { json: JSON.parse(stdout) as GateRecord } : {}),
    };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    const stdout = failed.stdout ?? '';
    return {
      status: failed.status ?? 1,
      stdout,
      stderr: failed.stderr ?? '',
      ...(stdout.trim().startsWith('{') ? { json: JSON.parse(stdout) as GateRecord } : {}),
    };
  }
}

describe('a target is never set below the competitor under our LLM', () => {
  it('reads every target and both of its sources from the committed artifacts', () => {
    const result = run(['--json']);
    expect(result.status).toBe(0);
    const record = result.json!;
    expect(record.ok).toBe(true);
    expect(record.failures).toEqual([]);
    expect(record.targets).toHaveLength(5);
    expect(record.checks).toHaveLength(10);
    const at = (id: string, field: string) =>
      record.checks.find((check) => check.id === id && check.field === field)!;
    expect(at('aacr.f1', 'baseline').value).toBeCloseTo(0.3274, 4);
    expect(at('aacr.f1', 'competitor').value).toBeCloseTo(0.3739, 4);
    expect(at('aacr.category.security.recall', 'baseline').value).toBeCloseTo(0.3333, 4);
    expect(at('aacr.category.security.recall', 'competitor').value).toBeCloseTo(0.6, 4);
    expect(at('aacr.category.code-defect.recall', 'competitor').value).toBeCloseTo(0.4641, 4);
    const plain = run([]);
    expect(plain.status).toBe(0);
    expect(plain.stdout).toContain('target gate · 5 targets · 10 source reads');
    expect(plain.stdout).toContain(
      'Every target is at or above the competitor under our LLM, and every baseline is the number its artifact carries.',
    );
  });

  it('refuses a target set below the competitor and says which bar it crossed', () => {
    const registry = JSON.parse(readFileSync(REGISTRY, 'utf8')) as {
      targets: Array<{ target: number }>;
    };
    registry.targets[0]!.target = 0.3;
    const dir = mkdtempSync(join(tmpdir(), 'target-gate-low-'));
    const path = join(dir, 'targets.json');
    writeFileSync(path, JSON.stringify(registry));
    const result = run(['--registry', path]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'aacr.f1: target 0.3000 is below the competitor under our LLM 0.3739 — a target may not be set below the bar',
    );
  });

  it('refuses a baseline that disagrees with the artifact it names', () => {
    const registry = JSON.parse(readFileSync(REGISTRY, 'utf8')) as {
      targets: Array<{ baseline: { value: number } }>;
    };
    registry.targets[0]!.baseline.value = 0.5;
    const dir = mkdtempSync(join(tmpdir(), 'target-gate-stale-'));
    const path = join(dir, 'targets.json');
    writeFileSync(path, JSON.stringify(registry));
    const result = run(['--registry', path]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'aacr.f1: baseline says 0.5000 but benchmarks/aacr-bench-pinned-50.json#f1 carries 0.3274 — a stale baseline named a document that no longer exists',
    );
  });
});
