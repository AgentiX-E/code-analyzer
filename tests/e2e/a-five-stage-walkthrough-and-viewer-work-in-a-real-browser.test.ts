// The user story: a reader opens the architecture explorer the CLI wrote and walks one workspace from the system
// down to a symbol in five stages — the same nodes stay on the same canvas while the camera moves, the rail, buttons
// and keyboard step it, Play auto-advances and pauses, `#stage=3` survives a reload, reduced motion cuts instantly —
// then uses the embedded diagram viewer (step, export SVG without a script, export PNG). Every claim is measured in
// a real Chromium by the shipped gate; a missing browser is SKIPPED and never counted as PASS.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import type { WalkthroughGateRecord } from '../../scripts/walkthrough-browser-gate.js';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const SCRIPT = join(ROOT, 'scripts', 'walkthrough-browser-gate.ts');
const RECORD = join(ROOT, 'benchmarks', 'walkthrough-browser-gate.json');

let live: WalkthroughGateRecord;
let committed: WalkthroughGateRecord;

beforeAll(() => {
  const result = spawnSync(TSX, [SCRIPT, '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
    timeout: 180_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  live = JSON.parse(result.stdout) as WalkthroughGateRecord;
  committed = JSON.parse(readFileSync(RECORD, 'utf8')) as WalkthroughGateRecord;
}, 180_000);

describe('the walkthrough panorama and embedded viewer work in a real browser', () => {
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

  it('passes all 18 checks and matches the committed record', (context) => {
    if (live.status === 'skipped') {
      context.skip('no browser available');
      return;
    }
    expect(live.checks).toEqual(committed.checks);
    expect(Object.values(live.checks).every(Boolean)).toBe(true);
    expect(Object.keys(live.checks)).toHaveLength(18);
    expect(live.htmlBytes).toBe(committed.htmlBytes);
    expect(live.htmlSha256).toBe(committed.htmlSha256);
    expect(live.panoramaScriptBytes).toBe(committed.panoramaScriptBytes);
    expect(live.viewerScriptBytes).toBe(committed.viewerScriptBytes);
  });

  it('holds the budgets: page under 400 KB, panorama script under 9 KB, viewer script under 22 KB', (context) => {
    if (live.status === 'skipped') {
      context.skip('no browser available');
      return;
    }
    expect(live.htmlBytes ?? 0).toBeGreaterThan(300_000);
    expect(live.htmlBytes ?? 0).toBeLessThanOrEqual(400_000);
    expect(live.panoramaScriptBytes ?? 0).toBeGreaterThan(0);
    expect(live.panoramaScriptBytes ?? 0).toBeLessThanOrEqual(9_000);
    expect(live.viewerScriptBytes ?? 0).toBeGreaterThan(0);
    expect(live.viewerScriptBytes ?? 0).toBeLessThanOrEqual(22_000);
  });

  it('does not lean on the network or a model: the committed record carries its own observations', (context) => {
    if (live.status === 'skipped') {
      context.skip('no browser available');
      return;
    }
    expect(committed.gate).toBe('ARCHITECTURE-WALKTHROUGH');
    expect(committed.status).toBe('pass');
    expect(committed.consoleErrors).toBe(0);
    expect(committed.externalRequests).toBe(0);
    expect(committed.checks['deep-link-reload-restores-stage']).toBe(true);
    expect(committed.checks['reduced-motion-cuts-instant']).toBe(true);
    expect(committed.checks['viewer-export-svg-has-no-script']).toBe(true);
  });
});
