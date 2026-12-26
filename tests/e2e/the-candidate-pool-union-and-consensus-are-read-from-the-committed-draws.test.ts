/**
 * **As a researcher, I read the candidate-pool union and consensus curve from the committed draws before any device
 * is adopted.** (R-353, §419)
 *
 * The unit suite prices fixtures. This case runs the real command over the five committed folded matrices and the
 * golden corpus: the record rebuilds byte for byte, the assertion passes on it, a tampered record fails both checks,
 * and a run with no instruction at all refuses instead of computing silently.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'martian-agent-ensemble.mjs');
const COMMITTED = join(ROOT, 'benchmarks', 'martian-agent-ensemble.json');

function run(args: string[]): { stdout: string; stderr: string; status: number } {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return { stdout, stderr: '', status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
      status: failure.status ?? 1,
    };
  }
}

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

describe('the candidate-pool union and consensus curve is read from the committed draws', () => {
  it('rebuilds the committed record byte for byte and asserts it closed on its own rule', () => {
    const checked = run(['--check', COMMITTED]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte (idem)');
    expect(checked.stdout).toContain('MARTIAN-AGENT-ENSEMBLE ensemble-closed');

    const asserted = run(['--assert', COMMITTED]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('ensemble green');
    expect(asserted.stdout).toContain('20 cells');
    expect(asserted.stdout).toContain('2 groups');
    expect(asserted.stdout).toContain('opens=false');
  });

  it('recomputes to the same bytes in another directory, so the record is a function of the inputs', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'agent-ensemble-')), 'rebuilt.json');
    const written = run(['--out', out]);
    expect(written.status).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(COMMITTED, 'utf8'));
  });

  it('refuses a tampered record with exit 1 on assert and on check, naming the reason', () => {
    const record = read(COMMITTED);
    record.consensus.cells[0].meanAll = 0.9;
    const tampered = join(mkdtempSync(join(tmpdir(), 'agent-ensemble-tampered-')), 'tampered.json');
    writeFileSync(tampered, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    const asserted = run(['--assert', tampered]);
    expect(asserted.status).toBe(1);
    expect(asserted.stderr).toContain('failed its own arithmetic');
    const checked = run(['--check', tampered]);
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain('is not the recomputation');
  });

  it('prints usage and exits 2 when asked for nothing, rather than computing silently', () => {
    const none = run([]);
    expect(none.status).toBe(2);
    expect(none.stderr).toContain('usage: node scripts/martian-agent-ensemble.mjs');
  });
});
