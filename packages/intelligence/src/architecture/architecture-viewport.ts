// @code-analyzer/intelligence — browser viewport contract for the architecture explorer (R-283)
//
// **A map that only fits one screen is not a map you can carry.** The explorer renders to one self-contained HTML
// page; this module owns the viewport matrix and the pure evaluation policy for the G5 browser gate. The gate
// driver (scripts/architecture-browser-gate.ts) measures the real page in a real Chromium at every viewport and
// hands the observations to `evaluateViewportObservation` / `summarizeBrowserGate` here, so the pass/skip/fail
// decision is a pure function that unit tests can pin without a browser.
//
// The cardinal rule: a missing browser is recorded as `skipped` and never as `pass`. An observation list cannot
// turn into a pass unless every expected viewport was measured and reported zero issues.

/** One viewport size the architecture SPA must survive in a real browser. */
export interface ArchitectureViewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

/** The viewport matrix: desktop, laptop, portrait tablet and a narrow phone. */
export const ARCHITECTURE_VIEWPORTS: readonly ArchitectureViewport[] = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'laptop', width: 1024, height: 768 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];

/** What the browser measured for one viewport, before any judgement is applied. */
export interface ArchitectureViewportObservation {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** `document.documentElement.scrollWidth` — wider than `innerWidth` means the page overflows horizontally. */
  readonly pageScrollWidth: number;
  readonly innerWidth: number;
  /** Largest distance (px) any non-diagram panel extends past the viewport's left or right edge. */
  readonly panelOverflow: number;
  readonly nodeCount: number;
  readonly overlappingNodePairs: number;
  readonly zeroSizedNodes: number;
  /** Breadcrumb depth reached after real pointer clicks on expandable nodes (1 = never drilled). */
  readonly drillDepth: number;
  readonly consoleErrors: number;
  /** Requests other than the page document itself — a self-contained SPA makes none. */
  readonly externalRequests: number;
}

export type ArchitectureViewportIssueCode =
  | 'page-overflow'
  | 'panel-overflow'
  | 'missing-nodes'
  | 'overlapping-nodes'
  | 'zero-sized-node'
  | 'drill-down-failed'
  | 'console-error'
  | 'external-request'
  | 'viewport-coverage';

export interface ArchitectureViewportIssue {
  readonly code: ArchitectureViewportIssueCode;
  readonly viewport: string;
  readonly detail: string;
}

export interface ArchitectureBrowserGateRecord {
  readonly schema: 1;
  readonly gate: 'G5';
  readonly generatedWith: string;
  readonly status: 'pass' | 'skipped' | 'fail';
  readonly skipReason: string | null;
  readonly browser: { readonly name: string; readonly version: string } | null;
  readonly viewports: readonly ArchitectureViewportObservation[];
  readonly issues: readonly ArchitectureViewportIssue[];
  readonly summary: {
    readonly viewportsChecked: number;
    readonly issues: number;
    readonly drillDepthMin: number;
    readonly overlappingNodePairs: number;
    readonly consoleErrors: number;
  };
}

const TOLERANCE_PX = 1;

function issue(
  code: ArchitectureViewportIssueCode,
  viewport: string,
  detail: string,
): ArchitectureViewportIssue {
  return { code, viewport, detail };
}

/** Judge one measured viewport. Deterministic, no browser required. */
export function evaluateViewportObservation(
  observation: ArchitectureViewportObservation,
): ArchitectureViewportIssue[] {
  const issues: ArchitectureViewportIssue[] = [];
  const where = observation.name;
  if (observation.pageScrollWidth > observation.innerWidth + TOLERANCE_PX) {
    issues.push(
      issue(
        'page-overflow',
        where,
        `page scrollWidth ${String(observation.pageScrollWidth)} exceeds viewport ${String(observation.innerWidth)}`,
      ),
    );
  }
  if (observation.panelOverflow > TOLERANCE_PX) {
    issues.push(
      issue(
        'panel-overflow',
        where,
        `a panel extends ${String(observation.panelOverflow)}px past the viewport`,
      ),
    );
  }
  if (observation.nodeCount <= 0) {
    issues.push(issue('missing-nodes', where, 'no diagram node rendered'));
  }
  if (observation.overlappingNodePairs > 0) {
    issues.push(
      issue(
        'overlapping-nodes',
        where,
        `${String(observation.overlappingNodePairs)} overlapping node pair(s)`,
      ),
    );
  }
  if (observation.zeroSizedNodes > 0) {
    issues.push(
      issue('zero-sized-node', where, `${String(observation.zeroSizedNodes)} zero-sized node(s)`),
    );
  }
  if (observation.drillDepth < 2) {
    issues.push(
      issue(
        'drill-down-failed',
        where,
        `breadcrumb depth stayed at ${String(observation.drillDepth)}`,
      ),
    );
  }
  if (observation.consoleErrors > 0) {
    issues.push(
      issue('console-error', where, `${String(observation.consoleErrors)} console error event(s)`),
    );
  }
  if (observation.externalRequests > 0) {
    issues.push(
      issue(
        'external-request',
        where,
        `${String(observation.externalRequests)} request(s) beyond the document`,
      ),
    );
  }
  return issues;
}

export interface SummarizeBrowserGateInput {
  readonly browser: { readonly name: string; readonly version: string } | null;
  readonly skipReason?: string | null;
  readonly observations: readonly ArchitectureViewportObservation[];
  readonly expectedViewports?: readonly ArchitectureViewport[];
}

/** Turn browser measurements into the committed gate record. A missing browser is never a pass. */
export function summarizeBrowserGate(
  input: SummarizeBrowserGateInput,
): ArchitectureBrowserGateRecord {
  const expected = input.expectedViewports ?? ARCHITECTURE_VIEWPORTS;
  const generatedWith = 'pnpm arch:browser-gate:write';
  if (input.browser === null) {
    return {
      schema: 1,
      gate: 'G5',
      generatedWith,
      status: 'skipped',
      skipReason: input.skipReason ?? 'no Chromium/Chrome executable available',
      browser: null,
      viewports: [],
      issues: [],
      summary: {
        viewportsChecked: 0,
        issues: 0,
        drillDepthMin: 0,
        overlappingNodePairs: 0,
        consoleErrors: 0,
      },
    };
  }

  const issues: ArchitectureViewportIssue[] = [];
  for (const observation of input.observations) {
    issues.push(...evaluateViewportObservation(observation));
  }
  for (const viewport of expected) {
    const matched = input.observations.find(
      (observation) =>
        observation.name === viewport.name &&
        observation.width === viewport.width &&
        observation.height === viewport.height,
    );
    if (matched === undefined) {
      issues.push(
        issue(
          'viewport-coverage',
          viewport.name,
          `expected ${String(viewport.width)}x${String(viewport.height)} observation`,
        ),
      );
    }
  }

  const drillDepthMin = input.observations.reduce(
    (min, observation) => Math.min(min, observation.drillDepth),
    input.observations.length > 0 ? Number.POSITIVE_INFINITY : 0,
  );
  return {
    schema: 1,
    gate: 'G5',
    generatedWith,
    status: issues.length === 0 ? 'pass' : 'fail',
    skipReason: null,
    browser: input.browser,
    viewports: input.observations,
    issues,
    summary: {
      viewportsChecked: input.observations.length,
      issues: issues.length,
      drillDepthMin,
      overlappingNodePairs: input.observations.reduce(
        (total, observation) => total + observation.overlappingNodePairs,
        0,
      ),
      consoleErrors: input.observations.reduce(
        (total, observation) => total + observation.consoleErrors,
        0,
      ),
    },
  };
}

/**
 * Deterministic projection of a record used for drift checks: browser version and executable path legitimately
 * differ between machines, while every measurement must not.
 */
export function browserGateComparable(record: ArchitectureBrowserGateRecord): string {
  return JSON.stringify({
    schema: record.schema,
    gate: record.gate,
    status: record.status,
    skipReason: record.skipReason,
    viewports: record.viewports,
    issues: record.issues,
    summary: record.summary,
  });
}
