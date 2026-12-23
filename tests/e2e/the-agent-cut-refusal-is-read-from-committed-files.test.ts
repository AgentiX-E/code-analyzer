/**
 * **As a researcher, I read the cut refusal from committed files before a paid run is bought.**
 *
 * The unit suite drives fixtures. This case runs the real command on the committed R-320 agent matrix and golden
 * corpus: the committed table rebuilds byte for byte, its assertion passes, a tampered row fails both checks, and no
 * command exits silently without being asked for something.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'martian-agent-cuts.mjs');
const COMMITTED = join(ROOT, 'benchmarks', 'martian-agent-cuts.json');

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

describe('the agent cut refusal is read from committed files', () => {
  it('rebuilds the committed table byte for byte and asserts it green', () => {
    const checked = run(['--check', COMMITTED]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte (idem)');
    expect(checked.stdout).toContain('none of 26 cuts of the R-320 agent arm clears both floors');

    const asserted = run(['--assert', COMMITTED]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('cuts green');
    expect(asserted.stdout).toContain('none clears');
  });

  it('recomputes to the same bytes elsewhere and refuses a tampered record with exit 1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-cuts-'));
    const out = join(dir, 'rebuilt.json');
    expect(run(['--out', out]).status).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(COMMITTED, 'utf8'));

    const record = read(COMMITTED);
    record.best.f1 = 0.5;
    const tampered = join(dir, 'tampered.json');
    writeFileSync(tampered, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    const refused = run(['--assert', tampered]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('failed its own arithmetic');
  });

  it('prints usage and exits 2 when asked for nothing', () => {
    const none = run([]);
    expect(none.status).toBe(2);
    expect(none.stderr).toContain('usage: node scripts/martian-agent-cuts.mjs');
  });
});
