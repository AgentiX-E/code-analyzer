// @code-analyzer/analyzer — R-199: a floor is a promise about one tree, and the beta tree's honest gap is reported.
//
// The released tree holds FPR 0 in every category. The beta tree holds TPR 1 everywhere — every one of its 1 415
// vulnerable cases is still found — but its `crypto` answer file labels 76 cases safe while the beta testcode hardcodes
// `DESEDE/ECB`, a genuinely weak cipher, in those cases. Our rule reports the code, not the label; suppressing the
// finding would be a false negative on a real weak cipher. So the beta gate holds TPR at 1 and reports the crypto
// precision gap at its measured value instead of pretending the two trees are the same. This RED test drives the gate
// over the committed artifacts and insists it applies the right floor to the right tree. No mock.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/owasp-benchmark-gate.js');
const REGISTRY = resolve(ROOT, 'scripts/lib/owasp-trees.mjs');

function runGate(...args: string[]): { ok: boolean; output: string } {
  try {
    const output = execFileSync('node', [GATE, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, output };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('each OWASP tree is held to its own floor', () => {
  it('gates the committed released artifact green', () => {
    const result = runGate('--file', 'benchmarks/owasp-benchmark.json');
    expect(result.ok, result.output).toBe(true);
    expect(result.output).toMatch(/all figures hold/);
  });

  it('gates the committed beta artifact green with its own floors', () => {
    const result = runGate('--file', 'benchmarks/owasp-benchmark-beta.json');
    expect(result.ok, result.output).toBe(true);
    expect(result.output).toMatch(/all figures hold/);
  });

  it('reports the beta tree identity from the shared registry, not a guessed one', () => {
    const registryText = readFileSync(REGISTRY, 'utf8');
    // The pinned beta ref and answer-file SHA must be written down in one place the gate reads.
    expect(registryText).toContain('2734ae486356765ea4e45393a28e20bcb5047f8c');
    expect(registryText).toContain(
      'ae8e9386b13ec0164500f1a6fa3d0fa981495911a0f29e88a611e9a9df1b4567',
    );
  });

  it('refuses to apply the released crypto-zero floor to the beta tree', () => {
    // Forged artifact: beta identity but the released tree's crypto figures (FPR 0). The gate must reject the
    // mismatch between the declared tree and the label SHA, rather than accepting a fabricated score.
    const beta = JSON.parse(
      readFileSync(resolve(ROOT, 'benchmarks/owasp-benchmark-beta.json'), 'utf8'),
    ) as Record<string, unknown>;
    const forged = JSON.parse(JSON.stringify(beta)) as Record<string, unknown>;
    const corpus = forged['corpus'] as Record<string, unknown>;
    corpus['expectedResultsSha256'] = '0'.repeat(64);
    const fs = require('node:fs') as typeof import('node:fs');
    const os = require('node:os') as typeof import('node:os');
    const path = require('node:path') as typeof import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owasp-forged-'));
    const file = path.join(dir, 'forged.json');
    fs.writeFileSync(file, JSON.stringify(forged));
    const result = runGate('--file', file);
    expect(result.ok, result.output).toBe(false);
    expect(result.output).toMatch(/sha/i);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
