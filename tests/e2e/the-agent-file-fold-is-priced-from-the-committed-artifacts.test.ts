/**
 * **As a researcher, I read the reading agent's file fold from the committed files before a paid run buys it.**
 *
 * The unit suite prices fixtures. This case runs the real command on the committed R-320 agent matrix and golden
 * corpus: the committed curve must rebuild byte for byte, the assertion must pass on it, a tampered row must fail both
 * checks, and the readback must accept a record that names the fold while refusing a name it does not know.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'martian-agent-fold.mjs');
const FIELD = join(ROOT, 'scripts', 'martian-field.mjs');
const COMMITTED = join(ROOT, 'benchmarks', 'martian-agent-fold.json');
const AGENT_RECORD = join(ROOT, 'benchmarks', 'martian-field-agent.json');

function run(script: string, args: string[]): { stdout: string; stderr: string; status: number } {
  try {
    const stdout = execFileSync(process.execPath, [script, ...args], {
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

describe('the agent file fold is priced from the committed artifacts', () => {
  it('rebuilds the committed curve byte for byte, asserts it green and quotes the arm', () => {
    const checked = run(SCRIPT, ['--check', COMMITTED]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte (idem)');
    expect(checked.stdout).toContain(
      'folding every path into one comment reads all 0.4244 / Core 0.4316',
    );

    const asserted = run(SCRIPT, ['--assert', COMMITTED]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('fold green');
    expect(asserted.stdout).toContain('clearsBothFloors=true');
  });

  it('recomputes to the same bytes in another directory, so the record is a function of the inputs', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'agent-fold-')), 'rebuilt.json');
    const written = run(SCRIPT, ['--out', out]);
    expect(written.status).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(COMMITTED, 'utf8'));
  });

  it('refuses a tampered record and says why, with exit 1 on assert and check', () => {
    const record = read(COMMITTED);
    record.windows[0].f1 = 0.9;
    const tampered = join(mkdtempSync(join(tmpdir(), 'agent-fold-tampered-')), 'tampered.json');
    writeFileSync(tampered, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    const asserted = run(SCRIPT, ['--assert', tampered]);
    expect(asserted.status).toBe(1);
    expect(asserted.stderr).toContain('failed its own arithmetic');
    const checked = run(SCRIPT, ['--check', tampered]);
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain('is not the recomputation');
  });

  it('prints usage and exits 2 when asked for nothing, rather than computing silently', () => {
    const none = run(SCRIPT, []);
    expect(none.status).toBe(2);
    expect(none.stderr).toContain('usage: node scripts/martian-agent-fold.mjs');
  });
});

describe('the martian readback accepts the fold field and refuses a name it does not know', () => {
  it('passes --check on a record carrying agentFold file, and fails on one carrying a third name', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-fold-field-'));
    const accepted = read(AGENT_RECORD);
    accepted.configuration.agentFold = 'file';
    const acceptedPath = join(dir, 'accepted.json');
    writeFileSync(acceptedPath, `${JSON.stringify(accepted, null, 2)}\n`, 'utf8');
    const good = run(FIELD, ['--check', acceptedPath]);
    expect(good.status).toBe(0);
    expect(good.stdout).toContain('MARTIAN-FIELD ok');

    const refused = read(AGENT_RECORD);
    refused.configuration.agentFold = 'path';
    const refusedPath = join(dir, 'refused.json');
    writeFileSync(refusedPath, `${JSON.stringify(refused, null, 2)}\n`, 'utf8');
    const bad = run(FIELD, ['--check', refusedPath]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('does not name its engine');
  });
});
