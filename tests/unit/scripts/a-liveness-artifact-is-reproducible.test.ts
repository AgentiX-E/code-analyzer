// @code-analyzer/unit — R-216: the committed liveness artifact is a pure function of SHA-pinned
// fixtures through the real extractor, so `--check` must reproduce it and refuse a hand-edited file.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const GATE = resolve(REPO, 'scripts/liveness-gate.mjs');
const ARTIFACT = resolve(REPO, 'docs/formal-liveness.json');

function run(args: readonly string[]): string {
  return execFileSync('npx', ['tsx', GATE, ...args], {
    cwd: REPO,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

describe('a-liveness-artifact-is-reproducible', () => {
  it('--check reproduces the committed artifact', () => {
    const out = run(['--out', ARTIFACT, '--check']);
    expect(out).toContain('check green');
  });

  it('refuses a hand-edited verdict', () => {
    const original = readFileSync(ARTIFACT, 'utf8');
    const tampered = original.replace('"kind": "holds"', '"kind": "confirmed-liveness-finding"');
    writeFileSync(ARTIFACT, tampered, 'utf8');
    try {
      expect(() => run(['--out', ARTIFACT, '--check'])).toThrow();
    } finally {
      writeFileSync(ARTIFACT, original, 'utf8');
    }
  });
});
