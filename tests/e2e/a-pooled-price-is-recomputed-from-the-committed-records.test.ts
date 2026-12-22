/**
 * **As a researcher, I recompute the pooled price of every emission cut from the committed Martian records with
 * nothing else in the directory, and the tool refuses a record that no longer follows from them.**
 *
 * The unit suite asserts the arithmetic by importing it. This case runs the command a reader runs: the five committed
 * matrices, the committed golden categories, the committed confirmation pool. It checks the three outcomes that make
 * the record trustworthy - the committed file recomputes (`--check`), a tampered file is refused rather than
 * replaced, and a fresh `--out` reproduces it byte for byte.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/martian-pooled-price.mjs';
const COMMITTED = 'benchmarks/martian-pooled-price.json';
const ROOT = join(import.meta.dirname, '..', '..');

function run(args: string[]): { stdout: string; status: number } {
  try {
    const stdout = execFileSync('node', [join(ROOT, SCRIPT), ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return { stdout, status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      status: failure.status ?? 1,
    };
  }
}

describe('a pooled price is recomputed from the committed records', () => {
  it('checks the committed record against the matrices it is derived from', () => {
    const { stdout, status } = run(['--check', COMMITTED]);
    expect(status).toBe(0);
    expect(stdout).toContain('matches the committed records');
  });

  it('refuses a tampered record instead of accepting it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'martian-pooled-e2e-'));
    const committed = JSON.parse(readFileSync(join(ROOT, COMMITTED), 'utf8')) as {
      prediction: Record<string, unknown>;
    };
    const tampered = join(dir, 'pooled.json');
    writeFileSync(
      tampered,
      `${JSON.stringify(
        { ...committed, prediction: { ...committed.prediction, measuredF1: 0.5 } },
        null,
        2,
      )}\n`,
    );
    const { stdout, status } = run(['--check', tampered]);
    expect(status).toBe(1);
    expect(stdout).toContain('does not match the pooled price derived from the committed records');
  });

  it('writes the same record it checks when asked for a fresh copy', () => {
    const dir = mkdtempSync(join(tmpdir(), 'martian-pooled-e2e-'));
    const fresh = join(dir, 'pooled.json');
    const { stdout, status } = run(['--out', fresh]);
    expect(status).toBe(0);
    // **The prediction line names the estimate and the reading**, because a pooled price without the number it
    // predicts is a table rather than a registration.
    expect(stdout).toContain('prediction agreement-2');
    expect(stdout).toContain('gate-first re-fill');
    const written = JSON.parse(readFileSync(fresh, 'utf8'));
    const committed = JSON.parse(readFileSync(join(ROOT, COMMITTED), 'utf8'));
    expect(written).toEqual(committed);
  });

  it('refuses an argument it does not know rather than guessing an output path', () => {
    const { stdout, status } = run(['--everything']);
    expect(status).toBe(2);
    expect(stdout).toContain('does not know --everything');
  });
});
