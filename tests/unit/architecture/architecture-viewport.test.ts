// @code-analyzer/intelligence — the G5 architecture browser viewport contract (R-283)
//
// These cases pin the pure policy the real-browser gate uses: the four-viewport matrix, each failure condition of
// a measured viewport, and the rule that a missing browser is recorded as skipped and can never become a pass.

import { describe, expect, it } from 'vitest';

import {
  ARCHITECTURE_VIEWPORTS,
  browserGateComparable,
  evaluateViewportObservation,
  summarizeBrowserGate,
} from '@code-analyzer/intelligence';
import type {
  ArchitectureBrowserGateRecord,
  ArchitectureViewportObservation,
} from '@code-analyzer/intelligence';

function observation(
  overrides: Partial<ArchitectureViewportObservation> = {},
): ArchitectureViewportObservation {
  const viewport = ARCHITECTURE_VIEWPORTS[0] as (typeof ARCHITECTURE_VIEWPORTS)[number];
  return {
    name: viewport.name,
    width: viewport.width,
    height: viewport.height,
    pageScrollWidth: viewport.width,
    innerWidth: viewport.width,
    panelOverflow: 0,
    nodeCount: 10,
    overlappingNodePairs: 0,
    zeroSizedNodes: 0,
    drillDepth: 3,
    consoleErrors: 0,
    externalRequests: 0,
    ...overrides,
  };
}

function allViewports(overrides: Partial<ArchitectureViewportObservation> = {}) {
  return ARCHITECTURE_VIEWPORTS.map((viewport) =>
    observation({
      name: viewport.name,
      width: viewport.width,
      height: viewport.height,
      ...overrides,
    }),
  );
}

describe('architecture viewport matrix', () => {
  it('defines four distinct viewports from desktop to phone with positive dimensions', () => {
    expect(ARCHITECTURE_VIEWPORTS.map((viewport) => viewport.name)).toEqual([
      'desktop',
      'laptop',
      'tablet',
      'mobile',
    ]);
    expect(new Set(ARCHITECTURE_VIEWPORTS.map((viewport) => viewport.name)).size).toBe(4);
    for (const viewport of ARCHITECTURE_VIEWPORTS) {
      expect(viewport.width).toBeGreaterThan(0);
      expect(viewport.height).toBeGreaterThan(0);
    }
    expect(ARCHITECTURE_VIEWPORTS.some((viewport) => viewport.width < 420)).toBe(true);
    expect(ARCHITECTURE_VIEWPORTS.some((viewport) => viewport.width >= 1400)).toBe(true);
  });
});

describe('evaluateViewportObservation', () => {
  it('passes a clean viewport and tolerates a one-pixel sub-pixel edge', () => {
    expect(evaluateViewportObservation(observation())).toEqual([]);
    expect(
      evaluateViewportObservation(
        observation({ pageScrollWidth: 1441, panelOverflow: 1, drillDepth: 2 }),
      ),
    ).toEqual([]);
  });

  it('flags horizontal page overflow beyond one pixel', () => {
    const issues = evaluateViewportObservation(observation({ pageScrollWidth: 1442 }));
    expect(issues).toEqual([
      { code: 'page-overflow', viewport: 'desktop', detail: expect.any(String) },
    ]);
  });

  it('flags a panel extending past the viewport', () => {
    const issues = evaluateViewportObservation(observation({ panelOverflow: 2 }));
    expect(issues.map((entry) => entry.code)).toEqual(['panel-overflow']);
  });

  it('flags a diagram with no nodes', () => {
    const issues = evaluateViewportObservation(observation({ nodeCount: 0 }));
    expect(issues.map((entry) => entry.code)).toEqual(['missing-nodes']);
  });

  it('flags overlapping and zero-sized diagram nodes', () => {
    expect(
      evaluateViewportObservation(observation({ overlappingNodePairs: 1 })).map(
        (entry) => entry.code,
      ),
    ).toEqual(['overlapping-nodes']);
    expect(
      evaluateViewportObservation(observation({ zeroSizedNodes: 2 })).map((entry) => entry.code),
    ).toEqual(['zero-sized-node']);
  });

  it('flags a view that could not drill down past the root', () => {
    expect(
      evaluateViewportObservation(observation({ drillDepth: 1 })).map((entry) => entry.code),
    ).toEqual(['drill-down-failed']);
    expect(
      evaluateViewportObservation(observation({ drillDepth: 0 })).map((entry) => entry.code),
    ).toEqual(['drill-down-failed']);
  });

  it('flags console errors and requests beyond the document', () => {
    expect(
      evaluateViewportObservation(observation({ consoleErrors: 1 })).map((entry) => entry.code),
    ).toEqual(['console-error']);
    expect(
      evaluateViewportObservation(observation({ externalRequests: 2 })).map((entry) => entry.code),
    ).toEqual(['external-request']);
  });

  it('reports every failing condition together in a stable order', () => {
    const issues = evaluateViewportObservation(
      observation({
        pageScrollWidth: 2000,
        panelOverflow: 9,
        nodeCount: 0,
        overlappingNodePairs: 2,
        zeroSizedNodes: 1,
        drillDepth: 1,
        consoleErrors: 3,
        externalRequests: 1,
      }),
    );
    expect(issues.map((entry) => entry.code)).toEqual([
      'page-overflow',
      'panel-overflow',
      'missing-nodes',
      'overlapping-nodes',
      'zero-sized-node',
      'drill-down-failed',
      'console-error',
      'external-request',
    ]);
  });
});

describe('summarizeBrowserGate', () => {
  it('records skipped, never pass, when no browser is available', () => {
    const record = summarizeBrowserGate({ browser: null, observations: allViewports() });
    expect(record.status).toBe('skipped');
    expect(record.browser).toBeNull();
    expect(record.viewports).toEqual([]);
    expect(record.issues).toEqual([]);
    expect(record.summary).toEqual({
      viewportsChecked: 0,
      issues: 0,
      drillDepthMin: 0,
      overlappingNodePairs: 0,
      consoleErrors: 0,
    });
    expect(record.skipReason).toContain('Chromium');
  });

  it('keeps a caller-supplied skip reason', () => {
    const record = summarizeBrowserGate({
      browser: null,
      observations: [],
      skipReason: 'CHROMIUM_EXECUTABLE missing',
    });
    expect(record.status).toBe('skipped');
    expect(record.skipReason).toBe('CHROMIUM_EXECUTABLE missing');
  });

  it('passes when a browser measured every expected viewport cleanly', () => {
    const observations = allViewports();
    observations[0] = { ...observations[0], drillDepth: 4 } as ArchitectureViewportObservation;
    const record = summarizeBrowserGate({
      browser: { name: 'Chrome', version: '145.0.0.0' },
      observations,
    });
    expect(record.status).toBe('pass');
    expect(record.issues).toEqual([]);
    expect(record.viewports).toHaveLength(4);
    expect(record.summary).toEqual({
      viewportsChecked: 4,
      issues: 0,
      drillDepthMin: 3,
      overlappingNodePairs: 0,
      consoleErrors: 0,
    });
  });

  it('fails when an expected viewport was not measured or measured at the wrong size', () => {
    const observations = allViewports().slice(0, 3);
    const missing = summarizeBrowserGate({
      browser: { name: 'Chrome', version: '145.0.0.0' },
      observations,
    });
    expect(missing.status).toBe('fail');
    expect(missing.issues).toEqual([
      { code: 'viewport-coverage', viewport: 'mobile', detail: expect.any(String) },
    ]);

    const wrongSize = summarizeBrowserGate({
      browser: { name: 'Chrome', version: '145.0.0.0' },
      observations: allViewports().map((entry, index) =>
        index === 0 ? { ...entry, width: 1200 } : entry,
      ),
    });
    expect(wrongSize.status).toBe('fail');
    expect(wrongSize.issues.map((entry) => entry.viewport)).toEqual(['desktop']);
  });

  it('fails on an empty observation list even when a browser is present', () => {
    const record = summarizeBrowserGate({
      browser: { name: 'Chrome', version: '145.0.0.0' },
      observations: [],
    });
    expect(record.status).toBe('fail');
    expect(record.issues.map((entry) => entry.code)).toEqual([
      'viewport-coverage',
      'viewport-coverage',
      'viewport-coverage',
      'viewport-coverage',
    ]);
    expect(record.summary.drillDepthMin).toBe(0);
  });

  it('aggregates per-viewport issues and measurements', () => {
    const observations = allViewports();
    observations[1] = {
      ...observations[1],
      overlappingNodePairs: 2,
      drillDepth: 1,
    } as ArchitectureViewportObservation;
    observations[2] = { ...observations[2], consoleErrors: 1 } as ArchitectureViewportObservation;
    const record = summarizeBrowserGate({
      browser: { name: 'Chrome', version: '145.0.0.0' },
      observations,
    });
    expect(record.status).toBe('fail');
    expect(record.issues.map((entry) => `${entry.viewport}:${entry.code}`)).toEqual([
      'laptop:overlapping-nodes',
      'laptop:drill-down-failed',
      'tablet:console-error',
    ]);
    expect(record.summary).toMatchObject({
      viewportsChecked: 4,
      issues: 3,
      drillDepthMin: 1,
      overlappingNodePairs: 2,
      consoleErrors: 1,
    });
  });

  it('honours a custom expected viewport list', () => {
    const record = summarizeBrowserGate({
      browser: { name: 'Chrome', version: '145.0.0.0' },
      observations: [observation({ name: 'narrow', width: 320, height: 640 })],
      expectedViewports: [{ name: 'narrow', width: 320, height: 640 }],
    });
    expect(record.status).toBe('pass');
    expect(record.summary.viewportsChecked).toBe(1);
  });

  it('compares records without machine-specific browser identity', () => {
    const base = summarizeBrowserGate({
      browser: { name: 'Chrome', version: '145.0.0.0' },
      observations: allViewports(),
    });
    const otherMachine: ArchitectureBrowserGateRecord = {
      ...base,
      browser: { name: 'Chrome', version: '146.0.1.2' },
    };
    expect(browserGateComparable(base)).toBe(browserGateComparable(otherMachine));
    const moved: ArchitectureBrowserGateRecord = {
      ...base,
      viewports: base.viewports.map((entry, index) =>
        index === 0 ? { ...entry, nodeCount: entry.nodeCount + 1 } : entry,
      ),
    };
    expect(browserGateComparable(moved)).not.toBe(browserGateComparable(base));
  });
});
