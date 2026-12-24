/**
 * **As a researcher, I read the repeat of the folded arm and the rule it fires from committed files and the CLI.** (R-329, §378)
 *
 * `martian-fold-repeat.mjs --check` must reproduce the committed record byte for byte from the two matrices and their
 * flag records, `--assert` holds its identities and the rules it names, and a tampered record is refused.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-fold-repeat.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-fold-repeat.json');

function run(args: string[]): { stdout: string; stderr: string; status: number } {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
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

describe('the fold repeat is read from the committed files', () => {
  it('reproduces the committed record byte for byte and asserts its rule', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('rule B');
  });

  it('refuses a tampered spread or rule', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    record.spread.f1 = 0;
    const dir = mkdtempSync(join(tmpdir(), 'fold-repeat-'));
    const tampered = join(dir, 'tampered.json');
    writeFileSync(tampered, JSON.stringify(record, null, 2));
    expect(run(['--check', tampered]).status).toBe(1);
    expect(run(['--assert', tampered]).status).toBe(1);
  });

  it('names the two runs and the Rule B verdict in the printed reading', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.stdout).toContain('rule B');
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    expect(record.source).toMatchObject({ firstRun: '51382718230', secondRun: '51460296319' });
  });
});
