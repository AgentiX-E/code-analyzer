// The user story: a reviewer opens the HITL Review tab in the real web app, reads the unified diff of a
// revision, clicks line 2, types an annotation, sends feedback and sees the task close; a second queued
// task is readable at phone width with no horizontal overflow.
//
// This drives the shipped browser gate against a real Chromium and the real server: the gate builds the
// web bundle, mounts the server with a HITL fixture, serves the bundle same-origin, clicks with real
// pointer events and writes screenshots. A machine without Chromium reports skipped, never pass.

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
}

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const SCRIPT = join(ROOT, 'scripts', 'hitl-browser-gate.ts');

describe('HITL review panel in a real browser', () => {
  it(
    'loads a review, sends inline feedback and fits phone width',
    (context) => {
      const screenshotDir = mkdtempSync(join(tmpdir(), 'hitl-e2e-shots-'));
      try {
        const result = spawnSync(TSX, [SCRIPT, '--json', '--screenshots', screenshotDir], {
          cwd: ROOT,
          encoding: 'utf8',
          env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
          timeout: 120_000,
        });
        expect(result.error, result.stderr).toBeUndefined();
        const record = JSON.parse(result.stdout.trim().split('\n').pop() ?? '{}') as GateRecord;
        if (record.status === 'skipped') {
          expect(record.browser).toBeNull();
          expect(record.skipReason).toBeTruthy();
          context.skip(`no browser available: ${String(record.skipReason)}`);
          return;
        }
        expect(result.status, result.stderr).toBe(0);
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
    },
    150_000,
  );
});
