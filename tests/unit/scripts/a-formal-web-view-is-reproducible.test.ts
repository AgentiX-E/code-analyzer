// @code-analyzer/intelligence — R-215: the Web view is one self-contained file a reviewer can reconstruct.
// `scripts/formal-web-view-gate.mjs` re-reads the same SHA-pinned R-203 delivery corpus the bundle gate uses,
// rebuilds every page from the single gated delivery and holds the committed HTML to --out/--check.
// This test drives the real gate through a child process: it accepts a faithful page, refuses a hand-edited
// page and checks that the page is self-contained with the four verdict kinds. No mock.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/formal-web-view-gate.mjs');
const PAGE = resolve(ROOT, 'docs/formal-verdict.html');

function runGate(args: string[]): { ok: boolean; output: string } {
  try {
    const stdout = execFileSync('pnpm', ['exec', 'tsx', GATE, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, output: stdout };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('formal-web-view-gate — a reviewer can reconstruct the clickable page', () => {
  it('accepts the committed page with --check', () => {
    const result = runGate(['--out', PAGE, '--check']);
    expect(result.ok).toBe(true);
    expect(result.output).toContain('--check OK');
  });

  it('the committed page is self-contained and carries all four verdict kinds', () => {
    const html = readFileSync(PAGE, 'utf8');
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/\bsrc\s*=/i);
    expect(html).not.toMatch(/fetch\s*\(/);
    for (const kind of ['confirmed-finding', 'model-false-positive', 'budget-exceeded', 'holds']) {
      expect(html).toContain(`verdict kind ${kind}`);
    }
  });

  it('refuses a hand-edited page', () => {
    const original = readFileSync(PAGE, 'utf8');
    try {
      writeFileSync(PAGE, `${original}\n<!-- hand-edited -->`, 'utf8');
      const result = runGate(['--out', PAGE, '--check']);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('page drifted');
    } finally {
      writeFileSync(PAGE, original, 'utf8');
    }
  });
});
