// The user story: I open the architecture explorer on a laptop, a tablet and a phone, and every view still fits,
// every node is clickable, and drilling from the system down to a symbol works with a real pointer.
//
// This drives the shipped G5 gate against a real Chromium: the gate renders the real Pallets fixture, measures
// geometry at four viewports, clicks through drill-downs with real mouse events, and must match the committed
// benchmark record. When no browser is installed the gate explicitly reports SKIPPED — it is never counted as PASS.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import {
  ARCHITECTURE_VIEWPORTS,
  browserGateComparable,
  type ArchitectureBrowserGateRecord,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const SCRIPT = join(ROOT, 'scripts', 'architecture-browser-gate.ts');
const RECORD = join(ROOT, 'benchmarks', 'architecture-browser-gate.json');

let live: ArchitectureBrowserGateRecord;

beforeAll(() => {
  const result = spawnSync(TSX, [SCRIPT, '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
    timeout: 120_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  live = JSON.parse(result.stdout) as ArchitectureBrowserGateRecord;
}, 120_000);

describe('architecture explorer survives four viewports in a real browser', () => {
  it('measures every viewport with a real pointer drill-down, or explicitly skips without a browser', (context) => {
    if (live.status === 'skipped') {
      expect(live.browser).toBeNull();
      expect(live.viewports).toEqual([]);
      expect(live.skipReason).toBeTruthy();
      context.skip(`no browser available: ${String(live.skipReason)}`);
      return;
    }
    expect(live.status).toBe('pass');
    expect(live.browser).not.toBeNull();
    expect(live.issues).toEqual([]);
    expect(
      live.viewports.map((entry) => ({
        name: entry.name,
        width: entry.width,
        height: entry.height,
      })),
    ).toEqual(ARCHITECTURE_VIEWPORTS);
  });

  it('keeps geometry inside the viewport at every measured size', (context) => {
    if (live.status === 'skipped') {
      context.skip('no browser available');
      return;
    }
    for (const viewport of live.viewports) {
      expect(viewport.pageScrollWidth, viewport.name).toBeLessThanOrEqual(viewport.innerWidth + 1);
      expect(viewport.panelOverflow, viewport.name).toBeLessThanOrEqual(1);
      expect(viewport.nodeCount, viewport.name).toBeGreaterThan(0);
      expect(viewport.overlappingNodePairs, viewport.name).toBe(0);
      expect(viewport.zeroSizedNodes, viewport.name).toBe(0);
      expect(viewport.drillDepth, viewport.name).toBeGreaterThanOrEqual(2);
      expect(viewport.consoleErrors, viewport.name).toBe(0);
      expect(viewport.externalRequests, viewport.name).toBe(0);
    }
  });

  it('matches the committed benchmark record apart from the machine browser identity', (context) => {
    const committed = JSON.parse(readFileSync(RECORD, 'utf8')) as ArchitectureBrowserGateRecord;
    expect(committed.schema).toBe(1);
    expect(committed.gate).toBe('G5');
    if (live.status === 'skipped') {
      context.skip('no browser available to compare against the committed record');
      return;
    }
    expect(browserGateComparable(live)).toBe(browserGateComparable(committed));
    expect(committed.status).toBe('pass');
    expect(committed.summary.viewportsChecked).toBe(4);
    expect(committed.summary.issues).toBe(0);
  });
});
