// The user story: a reviewer reaches the HITL Review tab through an authenticating same-origin proxy
// that injects the API key server-side, selects line 2 with the keyboard, types an inline annotation,
// sends feedback and sees the answer bound to the principal the proxy authenticated; a second queued
// task is readable at phone width with no horizontal overflow. The selected task is the address bar's
// view state: a bare tab stays bare, picking the queued task writes `#/hitl-review?task=hitl-queued`,
// and a fresh document at that link opens the queued task directly.
//
// This drives the shipped browser gate against a real Chromium, the real server with RBAC principals
// and the real auth proxy: the gate builds the web bundle, rejects unauthenticated/forged requests,
// clicks with real pointer events, presses Tab/Enter for the keyboard path and writes screenshots.
// A machine without Chromium reports skipped, never pass.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

interface GateRecord {
  schema: number;
  gate: string;
  status: 'pass' | 'fail' | 'skipped';
  skipReason: string | null;
  browser: { name: string; version: string } | null;
  checks: Record<string, boolean>;
  consoleErrors: number;
  externalRequests: number;
  screenshots: string[];
  diagnostics?: Record<string, unknown>;
}

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const SCRIPT = join(ROOT, 'scripts', 'hitl-browser-gate.ts');

describe('HITL review panel in a real browser', () => {
  it('reviews behind an authenticating proxy, accepts keyboard selection and binds the answer', (context) => {
    const screenshotDir = mkdtempSync(join(tmpdir(), 'hitl-e2e-shots-'));
    try {
      const result = spawnSync(TSX, [SCRIPT, '--json', '--screenshots', screenshotDir], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
        timeout: 120_000,
      });
      expect(result.error).toBeUndefined();
      if (result.status !== 0) {
        throw new Error(`browser gate exited with ${String(result.status)}: ${result.stderr}`);
      }
      const record = JSON.parse(result.stdout.trim().split('\n').pop() ?? '{}') as GateRecord;
      if (record.status === 'skipped') {
        expect(record.browser).toBeNull();
        expect(record.skipReason).toBeTruthy();
        context.skip(`no browser available: ${String(record.skipReason)}`);
        return;
      }
      expect(record.schema).toBe(1);
      expect(record.gate).toBe('HITL-REVIEW');
      expect(record.status).toBe('pass');
      expect(record.browser?.name).toBeTruthy();
      expect(Object.values(record.checks).every(Boolean)).toBe(true);
      expect(record.checks['feedback-submitted']).toBe(true);
      expect(record.checks['task-closed-after-answer']).toBe(true);
      expect(record.checks['drafts-converted-to-annotations']).toBe(true);
      expect(record.checks['no-horizontal-overflow-desktop']).toBe(true);
      expect(record.checks['no-horizontal-overflow-phone']).toBe(true);
      for (const check of [
        'api-requires-key',
        'api-rejects-wrong-key',
        'sse-requires-key',
        'viewer-cannot-answer',
        'proxy-injects-key',
        'proxy-overwrites-forged-key',
        'browser-holds-no-key',
        'no-key-in-request-urls',
        'keyboard-line-selection',
        'answer-bound-to-principal',
        'annotation-bound-to-principal',
        'task-selection-in-url',
        'deep-link-task',
      ]) {
        expect(record.checks[check]).toBe(true);
      }
      expect(record.diagnostics?.['answerBy']).toBe('human:reviewer');
      expect(record.consoleErrors).toBe(0);
      expect(record.externalRequests).toBe(0);

      expect(readdirSync(screenshotDir).sort()).toEqual([
        'hitl-review-answered.png',
        'hitl-review-desktop.png',
        'hitl-review-phone.png',
      ]);
      for (const file of readdirSync(screenshotDir)) {
        expect(statSync(join(screenshotDir, file)).size).toBeGreaterThan(10_000);
      }
    } finally {
      rmSync(screenshotDir, { recursive: true, force: true });
    }
  }, 150_000);
});
