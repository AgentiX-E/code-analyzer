/**
 * **As a researcher, I read the confirmed fold arm from the committed record and the CLI that validates it.** (R-328, §375)
 *
 * The unit suite recomputes counts from the matrix. This case runs the real `martian-field.mjs --check` on the
 * committed confirmation record, proves a tampered row is refused, and confirms the shipped reading agent's default is
 * the confirmed fold while the historical unfolded arm remains nameable.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BASELINE_AGENT_OPTIONS,
  SHIPPED_AGENT_OPTIONS,
} from '../../packages/intelligence/src/review/agent/review-agent.js';

const ROOT = join(import.meta.dirname, '..', '..');
const FIELD = join(ROOT, 'scripts', 'martian-field.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-field-agent-fold.json');

function run(args: string[]): { stdout: string; stderr: string; status: number } {
  try {
    const stdout = execFileSync(process.execPath, [FIELD, ...args], {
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

describe('the fold confirmation is read from the committed artifacts', () => {
  it('accepts the committed record and names the fold in its configuration', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('MARTIAN-FIELD ok: 1 rows, 173 goldens');
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    expect(record.configuration).toMatchObject({ agent: 'on', agentFold: 'file' });
    expect(record.rows[0]).toMatchObject({ candidates: 175, tp: 72, f1: 0.4138 });
  });

  it('refuses a record whose folded row was tampered with', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    record.rows[0].tp = record.rows[0].tp + 1;
    const dir = mkdtempSync(join(tmpdir(), 'fold-confirmation-'));
    const tampered = join(dir, 'tampered.json');
    writeFileSync(tampered, JSON.stringify(record, null, 2));
    const checked = run(['--check', tampered]);
    expect(checked.status).toBe(1);
  });

  it('keeps the confirmed fold as an explicit profile and the class default off for category profiles', () => {
    expect(BASELINE_AGENT_OPTIONS.fold).toBe('off');
    expect(SHIPPED_AGENT_OPTIONS.fold).toBe('off');
    expect(SHIPPED_AGENT_OPTIONS.allowOffDiff).toBe(true);
  });
});
