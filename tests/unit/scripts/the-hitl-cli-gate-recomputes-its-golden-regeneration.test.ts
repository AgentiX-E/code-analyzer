// The HITL CLI gate script is recomputed here through a child process: it drives the real CLI
// against a real server, writes the artifact, accepts --check on the committed bytes and refuses a
// drifted artifact or a missing one.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const SCRIPT = resolve(ROOT, 'scripts', 'hitl-cli-gate.mjs');
const COMMITTED = resolve(ROOT, 'benchmarks', 'hitl-cli.json');

function runGate(args: string[]): { ok: boolean; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(
      'pnpm',
      ['exec', 'tsx', '--tsconfig', resolve(ROOT, 'tsconfig.tests.json'), SCRIPT, ...args],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 },
    );
    return { ok: true, stdout, stderr: '' };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

describe('the HITL CLI gate recomputes its golden regeneration record', () => {
  it(
    'writes the artifact, passes --check and refuses a tampered or missing artifact',
    { timeout: 240_000 },
    () => {
      const directory = mkdtempSync(join(tmpdir(), 'hitl-cli-gate-unit-'));
      try {
        const outFile = join(directory, 'hitl-cli.json');
        const generated = runGate(['--out', outFile]);
        expect(generated.ok, `${generated.stdout}${generated.stderr}`).toBe(true);
        expect(generated.stdout).toContain('HITL-CLI-GATE green: wrote');

        const artifact = JSON.parse(readFileSync(outFile, 'utf8')) as Record<string, any>;
        expect(artifact['schema']).toBe('code-analyzer/hitl-cli/1');
        expect(artifact['gate']).toBe('HITL-CLI');
        expect(Object.values(artifact['checks'] as Record<string, boolean>).every(Boolean)).toBe(
          true,
        );
        expect(artifact['observed']['taskId']).toBe('cli-review-1');
        expect(artifact['observed']['revision2']['statuses']).toEqual(['orphaned', 'carried']);
        expect(readFileSync(outFile, 'utf8')).toBe(readFileSync(COMMITTED, 'utf8'));

        const checked = runGate(['--out', outFile, '--check']);
        expect(checked.ok, `${checked.stdout}${checked.stderr}`).toBe(true);
        expect(checked.stdout).toContain('HITL-CLI-GATE check green: cli-review-1');

        const tampered = JSON.parse(readFileSync(outFile, 'utf8')) as Record<string, any>;
        tampered['observed']['regenerationSha256'] = '0'.repeat(64);
        writeFileSync(outFile, `${JSON.stringify(tampered, null, 2)}\n`, 'utf8');
        const refused = runGate(['--out', outFile, '--check']);
        expect(refused.ok).toBe(false);
        expect(`${refused.stdout}${refused.stderr}`).toContain(
          'does not match the recomputed bytes',
        );

        const missing = runGate(['--out', join(directory, 'missing.json'), '--check']);
        expect(missing.ok).toBe(false);
        expect(`${missing.stdout}${missing.stderr}`).toContain('no committed artifact');
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});
