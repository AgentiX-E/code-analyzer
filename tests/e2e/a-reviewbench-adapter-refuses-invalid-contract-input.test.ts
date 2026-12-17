// @code-analyzer — ReviewBench adapter contract failures (R-288)
//
// The adapter runs as the entrypoint of a ReviewBench agent container, so its refusal behaviour is part of the
// contract: an invalid environment must exit non-zero with a named reason and must not write a findings file. These
// cases invoke the delivered script in a subprocess with no model key present, so nothing is mocked and no network
// call is made.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const ADAPTER = join(ROOT, 'scripts', 'reviewbench-adapter.ts');

let workDir = '';

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), 'rb-adapter-'));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function runAdapter(
  env: Record<string, string>,
  outName: string,
): {
  status: number | null;
  stderr: string;
  out: string;
} {
  const out = join(workDir, outName);
  const result = spawnSync(TSX, [ADAPTER], {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 60_000,
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: process.env['HOME'] ?? '',
      TSX_TSCONFIG_PATH: join(ROOT, 'tsconfig.tests.json'),
      RB_OUT: out,
      ...env,
    },
  });
  return { status: result.status, stderr: result.stderr, out };
}

const shaA = 'a'.repeat(40);
const shaB = 'b'.repeat(40);
const validEnv = {
  RB_NWO: 'acme/project',
  RB_PR_NUMBER: '7',
  RB_BASE: shaA,
  RB_HEAD: shaB,
  RB_AGENT: 'code-analyzer',
};

describe('ReviewBench adapter contract failures', () => {
  it('refuses every missing or malformed contract variable with a named reason and no output', () => {
    const cases: Array<{ env: Record<string, string>; message: string }> = [
      { env: {}, message: 'RB_NWO is required' },
      { env: { ...validEnv, RB_NWO: 'not-a-slug' }, message: 'RB_NWO must be owner/repo' },
      {
        env: { ...validEnv, RB_BASE: 'short' },
        message: 'RB_BASE must be a 40-character lowercase SHA',
      },
      {
        env: { ...validEnv, RB_HEAD: 'A'.repeat(40) },
        message: 'RB_HEAD must be a 40-character lowercase SHA',
      },
      { env: { ...validEnv, RB_AGENT: ' ' }, message: 'RB_AGENT is required' },
      {
        env: { ...validEnv, RB_PR_NUMBER: '0' },
        message: 'RB_PR_NUMBER must be a positive integer',
      },
      {
        env: { ...validEnv, RB_PR_NUMBER: 'seven' },
        message: 'RB_PR_NUMBER must be a positive integer',
      },
      {
        env: { ...validEnv, REVIEWBENCH_MAX_USD: '-1' },
        message: 'REVIEWBENCH_MAX_USD must be a positive number',
      },
      {
        env: { ...validEnv, REVIEWBENCH_MAX_USD: 'lots' },
        message: 'REVIEWBENCH_MAX_USD must be a positive number',
      },
      {
        env: { ...validEnv, REVIEWBENCH_TEMPERATURE: 'hot' },
        message: 'REVIEWBENCH_TEMPERATURE must be a number between 0 and 2',
      },
      {
        env: { ...validEnv, REVIEWBENCH_TEMPERATURE: '-0.01' },
        message: 'REVIEWBENCH_TEMPERATURE must be a number between 0 and 2',
      },
      {
        env: { ...validEnv, REVIEWBENCH_TEMPERATURE: '2.01' },
        message: 'REVIEWBENCH_TEMPERATURE must be a number between 0 and 2',
      },
      { env: { ...validEnv }, message: 'no LLM provider could be built' },
      {
        env: { ...validEnv, REVIEWBENCH_TEMPERATURE: '0' },
        message: 'no LLM provider could be built',
      },
    ];
    cases.forEach((entry, index) => {
      const result = runAdapter(entry.env, `out-${String(index)}.json`);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(entry.message);
      expect(existsSync(result.out)).toBe(false);
    });
  }, 120_000);
});
