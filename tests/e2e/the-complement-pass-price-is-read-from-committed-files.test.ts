// @code-analyzer — the complement pass price is read from committed files through the CLI

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/aacr-complement-price.mjs';
const RECORD = 'benchmarks/aacr-complement-price.json';

function run(args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('the complement price CLI', () => {
  it('recomputes the committed reading byte for byte and prints the bar', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('byte for byte');
    expect(checked.stdout).toContain('0.1665/call');
  });

  it('asserts the committed identities', () => {
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('129 credits over 775 calls');
  });

  it('refuses a tampered reading and a missing mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'complement-price-'));
    const tampered = join(dir, 'tampered.json');
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    record.creditsPerCallRequired = 0.01;
    writeFileSync(tampered, JSON.stringify(record));
    expect(run(['--assert', tampered]).status).toBe(1);
    expect(run([]).status).toBe(2);
  });

  it('writes the reading to --out and refuses a check against a moved input', () => {
    const dir = mkdtempSync(join(tmpdir(), 'complement-price-'));
    const out = join(dir, 'out.json');
    expect(run(['--out', out]).status).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8')).creditsRequired).toBe(129);
    const aim = JSON.parse(readFileSync('benchmarks/aacr-credit-aim.json', 'utf8'));
    aim.aims[0].extraComments = 1;
    const moved = join(dir, 'aim.json');
    writeFileSync(moved, JSON.stringify(aim));
    expect(run(['--aim', moved, '--check', RECORD]).status).toBe(1);
  });
});
