// The user story: a reader opens the HTML report the CLI wrote, offline, and uses the picture like a tool — step
// through, replay, pause, hover, open a passport, find a path, filter by kind, zoom, go fullscreen, switch theme,
// export SVG / PNG, share a link — and every control answers in a real browser with no console error and no network.
//
// **This is an end-to-end case, not a library test.** It spawns the shipped gate, which builds a real report with
// the shipped CLI over a real checkout, opens it in Chromium through the DevTools protocol and measures every
// control. When no browser is installed the gate reports SKIPPED — it is never counted as PASS.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import type { ViewerGateRecord } from '../../scripts/viewer-browser-gate.js';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const SCRIPT = join(ROOT, 'scripts', 'viewer-browser-gate.ts');
const RECORD = join(ROOT, 'benchmarks', 'diagram-viewer-gate.json');

let live: ViewerGateRecord;
let committed: ViewerGateRecord;

beforeAll(() => {
  const result = spawnSync(TSX, [SCRIPT, '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
    timeout: 180_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  live = JSON.parse(result.stdout) as ViewerGateRecord;
  committed = JSON.parse(readFileSync(RECORD, 'utf8')) as ViewerGateRecord;
}, 180_000);

describe('the diagram viewer answers every control in a real browser', () => {
  it('runs the shipped gate, or explicitly skips when no browser exists', (context) => {
    if (live.status === 'skipped') {
      expect(live.browser).toBeNull();
      expect(live.checks).toEqual({});
      expect(live.skipReason).toBeTruthy();
      context.skip(`no browser available: ${String(live.skipReason)}`);
      return;
    }
    expect(live.status).toBe('pass');
    expect(live.browser).not.toBeNull();
    expect(live.consoleErrors).toBe(0);
    expect(live.externalRequests).toBe(0);
  });

  it('passes all 25 checks and matches the committed record byte for byte', (context) => {
    if (live.status === 'skipped') {
      context.skip('no browser available');
      return;
    }
    expect(live.checks).toEqual(committed.checks);
    expect(Object.values(live.checks).every(Boolean)).toBe(true);
    expect(Object.keys(live.checks)).toHaveLength(25);
    expect(live.reportBytes).toBe(committed.reportBytes);
    expect(live.reportSha256).toBe(committed.reportSha256);
    expect(live.viewerScriptBytes).toBe(committed.viewerScriptBytes);
  });

  it('holds the budget: one inline script of 22 KB or less and a small self-contained report', (context) => {
    if (live.status === 'skipped') {
      context.skip('no browser available');
      return;
    }
    expect(live.viewerScriptBytes).toBeGreaterThan(0);
    expect(live.viewerScriptBytes).toBeLessThanOrEqual(22_000);
    expect(live.reportBytes).toBeGreaterThan(1000);
    expect(live.reportBytes).toBeLessThan(400_000);
  });

  it('does not lean on the clock or the network: the committed record carries its own observations', (context) => {
    if (live.status === 'skipped') {
      context.skip('no browser available');
      return;
    }
    expect(committed.gate).toBe('DIAGRAM-VIEWER');
    expect(committed.status).toBe('pass');
    expect(committed.consoleErrors).toBe(0);
    expect(committed.externalRequests).toBe(0);
  });
});
