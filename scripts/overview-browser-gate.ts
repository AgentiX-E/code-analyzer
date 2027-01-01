// @code-analyzer — the landing-screen browser gate: the Overview first screen in a real Chromium
//
// **A first screen is a claim about what a reader sees, and a claim about a layout is answered by a browser.**
// This gate builds the web bundle, starts the real HTTP server over a fixture registry, serves the bundle through
// the same-origin auth proxy, launches Chromium over the DevTools protocol and measures the Overview at desktop
// and phone widths: the live numbers the server reports, the six lanes, the seven stages, the six quick actions,
// every tab visible inside the viewport, the hero in two columns on desktop and stacked on a phone, and a real
// pointer click to every one of the fourteen tabs ending back on Overview. Console errors and requests beyond the
// origin are counted across the whole session.
//
// **A missing browser is SKIPPED, never PASS.** If no Chromium/Chrome executable is found the record says
// `skipped` with a reason and exits 0; a caller must not read that as a pass.
//
// Usage:
//   tsx scripts/overview-browser-gate.ts --json
//   tsx scripts/overview-browser-gate.ts --screenshots <dir>

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ToolRegistry } from '../packages/mcp/src/index.js';
import { createServer } from '../packages/server/src/http-server.js';
import { createAuthProxy } from '../packages/server/src/proxy/auth-proxy.js';

import {
  buildWebBundle,
  captureScreenshot,
  closeChrome,
  discoverChromiumExecutable,
  evaluate,
  launchChrome,
  pointerClick,
  sleep,
  waitUntil,
} from './lib/browser-gate-driver.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WEB_DIR = join(ROOT, 'packages', 'web');
const WEB_DIST = join(WEB_DIR, 'dist');

export interface OverviewBrowserGateRecord {
  readonly schema: 1;
  readonly gate: 'OVERVIEW-LANDING';
  readonly status: 'pass' | 'fail' | 'skipped';
  readonly skipReason: string | null;
  readonly browser: { readonly name: string; readonly version: string } | null;
  readonly checks: Record<string, boolean>;
  readonly consoleErrors: number;
  readonly externalRequests: number;
  readonly screenshots: string[];
  readonly diagnostics?: Record<string, unknown>;
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface TabReading {
  readonly text: string;
  readonly active: boolean;
  readonly rect: Box;
}

interface TileReading {
  readonly label: string;
  readonly value: string;
  readonly hint: string;
}

interface LandingReading {
  readonly heading: string;
  readonly eyebrow: string;
  readonly lede: string;
  readonly status: string;
  readonly meta: string;
  readonly tabs: readonly TabReading[];
  readonly quickCount: number;
  readonly tiles: readonly TileReading[];
  readonly lanes: readonly {
    readonly title: string;
    readonly ask: string;
    readonly capabilities: number;
    readonly hasOpen: boolean;
  }[];
  readonly stageCount: number;
  readonly scrollWidth: number;
  readonly innerWidth: number;
  readonly copy: Box;
  readonly tileGrid: Box;
  readonly tileRects: readonly Box[];
}

interface PhoneReading {
  readonly scrollWidth: number;
  readonly innerWidth: number;
  readonly tabs: readonly TabReading[];
  readonly tiles: readonly Box[];
  readonly laneRects: readonly Box[];
  readonly copy: Box;
  readonly tileGrid: Box;
}

/** The fourteen tabs in navigation order, each with the landmark its panel renders. */
const TAB_LANDMARKS: readonly { readonly label: string; readonly selector: string }[] = [
  { label: 'Overview', selector: '.overview' },
  { label: 'Graph', selector: '.graph-explorer' },
  { label: 'Search', selector: 'input[placeholder="Search symbols, files, or types..."]' },
  { label: 'Dashboard', selector: '.dashboard' },
  { label: 'Architecture', selector: '.architecture-panel' },
  { label: 'Cross-Repo', selector: '.cross-repo-dashboard' },
  { label: 'PR Review', selector: '.pr-review-panel' },
  { label: 'Ask', selector: '.ask-panel' },
  { label: 'Learn', selector: '.learn-panel' },
  { label: 'Dead Code', selector: '.dead-code-panel' },
  { label: 'Tools', selector: '.tool-workbench' },
  { label: 'Repo Groups', selector: '.repo-group-manager' },
  { label: 'HITL Review', selector: '.hitl-review-panel' },
  { label: 'Telemetry', selector: '.telemetry-panel' },
];

const RECORD_BOX = `(element) => {
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
}`;

function fixtureResult(payload: unknown): {
  content: Array<{ type: 'text'; text: string }>;
} {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
}

const LANDING_PROJECT = {
  projectId: 'landing',
  nodeCount: 12,
  edgeCount: 19,
  fileCount: 3,
  languages: [
    { language: 'typescript', nodeCount: 8 },
    { language: 'kotlin', nodeCount: 4 },
  ],
  status: 'ready',
};

async function startFixtureServer(): Promise<{
  origin: string;
  close: () => Promise<void>;
  /** How many `ask_codebase` calls the fixture has answered, so a link that asks nothing can be proven. */
  askCalls: () => number;
}> {
  const registry = new ToolRegistry();
  registry.register(
    'list_projects',
    'Fixture project list for the landing screen',
    {},
    async () => fixtureResult({ items: [LANDING_PROJECT], total: 1, returned: 1, hasMore: false }),
    'all',
    'read',
  );
  registry.register(
    'index_status',
    'Fixture index status for the dashboard shell and the scoped Graph',
    {},
    async (args) => {
      const projectId = typeof args['projectId'] === 'string' ? args['projectId'] : 'landing';
      const known = projectId === LANDING_PROJECT.projectId;
      return fixtureResult({
        projectId,
        status: known ? 'ready' : 'missing',
        nodeCount: known ? LANDING_PROJECT.nodeCount : 0,
        edgeCount: known ? LANDING_PROJECT.edgeCount : 0,
        fileCount: known ? LANDING_PROJECT.fileCount : 0,
        valid: known,
        indexedAt: '2026-12-29T00:00:00Z',
      });
    },
    'all',
    'read',
  );
  registry.register(
    'search_graph',
    'Fixture scoped graph search for the Graph tab',
    {},
    async (args) => {
      if (args['projectId'] !== LANDING_PROJECT.projectId)
        return fixtureResult({ nodes: [], edges: [] });
      return fixtureResult({
        nodes: [
          { id: 'landing-order-service', label: 'OrderService', type: 'class' },
          { id: 'landing-create-order', label: 'createOrder', type: 'function' },
          { id: 'landing-order-repository', label: 'OrderRepository', type: 'class' },
        ],
        edges: [
          { source: 'landing-order-service', target: 'landing-create-order', type: 'call' },
          { source: 'landing-order-service', target: 'landing-order-repository', type: 'import' },
        ],
      });
    },
    'all',
    'read',
  );
  // **The Search tab and the palette's code-search row speak to one tool**: `search_code` answers any query with
  // the same single fixture symbol, so the typed query, the type filter and a linked search can all be measured
  // against the row the panel draws rather than against an empty state.
  registry.register(
    'search_code',
    'Fixture symbol search for the Search tab and the palette',
    {},
    async (args) => {
      const query = typeof args['query'] === 'string' ? args['query'] : '';
      return fixtureResult({
        query,
        total: 1,
        results: [
          {
            name: 'createOrder',
            type: 'function',
            file: 'src/orders.ts',
            line: 12,
            score: 0.93,
            snippet: 'export function createOrder(input: OrderInput) {}',
          },
        ],
      });
    },
    'all',
    'read',
  );
  // **The Learn tab speaks to `learn_tour`.** The fixture answers with a two-step cited tour and the diagram payload
  // the real tool returns (SVG end frame, the first step each element shows in, the reduced-motion stylesheet), so
  // the step card, the quiz answer key, the diagram reveal and the citation door are all driven against the DOM.
  registry.register(
    'learn_tour',
    'Fixture cited tour with a diagram for the Learn tab',
    {},
    async (args) => {
      const projectId = typeof args['projectId'] === 'string' ? args['projectId'] : 'landing';
      const persona = typeof args['persona'] === 'string' ? args['persona'] : 'junior';
      return fixtureResult({
        tour: {
          id: `tour:${projectId}:${persona}`,
          projectId,
          persona,
          graphVersion: 'fixture1234567890abcdef',
          steps: [
            {
              order: 1,
              title: 'Function: index',
              goal: 'Start where the program starts.',
              nodeIds: [1, 2],
              facts: [
                { filePath: 'src/index.ts', line: 1, symbol: 'index' },
                { filePath: 'src/orders.ts', line: 5 },
              ],
              whyHere: 'entry point · fan-out 2',
              quiz: {
                question: 'Which file contains `createOrder`?',
                options: ['src/orders.ts', 'src/index.ts'],
                correctIndex: 0,
                because: '`createOrder` starts at line 5 of src/orders.ts',
              },
              estimateSeconds: 60,
            },
            {
              order: 2,
              title: 'Function: createOrder',
              goal: 'Read the order path.',
              nodeIds: [2, 3],
              facts: [{ filePath: 'src/orders.ts', line: 5 }],
              whyHere: 'fan-in 1',
              estimateSeconds: 55,
            },
          ],
        },
        diagram: {
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 160" role="img" data-motion="reveal"><g class="node" data-id="n1"><rect x="24" y="24" width="140" height="44" rx="8"/><text x="94" y="50" text-anchor="middle">index</text></g><g class="node" data-id="n2"><rect x="200" y="80" width="140" height="44" rx="8"/><text x="270" y="106" text-anchor="middle">createOrder</text></g><g class="edge" data-id="n1->n2:calls"><path d="M 164 46 C 182 46, 182 102, 200 102"/></g></svg>',
          elementStep: { n1: 1, n2: 2, 'n1->n2:calls': 2 },
          reducedMotion:
            '@media (prefers-reduced-motion: reduce){*{animation:none!important;transition:none!important}}',
        },
      });
    },
    'all',
    'read',
  );
  // **The Ask console speaks to `ask_codebase`, and the gate answers it like the real server**: a prose answer
  // with one citation (`parseSession`), one evidence block and one ranked file, so the answer region, the two
  // switches written to the address bar, and a citation opening Search can all be measured against the DOM.
  let askCalls = 0;
  registry.register(
    'ask_codebase',
    'Fixture graph-backed answer for the Ask console',
    {},
    async (args) => {
      const question = typeof args['question'] === 'string' ? args['question'] : '';
      // **The fixture answers a pinned repository the way the server does**: a `projectId` from the caller is the
      // scope and says so, otherwise the fixture keeps the question-named scope it has always reported.
      askCalls += 1;
      const pinned = typeof args['projectId'] === 'string' ? args['projectId'] : null;
      return fixtureResult({
        question,
        answer: 'The session token is parsed in `parseSession` before every protected route.',
        abstained: null,
        citations: [
          { id: 1, filePath: 'src/auth/session.ts', startLine: 42, name: 'parseSession' },
        ],
        files: ['src/auth/session.ts'],
        scope:
          pinned === null
            ? { projectId: 'landing', because: 'the question names the session token' }
            : { projectId: pinned, because: 'requested by the caller' },
        grounding: { unknownIds: [], uncited: [], allCitationsResolve: true },
        context: [
          {
            id: 1,
            name: 'parseSession',
            qualifiedName: 'auth.parseSession',
            label: 'function',
            filePath: 'src/auth/session.ts',
            startLine: 42,
            origin: 'lexical',
            reachedBy: null,
          },
        ],
        notes: [],
        rankedPool: [{ filePath: 'src/auth/session.ts', score: 0.91 }],
      });
    },
    'all',
    'read',
  );
  // **The Cross-Repo and Repo Groups panels speak only to tools the product ships.** These fixture tools answer
  // the names the panels now call (`manage_repo_group`, `discover_related_repos`, `sync_contracts`, `list_standards`,
  // `cross_repo_search`) with the same payload shapes the real tools return, so this gate isolates the landing and
  // navigation claim. The group store is in memory for the lifetime of the gate so the create form can be driven
  // with real pointer events and the new group must then appear in the list the panel re-reads.
  const fixtureGroups: Array<{
    groupId: string;
    name: string;
    description: string;
    repos: string[];
  }> = [
    {
      groupId: 'landing-group',
      name: 'Landing Group',
      description: 'Fixture group on the landing screen',
      repos: ['repo-a', 'repo-b'],
    },
  ];
  let groupSequence = 0;
  registry.register(
    'manage_repo_group',
    'Fixture repo groups for the Cross-Repo and Repo Groups tabs',
    {},
    async (args) => {
      const action = args['action'];
      if (action === 'list') {
        return fixtureResult({
          groups: fixtureGroups.map((group) => ({
            ...group,
            repoCount: group.repos.length,
          })),
        });
      }
      if (action === 'create') {
        groupSequence += 1;
        const groupId = `gate-group-${String(groupSequence)}`;
        const name = typeof args['name'] === 'string' ? args['name'] : groupId;
        const description = typeof args['description'] === 'string' ? args['description'] : '';
        fixtureGroups.push({ groupId, name, description, repos: [] });
        return fixtureResult({ action, groupId, name, repos: [], created: true });
      }
      const groupId = typeof args['groupId'] === 'string' ? args['groupId'] : 'landing-group';
      const group = fixtureGroups.find((entry) => entry.groupId === groupId);
      const repos = Array.isArray(args['repos'])
        ? args['repos'].filter((entry): entry is string => typeof entry === 'string')
        : [];
      if (action === 'add_repo' && group !== undefined) {
        for (const repo of repos) {
          if (!group.repos.includes(repo)) group.repos.push(repo);
        }
        return fixtureResult({ action, groupId, totalRepos: group.repos.length });
      }
      if (action === 'remove_repo' && group !== undefined) {
        group.repos = group.repos.filter((repo) => !repos.includes(repo));
        return fixtureResult({ action, groupId, totalRepos: group.repos.length });
      }
      if (action === 'delete') {
        const index = fixtureGroups.findIndex((entry) => entry.groupId === groupId);
        if (index >= 0) fixtureGroups.splice(index, 1);
        return fixtureResult({ action, groupId, deleted: true });
      }
      return fixtureResult({ groupId });
    },
    'analysis',
    'read',
  );
  registry.register(
    'cross_repo_search',
    'Fixture cross-repo symbol search for the Cross-Repo tab',
    {},
    async (args) => {
      const query = typeof args['query'] === 'string' ? args['query'] : '';
      return fixtureResult({
        query,
        totalResults: 1,
        items: [
          {
            repo: 'repo-a',
            symbol: 'createOrder',
            qualifiedName: 'shop.createOrder',
            filePath: '/shop/src/orders.ts',
            startLine: 12,
            relevance: 0.95,
          },
        ],
        reposSearched: ['repo-a', 'repo-b'],
      });
    },
    'analysis',
    'read',
  );
  registry.register(
    'discover_related_repos',
    'Fixture related repositories for the Cross-Repo tab',
    {},
    async (args) =>
      fixtureResult({
        projectId: typeof args['projectId'] === 'string' ? args['projectId'] : 'landing',
        relatedRepos: [
          {
            repo: 'repo-b',
            relationType: 'strong',
            sharedSymbols: ['routeA', 'routeB'],
            relevance: 0.75,
          },
        ],
      }),
    'analysis',
    'read',
  );
  registry.register(
    'sync_contracts',
    'Fixture contract sync for the Cross-Repo tab',
    {},
    async (args) =>
      fixtureResult({
        groupId: typeof args['groupId'] === 'string' ? args['groupId'] : 'landing-group',
        direction: 'bidirectional',
        synced: 1,
        conflicts: 0,
        syncDetails: [{ contract: 'GET /api/health', status: 'synced' }],
        status: 'synced',
      }),
    'analysis',
    'read',
  );
  registry.register(
    'list_standards',
    'Fixture standards for the Cross-Repo tab',
    {},
    async (args) =>
      fixtureResult({
        projectId: typeof args['projectId'] === 'string' ? args['projectId'] : 'landing',
        standards: [
          { standardId: 'security-baseline', name: 'Security Baseline', category: 'security' },
          { standardId: 'code-style', name: 'Code Style Guide', category: 'style' },
          { standardId: 'architecture', name: 'Architecture Standards', category: 'architecture' },
          { standardId: 'performance', name: 'Performance Standards', category: 'performance' },
          { standardId: 'testing', name: 'Testing Standards', category: 'testing' },
          { standardId: 'landing-rules', name: 'Landing Rules', category: 'custom' },
        ],
        total: 6,
        builtInCount: 5,
        customCount: 1,
      }),
    'scout',
    'read',
  );
  registry.register(
    'review_pr',
    'Fixture graph review for the PR Review tab',
    {},
    async (args) =>
      fixtureResult({
        projectId: typeof args['projectId'] === 'string' ? args['projectId'] : 'landing',
        prNumber: 'N/A',
        baseRef: 'main',
        headRef: 'HEAD',
        summary: {
          overallScore: 62,
          riskLevel: 'high',
          totalFindings: 2,
          criticalFindings: 0,
          highFindings: 1,
          mediumFindings: 1,
          lowFindings: 0,
          mergeRecommendation: 'approve',
        },
        findings: [
          {
            type: 'risk',
            title: 'High complexity: landing',
            description: 'The fixture entry point is large.',
            filePath: '/landing/src/landing.ts',
            severity: 'high',
          },
          {
            type: 'risk',
            title: 'Medium complexity: landing router',
            description: 'The fixture router carries more branches than the budget.',
            filePath: '/landing/src/router.ts',
            severity: 'medium',
          },
        ],
        recommendations: ['Keep the entry point small'],
        reviewMethod: 'Graph-backed heuristics analysis',
      }),
    'analysis',
    'read',
  );

  const api = await createServer({
    registry,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
      // **The Telemetry tab reads the server's own recorder**: the gate turns the bounded snapshot on and stamps one
      // host dimension, so the tour proves the panel draws real recorded traffic rather than an empty state.
      telemetry: {
        snapshot: { enabled: true },
        attributes: { 'deployment.environment': 'fixture' },
      },
      // **The Dead Code tab's record section reads the committed published record**: pointing the server at the
      // repository's own `benchmarks/dead-code.json` proves the panel draws real rows rather than an empty state.
      benchmarks: { deadCodePath: join(ROOT, 'benchmarks', 'dead-code.json') },
    },
  });
  await api.start();
  const address = (
    api.app as { server: { address(): { port: number } | string | null } }
  ).server.address();
  const apiPort = typeof address === 'object' && address !== null ? address.port : 0;
  const apiOrigin = `http://127.0.0.1:${String(apiPort)}`;
  const proxy = createAuthProxy({
    apiOrigin,
    webRoot: WEB_DIST,
    apiKey: 'landing-gate-key',
  });
  const origin = await proxy.listen();
  return {
    origin,
    close: async () => {
      await proxy.close();
      await api.stop();
    },
    askCalls: () => askCalls,
  };
}

export interface OverviewBrowserGateOptions {
  readonly executable?: string | null;
  readonly screenshotDir?: string;
  readonly skipBuild?: boolean;
}

/** Measure the Overview's static geometry and live content in the page. */
const MEASURE_LANDING = `(() => {
  const rectOf = ${RECORD_BOX};
  const tabs = [...document.querySelectorAll('.tab-nav button')].map((button) => ({
    text: (button.textContent ?? '').trim(),
    active: button.classList.contains('active'),
    rect: rectOf(button),
  }));
  const tiles = [...document.querySelectorAll('.overview-tile')].map((element) => ({
    label: (element.querySelector('.overview-tile__label')?.textContent ?? '').trim(),
    value: (element.querySelector('.overview-tile__value')?.textContent ?? '').trim(),
    hint: (element.querySelector('.overview-tile__hint')?.textContent ?? '').trim(),
  }));
  const lanes = [...document.querySelectorAll('.overview-lane')].map((element) => ({
    title: (element.querySelector('.overview-lane__title')?.textContent ?? '').trim(),
    ask: (element.querySelector('.overview-lane__ask')?.textContent ?? '').trim(),
    capabilities: element.querySelectorAll('.overview-lane__capabilities li').length,
    hasOpen: Boolean(element.querySelector('.overview-lane__open')),
  }));
  return {
    heading: (document.querySelector('#overview-title')?.textContent ?? '').trim(),
    eyebrow: (document.querySelector('.overview-hero__eyebrow')?.textContent ?? '').trim(),
    lede: (document.querySelector('.overview-hero__lede')?.textContent ?? '').trim(),
    status: (document.querySelector('.overview-pill')?.textContent ?? '').trim(),
    meta: (document.querySelector('.overview-hero__meta')?.textContent ?? '').trim(),
    tabs,
    quickCount: document.querySelectorAll('.overview-quick__button').length,
    tiles,
    lanes,
    stageCount: document.querySelectorAll('.overview-flow__stage').length,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    copy: rectOf(document.querySelector('.overview-hero__copy')),
    tileGrid: rectOf(document.querySelector('.overview-tiles')),
    tileRects: [...document.querySelectorAll('.overview-tile')].map(rectOf),
  };
})()`;

/** Measure the phone-width layout after the breakpoints have reflowed. */
const MEASURE_PHONE = `(() => {
  const rectOf = ${RECORD_BOX};
  return {
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    tabs: [...document.querySelectorAll('.tab-nav button')].map((button) => ({
      text: (button.textContent ?? '').trim(),
      active: button.classList.contains('active'),
      rect: rectOf(button),
    })),
    tiles: [...document.querySelectorAll('.overview-tile')].map(rectOf),
    laneRects: [...document.querySelectorAll('.overview-lane')].map(rectOf),
    copy: rectOf(document.querySelector('.overview-hero__copy')),
    tileGrid: rectOf(document.querySelector('.overview-tiles')),
  };
})()`;

function boxWithin(box: Box, width: number): boolean {
  return box.width > 0 && box.height > 0 && box.left >= -1 && box.right <= width + 1;
}

function distinctRows(tabs: readonly TabReading[]): number {
  const tops = new Set(tabs.map((tab) => Math.round(tab.rect.top / 8)));
  return tops.size;
}

export async function runOverviewBrowserGate(
  options: OverviewBrowserGateOptions = {},
): Promise<OverviewBrowserGateRecord> {
  const executable =
    options.executable === undefined ? discoverChromiumExecutable() : options.executable;
  if (executable === null) {
    return {
      schema: 1,
      gate: 'OVERVIEW-LANDING',
      status: 'skipped',
      skipReason: 'no Chromium/Chrome executable found (set CHROMIUM_EXECUTABLE or install Chrome)',
      browser: null,
      checks: {},
      consoleErrors: 0,
      externalRequests: 0,
      screenshots: [],
    };
  }
  if (options.skipBuild !== true) {
    buildWebBundle(WEB_DIR);
  }

  const screenshots: string[] = [];
  const fixture = await startFixtureServer();
  const chrome = await launchChrome(executable, 'overview-browser-gate-');
  const checks: Record<string, boolean> = {};
  let consoleErrors = 0;
  const requests: string[] = [];
  const consoleErrorTexts: string[] = [];
  try {
    const target = (await chrome.cdp.send('Target.createTarget', { url: 'about:blank' })) as {
      targetId: string;
    };
    const attached = (await chrome.cdp.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: true,
    })) as { sessionId: string };
    const sessionId = attached.sessionId;
    await chrome.cdp.send('Page.enable', {}, sessionId);
    await chrome.cdp.send('Runtime.enable', {}, sessionId);
    await chrome.cdp.send('Log.enable', {}, sessionId);
    await chrome.cdp.send('Network.enable', {}, sessionId);

    chrome.cdp.on('Runtime.exceptionThrown', (params, eventSession) => {
      if (eventSession === sessionId) {
        consoleErrors += 1;
        consoleErrorTexts.push(`exception:${JSON.stringify(params['exceptionDetails'])}`);
      }
    });
    chrome.cdp.on('Runtime.consoleAPICalled', (params, eventSession) => {
      if (eventSession === sessionId && params['type'] === 'error') {
        consoleErrors += 1;
        consoleErrorTexts.push(`console:${JSON.stringify(params['args'])}`);
      }
    });
    chrome.cdp.on('Log.entryAdded', (params, eventSession) => {
      const entry = params['entry'] as
        { level?: unknown; text?: unknown; url?: unknown } | undefined;
      if (eventSession === sessionId && entry?.level === 'error') {
        consoleErrors += 1;
        consoleErrorTexts.push(`log:${String(entry.text)}:${String(entry.url)}`);
      }
    });
    chrome.cdp.on('Network.requestWillBeSent', (params, eventSession) => {
      const request = params['request'] as { url?: unknown } | undefined;
      if (eventSession === sessionId && typeof request?.url === 'string') {
        requests.push(request.url);
      }
    });

    await chrome.cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
      sessionId,
    );
    await chrome.cdp.send('Page.navigate', { url: `${fixture.origin}/` }, sessionId);
    // **The first-run overlay opens on a fresh profile and is dismissed before the tour**, because its backdrop
    // covers the page the pointer clicks have to reach. Dismissing it is the reader's own path, not a test bypass.
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.readyState === 'complete' && Boolean(document.querySelector('.overview'))",
      'landing loaded',
    );
    await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "(() => { const skip = document.querySelector('.onboarding-backdrop .secondary'); if (!skip) return false; skip.click(); return true; })()",
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "!document.querySelector('.onboarding-backdrop') && Boolean(document.querySelector('.overview')) && [...document.querySelectorAll('.overview-tile__value')].length === 6 && [...document.querySelectorAll('.overview-tile__value')].every((element) => element.textContent !== '—')",
      'landing with live numbers',
    );

    const landing = await evaluate<LandingReading>(chrome.cdp, sessionId, MEASURE_LANDING);
    const labels = landing.tabs.map((tab) => tab.text);
    const expectedLabels = TAB_LANDMARKS.map((tab) => tab.label);
    checks['fourteen-tabs-in-order'] =
      labels.length === 14 && labels.every((label, index) => label === expectedLabels[index]);
    checks['overview-active'] =
      landing.tabs.length === 14 &&
      landing.tabs.filter((tab) => tab.active).length === 1 &&
      landing.tabs[0]?.active === true;
    checks['hero-copy'] =
      landing.heading === 'One graph, every answer.' &&
      landing.eyebrow === 'code-analyzer' &&
      landing.lede.length > 40;
    checks['status-pill-online'] =
      landing.status === 'Server online' && landing.meta === 'code-analyzer 0.1.0 · production';
    const tile = (label: string): TileReading | undefined =>
      landing.tiles.find((entry) => entry.label === label);
    checks['six-live-tiles'] =
      landing.tiles.length === 6 &&
      tile('Graph nodes')?.value === '12' &&
      tile('Call edges')?.value === '19' &&
      tile('Files')?.value === '3' &&
      tile('MCP tools')?.value === '12' &&
      tile('Tool categories')?.value === '3' &&
      /^[0-9]/.test(tile('Uptime')?.value ?? '') &&
      tile('Graph nodes')?.hint === 'in the graph store' &&
      tile('MCP tools')?.hint === 'behind one registry' &&
      tile('Uptime')?.hint === 'since the process started';
    checks['six-quick-actions'] = landing.quickCount === 6;
    checks['six-lanes'] =
      landing.lanes.length === 6 &&
      landing.lanes.every(
        (lane) => lane.title.length > 0 && lane.ask.length > 0 && lane.capabilities > 0,
      ) &&
      landing.lanes.every((lane) => lane.hasOpen);
    checks['seven-stages'] = landing.stageCount === 7;
    checks['desktop-all-tabs-visible'] =
      landing.tabs.length === 14 &&
      landing.tabs.every((tab) => boxWithin(tab.rect, landing.innerWidth));
    if (landing.innerWidth <= 900) {
      checks['phone-hero-stacks'] = landing.tileGrid.top >= landing.copy.bottom - 1;
    } else {
      checks['desktop-hero-columns'] = landing.tileGrid.left >= landing.copy.right - 1;
    }
    checks['no-horizontal-overflow-desktop'] = landing.scrollWidth <= landing.innerWidth + 1;
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'landing-desktop.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }

    // **The first screen answers back.** The repository section draws the fixture's own `list_projects` row with its
    // share bar, and the capability filter narrows the six lanes to what matches, says so when nothing does, and
    // clears from the empty state back to all six lanes.
    let overviewProjectsLive = false;
    try {
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelectorAll('.overview-project').length === 1 && document.querySelector('.overview-project__name')?.textContent === 'landing'",
        'indexed repositories section',
      );
      const projects = await evaluate<{
        names: string[];
        counts: string[];
        width: string;
        label: string;
      }>(
        chrome.cdp,
        sessionId,
        `(() => {
          const row = document.querySelector('.overview-project');
          const fill = row?.querySelector('.overview-project__fill');
          const bar = row?.querySelector('.overview-project__bar');
          return {
            names: [...document.querySelectorAll('.overview-project__name')].map((element) => (element.textContent ?? '').trim()),
            counts: [...(row?.querySelectorAll('.overview-project__counts span') ?? [])].map((element) => (element.textContent ?? '').trim()),
            width: fill instanceof HTMLElement ? fill.style.width : '',
            label: bar?.getAttribute('aria-label') ?? '',
          };
        })()`,
      );
      overviewProjectsLive =
        projects.names.length === 1 &&
        projects.names[0] === 'landing' &&
        projects.counts.join('|') === '12 nodes|19 call edges|3 files' &&
        projects.width === '100%' &&
        projects.label === 'landing: 12 nodes';
    } catch {
      overviewProjectsLive = false;
    }
    checks['overview-indexed-projects'] = overviewProjectsLive;

    // **A language is a real column and a link.** The fixture's `list_projects` reports the languages its nodes
    // actually carry; the chips show their node counts, one chip narrows the repositories and writes `lang` in
    // place, and clearing it returns to the unfiltered first screen. No tool or model is called.
    let overviewProjectLanguages = false;
    let overviewLangLink = false;
    try {
      const chips = await evaluate<string[]>(
        chrome.cdp,
        sessionId,
        "[...(document.querySelectorAll('.overview-project__lang') ?? [])].map((element) => (element.textContent ?? '').replace(/\\s+/g, ' ').trim())",
      );
      overviewProjectLanguages = chips.join('|') === 'typescript · 8 nodes|kotlin · 4 nodes';
      if (options.screenshotDir !== undefined) {
        await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          "(() => { document.querySelector('.overview-project__languages')?.scrollIntoView({ block: 'center' }); return true; })()",
        );
        const file = join(options.screenshotDir, 'overview-languages.png');
        await captureScreenshot(chrome.cdp, sessionId, file);
        screenshots.push(file);
      }
      await pointerClick(chrome.cdp, sessionId, '.overview-project__languages button:nth-child(2)');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "location.hash === '#/overview?lang=kotlin' && document.querySelectorAll('.overview-project').length === 1 && (document.querySelector('.overview-projects__language')?.textContent ?? '').includes('Language: kotlin')",
        'language chip narrowed the repositories and wrote lang into the address bar',
      );
      overviewLangLink = await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "document.querySelector('.overview-project__name')?.textContent === 'landing' && document.querySelector('.overview-project__lang[aria-pressed=\"true\"]')?.textContent?.includes('kotlin') === true",
      );
      if (options.screenshotDir !== undefined) {
        const file = join(options.screenshotDir, 'overview-lang-linked.png');
        await captureScreenshot(chrome.cdp, sessionId, file);
        screenshots.push(file);
      }
      await pointerClick(chrome.cdp, sessionId, '.overview-projects__language button');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "location.hash === '#/overview' && document.querySelectorAll('.overview-project').length === 1",
        'clearing the language returned to the unfiltered Overview',
      );
    } catch {
      overviewLangLink = false;
    }
    checks['overview-project-languages'] = overviewProjectLanguages;
    checks['overview-lang-link'] = overviewLangLink;

    const typeFilter = async (value: string): Promise<boolean> =>
      evaluate<boolean>(
        chrome.cdp,
        sessionId,
        `(() => {
          const input = document.querySelector('.overview-filter__input');
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (!input || !setter) return false;
          setter.call(input, ${JSON.stringify(value)});
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`,
      );

    await typeFilter('kotlin');
    let overviewFilterLive = false;
    let overviewFilterInUrl = false;
    try {
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelectorAll('.overview-lane').length === 1 && document.querySelectorAll('.overview-lane__capabilities li').length === 2",
        'capability filter narrowed to Kotlin',
      );
      const filtered = await evaluate<{ title: string; count: string }>(
        chrome.cdp,
        sessionId,
        `(() => ({
          title: (document.querySelector('.overview-lane__title')?.textContent ?? '').trim(),
          count: (document.querySelector('.overview-filter__count')?.textContent ?? '').trim(),
        }))()`,
      );
      overviewFilterLive =
        filtered.title === 'Right about my language' &&
        filtered.count === '1 of 6 lanes · 2 of 24 promises';
      overviewFilterInUrl = await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "location.hash === '#/overview?filter=kotlin' && document.querySelector('.tab-nav button.active')?.textContent === 'Overview'",
      );
      if (options.screenshotDir !== undefined) {
        const file = join(options.screenshotDir, 'overview-filtered.png');
        await captureScreenshot(chrome.cdp, sessionId, file);
        screenshots.push(file);
      }
    } catch {
      overviewFilterLive = false;
    }
    checks['overview-capability-filter'] = overviewFilterLive;

    await typeFilter('zzzz');
    let overviewFilterCleared = false;
    try {
      await waitUntil(
        chrome.cdp,
        sessionId,
        "Boolean(document.querySelector('.overview-lanes__empty')) && document.querySelectorAll('.overview-lane').length === 0",
        'capability filter empty state',
      );
      const emptyText = await evaluate<string>(
        chrome.cdp,
        sessionId,
        "(document.querySelector('.overview-lanes__empty span')?.textContent ?? '').trim()",
      );
      await pointerClick(chrome.cdp, sessionId, '.overview-lanes__clear');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelectorAll('.overview-lane').length === 6 && document.querySelector('.overview-filter__input')?.value === '' && location.hash === '#/overview'",
        'capability filter cleared back to six lanes and a bare Overview hash',
      );
      const restored = await evaluate<string>(
        chrome.cdp,
        sessionId,
        "(document.querySelector('.overview-filter__count')?.textContent ?? '').trim()",
      );
      overviewFilterCleared =
        emptyText === 'No capability in the six lanes matches “zzzz”.' &&
        restored === '6 of 6 lanes · 24 of 24 promises';
      overviewFilterInUrl =
        overviewFilterInUrl &&
        (await evaluate<boolean>(chrome.cdp, sessionId, "location.hash === '#/overview'"));
    } catch {
      overviewFilterCleared = false;
    }
    checks['overview-filter-empty-clears'] = overviewFilterCleared;
    checks['overview-filter-in-url'] = overviewFilterInUrl;

    // **A repository row is a door**: the fixture's `landing` row opens the Graph scoped to that project — the
    // address bar carries `?project=landing`, the toolbar names the scope, the graph draws the fixture's own
    // scoped nodes, and `Whole graph` widens back to the unscoped graph in place.
    let overviewProjectOpensGraph = false;
    try {
      await pointerClick(chrome.cdp, sessionId, '.overview-project');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "location.hash === '#/graph?project=landing' && document.querySelector('.tab-nav button.active')?.textContent === 'Graph' && document.querySelector('.graph-scope__project')?.textContent === 'landing' && (document.querySelector('.graph-explorer')?.textContent ?? '').includes('Live data — 12 nodes, 19 edges')",
        'repository row opened the Graph scoped to landing',
      );
      await waitUntil(
        chrome.cdp,
        sessionId,
        "(document.querySelector('.graph-explorer svg')?.textContent ?? '').includes('OrderService')",
        'scoped graph drew the fixture nodes',
      );
      overviewProjectOpensGraph = await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "document.querySelector('.graph-scope__reset')?.textContent?.trim() === 'Whole graph'",
      );
      if (options.screenshotDir !== undefined) {
        const file = join(options.screenshotDir, 'graph-project.png');
        await captureScreenshot(chrome.cdp, sessionId, file);
        screenshots.push(file);
      }
    } catch {
      overviewProjectOpensGraph = false;
    }
    checks['overview-project-opens-graph'] = overviewProjectOpensGraph;

    let graphScopeResetsToWhole = false;
    let graphNodeInUrl = false;
    let graphNodeAskDoor = false;
    try {
      await pointerClick(chrome.cdp, sessionId, '.graph-scope__reset');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "location.hash === '#/graph' && document.querySelector('.graph-scope') === null && document.querySelector('.tab-nav button.active')?.textContent === 'Graph'",
        'Whole graph widened back to the unscoped graph',
      );
      graphScopeResetsToWhole = true;
      await pointerClick(chrome.cdp, sessionId, '.tab-nav button:nth-of-type(1)');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelector('.tab-nav button.active')?.textContent === 'Overview' && Boolean(document.querySelector('.overview'))",
        'Overview after the scoped Graph',
      );
    } catch {
      graphScopeResetsToWhole = false;
    }
    checks['graph-scope-resets-to-whole'] = graphScopeResetsToWhole;

    // **A node in the graph is a door**: clicking a real scoped node writes `node` beside `project`, keeps the
    // node on the canvas, lights up its neighbours in an inspector, and hands the symbol to Ask without running
    // a model call — the same "a link describes a view, it never runs a tool" rule as the other doors.
    graphNodeInUrl = false;
    try {
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelector('.tab-nav button.active')?.textContent === 'Overview' && Boolean(document.querySelector('.overview-project'))",
        'Overview repository row ready after the graph check',
      );
      await pointerClick(chrome.cdp, sessionId, '.overview-project');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "location.hash === '#/graph?project=landing' && Boolean(document.querySelector('.graph-node[data-node-id=\"landing-order-service\"] circle'))",
        'scoped graph with the fixture node ready',
      );
      // Let the force layout settle after the scoped graph replaces the demo graph before a real pointer click.
      await sleep(250);
      await pointerClick(
        chrome.cdp,
        sessionId,
        '.graph-node[data-node-id="landing-order-service"] circle',
      );
      await waitUntil(
        chrome.cdp,
        sessionId,
        "location.hash === '#/graph?project=landing&node=landing-order-service' && document.querySelector('.graph-selection__name')?.textContent === 'OrderService' && document.querySelector('.graph-selection__type')?.textContent === 'class' && document.querySelector('.graph-selection__connections')?.textContent === '2' && (document.querySelector('.graph-selection__neighbours')?.textContent ?? '').includes('createOrder') && (document.querySelector('.graph-selection__neighbours')?.textContent ?? '').includes('OrderRepository') && Boolean(document.querySelector('.graph-node[data-node-id=\"landing-order-service\"]'))",
        'selected node wrote its key in place and stayed visible with its neighbours',
      );
      // Move the pointer off the node so the screenshot shows the inspector cleanly without the hover tooltip.
      await chrome.cdp.send(
        'Input.dispatchMouseEvent',
        { type: 'mouseMoved', x: 40, y: 200 },
        sessionId,
      );
      if (options.screenshotDir !== undefined) {
        const file = join(options.screenshotDir, 'graph-node-linked.png');
        await captureScreenshot(chrome.cdp, sessionId, file);
        screenshots.push(file);
      }
      graphNodeInUrl = true;
    } catch (error) {
      graphNodeInUrl = false;
      console.error('graph-node-in-url:', error);
    }
    checks['graph-node-in-url'] = graphNodeInUrl;

    graphNodeAskDoor = false;
    try {
      await pointerClick(chrome.cdp, sessionId, '.graph-selection__doors button:first-child');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "location.hash === '#/ask?q=Explain+OrderService' && document.querySelectorAll('.tab-nav button.active').length === 1 && document.querySelector('.tab-nav button.active')?.textContent === 'Ask' && document.querySelector('textarea[aria-label=\"Question\"]')?.value === 'Explain OrderService' && document.querySelector('.ask-panel__answer') === null",
        'the node door prefilled Ask without running a model call',
      );
      if (options.screenshotDir !== undefined) {
        const file = join(options.screenshotDir, 'graph-node-ask-door.png');
        await captureScreenshot(chrome.cdp, sessionId, file);
        screenshots.push(file);
      }
      graphNodeAskDoor = true;
      await pointerClick(chrome.cdp, sessionId, '.tab-nav button:nth-of-type(1)');
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelector('.tab-nav button.active')?.textContent === 'Overview' && Boolean(document.querySelector('.overview'))",
        'Overview after the graph node door',
      );
    } catch {
      graphNodeAskDoor = false;
    }
    checks['graph-node-ask-door'] = graphNodeAskDoor;

    // **One real pointer click to every tab and a landmark check for each panel**, then back to Overview.
    // The three panels wired in section 432 are driven, not merely drawn: the Cross-Repo search is typed and
    // submitted, the Repo Groups create form is filled and submitted against the fixture's in-memory store, and
    // the PR Review severity chips filter the fixture's two findings. Each interaction must show its result in
    // the DOM before the check that records it is set.
    const visited: string[] = [];
    let crossRepoDocumented = false;
    let crossRepoSearchLive = false;
    let crossRepoQueryInUrl = false;
    let repoGroupsDocumented = false;
    let repoGroupCreated = false;
    let repoGroupSelectionInUrl = false;
    let prReviewDocumented = false;
    let prReviewFilterLive = false;
    let prReviewSeverityInUrl = false;
    let telemetryDocumented = false;
    let telemetryFilterLive = false;
    let telemetryNameInUrl = false;
    let askDocumented = false;
    let askQuestionInUrl = false;
    let askProjectPickInUrl = false;
    let askAnswerLive = false;
    let askParamsInUrl = false;
    let askCitationOpensSearch = false;
    let deadCodeDocumented = false;
    let deadCodeFilterLive = false;
    let deadCodeLanguageInUrl = false;
    let toolsDocumented = false;
    let toolSelectionInUrl = false;
    let toolFilterInUrl = false;
    let toolArgsInUrl = false;
    let toolRecipeReset = false;
    let learnTourLive = false;
    let learnQuizLive = false;
    let learnDiagramStepwise = false;
    let learnStepInUrl = false;
    let learnCitationOpensGraph = false;
    for (let index = 0; index < TAB_LANDMARKS.length; index += 1) {
      const entry = TAB_LANDMARKS[index]!;
      const nth = `.tab-nav button:nth-of-type(${String(index + 1)})`;
      await pointerClick(chrome.cdp, sessionId, nth);
      await waitUntil(
        chrome.cdp,
        sessionId,
        `document.querySelector(${JSON.stringify(nth)})?.classList.contains('active') === true && Boolean(document.querySelector(${JSON.stringify(entry.selector)}))`,
        `${entry.label} panel`,
      );
      if (entry.label === 'Cross-Repo') {
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(() => { const text = document.querySelector('.cross-repo-dashboard')?.textContent ?? ''; return text.includes('Landing Group') && text.includes('GET /api/health'); })()",
          'Cross-Repo panel showing the fixture group and contract',
        );
        crossRepoDocumented = true;
        const typed = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const input = document.querySelector('input[aria-label="Cross-repo search query"]');
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            if (!input || !setter) return false;
            setter.call(input, 'order');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          })()`,
        );
        if (typed) {
          await waitUntil(
            chrome.cdp,
            sessionId,
            "location.hash === '#/cross-repo?q=order'",
            'the typed cross-repo question is in the address bar',
          );
          await pointerClick(chrome.cdp, sessionId, '.cross-repo-search button[type="submit"]');
          await waitUntil(
            chrome.cdp,
            sessionId,
            "(document.querySelector('.cross-repo-dashboard .search-results')?.textContent ?? '').includes('shop.createOrder')",
            'Cross-Repo search result for the typed query',
          );
          crossRepoSearchLive = true;
          crossRepoQueryInUrl = await evaluate<boolean>(
            chrome.cdp,
            sessionId,
            "location.hash === '#/cross-repo?q=order'",
          );
        }
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'cross-repo.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
      }
      if (entry.label === 'Repo Groups') {
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(document.querySelector('.repo-group-manager')?.textContent ?? '').includes('Landing Group')",
          'Repo Groups panel showing the fixture group',
        );
        repoGroupsDocumented = true;
        await pointerClick(
          chrome.cdp,
          sessionId,
          '.repo-group-manager .sidebar-header button.btn-primary',
        );
        await waitUntil(
          chrome.cdp,
          sessionId,
          "Boolean(document.querySelector('.repo-group-manager .create-form'))",
          'Repo Groups create form',
        );
        const filled = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            const name = document.querySelector(
              '.repo-group-manager .create-form input:nth-of-type(1)',
            );
            const description = document.querySelector(
              '.repo-group-manager .create-form input:nth-of-type(2)',
            );
            if (!setter || !name || !description) return false;
            setter.call(name, 'Gate Group');
            name.dispatchEvent(new Event('input', { bubbles: true }));
            setter.call(description, 'Created by the browser gate');
            description.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          })()`,
        );
        if (filled) {
          await pointerClick(
            chrome.cdp,
            sessionId,
            '.repo-group-manager .create-form button.btn-primary',
          );
          await waitUntil(
            chrome.cdp,
            sessionId,
            "(document.querySelector('.repo-group-manager')?.textContent ?? '').includes('Gate Group')",
            'Repo Groups list showing the created group',
          );
          await waitUntil(
            chrome.cdp,
            sessionId,
            "location.hash === '#/repo-groups?group=gate-group-1'",
            'the created repository group is in the address bar',
          );
          repoGroupCreated = true;
          repoGroupSelectionInUrl = await evaluate<boolean>(
            chrome.cdp,
            sessionId,
            "location.hash === '#/repo-groups?group=gate-group-1'",
          );
        }
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'repo-groups.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
      }
      if (entry.label === 'PR Review') {
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(document.querySelector('.pr-review-panel')?.textContent ?? '').includes('High complexity: landing')",
          'PR Review panel showing the fixture finding',
        );
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(document.querySelector('.pr-review-panel')?.textContent ?? '').includes('Medium complexity: landing router')",
          'PR Review panel showing both fixture findings',
        );
        prReviewDocumented = true;
        await pointerClick(
          chrome.cdp,
          sessionId,
          '.pr-review-panel .filter-bar button:nth-of-type(3)',
        );
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(() => { const text = document.querySelector('.pr-review-panel')?.textContent ?? ''; return text.includes('High complexity: landing') && !text.includes('Medium complexity: landing router'); })()",
          'PR Review panel filtered to High findings',
        );
        const highSeverityInUrl = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          "location.hash === '#/pr-review?severity=high'",
        );
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'pr-review-filtered.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
        await pointerClick(
          chrome.cdp,
          sessionId,
          '.pr-review-panel .filter-bar button:nth-of-type(1)',
        );
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(document.querySelector('.pr-review-panel')?.textContent ?? '').includes('Medium complexity: landing router')",
          'PR Review panel back to all findings',
        );
        const allSeverityInUrl = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          "location.hash === '#/pr-review'",
        );
        prReviewFilterLive = true;
        prReviewSeverityInUrl = highSeverityInUrl && allSeverityInUrl;
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'pr-review.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
      }
      if (entry.label === 'Ask') {
        // **A question and its two switches are a link, and a citation is a door.** The console sends
        // `ask_codebase` to the fixture; the typed question and both switches are written to the address bar,
        // and clicking the citation lands on Search with the cited symbol already in the box.
        await waitUntil(
          chrome.cdp,
          sessionId,
          'Boolean(document.querySelector(\'.ask-panel textarea[aria-label="Question"]\'))',
          'Ask console panel',
        );
        askDocumented = true;
        const typed = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const box = document.querySelector('.ask-panel textarea[aria-label="Question"]');
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
            if (!box || !setter) return false;
            setter.call(box, 'How is the session token parsed?');
            box.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          })()`,
        );
        if (typed) {
          await waitUntil(
            chrome.cdp,
            sessionId,
            "location.hash === '#/ask?q=How+is+the+session+token+parsed%3F'",
            'the typed Ask question is in the address bar',
          );
          askQuestionInUrl = true;
          await pointerClick(chrome.cdp, sessionId, '.ask-panel .btn-primary');
          await waitUntil(
            chrome.cdp,
            sessionId,
            "(() => { const region = document.querySelector('.ask-panel__answer'); const text = region?.textContent ?? ''; return text.includes('parsed in') && Boolean(document.querySelector('.ask-panel__cite-name')); })()",
            'Ask answer drawn with its citation',
          );
          askAnswerLive = true;
          await pointerClick(
            chrome.cdp,
            sessionId,
            '.ask-panel__controls .ask-panel__toggle:nth-of-type(2)',
          );
          await waitUntil(
            chrome.cdp,
            sessionId,
            "location.hash === '#/ask?q=How+is+the+session+token+parsed%3F&scope=workspace'",
            'the Ask workspace switch is in the address bar',
          );
          await pointerClick(
            chrome.cdp,
            sessionId,
            '.ask-panel__controls .ask-panel__toggle:nth-of-type(1)',
          );
          await waitUntil(
            chrome.cdp,
            sessionId,
            "location.hash === '#/ask?q=How+is+the+session+token+parsed%3F&scope=workspace&evidence=1' && document.querySelectorAll('.ask-panel__toggle input')[0]?.checked === true && document.querySelectorAll('.ask-panel__toggle input')[1]?.checked === true",
            'the Ask evidence switch is in the address bar',
          );
          askParamsInUrl = true;
          if (options.screenshotDir !== undefined) {
            const file = join(options.screenshotDir, 'ask.png');
            await captureScreenshot(chrome.cdp, sessionId, file);
            screenshots.push(file);
          }
          // **A question can name its repository**: the picker lists the indexed repositories, and picking one
          // writes `project` in place while turning the workspace switch off - the link never carries both.
          await waitUntil(
            chrome.cdp,
            sessionId,
            'document.querySelector(\'.ask-panel__project select option[value="landing"]\') !== null',
            'the Ask repository picker lists the indexed repository',
          );
          const pickedRepository = await evaluate<boolean>(
            chrome.cdp,
            sessionId,
            `(() => {
              const select = document.querySelector('.ask-panel__project select');
              const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
              if (!select || !setter) return false;
              setter.call(select, 'landing');
              select.dispatchEvent(new Event('change', { bubbles: true }));
              return true;
            })()`,
          );
          if (pickedRepository) {
            await waitUntil(
              chrome.cdp,
              sessionId,
              "location.hash === '#/ask?q=How+is+the+session+token+parsed%3F&evidence=1&project=landing' && document.querySelectorAll('.ask-panel__toggle input')[1]?.disabled === true && document.querySelectorAll('.ask-panel__toggle input')[1]?.checked === false",
              'the picked Ask repository is in the address bar and the workspace switch is off',
            );
            askProjectPickInUrl = true;
            // The pinned Ask sends `projectId`, so the answer names the requested scope before the screenshot.
            await pointerClick(chrome.cdp, sessionId, '.ask-panel .btn-primary');
            await waitUntil(
              chrome.cdp,
              sessionId,
              "document.querySelector('.ask-panel__scope-link')?.textContent === 'scope: landing' && (document.querySelector('.ask-panel__answer')?.textContent ?? '').includes('because requested by the caller')",
              'the pinned Ask answer names the requested repository',
            );
            if (options.screenshotDir !== undefined) {
              const file = join(options.screenshotDir, 'ask-repository.png');
              await captureScreenshot(chrome.cdp, sessionId, file);
              screenshots.push(file);
            }
          }
          await pointerClick(chrome.cdp, sessionId, '.ask-panel__cite-name');
          await waitUntil(
            chrome.cdp,
            sessionId,
            "document.querySelector('.tab-nav button.active')?.textContent === 'Search' && location.hash === '#/search?q=parseSession' && document.querySelector('.search-input')?.value === 'parseSession'",
            'a citation opened Search with the cited symbol typed',
          );
          askCitationOpensSearch = await evaluate<boolean>(
            chrome.cdp,
            sessionId,
            "location.hash === '#/search?q=parseSession' && document.title === 'Search · Code Analyzer'",
          );
        }
      }
      if (entry.label === 'Learn') {
        // **The Learn tab is a cited tour, a quiz with its answer key, a diagram revealed per step and a citation
        // that opens the graph.** The fixture answers `learn_tour`, so each claim is measured on the DOM.
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(() => { const panel = document.querySelector('.learn-panel'); const text = panel?.textContent ?? ''; return text.includes('Function: index') && Boolean(panel?.querySelector('.learn-diagram svg')); })()",
          'Learn tour drawn with its diagram',
        );
        learnTourLive = true;
        const revealedAtFirst = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          "(() => { const panel = document.querySelector('.learn-panel'); const first = panel?.querySelector('.learn-diagram [data-id=\"n1\"]'); const second = panel?.querySelector('.learn-diagram [data-id=\"n2\"]'); return first?.style.opacity === '1' && second?.style.opacity === '0'; })()",
        );
        learnDiagramStepwise = revealedAtFirst;
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'learn.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
        // The quiz answers with the evidence line, not only right/wrong.
        const answered = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const option = document.querySelector('.learn-quiz-option');
            if (!option) return false;
            option.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            return true;
          })()`,
        );
        if (answered) {
          await waitUntil(
            chrome.cdp,
            sessionId,
            "(() => { const feedback = document.querySelector('.learn-quiz-feedback')?.textContent ?? ''; return feedback.startsWith('Correct — ') && feedback.includes('createOrder'); })()",
            'the quiz answered with its evidence',
          );
          learnQuizLive = true;
        }
        // Next advances the step, reveals the second node and writes the step to the address bar.
        const advanced = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const button = [...document.querySelectorAll('.learn-transport button')].find((entry) => (entry.textContent ?? '').trim() === 'Next');
            if (!button) return false;
            button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            return true;
          })()`,
        );
        if (advanced) {
          await waitUntil(
            chrome.cdp,
            sessionId,
            "(() => { const panel = document.querySelector('.learn-panel'); const text = panel?.textContent ?? ''; const second = panel?.querySelector('.learn-diagram [data-id=\"n2\"]'); return text.includes('Function: createOrder') && location.hash === '#/learn?project=landing&step=2' && second?.style.opacity === '1'; })()",
            'the second step is open, revealed in the diagram and in the address bar',
          );
          learnStepInUrl = true;
          if (options.screenshotDir !== undefined) {
            const file = join(options.screenshotDir, 'learn-step-two.png');
            await captureScreenshot(chrome.cdp, sessionId, file);
            screenshots.push(file);
          }
          // A citation chip is a door to the graph at the step's node.
          const opened = await evaluate<boolean>(
            chrome.cdp,
            sessionId,
            `(() => {
              const chip = document.querySelector('.learn-citation');
              if (!chip) return false;
              chip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
              return true;
            })()`,
          );
          if (opened) {
            await waitUntil(
              chrome.cdp,
              sessionId,
              "location.hash === '#/graph?project=landing&node=2' && Boolean(document.querySelector('.graph-explorer'))",
              'the citation opens the graph at the step node',
            );
            learnCitationOpensGraph = true;
          }
        }
      }
      if (entry.label === 'Dead Code') {
        // The panel reads `GET /api/v1/benchmarks/dead-code` on mount and draws the published record.
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(() => { const text = document.querySelector('.dead-code-panel')?.textContent ?? ''; return text.includes('Published dead-code record') && text.includes('pallets/flask') && text.includes('vulture'); })()",
          'Dead Code panel showing the published record',
        );
        deadCodeDocumented = true;
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'dead-code.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
        const clicked = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const button = [...document.querySelectorAll('.dead-code-panel__language')].find(
              (candidate) => (candidate.textContent ?? '').trim() === 'java',
            );
            if (!button) return false;
            button.click();
            return true;
          })()`,
        );
        if (clicked) {
          await waitUntil(
            chrome.cdp,
            sessionId,
            "(() => { const text = document.querySelector('.dead-code-panel')?.textContent ?? ''; return text.includes('JodaOrg/joda-time') && !text.includes('pallets/flask'); })()",
            'Dead Code panel filtered to Java',
          );
          deadCodeFilterLive = true;
          deadCodeLanguageInUrl = await evaluate<boolean>(
            chrome.cdp,
            sessionId,
            "location.hash === '#/dead-code?lang=java'",
          );
        }
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'dead-code-filtered.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
      }
      if (entry.label === 'Tools') {
        // **The tool the workbench runs is a link too**: the catalog lists every tool the server registers, a
        // click on one row writes `#/tools?tool=<name>` and opens its runner, and a bare Tools tab selects the
        // first tool without writing a hash.
        await waitUntil(
          chrome.cdp,
          sessionId,
          "document.querySelectorAll('.tool-workbench__tool').length === 12",
          'Tools workbench catalog with all twelve tools',
        );
        toolsDocumented = true;
        const selector = await evaluate<string | null>(
          chrome.cdp,
          sessionId,
          `(() => {
            const buttons = [...document.querySelectorAll('.tool-workbench__tool')];
            const button = buttons.find(
              (candidate) =>
                candidate.querySelector('.tool-workbench__tool-name')?.textContent ===
                'cross_repo_search',
            );
            if (!button) return null;
            const group = button.closest('section.tool-workbench__group');
            if (!group) return null;
            const groupIndex =
              [...document.querySelectorAll('.tool-workbench__group')].indexOf(group) + 1;
            const buttonIndex = [...group.querySelectorAll('.tool-workbench__tool')].indexOf(button) + 1;
            return (
              '.tool-workbench__group:nth-of-type(' +
              String(groupIndex) +
              ') .tool-workbench__tool:nth-of-type(' +
              String(buttonIndex) +
              ')'
            );
          })()`,
        );
        if (selector !== null) {
          await pointerClick(chrome.cdp, sessionId, selector);
          await waitUntil(
            chrome.cdp,
            sessionId,
            "location.hash === '#/tools?tool=cross_repo_search' && document.querySelector('.tool-workbench__runner h3')?.textContent === 'cross_repo_search' && document.querySelector('.tool-workbench__tool--active .tool-workbench__tool-name')?.textContent === 'cross_repo_search'",
            'the picked tool in the address bar with its runner open',
          );
          toolSelectionInUrl = true;
        }
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'tools.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
        // **The catalog filter is a link too**: typing narrows the catalog and writes `filter` beside the picked
        // `tool`, and clearing restores all twelve tools without dropping the picked tool.
        const typedToolFilter = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const input = document.querySelector('.tool-workbench__search');
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            if (!input || !setter) return false;
            setter.call(input, 'cross_repo');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          })()`,
        );
        if (typedToolFilter) {
          try {
            await waitUntil(
              chrome.cdp,
              sessionId,
              "location.hash === '#/tools?tool=cross_repo_search&filter=cross_repo' && document.querySelectorAll('.tool-workbench__tool').length === 1 && document.querySelector('.tool-workbench__runner h3')?.textContent === 'cross_repo_search'",
              'the tool catalog filter in the address bar with its single match',
            );
            const clearedToolFilter = await evaluate<boolean>(
              chrome.cdp,
              sessionId,
              `(() => {
                const input = document.querySelector('.tool-workbench__search');
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                if (!input || !setter) return false;
                setter.call(input, '');
                input.dispatchEvent(new Event('input', { bubbles: true }));
                return true;
              })()`,
            );
            if (clearedToolFilter) {
              await waitUntil(
                chrome.cdp,
                sessionId,
                "location.hash === '#/tools?tool=cross_repo_search' && document.querySelectorAll('.tool-workbench__tool').length === 12",
                'the cleared tool filter restored the catalog and kept the picked tool',
              );
              toolFilterInUrl = true;
            }
          } catch {
            toolFilterInUrl = false;
          }
        }
        // **The tool call recipe is a link too**: typing JSON arguments writes `args` beside the picked tool
        // without running the tool, and Reset arguments drops `args` in place.
        const typedArgs = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const box = document.querySelector('.tool-workbench__args');
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
            if (!box || !setter) return false;
            setter.call(box, '{"query":"landing"}');
            box.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          })()`,
        );
        if (typedArgs) {
          try {
            await waitUntil(
              chrome.cdp,
              sessionId,
              "location.hash === '#/tools?tool=cross_repo_search&args=%7B%22query%22%3A%22landing%22%7D' && Boolean(document.querySelector('.tool-workbench__recipe')) && document.querySelector('.tool-workbench__result') === null && document.querySelector('.tool-workbench__history') === null",
              'the tool recipe in the address bar without running the tool',
            );
            toolArgsInUrl = true;
            if (options.screenshotDir !== undefined) {
              await evaluate<boolean>(
                chrome.cdp,
                sessionId,
                "(() => { document.querySelector('.tool-workbench__recipe')?.scrollIntoView({ block: 'center' }); return true; })()",
              );
              const file = join(options.screenshotDir, 'tools-args-recipe.png');
              await captureScreenshot(chrome.cdp, sessionId, file);
              screenshots.push(file);
            }
            const reset = await evaluate<boolean>(
              chrome.cdp,
              sessionId,
              `(() => {
                const button = [...document.querySelectorAll('.tool-workbench__actions button')]
                  .find((candidate) => candidate.textContent === 'Reset arguments');
                if (!button) return false;
                button.click();
                return true;
              })()`,
            );
            if (reset) {
              await waitUntil(
                chrome.cdp,
                sessionId,
                "location.hash === '#/tools?tool=cross_repo_search' && document.querySelector('.tool-workbench__recipe') === null && document.querySelector('.tool-workbench__args')?.value === '{}'",
                'reset arguments dropped the recipe from the address bar',
              );
              toolRecipeReset = true;
            }
          } catch {
            toolArgsInUrl = false;
            toolRecipeReset = false;
          }
        }
      }
      if (entry.label === 'Telemetry') {
        // The panel reads `GET /api/v1/telemetry/snapshot` on mount and draws the server's recorded runs.
        await waitUntil(
          chrome.cdp,
          sessionId,
          "(() => { const text = document.querySelector('.telemetry-panel')?.textContent ?? ''; return text.includes('Host dimensions') && text.includes('code_analyzer.mcp.tool.calls'); })()",
          'Telemetry panel showing the recorded span metrics',
        );
        telemetryDocumented = true;
        // The populated panel first, then the same panel narrowed by the name filter.
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'telemetry.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
        const typed = await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const input = document.querySelector('input[aria-label="Filter by name"]');
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            if (!input || !setter) return false;
            setter.call(input, 'nothing-matches-this');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          })()`,
        );
        if (typed) {
          await waitUntil(
            chrome.cdp,
            sessionId,
            "(document.querySelector('.telemetry-panel')?.textContent ?? '').includes('No span matches the filters.')",
            'Telemetry panel filtered to no spans',
          );
          telemetryFilterLive = true;
          telemetryNameInUrl = await evaluate<boolean>(
            chrome.cdp,
            sessionId,
            "location.hash === '#/telemetry?name=nothing-matches-this'",
          );
        }
        if (options.screenshotDir !== undefined) {
          const file = join(options.screenshotDir, 'telemetry-filtered.png');
          await captureScreenshot(chrome.cdp, sessionId, file);
          screenshots.push(file);
        }
      }
      visited.push(entry.label);
    }
    await pointerClick(chrome.cdp, sessionId, '.tab-nav button:nth-of-type(1)');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button:nth-of-type(1)')?.classList.contains('active') === true && Boolean(document.querySelector('.overview'))",
      'Overview after the tour',
    );
    checks['click-through-every-tab'] =
      visited.length === 14 && visited.every((label, index) => label === expectedLabels[index]);
    checks['tour-returns-to-overview'] = true;
    checks['cross-repo-panel-live'] = crossRepoDocumented;
    checks['repo-groups-panel-live'] = repoGroupsDocumented;
    checks['pr-review-panel-live'] = prReviewDocumented;
    checks['cross-repo-search-live'] = crossRepoSearchLive;
    checks['cross-repo-query-in-url'] = crossRepoQueryInUrl;
    checks['repo-groups-create-live'] = repoGroupCreated;
    checks['repo-group-selection-in-url'] = repoGroupSelectionInUrl;
    checks['pr-review-filter-live'] = prReviewFilterLive;
    checks['pr-review-severity-in-url'] = prReviewSeverityInUrl;
    checks['telemetry-panel-live'] = telemetryDocumented;
    checks['telemetry-filter-live'] = telemetryFilterLive;
    checks['telemetry-name-in-url'] = telemetryNameInUrl;
    checks['dead-code-record-live'] = deadCodeDocumented;
    checks['dead-code-language-filter-live'] = deadCodeFilterLive;
    checks['dead-code-language-in-url'] = deadCodeLanguageInUrl;
    checks['tool-catalog-live'] = toolsDocumented;
    checks['tool-selection-in-url'] = toolSelectionInUrl;
    checks['tool-filter-in-url'] = toolFilterInUrl;
    checks['tool-args-in-url'] = toolArgsInUrl;
    checks['tool-recipe-reset'] = toolRecipeReset;
    checks['ask-console-live'] = askDocumented;
    checks['ask-question-in-url'] = askQuestionInUrl;
    checks['ask-answer-live'] = askAnswerLive;
    checks['ask-params-in-url'] = askParamsInUrl;
    checks['ask-citation-opens-search'] = askCitationOpensSearch;
    checks['ask-project-in-url'] = askProjectPickInUrl;
    checks['learn-tour-live'] = learnTourLive;
    checks['learn-quiz-live'] = learnQuizLive;
    checks['learn-diagram-stepwise'] = learnDiagramStepwise;
    checks['learn-step-in-url'] = learnStepInUrl;
    checks['learn-citation-opens-graph'] = learnCitationOpensGraph;

    // **The command palette**: Ctrl+K opens the shell's catalogue over the Overview (fourteen tabs, six quick
    // actions, three sample questions), a typed word narrows it, Enter opens the matching tab, and a sample
    // question lands in the Ask panel with the question already written.
    let paletteOpens = false;
    let paletteFilters = false;
    let paletteOpensTab = false;
    let paletteAsksQuestion = false;
    await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); return true; })()",
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "Boolean(document.querySelector('.command-palette'))",
      'command palette open',
    );
    paletteOpens = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "document.querySelectorAll('.command-palette__item').length === 23 && document.activeElement?.getAttribute('aria-label') === 'Search commands'",
    );
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'command-palette.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }
    const paletteTyped = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const input = document.querySelector('.command-palette__input');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (!input || !setter) return false;
        setter.call(input, 'dead');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
    );
    if (paletteTyped) {
      await waitUntil(
        chrome.cdp,
        sessionId,
        "[...document.querySelectorAll('.command-palette__item')].length === 3 && [...document.querySelectorAll('.command-palette__label')][0]?.textContent === 'Dead Code' && [...document.querySelectorAll('.command-palette__label')][2]?.textContent === 'Search the codebase for “dead”'",
        'palette narrowed to the dead-code tab and action',
      );
      paletteFilters = true;
      await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "(() => { const input = document.querySelector('.command-palette__input'); if (!input) return false; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()",
      );
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelector('.tab-nav button.active')?.textContent === 'Dead Code' && !document.querySelector('.command-palette') && Boolean(document.querySelector('.dead-code-panel'))",
        'palette opened the Dead Code tab',
      );
      paletteOpensTab = true;
    }
    await pointerClick(chrome.cdp, sessionId, '.tab-nav button:nth-of-type(1)');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "Boolean(document.querySelector('.overview'))",
      'Overview after the palette opened a tab',
    );
    await pointerClick(chrome.cdp, sessionId, '.command-palette__open');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "Boolean(document.querySelector('.command-palette')) && document.activeElement?.getAttribute('aria-label') === 'Search commands'",
      'command palette opened from the header button',
    );
    const questionTyped = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const input = document.querySelector('.command-palette__input');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (!input || !setter) return false;
        setter.call(input, 'session token');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
    );
    if (questionTyped) {
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelectorAll('.command-palette__item').length === 2",
        'palette narrowed to the sample question',
      );
      await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "(() => { const input = document.querySelector('.command-palette__input'); if (!input) return false; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()",
      );
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelector('.tab-nav button.active')?.textContent === 'Ask' && !document.querySelector('.command-palette') && document.querySelector('textarea[aria-label=\"Question\"]')?.value === 'How is the session token parsed and where is it used?'",
        'palette landed in Ask with the sample question written',
      );
      paletteAsksQuestion = true;
    }
    // **An unmatched palette query is still a query**: the single row is the code-search row, Enter lands in
    // Search with the text typed in and the same text in the address bar, and the fixture's symbol answers.
    let paletteSearchesCode = false;
    let searchTypeInUrl = false;
    await pointerClick(chrome.cdp, sessionId, '.tab-nav button:nth-of-type(1)');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "Boolean(document.querySelector('.overview'))",
      'Overview before the palette code search',
    );
    await pointerClick(chrome.cdp, sessionId, '.command-palette__open');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "Boolean(document.querySelector('.command-palette')) && document.activeElement?.getAttribute('aria-label') === 'Search commands'",
      'command palette reopened for the code search',
    );
    const codeSearchTyped = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const input = document.querySelector('.command-palette__input');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (!input || !setter) return false;
        setter.call(input, 'createOrder');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
    );
    if (codeSearchTyped) {
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelectorAll('.command-palette__item').length === 1 && document.querySelector('.command-palette__label')?.textContent === 'Search the codebase for “createOrder”'",
        'palette offered the typed query as one code-search row',
      );
      await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "(() => { const input = document.querySelector('.command-palette__input'); if (!input) return false; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()",
      );
      await waitUntil(
        chrome.cdp,
        sessionId,
        "document.querySelector('.tab-nav button.active')?.textContent === 'Search' && !document.querySelector('.command-palette') && document.querySelector('.search-input')?.value === 'createOrder' && (document.querySelector('.results-list')?.textContent ?? '').includes('createOrder')",
        'palette landed in Search with the query typed and the fixture symbol answered',
      );
      paletteSearchesCode = await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "location.hash === '#/search?q=createOrder' && document.title === 'Search · Code Analyzer'",
      );
      if (options.screenshotDir !== undefined) {
        const file = join(options.screenshotDir, 'search.png');
        await captureScreenshot(chrome.cdp, sessionId, file);
        screenshots.push(file);
      }
      const narrowed = await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        `(() => {
          const select = document.querySelector('.filter-select');
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
          if (!select || !setter) return false;
          setter.call(select, 'class');
          select.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`,
      );
      if (narrowed) {
        await waitUntil(
          chrome.cdp,
          sessionId,
          "location.hash === '#/search?q=createOrder&type=class' && document.querySelectorAll('.result-item').length === 0",
          'Search type filter narrowed to classes and wrote the address bar',
        );
        await evaluate<boolean>(
          chrome.cdp,
          sessionId,
          `(() => {
            const select = document.querySelector('.filter-select');
            const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
            if (!select || !setter) return false;
            setter.call(select, 'function');
            select.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          })()`,
        );
        await waitUntil(
          chrome.cdp,
          sessionId,
          "location.hash === '#/search?q=createOrder&type=function' && (document.querySelector('.results-list')?.textContent ?? '').includes('createOrder')",
          'Search type filter narrowed to functions and wrote the address bar',
        );
        searchTypeInUrl = true;
      }
    }
    await pointerClick(chrome.cdp, sessionId, '.tab-nav button:nth-of-type(1)');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "Boolean(document.querySelector('.overview'))",
      'Overview before the phone measurement',
    );
    checks['command-palette-opens'] = paletteOpens;
    checks['command-palette-filters'] = paletteFilters;
    checks['command-palette-opens-tab'] = paletteOpensTab;
    checks['command-palette-asks-question'] = paletteAsksQuestion;
    checks['palette-searches-code'] = paletteSearchesCode;
    checks['search-type-in-url'] = searchTypeInUrl;

    // **The address bar is a view.** A fresh document loaded at `/?deep=1#/dead-code` opens the Dead Code tab by
    // itself and titles the browser tab; a clicked tab writes its hash; two pushed entries and Back walk to the
    // previous tab without a click; and a link carrying `?q=` lands in Ask with the question already written.
    let deepLinkOpensTab = false;
    let deepLinkTitlesTab = false;
    let hashSyncsOnTabClick = false;
    let historyBackRestoresTab = false;
    let deepLinkPrefillsQuestion = false;
    let deepLinkSearchFilters = false;
    let deepLinkDeadCodeLanguage = false;
    let deepLinkTelemetryName = false;
    let deepLinkPrReviewSeverity = false;
    let deepLinkAskOptions = false;
    let deepLinkAskProject = false;
    let askScopeOpensGraph = false;
    let deepLinkTool = false;
    let deepLinkGraphProject = false;
    let deepLinkCrossRepoQuery = false;
    let deepLinkRepoGroup = false;
    let deepLinkOverviewFilter = false;
    let deepLinkToolFilter = false;
    let deepLinkGraphNode = false;
    let deepLinkToolArgs = false;
    let deepLinkOverviewLang = false;
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=1#/dead-code` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Dead Code' && Boolean(document.querySelector('.dead-code-panel'))",
      'deep link opened the Dead Code tab',
    );
    deepLinkOpensTab = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/dead-code' && Boolean(document.querySelector('.dead-code-panel'))",
    );
    deepLinkTitlesTab = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "document.title === 'Dead Code · Code Analyzer'",
    );
    await pointerClick(chrome.cdp, sessionId, '.tab-nav button:nth-of-type(2)');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Graph'",
      'Graph tab after the deep-link load',
    );
    hashSyncsOnTabClick = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/graph' && document.title === 'Graph · Code Analyzer'",
    );
    await pointerClick(chrome.cdp, sessionId, '.tab-nav button:nth-of-type(3)');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Search' && location.hash === '#/search'",
      'Search tab pushed a second history entry',
    );
    await evaluate<boolean>(chrome.cdp, sessionId, '(() => { history.back(); return true; })()');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Graph' && location.hash === '#/graph' && Boolean(document.querySelector('.graph-explorer'))",
      'Back restored the Graph tab',
    );
    historyBackRestoresTab = true;
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=2#/ask?q=How+is+the+session+token+parsed%3F` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Ask' && document.querySelector('textarea[aria-label=\"Question\"]')?.value === 'How is the session token parsed?'",
      'deep link wrote the question into the Ask composer',
    );
    deepLinkPrefillsQuestion = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/ask?q=How+is+the+session+token+parsed%3F' && document.title === 'Ask · Code Analyzer'",
    );
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'deep-link.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }
    // **A filtered view is a link too**: a fresh document at `#/search?q=…&type=…` opens Search with the box and
    // the select already set and the fixture symbol already drawn; a fresh document at `#/dead-code?lang=java`
    // opens the published record already narrowed to Java.
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=3#/search?q=createOrder&type=function` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Search' && document.querySelector('.search-input')?.value === 'createOrder' && document.querySelector('.filter-select')?.value === 'function' && (document.querySelector('.results-list')?.textContent ?? '').includes('createOrder')",
      'deep link opened Search with the query, the type filter and the fixture symbol',
    );
    deepLinkSearchFilters = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/search?q=createOrder&type=function' && document.title === 'Search · Code Analyzer'",
    );
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=4#/dead-code?lang=java` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Dead Code' && (() => { const text = document.querySelector('.dead-code-panel')?.textContent ?? ''; const pressed = [...document.querySelectorAll('.dead-code-panel__language')].find((button) => (button.textContent ?? '').trim() === 'java')?.getAttribute('aria-pressed'); return text.includes('JodaOrg/joda-time') && !text.includes('pallets/flask') && pressed === 'true'; })()",
      'deep link opened the Dead Code record already narrowed to Java',
    );
    deepLinkDeadCodeLanguage = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/dead-code?lang=java'",
    );
    // **The two filter rows wired with the route are links too**: a fresh document at
    // `#/telemetry?name=…` opens Telemetry already filtered by that name, and one at
    // `#/pr-review?severity=high` opens PR Review with the High chip pressed and only its finding.
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=5#/telemetry?name=nothing-matches-this` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Telemetry' && document.querySelector('input[aria-label=\"Filter by name\"]')?.value === 'nothing-matches-this' && (document.querySelector('.telemetry-panel')?.textContent ?? '').includes('No span matches the filters.')",
      'deep link opened Telemetry already filtered by name',
    );
    deepLinkTelemetryName = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/telemetry?name=nothing-matches-this' && document.title === 'Telemetry · Code Analyzer'",
    );
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=6#/pr-review?severity=high` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'PR Review' && (() => { const panel = document.querySelector('.pr-review-panel'); const text = panel?.textContent ?? ''; const high = [...panel.querySelectorAll('.filter-bar button')].find((button) => (button.textContent ?? '').trim() === 'High'); return text.includes('High complexity: landing') && !text.includes('Medium complexity: landing router') && high?.classList.contains('active') === true; })()",
      'deep link opened PR Review already filtered to High',
    );
    deepLinkPrReviewSeverity = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/pr-review?severity=high' && document.title === 'PR Review · Code Analyzer'",
    );
    // **The Ask view is a link too**: a fresh document at `#/ask?q=…&scope=workspace&evidence=1` opens the
    // console with the question written and both switches already on.
    await chrome.cdp.send(
      'Page.navigate',
      {
        url: `${fixture.origin}/?deep=7#/ask?q=How+is+the+session+token+parsed%3F&scope=workspace&evidence=1`,
      },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Ask' && document.querySelector('textarea[aria-label=\"Question\"]')?.value === 'How is the session token parsed?' && document.querySelectorAll('.ask-panel__toggle input')[0]?.checked === true && document.querySelectorAll('.ask-panel__toggle input')[1]?.checked === true",
      'deep link opened Ask with the question and both switches',
    );
    deepLinkAskOptions = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/ask?q=How+is+the+session+token+parsed%3F&scope=workspace&evidence=1' && document.title === 'Ask · Code Analyzer'",
    );
    // **A pinned repository is a link and the answer's scope is a door**: a fresh document at
    // `#/ask?q=…&project=landing` pins the picker, turns the workspace switch off and asks nothing; pressing Ask
    // sends `projectId`, the answer names the requested scope, and clicking that badge opens the Graph scoped to
    // the repository.
    const askCallsBeforePin = fixture.askCalls();
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=17#/ask?q=Where+is+the+token%3F&project=landing` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Ask' && document.querySelector('.ask-panel__project select')?.value === 'landing' && document.querySelectorAll('.ask-panel__toggle input')[1]?.disabled === true && document.querySelector('textarea[aria-label=\"Question\"]')?.value === 'Where is the token?'",
      'deep link pinned the Ask repository and turned the workspace switch off',
    );
    const asksFromTheLink = fixture.askCalls() - askCallsBeforePin;
    deepLinkAskProject = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/ask?q=Where+is+the+token%3F&project=landing' && document.title === 'Ask · Code Analyzer'",
    );
    deepLinkAskProject = deepLinkAskProject && asksFromTheLink === 0;
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'ask-project-linked.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }
    await pointerClick(chrome.cdp, sessionId, '.ask-panel .btn-primary');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.ask-panel__scope-link')?.textContent === 'scope: landing' && (document.querySelector('.ask-panel__answer')?.textContent ?? '').includes('parsed in')",
      'the pinned answer names the requested repository',
    );
    await pointerClick(chrome.cdp, sessionId, '.ask-panel__scope-link');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Graph' && location.hash === '#/graph?project=landing' && document.querySelector('.graph-scope__project')?.textContent === 'landing'",
      'the answer scope opened the Graph scoped to the repository',
    );
    askScopeOpensGraph = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/graph?project=landing' && document.title === 'Graph · Code Analyzer'",
    );
    // **The Tools view is a link too**: a fresh document at `#/tools?tool=review_pr` opens the workbench with that
    // tool's runner selected and its catalog row current.
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=8#/tools?tool=review_pr` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Tools' && document.querySelector('.tool-workbench__runner h3')?.textContent === 'review_pr' && document.querySelector('.tool-workbench__tool--active .tool-workbench__tool-name')?.textContent === 'review_pr'",
      'deep link opened Tools with the linked tool selected',
    );
    deepLinkTool = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/tools?tool=review_pr' && document.title === 'Tools · Code Analyzer'",
    );
    // **The scoped Graph is a link too**: a fresh document at `#/graph?project=landing` opens the Graph scoped to
    // the fixture's repository, drawing its own scoped nodes.
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=9#/graph?project=landing` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Graph' && document.querySelector('.graph-scope__project')?.textContent === 'landing' && (document.querySelector('.graph-explorer')?.textContent ?? '').includes('Live data — 12 nodes, 19 edges')",
      'deep link opened the Graph scoped to landing',
    );
    deepLinkGraphProject = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/graph?project=landing' && document.title === 'Graph · Code Analyzer'",
    );
    // **The workspace is a link too**: a fresh document at `#/cross-repo?q=order` writes the question into the
    // cross-repo box without running the tool by itself, and the reader's click draws the fixture hit; a fresh
    // document at `#/repo-groups?group=landing-group` opens Repo Groups with the linked group selected.
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=10#/cross-repo?q=order` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Cross-Repo' && document.querySelector('input[aria-label=\"Cross-repo search query\"]')?.value === 'order' && document.querySelector('.cross-repo-dashboard .search-results') === null",
      'deep link opened Cross-Repo with the linked question and no search run yet',
    );
    if (options.screenshotDir !== undefined) {
      await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "(() => { const form = document.querySelector('.cross-repo-search'); form?.scrollIntoView({ block: 'center' }); return true; })()",
      );
      const file = join(options.screenshotDir, 'cross-repo-linked.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }
    await pointerClick(chrome.cdp, sessionId, '.cross-repo-search button[type="submit"]');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "(document.querySelector('.cross-repo-dashboard .search-results')?.textContent ?? '').includes('shop.createOrder')",
      'the linked cross-repo question drew the fixture hit on submit',
    );
    deepLinkCrossRepoQuery = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/cross-repo?q=order' && document.title === 'Cross-Repo · Code Analyzer'",
    );
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=11#/repo-groups?group=landing-group` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Repo Groups' && document.querySelector('.group-item.active .group-name')?.textContent === 'Landing Group' && document.querySelector('.detail-header h3')?.textContent === 'Landing Group'",
      'deep link opened Repo Groups with the linked group selected',
    );
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'repo-groups-linked.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }
    deepLinkRepoGroup = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/repo-groups?group=landing-group' && document.title === 'Repo Groups · Code Analyzer'",
    );
    // **The filters are links too**: a fresh document at `#/overview?filter=kotlin` opens the first screen with the
    // capability box written and the map narrowed to the one lane that matches; a fresh document at
    // `#/tools?filter=search` opens the workbench with the catalog filter written, the catalog narrowed to the
    // three tools that match, and no tool run — the reader presses Run tool.
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=12#/overview?filter=kotlin` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Overview' && document.querySelector('.overview-filter__input')?.value === 'kotlin' && document.querySelectorAll('.overview-lane').length === 1 && document.querySelector('.overview-lane__title')?.textContent === 'Right about my language' && (document.querySelector('.overview-filter__count')?.textContent ?? '').trim() === '1 of 6 lanes · 2 of 24 promises'",
      'deep link opened the Overview already narrowed by the linked filter',
    );
    if (options.screenshotDir !== undefined) {
      await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "(() => { document.querySelector('.overview-filter')?.scrollIntoView({ block: 'center' }); return true; })()",
      );
      const file = join(options.screenshotDir, 'overview-filter-linked.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }
    deepLinkOverviewFilter = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/overview?filter=kotlin' && document.title === 'Overview · Code Analyzer'",
    );
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=13#/tools?filter=search` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Tools' && document.querySelector('.tool-workbench__search')?.value === 'search' && document.querySelectorAll('.tool-workbench__tool').length === 3 && document.querySelector('.tool-workbench__runner h3')?.textContent === 'search_graph' && document.querySelector('.tool-workbench__result') === null && document.querySelector('.tool-workbench__history') === null",
      'deep link opened Tools already narrowed by the linked filter without running a tool',
    );
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'tools-filter-linked.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }
    deepLinkToolFilter = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/tools?filter=search' && document.title === 'Tools · Code Analyzer'",
    );
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=14#/graph?project=landing&node=landing-order-service` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Graph' && document.querySelector('.graph-scope__project')?.textContent === 'landing' && document.querySelector('.graph-selection__name')?.textContent === 'OrderService' && document.querySelector('.graph-selection__connections')?.textContent === '2'",
      'deep link opened the scoped graph with the linked node inspected',
    );
    deepLinkGraphNode = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/graph?project=landing&node=landing-order-service' && document.title === 'Graph · Code Analyzer'",
    );
    // **A tool call recipe is a link**: a fresh document at `#/tools?tool=search_graph&filter=search&args=...`
    // opens the runner with the catalog narrowed, the JSON arguments written and no tool run — the reader
    // presses Run tool.
    await chrome.cdp.send(
      'Page.navigate',
      {
        url: `${fixture.origin}/?deep=15#/tools?tool=search_graph&filter=search&args=%7B%22query%22%3A%22order%22%7D`,
      },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Tools' && document.querySelector('.tool-workbench__search')?.value === 'search' && document.querySelector('.tool-workbench__runner h3')?.textContent === 'search_graph' && document.querySelector('.tool-workbench__args')?.value === '{\"query\":\"order\"}' && Boolean(document.querySelector('.tool-workbench__recipe')) && document.querySelector('.tool-workbench__result') === null && document.querySelector('.tool-workbench__history') === null",
      'deep link opened Tools with the linked recipe written without running a tool',
    );
    if (options.screenshotDir !== undefined) {
      await evaluate<boolean>(
        chrome.cdp,
        sessionId,
        "(() => { document.querySelector('.tool-workbench__recipe')?.scrollIntoView({ block: 'center' }); return true; })()",
      );
      const file = join(options.screenshotDir, 'tools-args-linked.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }
    deepLinkToolArgs = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/tools?tool=search_graph&filter=search&args=%7B%22query%22%3A%22order%22%7D' && document.title === 'Tools · Code Analyzer'",
    );
    // **The language is a link too**: a fresh document at `#/overview?lang=kotlin` opens the first screen with
    // only the repositories whose recorded nodes carry that language, and runs nothing.
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=16#/overview?lang=kotlin` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.tab-nav button.active')?.textContent === 'Overview' && document.querySelectorAll('.overview-project').length === 1 && (document.querySelector('.overview-projects__language')?.textContent ?? '').includes('Language: kotlin')",
      'deep link opened the Overview narrowed by the linked language',
    );
    deepLinkOverviewLang = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/overview?lang=kotlin' && document.title === 'Overview · Code Analyzer'",
    );
    await chrome.cdp.send('Page.navigate', { url: `${fixture.origin}/` }, sessionId);
    await waitUntil(
      chrome.cdp,
      sessionId,
      "Boolean(document.querySelector('.overview'))",
      'Overview after the deep-link round trip',
    );
    checks['deep-link-opens-tab'] = deepLinkOpensTab;
    checks['deep-link-page-title'] = deepLinkTitlesTab;
    checks['hash-syncs-on-tab-click'] = hashSyncsOnTabClick;
    checks['history-back-restores-tab'] = historyBackRestoresTab;
    checks['deep-link-prefills-question'] = deepLinkPrefillsQuestion;
    checks['deep-link-search-filters'] = deepLinkSearchFilters;
    checks['deep-link-dead-code-language'] = deepLinkDeadCodeLanguage;
    checks['deep-link-telemetry-name'] = deepLinkTelemetryName;
    checks['deep-link-pr-review-severity'] = deepLinkPrReviewSeverity;
    checks['deep-link-ask-options'] = deepLinkAskOptions;
    checks['deep-link-ask-project'] = deepLinkAskProject;
    checks['ask-scope-opens-graph'] = askScopeOpensGraph;
    checks['deep-link-tool'] = deepLinkTool;
    checks['deep-link-graph-scope'] = deepLinkGraphProject;
    checks['deep-link-cross-repo-query'] = deepLinkCrossRepoQuery;
    checks['deep-link-repo-group'] = deepLinkRepoGroup;
    checks['deep-link-overview-filter'] = deepLinkOverviewFilter;
    checks['deep-link-tool-filter'] = deepLinkToolFilter;
    checks['graph-node-in-url'] = graphNodeInUrl;
    checks['graph-node-ask-door'] = graphNodeAskDoor;
    checks['deep-link-graph-node'] = deepLinkGraphNode;
    checks['deep-link-tool-args'] = deepLinkToolArgs;
    checks['deep-link-overview-lang'] = deepLinkOverviewLang;

    // Phone width: the header wraps, the hero stacks in one column, the tiles stack, nothing overflows.
    await chrome.cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
      sessionId,
    );
    await chrome.cdp.send(
      'Emulation.setTouchEmulationEnabled',
      { enabled: true, maxTouchPoints: 1 },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "window.innerWidth <= 400 && document.querySelectorAll('.overview-tile').length === 6",
      'phone viewport',
    );
    await sleep(200);
    const phone = await evaluate<PhoneReading>(chrome.cdp, sessionId, MEASURE_PHONE);
    checks['phone-viewport-width'] = phone.innerWidth <= 400;
    checks['no-horizontal-overflow-phone'] = phone.scrollWidth <= phone.innerWidth + 1;
    checks['phone-all-tabs-visible'] =
      phone.tabs.length === 14 &&
      phone.tabs.every((tab) => boxWithin(tab.rect, phone.innerWidth) && tab.rect.top >= -1);
    checks['phone-header-wraps'] = distinctRows(phone.tabs) >= 2;
    checks['phone-hero-stacks'] =
      phone.tileGrid.top >= phone.copy.bottom - 1 && phone.tileGrid.left <= phone.copy.left + 1;
    checks['phone-tiles-stack'] =
      phone.tiles.length === 6 &&
      phone.tiles.every(
        (rect, index) =>
          boxWithin(rect, phone.innerWidth) &&
          (index === 0 || rect.top >= (phone.tiles[index - 1]?.bottom ?? 0) - 1),
      );
    checks['phone-lanes-stack'] =
      phone.laneRects.length === 6 &&
      phone.laneRects.every(
        (rect, index) =>
          boxWithin(rect, phone.innerWidth) &&
          (index === 0 || rect.top >= (phone.laneRects[index - 1]?.bottom ?? 0) - 1),
      );
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'landing-phone.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }

    const externalUrls = [
      ...new Set(
        requests.filter(
          (url) =>
            !url.startsWith(fixture.origin) &&
            url !== 'about:blank' &&
            !url.startsWith('data:') &&
            !url.startsWith('blob:'),
        ),
      ),
    ];
    const externalRequests = externalUrls.length;
    checks['no-console-errors'] = consoleErrors === 0;
    checks['no-external-requests'] = externalRequests === 0;
    if (consoleErrors > 0) debug(`console errors: ${consoleErrorTexts.join(' | ')}`);
    const failed = Object.entries(checks).filter(([, ok]) => !ok);
    return {
      schema: 1,
      gate: 'OVERVIEW-LANDING',
      status: failed.length === 0 ? 'pass' : 'fail',
      skipReason: null,
      browser: chrome.browser,
      checks,
      consoleErrors,
      externalRequests,
      screenshots,
      diagnostics: {
        landing,
        phone,
        visited,
        consoleErrorTexts,
        externalUrls,
        userAgent: await evaluate<string>(chrome.cdp, sessionId, 'navigator.userAgent'),
      },
    };
  } finally {
    debug('closing chrome');
    await closeChrome(chrome);
    debug('closing fixture server');
    await fixture.close();
    debug('closed');
  }
}

function debug(message: string): void {
  if (process.env['OVERVIEW_GATE_DEBUG'] === '1') {
    process.stderr.write(`[overview-gate] ${message}\n`);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const skipBuild = args.includes('--skip-build');
  const screenshotIndex = args.indexOf('--screenshots');
  const screenshotDir = screenshotIndex >= 0 ? args[screenshotIndex + 1] : undefined;
  const record = await runOverviewBrowserGate({
    ...(screenshotDir === undefined ? {} : { screenshotDir }),
    skipBuild,
  });
  if (record.status === 'fail') {
    const failedChecks = Object.entries(record.checks)
      .filter(([, ok]) => !ok)
      .map(([name]) => name);
    process.stderr.write(
      `failed checks: ${failedChecks.join(', ')} diagnostics=${JSON.stringify(record.diagnostics ?? {})}\n`,
    );
  }
  if (json) {
    process.stdout.write(`${JSON.stringify(record)}\n`);
  } else {
    process.stdout.write(
      `status=${record.status} checks=${String(Object.keys(record.checks).length)} ` +
        `consoleErrors=${String(record.consoleErrors)}\n`,
    );
  }
  process.exit(record.status === 'fail' ? 1 : 0);
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && resolve(invokedPath) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
