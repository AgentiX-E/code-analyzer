// @code-analyzer — the viewer browser gate: every control of the interactive diagram viewer in a real Chromium
//
// **A control asserted in a string is not a control that works.** This script builds a real report with the shipped
// CLI (`learn --format html`) over a real checkout, opens the file in Chromium through the DevTools protocol, and
// exercises every button, key, pointer and deep link the viewer claims to answer — then hands the observations to
// the committed record. It is the S04 acceptance gate: 19 checks, zero console errors, zero external requests.
//
// **A missing browser is SKIPPED, never PASS.**
//
// Usage:
//     tsx scripts/viewer-browser-gate.ts --json               # print the live record
//     tsx scripts/viewer-browser-gate.ts --write              # rewrite benchmarks/diagram-viewer-gate.json
//     tsx scripts/viewer-browser-gate.ts --screenshots <dir>  # save the viewer states as PNG

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  captureScreenshot,
  closeChrome,
  discoverChromiumExecutable,
  evaluate,
  launchChrome,
  pointerClick,
  pressKey,
  sleep,
  waitUntil,
  type CdpConnection,
} from './lib/browser-gate-driver.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const RECORD = resolve(ROOT, 'benchmarks', 'diagram-viewer-gate.json');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const VIEWER_SCRIPT_BUDGET = 22_000;

/** The checkout the gate tours: three real TypeScript files with an import chain and a call chain. */
const FIXTURE: Readonly<Record<string, string>> = {
  'package.json': '{"name":"viewer-gate","version":"1.0.0"}\n',
  'src/index.ts': [
    "import { createOrder } from './orders';",
    '',
    'export function main(): string {',
    '  return createOrder(3);',
    '}',
    '',
    'main();',
    '',
  ].join('\n'),
  'src/orders.ts': [
    "import { formatPrice } from './price';",
    '',
    'export function createOrder(quantity: number): string {',
    '  const total = quantity * 10;',
    '  return formatPrice(total);',
    '}',
    '',
  ].join('\n'),
  'src/price.ts': [
    'export function formatPrice(cents: number): string {',
    '  return `${cents} cents`;',
    '}',
    '',
  ].join('\n'),
};

/** The committed record: the checks and the facts that must reproduce on every run. */
export interface ViewerGateRecord {
  readonly schema: 1;
  readonly gate: 'DIAGRAM-VIEWER';
  readonly status: 'pass' | 'fail' | 'skipped';
  readonly skipReason?: string;
  readonly browser: { readonly name: string; readonly version: string } | null;
  readonly checks: Readonly<Record<string, boolean>>;
  readonly consoleErrors: number;
  readonly externalRequests: number;
  readonly screenshots: readonly string[];
  readonly reportBytes: number | null;
  readonly reportSha256: string | null;
  readonly viewerScriptBytes: number | null;
}

export interface ViewerGateOptions {
  readonly executable?: string | null;
  readonly screenshotDir?: string;
}

interface PageReading {
  readonly step: string | null;
  readonly steps: string | null;
  readonly theme: string | null;
  readonly lens: string | null;
  readonly focus: string | null;
  readonly path: string | null;
  readonly still: string | null;
  readonly zoom: string | null;
  readonly hash: string;
  readonly status: string | null;
  readonly lensCount: string | null;
  readonly route: string | null;
  readonly passport: string | null;
  readonly visibleNodes: readonly string[];
  readonly hiddenNodes: readonly string[];
  readonly nodes: readonly {
    readonly id: string;
    readonly kind: string | null;
    readonly opacity: string;
    readonly rect: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
  }[];
  readonly edges: readonly { readonly id: string; readonly opacity: string }[];
  readonly mapRects: number;
  readonly mapView: { readonly x: string | null; readonly width: string | null };
}

const READING = `(() => {
  const root = document.querySelector('[data-viewer]');
  if (!root) return null;
  const nodes = [...document.querySelectorAll('.viewer-stage .node')].map((node) => {
    const rect = node.querySelector('rect').getBoundingClientRect();
    return { id: node.getAttribute('data-id'), kind: node.getAttribute('data-kind'), opacity: node.style.opacity, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
  });
  const view = document.querySelector('[data-viewer-view]');
  return {
    step: root.getAttribute('data-step'),
    steps: root.getAttribute('data-steps'),
    theme: root.getAttribute('data-theme'),
    lens: root.getAttribute('data-lens'),
    focus: root.getAttribute('data-focus'),
    path: root.getAttribute('data-path'),
    still: root.getAttribute('data-still'),
    zoom: root.getAttribute('data-zoom'),
    hash: location.hash,
    status: (document.querySelector('[data-viewer-status]') || {}).textContent || null,
    lensCount: (document.querySelector('[data-viewer-lens-count]') || {}).textContent || null,
    route: (document.querySelector('[data-viewer-route]') || {}).textContent || null,
    passport: (document.querySelector('[data-viewer-passport]') || {}).textContent || null,
    visibleNodes: nodes.filter((node) => node.opacity === '1').map((node) => node.id),
    hiddenNodes: nodes.filter((node) => node.opacity !== '1').map((node) => node.id),
    nodes,
    edges: [...document.querySelectorAll('.viewer-stage .edge')].map((edge) => ({ id: edge.getAttribute('data-id'), opacity: edge.style.opacity })),
    mapRects: document.querySelectorAll('[data-map-id]').length,
    mapView: { x: view ? view.getAttribute('x') : null, width: view ? view.getAttribute('width') : null },
  };
})()`;

/** Build the report with the shipped CLI; returns the HTML and the checkout directory to remove afterwards. */
export function buildReport(workDir: string): { readonly html: string; readonly out: string } {
  for (const [path, content] of Object.entries(FIXTURE)) {
    const target = join(workDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  const checkout = join(workDir, 'checkout');
  mkdirSync(checkout, { recursive: true });
  for (const [path, content] of Object.entries(FIXTURE)) {
    const target = join(checkout, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  const out = join(workDir, 'tour.html');
  const env: NodeJS.ProcessEnv = { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' };
  const result = spawnSync(
    TSX,
    [
      'packages/cli/src/index.ts',
      'learn',
      '--directory',
      checkout,
      '--project-id',
      'viewer-gate',
      '--persona',
      'lead',
      '--format',
      'html',
      '--out',
      out,
    ],
    { cwd: ROOT, encoding: 'utf8', env, timeout: 120_000 },
  );
  if (result.status !== 0) {
    throw new Error(`learn --format html failed: ${result.stderr || result.stdout}`);
  }
  return { html: readFileSync(out, 'utf8'), out };
}

async function read(cdp: CdpConnection, sessionId: string): Promise<PageReading> {
  return evaluate<PageReading>(cdp, sessionId, READING);
}

async function navigate(cdp: CdpConnection, sessionId: string, url: string): Promise<void> {
  await cdp.send('Page.navigate', { url }, sessionId);
  await waitUntil(
    cdp,
    sessionId,
    "document.readyState === 'complete' && Boolean(document.querySelector('[data-viewer]'))",
    `viewer at ${url}`,
  );
}

async function hoverNode(cdp: CdpConnection, sessionId: string, id: string): Promise<void> {
  const point = await evaluate<{ x: number; y: number } | null>(
    cdp,
    sessionId,
    `(() => { const node = document.querySelector('.viewer-stage .node[data-id="${id}"] rect'); if (!node) return null; node.scrollIntoView({ block: 'center' }); const box = node.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`,
  );
  if (point === null) throw new Error(`hover target missing: ${id}`);
  await cdp.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseMoved', x: point.x, y: point.y },
    sessionId,
  );
}

/**
 * Run the gate. Every check is a measurement of the real page; the record keeps the verdicts and the exact counts
 * the budget and reproducibility claims rest on.
 */
export async function runViewerBrowserGate(
  options: ViewerGateOptions = {},
): Promise<ViewerGateRecord> {
  const executable =
    options.executable === undefined ? discoverChromiumExecutable() : options.executable;
  if (executable === null) {
    return {
      schema: 1,
      gate: 'DIAGRAM-VIEWER',
      status: 'skipped',
      skipReason: 'no Chromium/Chrome executable found (set CHROMIUM_EXECUTABLE or install Chrome)',
      browser: null,
      checks: {},
      consoleErrors: 0,
      externalRequests: 0,
      screenshots: [],
      reportBytes: null,
      reportSha256: null,
      viewerScriptBytes: null,
    };
  }
  const workDir = mkdtempSync(join(tmpdir(), 'viewer-gate-'));
  const screenshots: string[] = [];
  const checks: Record<string, boolean> = {};
  let consoleErrors = 0;
  let externalRequests = 0;
  let viewerScriptBytes: number | null = null;
  let report: { html: string; out: string };
  try {
    report = buildReport(workDir);
  } catch (error) {
    rmSync(workDir, { recursive: true, force: true });
    throw error;
  }
  const fileUrl = pathToFileURL(report.out).href;
  // **Normalise the one value that depends on where the checkout sits**: the tour fingerprints the graph by its
  // absolute paths, so the printed `graph <12 hex>` digest changes with the temp directory. Everything else — the
  // viewer markup, the script, the steps and their relative citations — is byte-identical run after run.
  const reportSha256 = createHash('sha256')
    .update(report.html.replace(/graph [0-9a-f]{12}/gu, 'graph <version>'))
    .digest('hex');
  const chrome = await launchChrome(executable, 'viewer-browser-gate-');
  try {
    const target = (await chrome.cdp.send('Target.createTarget', { url: 'about:blank' })) as {
      targetId: string;
    };
    const attached = (await chrome.cdp.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: true,
    })) as { sessionId: string };
    const sid = attached.sessionId;
    await chrome.cdp.send('Page.enable', {}, sid);
    await chrome.cdp.send('Runtime.enable', {}, sid);
    await chrome.cdp.send('Log.enable', {}, sid);
    await chrome.cdp.send('Network.enable', {}, sid);
    chrome.cdp.on('Runtime.exceptionThrown', (_params, session) => {
      if (session === sid) consoleErrors += 1;
    });
    chrome.cdp.on('Runtime.consoleAPICalled', (params, session) => {
      if (session === sid && params['type'] === 'error') consoleErrors += 1;
    });
    chrome.cdp.on('Log.entryAdded', (params, session) => {
      const entry = params['entry'] as { level?: unknown } | undefined;
      if (session === sid && entry?.level === 'error') consoleErrors += 1;
    });
    chrome.cdp.on('Network.requestWillBeSent', (params, session) => {
      const request = params['request'] as { url?: unknown } | undefined;
      if (session !== sid || typeof request?.url !== 'string') return;
      const url = request.url;
      if (!url.startsWith('file://') && !url.startsWith('data:')) externalRequests += 1;
    });
    await chrome.cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
      sid,
    );

    // 1 — rendered controls and initial state.
    await navigate(chrome.cdp, sid, fileUrl);
    const initial = await read(chrome.cdp, sid);
    const controls = await evaluate<{
      actions: string[];
      labels: string[];
      scriptBytes: number;
      executableScripts: number;
      exportHidden: boolean;
    }>(
      chrome.cdp,
      sid,
      `(() => {
        const buttons = [...document.querySelectorAll('[data-viewer-action]')];
        const scripts = [...document.querySelectorAll('script')].filter((script) => !script.getAttribute('type'));
        return {
          actions: buttons.map((button) => button.getAttribute('data-viewer-action')),
          labels: buttons.map((button) => button.getAttribute('aria-label') || button.textContent.trim()),
          scriptBytes: scripts.map((script) => script.textContent.length).reduce((a, b) => a + b, 0),
          executableScripts: scripts.length,
          exportHidden: Boolean(document.querySelector('[data-viewer-export]').hidden),
        };
      })()`,
    );
    const expectedActions = [
      'prev',
      'next',
      'play',
      'replay',
      'still',
      'path',
      'zoom-out',
      'fit',
      'zoom-in',
      'fullscreen',
      'theme',
      'export-svg',
      'export-png',
      'copy-link',
    ];
    checks['controls-rendered'] =
      controls.actions.length === 14 &&
      expectedActions.every((action, index) => controls.actions[index] === action) &&
      controls.labels.every((label) => label.trim().length > 0) &&
      initial !== null &&
      initial.status === `Step 1 of ${initial.steps}` &&
      initial.theme === 'paper' &&
      initial.still === 'false' &&
      initial.mapRects === initial.nodes.length;
    viewerScriptBytes = controls.scriptBytes;
    checks['budget-inline-script'] =
      controls.executableScripts === 1 && controls.scriptBytes <= VIEWER_SCRIPT_BUDGET;
    checks['export-panel-starts-hidden'] = controls.exportHidden === true;

    // 2 — step controls and latency.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="next"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer]').getAttribute('data-step') === '2'",
      'step 2',
    );
    const second = await read(chrome.cdp, sid);
    const latency = await evaluate<string | null>(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer]').getAttribute('data-last-step-ms')",
    );
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="prev"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer]').getAttribute('data-step') === '1'",
      'step 1',
    );
    const back = await read(chrome.cdp, sid);
    checks['step-next-and-back'] =
      initial !== null &&
      second !== null &&
      back !== null &&
      second.step === '2' &&
      second.status === `Step 2 of ${String(second.steps)}` &&
      second.visibleNodes.length > initial.visibleNodes.length &&
      back.visibleNodes.join(',') === initial.visibleNodes.join(',') &&
      back.hash === '';
    checks['step-latency'] = latency !== null && Number(latency) <= 50;

    // 3 — keyboard: step, replay, play/pause.
    await pressKey(chrome.cdp, sid, 'ArrowRight', 'ArrowRight', 39);
    const afterKey = await read(chrome.cdp, sid);
    await pressKey(chrome.cdp, sid, 'r', 'KeyR', 82);
    const afterReplay = await read(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="play"]');
    await sleep(2700);
    const playing = await read(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="play"]');
    await sleep(300);
    const paused = await read(chrome.cdp, sid);
    await sleep(700);
    const stillPaused = await read(chrome.cdp, sid);
    checks['keyboard-step-and-replay'] =
      afterKey?.step === '2' && afterReplay?.step === '1' && afterReplay.hash === '';
    checks['autoplay-advances-and-pauses'] =
      playing !== null &&
      paused !== null &&
      stillPaused !== null &&
      Number(playing.step) > 1 &&
      paused.step === stillPaused.step;

    // 4 — Still ends at the end frame with zero animations.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="still"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer]').getAttribute('data-still') === 'true'",
      'still on',
    );
    const still = await read(chrome.cdp, sid);
    const animations = await evaluate<number>(
      chrome.cdp,
      sid,
      'document.querySelector(".viewer-stage svg").getAnimations({ subtree: true }).length',
    );
    checks['still-ends-at-end-frame'] =
      still !== null && still.step === still.steps && still.still === 'true' && animations === 0;
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="still"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer]').getAttribute('data-still') === 'false'",
      'still off',
    );

    // 5 — hover trace: a node lights its incident edges and dims everything else.
    const hovered = await evaluate<{ id: string; edgeIds: string[] }>(
      chrome.cdp,
      sid,
      `(() => { const first = document.querySelectorAll('.viewer-stage .node')[0]; const id = first.getAttribute('data-id'); const edgeIds = [...document.querySelectorAll('.viewer-stage .edge')].filter((edge) => edge.getAttribute('data-from') === id || edge.getAttribute('data-to') === id).map((edge) => edge.getAttribute('data-id')); return { id, edgeIds }; })()`,
    );
    await hoverNode(chrome.cdp, sid, hovered.id);
    await waitUntil(
      chrome.cdp,
      sid,
      "(() => { const edge = document.querySelector('.viewer-stage .edge'); return edge && edge.style.opacity === '0.18' || [...document.querySelectorAll('.viewer-stage .edge')].some((e) => e.style.opacity === '0.18'); })()",
      'hover trace dims',
    );
    const traced = await read(chrome.cdp, sid);
    const litEdges =
      traced?.edges.filter((edge) => edge.opacity === '1').map((edge) => edge.id) ?? [];
    checks['hover-trace'] =
      traced !== null &&
      hovered.edgeIds.length > 0 &&
      hovered.edgeIds.every((id) => litEdges.includes(id)) &&
      traced.nodes.some((node) => node.opacity === '0.18');
    await chrome.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }, sid);
    await waitUntil(
      chrome.cdp,
      sid,
      '[...document.querySelectorAll(".viewer-stage .node")].every((node) => node.style.opacity === "1" || node.style.opacity === "0")',
      'hover cleared',
    );

    // 6 — passport opens on a node click and names its evidence.
    const evidenced = await evaluate<{
      id: string;
      label: string;
      file: string;
      line: number;
    } | null>(
      chrome.cdp,
      sid,
      `(() => { const data = JSON.parse(document.querySelector('[data-viewer-data]').textContent); const node = data.nodes.find((entry) => entry.evidence.length > 0); return node ? { id: node.id, label: node.label, file: node.evidence[0].filePath, line: node.evidence[0].line } : null; })()`,
    );
    if (evidenced === null) throw new Error('fixture has no node with evidence');
    // Bring every node into view first so the target is clickable at any step.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="still"]');
    await pointerClick(chrome.cdp, sid, `[data-map-id="${evidenced.id}"]`);
    await waitUntil(
      chrome.cdp,
      sid,
      `document.querySelector('[data-viewer]').getAttribute('data-focus') === '${evidenced.id}'`,
      'passport focus',
    );
    const passport = await read(chrome.cdp, sid);
    checks['passport-names-evidence'] =
      passport !== null &&
      passport.focus === evidenced.id &&
      passport.passport !== null &&
      passport.passport.includes(evidenced.label) &&
      passport.passport.includes(`${evidenced.file}:${evidenced.line}`);

    // 7 — path: pick two connected nodes and read the route; the play button walks the stops.
    const route = await evaluate<{ from: string; to: string } | null>(
      chrome.cdp,
      sid,
      `(() => { const data = JSON.parse(document.querySelector('[data-viewer-data]').textContent); const edge = data.edges[0]; const reach = (start) => { const seen = {}; const queue = [start]; while (queue.length) { const at = queue.shift(); for (const e of data.edges) { if (e.from === at && !seen[e.to]) { seen[e.to] = true; queue.push(e.to); } } } return Object.keys(seen); }; if (!edge) return null; const far = reach(edge.from).filter((id) => id !== edge.from).pop() || edge.to; return { from: edge.from, to: far }; })()`,
    );
    if (route === null) throw new Error('fixture diagram has no edges');
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="path"]');
    await evaluate<boolean>(
      chrome.cdp,
      sid,
      `(() => { const node = document.querySelector('.viewer-stage .node[data-id="${route.from}"]'); node.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; })()`,
    );
    await evaluate<boolean>(
      chrome.cdp,
      sid,
      `(() => { const node = document.querySelector('.viewer-stage .node[data-id="${route.to}"]'); node.dispatchEvent(new MouseEvent('click', { bubbles: true })); return true; })()`,
    );
    const pathState = await read(chrome.cdp, sid);
    const pathIds = (pathState?.path ?? '').split(',').filter((id) => id.length > 0);
    const pathClasses = await evaluate<{ nodes: number; edges: number }>(
      chrome.cdp,
      sid,
      `({ nodes: document.querySelectorAll('.viewer-stage .node.is-path').length, edges: document.querySelectorAll('.viewer-stage .edge.is-path').length })`,
    );
    checks['path-highlights-route'] =
      pathState !== null &&
      pathIds.length >= 2 &&
      pathIds[0] === route.from &&
      pathIds[pathIds.length - 1] === route.to &&
      pathState.route !== null &&
      pathState.route.includes('Route:') &&
      pathState.route.includes('stops') &&
      pathClasses.nodes === pathIds.length &&
      pathClasses.edges >= pathIds.length - 1;
    await evaluate<boolean>(
      chrome.cdp,
      sid,
      `(() => { const play = document.querySelector('[data-viewer-route] button'); if (!play) return false; play.click(); return true; })()`,
    );
    await sleep(1600);
    const walking = await read(chrome.cdp, sid);
    checks['path-walk-walks-stops'] = walking !== null && pathIds.includes(walking.focus ?? '');

    // 8 — lens: one kind only, with a counter that matches the DOM.
    // The kind is deliberately chosen inside the page and returned for the assertions: interpolating a DOM value
    // back into a script string would make the probe construct code from page text.
    const lensed = await evaluate<{
      kind: string;
      total: number;
      kindCount: number;
      visibleCount: number;
      visibleKinds: string[];
      countText: string;
    } | null>(
      chrome.cdp,
      sid,
      `(() => {
        const select = document.querySelector('[data-viewer-lens]');
        const option = [...select.options].find((entry) => entry.value !== 'all' && entry.value !== '');
        if (!option) return null;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        const nodes = [...document.querySelectorAll('.viewer-stage .node')];
        const visible = nodes.filter((node) => node.style.opacity === '1');
        return {
          kind: select.value,
          total: nodes.length,
          kindCount: nodes.filter((node) => node.getAttribute('data-kind') === select.value).length,
          visibleCount: visible.length,
          visibleKinds: [...new Set(visible.map((node) => node.getAttribute('data-kind')))],
          countText: document.querySelector('[data-viewer-lens-count]').textContent,
        };
      })()`,
    );
    if (lensed === null) throw new Error('fixture has no lens option');
    checks['lens-filters-and-counts'] =
      lensed.kindCount > 0 &&
      lensed.visibleCount > 0 &&
      lensed.visibleKinds.every((kind) => kind === lensed.kind) &&
      lensed.countText === `${String(lensed.visibleCount)} of ${String(lensed.total)} nodes`;
    await evaluate<boolean>(
      chrome.cdp,
      sid,
      `(() => { const select = document.querySelector('[data-viewer-lens]'); select.value = 'all'; select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );

    // 9 — minimap jumps and zoom / fit move the viewport rectangle.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="fit"]');
    const beforeMap = await read(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-map-id]');
    const afterMap = await read(chrome.cdp, sid);
    checks['minimap-jumps'] =
      beforeMap !== null &&
      afterMap !== null &&
      afterMap.mapRects === afterMap.nodes.length &&
      afterMap.zoom !== '1' &&
      afterMap.mapView.width !== beforeMap.mapView.width;
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="fit"]');
    const fitted = await read(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="zoom-in"]');
    const zoomed = await read(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="zoom-out"]');
    checks['zoom-and-fit'] =
      fitted !== null &&
      zoomed !== null &&
      fitted.zoom === '1' &&
      fitted.mapView.width === beforeMap?.mapView.width &&
      zoomed.zoom === '1.25';

    // 10 — fullscreen on the viewer element only.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="fullscreen"]');
    await waitUntil(chrome.cdp, sid, 'Boolean(document.fullscreenElement)', 'fullscreen');
    const fullscreenClass = await evaluate<string>(
      chrome.cdp,
      sid,
      "document.fullscreenElement ? document.fullscreenElement.className : ''",
    );
    checks['fullscreen-is-the-viewer'] = fullscreenClass.includes('diagram-viewer');
    await evaluate<boolean>(chrome.cdp, sid, 'document.exitFullscreen()', true);
    await waitUntil(chrome.cdp, sid, '!document.fullscreenElement', 'exit fullscreen');
    await sleep(50);

    // 11 — theme tokens swap on the SVG and the page.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="theme"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('.viewer-stage svg')?.getAttribute('data-theme') === 'ink'",
      'ink theme',
    );
    const ink = await evaluate<{ theme: string; background: string; documentBackground: string }>(
      chrome.cdp,
      sid,
      `(() => { const svg = document.querySelector('.viewer-stage svg'); return { theme: svg.getAttribute('data-theme'), background: svg.style.getPropertyValue('--paper'), documentBackground: getComputedStyle(document.documentElement).getPropertyValue('--paper') }; })()`,
    );
    checks['theme-switches-to-ink'] =
      ink.theme === 'ink' &&
      ink.background.trim() === '#14181d' &&
      ink.documentBackground.trim() === '#14181d';

    // 12 — export SVG: parses, carries citations in metadata, has no script.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="export-svg"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "!document.querySelector('[data-viewer-export]').hidden",
      'export panel',
    );
    const svgExport = await evaluate<{
      visible: boolean;
      length: number;
      parses: boolean;
      scripts: number;
      citations: number;
      evidenceCount: number;
      theme: string;
    }>(
      chrome.cdp,
      sid,
      `(() => {
        const text = document.querySelector('[data-viewer-export-svg]').value;
        const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
        const data = JSON.parse(document.querySelector('[data-viewer-data]').textContent);
        return {
          visible: !document.querySelector('[data-viewer-export]').hidden,
          length: text.length,
          parses: doc.querySelector('parsererror') === null && doc.documentElement.tagName === 'svg',
          scripts: doc.querySelectorAll('script').length,
          citations: doc.querySelectorAll('metadata citation').length,
          evidenceCount: data.nodes.reduce((total, node) => total + node.evidence.length, 0),
          theme: doc.documentElement.getAttribute('data-theme'),
        };
      })()`,
    );
    checks['export-svg-parses-with-citations'] =
      svgExport.visible &&
      svgExport.length > 1000 &&
      svgExport.parses &&
      svgExport.scripts === 0 &&
      svgExport.citations > 0 &&
      svgExport.citations === svgExport.evidenceCount &&
      svgExport.theme === 'ink';

    // 13 — export PNG: a 2x raster produced from the same frame.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="export-png"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer]').getAttribute('data-export-png') === 'ready'",
      'png ready',
      10_000,
    );
    const png = await evaluate<{ src: string; width: number; height: number }>(
      chrome.cdp,
      sid,
      `(() => { const image = document.querySelector('[data-viewer-export-png]'); return { src: image.src.slice(0, 32), width: image.naturalWidth, height: image.naturalHeight }; })()`,
    );
    checks['export-png-is-a-raster'] =
      png.src.startsWith('data:image/png;base64,') && png.width > 100 && png.height > 50;

    // 14 — copy link holds the whole state.
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="copy-link"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer-link]').value.includes('theme=ink')",
      'state link',
    );
    const link = await evaluate<string>(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer-link]').value",
    );
    checks['link-carries-the-state'] =
      link.startsWith(`${fileUrl}#`) && link.includes('theme=ink') && /(?:#|&)step=\d+/u.test(link);

    // 15 — screenshots (optional) of the state a reader sees.
    if (options.screenshotDir !== undefined) {
      mkdirSync(options.screenshotDir, { recursive: true });
      const paperShot = join(options.screenshotDir, 'viewer-ink.png');
      await captureScreenshot(chrome.cdp, sid, paperShot);
      screenshots.push('viewer-ink.png');
      await pointerClick(chrome.cdp, sid, '[data-viewer-action="theme"]');
      await pointerClick(chrome.cdp, sid, '[data-viewer-action="replay"]');
      await sleep(300);
      const paperShot2 = join(options.screenshotDir, 'viewer-paper.png');
      await captureScreenshot(chrome.cdp, sid, paperShot2);
      screenshots.push('viewer-paper.png');
    }

    // 16 — deep link: restore state on load and after reload.
    const deep = `${fileUrl}#step=2&focus=${evidenced.id}&lens=${lensed.kind}&theme=ink`;
    await navigate(chrome.cdp, sid, deep);
    const restored = await read(chrome.cdp, sid);
    await chrome.cdp.send('Page.reload', {}, sid);
    await waitUntil(
      chrome.cdp,
      sid,
      "document.readyState === 'complete' && Boolean(document.querySelector('[data-viewer]')) && document.querySelector('[data-viewer]').getAttribute('data-step') === '2'",
      'deep link after reload',
    );
    const reloaded = await read(chrome.cdp, sid);
    checks['deep-link-restores-and-reloads'] =
      restored !== null &&
      reloaded !== null &&
      restored.step === '2' &&
      reloaded.step === '2' &&
      reloaded.focus === evidenced.id &&
      reloaded.lens === lensed.kind &&
      reloaded.theme === 'ink' &&
      reloaded.passport !== null &&
      reloaded.passport.includes(evidenced.label) &&
      reloaded.hash.includes('step=2');

    // 17 — reduced motion: the end frame, zero animations.
    await chrome.cdp.send(
      'Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] },
      sid,
    );
    await navigate(chrome.cdp, sid, fileUrl);
    await sleep(150);
    const reduced = await read(chrome.cdp, sid);
    const reducedAnimations = await evaluate<number>(
      chrome.cdp,
      sid,
      'document.querySelector(".viewer-stage svg").getAnimations({ subtree: true }).length',
    );
    checks['reduced-motion-ends-still'] =
      reduced !== null &&
      reduced.step === reduced.steps &&
      reduced.still === 'true' &&
      reducedAnimations === 0;
    await chrome.cdp.send('Emulation.setEmulatedMedia', { features: [] }, sid);

    // 18 — no console errors, no external requests.
    checks['no-console-errors'] = consoleErrors === 0;
    checks['no-external-requests'] = externalRequests === 0;
    // 19 — the page is one self-contained file, so a report bytes figure is worth committing.
    checks['report-self-contained'] =
      !report.html.includes('<script src') && !report.html.includes('<link ');
  } finally {
    await closeChrome(chrome);
    rmSync(workDir, { recursive: true, force: true });
  }

  return {
    schema: 1,
    gate: 'DIAGRAM-VIEWER',
    status: Object.values(checks).every(Boolean) ? 'pass' : 'fail',
    browser: { name: chrome.browser.name, version: chrome.browser.version },
    checks,
    consoleErrors,
    externalRequests,
    screenshots,
    reportBytes: Buffer.byteLength(report.html, 'utf8'),
    reportSha256,
    viewerScriptBytes,
  };
}

/** The fields two records must share: everything but the browser build string and the screenshots. */
export function comparable(record: ViewerGateRecord): string {
  return JSON.stringify({
    status: record.status,
    checks: record.checks,
    consoleErrors: record.consoleErrors,
    externalRequests: record.externalRequests,
    reportBytes: record.reportBytes,
    reportSha256: record.reportSha256,
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const screenshotIndex = args.indexOf('--screenshots');
  const record = await runViewerBrowserGate(
    screenshotIndex >= 0 ? { screenshotDir: args[screenshotIndex + 1] } : {},
  );
  if (args.includes('--write'))
    writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  if (args.includes('--json')) {
    process.stdout.write(`${JSON.stringify(record)}\n`);
    return;
  }
  const passed = Object.values(record.checks).filter(Boolean).length;
  const total = Object.keys(record.checks).length;
  console.log(
    record.status === 'skipped'
      ? `SKIPPED: ${String(record.skipReason)}`
      : `${record.status.toUpperCase()} ${String(passed)}/${String(total)} checks · console errors ${String(record.consoleErrors)} · external requests ${String(record.externalRequests)}`,
  );
  if (record.status === 'fail') process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
