// The user story: a reader opens the product and lands on the Overview first screen. In a real browser the hero
// reads the server's own health, version, environment and live counts (12 nodes, 19 call edges, 3 files, 11 MCP
// tools in 3 categories), six quick actions, six capability lanes and seven answer stages fit the viewport at
// desktop and phone widths, every one of the fourteen tabs survives a real pointer click and returns to the
// Overview, and the three panels wired in section 432 are driven with real pointer events (a typed cross-repo
// search, a created repo group, a severity filter on the PR review, a typed telemetry name, a palette query run as
// a code search) and the address bar carries each view — tab, question, query, type filter, dead-code language,
// telemetry filter row and PR review severity — as well as the whole session raising zero console errors and zero
// external requests. The Ask console is driven too: a typed question and both switches are written to the address
// bar, the answer draws its citation, and a citation opens Search with the cited symbol typed. The Tool Workbench
// lists every registered tool and the picked tool is a link: clicking a catalog row writes `#/tools?tool=<name>`,
// and a fresh document at that hash opens the same runner and marks the same row current. The first screen answers
// back: the repository section draws the fixture's indexed project with its counts and share bar, the capability
// filter narrows the six lanes to the promises that match (Kotlin leaves one lane and two promises), and the empty
// state clears back to all six lanes. A repository row is a door: clicking it opens `#/graph?project=<id>` with the
// scope named in the toolbar, the scoped graph drawn, and `Whole graph` widening back in place; a fresh document at
// that link opens the same scoped graph. The workspace is a link: a typed cross-repo question writes
// `#/cross-repo?q=<text>`, a created repository group writes `#/repo-groups?group=<id>`, and a fresh document at
// either link opens the same box or the same selected group — the linked question waits for the reader to press
// Search rather than running the tool by itself. The filters are links too: typing in the Overview's capability
// filter writes `#/overview?filter=<text>` and clearing drops it back to `#/overview`, typing in the Tool
// Workbench's catalog filter writes `filter` beside the picked `tool` and clearing keeps the picked tool, and a
// fresh document at `#/overview?filter=kotlin` or `#/tools?filter=search` opens the same narrowed map or catalog —
// the linked catalog filter runs no tool by itself. A node in the graph is a door: clicking one writes
// `#/graph?project=<id>&node=<id>`, keeps the node on the canvas, lights up its neighbours in an inspector, and
// hands its symbol to Ask as a pre-filled question without running a model call; a fresh document at that link
// opens the same inspected node.
//
// This drives the shipped browser gate against a real Chromium, the real server over a fixture registry and the
// real same-origin auth proxy. A machine without Chromium reports skipped, never pass.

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
const SCRIPT = join(ROOT, 'scripts', 'overview-browser-gate.ts');

describe('the landing screen in a real browser', () => {
  it('measures the Overview at two widths and clicks through all fourteen tabs', (context) => {
    const screenshotDir = mkdtempSync(join(tmpdir(), 'landing-e2e-shots-'));
    try {
      const result = spawnSync(TSX, [SCRIPT, '--json', '--screenshots', screenshotDir], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
        timeout: 150_000,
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
      expect(record.gate).toBe('OVERVIEW-LANDING');
      expect(record.status).toBe('pass');
      expect(record.browser?.name).toBeTruthy();
      expect(Object.values(record.checks).every(Boolean)).toBe(true);
      for (const check of [
        'fourteen-tabs-in-order',
        'overview-active',
        'hero-copy',
        'status-pill-online',
        'six-live-tiles',
        'six-quick-actions',
        'six-lanes',
        'seven-stages',
        'desktop-all-tabs-visible',
        'desktop-hero-columns',
        'no-horizontal-overflow-desktop',
        'overview-indexed-projects',
        'overview-project-languages',
        'overview-lang-link',
        'overview-capability-filter',
        'overview-filter-empty-clears',
        'overview-filter-in-url',
        'overview-project-opens-graph',
        'graph-scope-resets-to-whole',
        'click-through-every-tab',
        'tour-returns-to-overview',
        'cross-repo-panel-live',
        'repo-groups-panel-live',
        'pr-review-panel-live',
        'cross-repo-search-live',
        'cross-repo-query-in-url',
        'repo-groups-create-live',
        'repo-group-selection-in-url',
        'pr-review-filter-live',
        'telemetry-panel-live',
        'telemetry-filter-live',
        'dead-code-record-live',
        'dead-code-language-filter-live',
        'command-palette-opens',
        'command-palette-filters',
        'command-palette-opens-tab',
        'command-palette-asks-question',
        'palette-searches-code',
        'search-type-in-url',
        'deep-link-opens-tab',
        'deep-link-page-title',
        'hash-syncs-on-tab-click',
        'history-back-restores-tab',
        'deep-link-prefills-question',
        'deep-link-search-filters',
        'deep-link-dead-code-language',
        'dead-code-language-in-url',
        'pr-review-severity-in-url',
        'telemetry-name-in-url',
        'deep-link-telemetry-name',
        'deep-link-pr-review-severity',
        'ask-console-live',
        'ask-question-in-url',
        'ask-answer-live',
        'ask-params-in-url',
        'ask-citation-opens-search',
        'learn-tour-live',
        'learn-quiz-live',
        'learn-diagram-stepwise',
        'learn-step-in-url',
        'learn-citation-opens-graph',
        'ask-project-in-url',
        'deep-link-ask-options',
        'deep-link-ask-project',
        'ask-scope-opens-graph',
        'tool-catalog-live',
        'tool-selection-in-url',
        'tool-filter-in-url',
        'tool-args-in-url',
        'tool-recipe-reset',
        'deep-link-tool',
        'deep-link-graph-scope',
        'deep-link-cross-repo-query',
        'deep-link-repo-group',
        'deep-link-overview-filter',
        'deep-link-tool-filter',
        'graph-node-in-url',
        'graph-node-ask-door',
        'deep-link-graph-node',
        'deep-link-tool-args',
        'deep-link-overview-lang',
        'phone-viewport-width',
        'no-horizontal-overflow-phone',
        'phone-all-tabs-visible',
        'phone-header-wraps',
        'phone-hero-stacks',
        'phone-tiles-stack',
        'phone-lanes-stack',
        'no-console-errors',
        'no-external-requests',
      ]) {
        expect(record.checks[check]).toBe(true);
      }
      const visited = record.diagnostics?.['visited'];
      expect(visited).toEqual([
        'Overview',
        'Graph',
        'Search',
        'Dashboard',
        'Architecture',
        'Cross-Repo',
        'PR Review',
        'Ask',
        'Learn',
        'Dead Code',
        'Tools',
        'Repo Groups',
        'HITL Review',
        'Telemetry',
      ]);
      expect(record.consoleErrors).toBe(0);
      expect(record.externalRequests).toBe(0);

      expect(readdirSync(screenshotDir).sort()).toEqual([
        'ask-project-linked.png',
        'ask-repository.png',
        'ask.png',
        'command-palette.png',
        'cross-repo-linked.png',
        'cross-repo.png',
        'dead-code-filtered.png',
        'dead-code.png',
        'deep-link.png',
        'graph-node-ask-door.png',
        'graph-node-linked.png',
        'graph-project.png',
        'landing-desktop.png',
        'landing-phone.png',
        'learn-step-two.png',
        'learn.png',
        'overview-filter-linked.png',
        'overview-filtered.png',
        'overview-lang-linked.png',
        'overview-languages.png',
        'pr-review-filtered.png',
        'pr-review.png',
        'repo-groups-linked.png',
        'repo-groups.png',
        'search.png',
        'telemetry-filtered.png',
        'telemetry.png',
        'tools-args-linked.png',
        'tools-args-recipe.png',
        'tools-filter-linked.png',
        'tools.png',
      ]);
      for (const file of readdirSync(screenshotDir)) {
        expect(statSync(join(screenshotDir, file)).size).toBeGreaterThan(10_000);
      }
    } finally {
      rmSync(screenshotDir, { recursive: true, force: true });
    }
  }, 180_000);
});
