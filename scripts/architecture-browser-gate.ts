// @code-analyzer — the G5 browser gate: the architecture explorer in a real Chromium at four viewports
//
// **A layout claim made in Node is not a layout measurement.** The explorer's HTML renderer is deterministic, but
// whether the page overflows, lets a panel run off the viewport, overlaps diagram nodes or drops a drill-down click
// can only be answered by a browser. This script launches Chromium through the DevTools protocol (no new runtime
// dependency: Node 22 has `fetch` and `WebSocket`), opens the page rendered for the real two-repository fixture at
// every viewport in `ARCHITECTURE_VIEWPORTS`, measures the geometry, clicks through the drill-down with real
// pointer events, and hands the observations to the pure policy in `architecture-viewport.ts`.
//
// **A missing browser is SKIPPED, never PASS.** If no Chromium/Chrome executable is found (check
// `CHROMIUM_EXECUTABLE`, `CHROME_BIN`, `PLAYWRIGHT_CHROMIUM_EXECUTABLE`, the Playwright browser cache and standard
// install paths) the record says `skipped` with a reason and exit code 0; the check mode reports the committed
// record and never claims the gate passed in this run.
//
// **Usage**
//
//     pnpm arch:browser-gate         # check the committed record against a live measurement
//     pnpm arch:browser-gate:write   # regenerate benchmarks/architecture-browser-gate.json deliberately
//     tsx scripts/architecture-browser-gate.ts --json                    # print the live record
//     tsx scripts/architecture-browser-gate.ts --screenshots <dir>        # also save one PNG per viewport

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  buildArchitectureExplorer,
  renderArchitectureExplorerHtml,
  type CrossRepoTopologyLike,
} from '../packages/intelligence/src/architecture/architecture-explorer.js';
import {
  ARCHITECTURE_VIEWPORTS,
  browserGateComparable,
  summarizeBrowserGate,
  type ArchitectureBrowserGateRecord,
  type ArchitectureViewportObservation,
} from '../packages/intelligence/src/architecture/architecture-viewport.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(HERE, '../tests/fixtures/cross-repo-coordination-real.json');
const RECORD = resolve(HERE, '../benchmarks/architecture-browser-gate.json');

export interface DiscoverOptions {
  readonly exists?: (path: string) => boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly readDirectory?: (path: string) => readonly string[];
}

/**
 * Find a Chromium-family executable: explicit environment overrides first, then standard install locations, then
 * the newest Playwright browser cache entry. Returns null when nothing is installed.
 */
export function discoverChromiumExecutable(options: DiscoverOptions = {}): string | null {
  const exists = options.exists ?? existsSync;
  const env = options.env ?? process.env;
  const home = options.homeDir ?? homedir();
  const readDirectory =
    options.readDirectory ??
    ((path: string): readonly string[] => {
      try {
        return readdirSync(path);
      } catch {
        return [];
      }
    });

  for (const key of ['CHROMIUM_EXECUTABLE', 'CHROME_BIN', 'PLAYWRIGHT_CHROMIUM_EXECUTABLE']) {
    const value = env[key];
    if (typeof value === 'string' && value.trim() !== '' && exists(value)) return value;
  }

  const standard = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  for (const candidate of standard) {
    if (exists(candidate)) return candidate;
  }

  const cacheRoots = [
    env['PLAYWRIGHT_BROWSERS_PATH'],
    join(home, '.cache', 'ms-playwright'),
    join(home, 'Library', 'Caches', 'ms-playwright'),
  ].filter((value): value is string => typeof value === 'string' && value !== '');
  for (const root of cacheRoots) {
    let entries: readonly string[];
    try {
      entries = readDirectory(root);
    } catch {
      continue;
    }
    const versions = [...entries]
      .filter(
        (entry) => entry.startsWith('chromium-') || entry.startsWith('chromium_headless_shell-'),
      )
      .sort((left, right) => {
        const leftRank = left.startsWith('chromium-') ? 1 : 0;
        const rightRank = right.startsWith('chromium-') ? 1 : 0;
        return leftRank === rightRank ? right.localeCompare(left) : rightRank - leftRank;
      });
    for (const version of versions) {
      for (const relative of [
        'chrome-linux64/chrome',
        'chrome-linux/chrome',
        'chrome-headless-shell-linux64/chrome-headless-shell',
      ]) {
        const candidate = join(root, version, relative);
        if (exists(candidate)) return candidate;
      }
    }
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

interface DevToolsInfo {
  readonly webSocketDebuggerUrl: string;
  readonly browser: string;
}

/**
 * Read the debugging port Chromium chose for `--remote-debugging-port=0` from its stderr.
 *
 * **A pre-picked port is a race, not a choice.** Probing a free port and closing the probe before
 * the browser binds it let two browser gates running side by side (or any other process) take the
 * same port, and the loser never opened its DevTools endpoint. Letting Chromium pick and printing
 * its choice removes the race; the captured stderr also names the exit code if the browser dies.
 */
async function waitForDevToolsPort(
  child: ChildProcess,
  readStderr: () => string,
  timeoutMs = 30_000,
): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = /DevTools listening on ws:\/\/[^/]+?:(\d+)\//.exec(readStderr());
    if (match) return Number(match[1]);
    if (child.exitCode !== null) {
      throw new Error(
        `Chromium exited with code ${String(child.exitCode)}: ${readStderr().slice(-2_000)}`,
      );
    }
    await sleep(50);
  }
  throw new Error(`Chromium DevTools endpoint did not become ready: ${readStderr().slice(-2_000)}`);
}

async function waitForDevTools(port: number, timeoutMs = 20_000): Promise<DevToolsInfo> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/json/version`);
      if (response.ok) {
        const body = (await response.json()) as {
          webSocketDebuggerUrl?: unknown;
          Browser?: unknown;
        };
        if (typeof body.webSocketDebuggerUrl === 'string' && typeof body.Browser === 'string') {
          return { webSocketDebuggerUrl: body.webSocketDebuggerUrl, browser: body.Browser };
        }
      }
    } catch {
      // Chromium has not opened its debugging port yet.
    }
    await sleep(100);
  }
  throw new Error('Chromium DevTools endpoint did not become ready');
}

type EventHandler = (params: Record<string, unknown>, sessionId: string | undefined) => void;

class CdpConnection {
  private readonly socket: WebSocket;
  private readonly pending = new Map<
    number,
    {
      readonly resolveValue: (value: unknown) => void;
      readonly rejectValue: (error: Error) => void;
    }
  >();
  private readonly handlers = new Map<string, EventHandler[]>();
  private nextId = 1;

  constructor(url: string) {
    this.socket = new WebSocket(url);
  }

  async open(): Promise<void> {
    await new Promise<void>((resolveOpen, rejectOpen) => {
      this.socket.addEventListener('open', () => resolveOpen(), { once: true });
      this.socket.addEventListener(
        'error',
        () => rejectOpen(new Error('DevTools socket failed to open')),
        {
          once: true,
        },
      );
    });
    this.socket.addEventListener('message', (event) => {
      this.receive(typeof event.data === 'string' ? event.data : String(event.data));
    });
  }

  private receive(raw: string): void {
    const message = JSON.parse(raw) as {
      id?: unknown;
      method?: unknown;
      params?: unknown;
      result?: unknown;
      error?: { message?: string };
      sessionId?: unknown;
    };
    if (typeof message.id === 'number') {
      const waiter = this.pending.get(message.id);
      if (waiter === undefined) return;
      this.pending.delete(message.id);
      if (typeof message.error === 'object' && message.error !== null) {
        waiter.rejectValue(new Error(message.error.message ?? 'DevTools command failed'));
      } else {
        waiter.resolveValue(message.result);
      }
      return;
    }
    if (typeof message.method === 'string') {
      const handlers = this.handlers.get(message.method) ?? [];
      const params =
        typeof message.params === 'object' && message.params !== null
          ? (message.params as Record<string, unknown>)
          : {};
      const sessionId = typeof message.sessionId === 'string' ? message.sessionId : undefined;
      for (const handler of handlers) handler(params, sessionId);
    }
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolveSend, rejectSend) => {
      this.pending.set(id, { resolveValue: resolveSend, rejectValue: rejectSend });
      this.socket.send(
        JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }),
      );
    });
  }

  on(method: string, handler: EventHandler): void {
    const list = this.handlers.get(method) ?? [];
    list.push(handler);
    this.handlers.set(method, list);
  }

  close(): void {
    this.socket.close();
  }
}

interface ChromeProcess {
  readonly child: ChildProcess;
  readonly profile: string;
  readonly cdp: CdpConnection;
  readonly browser: { readonly name: string; readonly version: string };
  readonly documentUrl: string;
}

async function launchChrome(executable: string, html: string): Promise<ChromeProcess> {
  const profile = mkdtempSync(join(tmpdir(), 'arch-browser-gate-'));
  const htmlPath = join(profile, 'architecture-explorer.html');
  writeFileSync(htmlPath, html, 'utf8');
  const documentUrl = pathToFileURL(htmlPath).href;
  let stderr = '';
  const child = spawn(
    executable,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-8_192);
  });
  try {
    const port = await waitForDevToolsPort(child, () => stderr);
    const info = await waitForDevTools(port);
    const cdp = new CdpConnection(info.webSocketDebuggerUrl);
    await cdp.open();
    const [name, version] = info.browser.includes('/')
      ? info.browser.split('/', 2)
      : ['Chrome', info.browser];
    return {
      child,
      profile,
      cdp,
      browser: { name: name ?? 'Chrome', version: version ?? info.browser },
      documentUrl,
    };
  } catch (error) {
    child.kill('SIGKILL');
    rmSync(profile, { recursive: true, force: true });
    throw error;
  }
}

async function evaluate<T>(
  cdp: CdpConnection,
  sessionId: string,
  expression: string,
  awaitPromise = false,
): Promise<T> {
  const response = (await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise, returnByValue: true },
    sessionId,
  )) as {
    result?: { value?: unknown };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  };
  if (response.exceptionDetails !== undefined) {
    throw new Error(
      `page evaluation failed: ${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? 'unknown error'}`,
    );
  }
  return response.result?.value as T;
}

async function waitFrames(cdp: CdpConnection, sessionId: string): Promise<void> {
  await evaluate(
    cdp,
    sessionId,
    'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
    true,
  );
}

async function waitForPage(
  cdp: CdpConnection,
  sessionId: string,
  documentUrl: string,
): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const ready = await evaluate<boolean>(
      cdp,
      sessionId,
      `document.readyState === 'complete' && ${JSON.stringify(documentUrl)} === location.href && document.querySelectorAll('#diagram g.node').length > 0`,
    );
    if (ready) {
      await evaluate(
        cdp,
        sessionId,
        'document.fonts ? document.fonts.ready.then(() => true) : Promise.resolve(true)',
        true,
      );
      await waitFrames(cdp, sessionId);
      return;
    }
    await sleep(50);
  }
  throw new Error('timed out waiting for the architecture explorer page to render');
}

const MEASURE_SCRIPT = `(() => {
  const vw = window.innerWidth;
  let panelOverflow = 0;
  for (const selector of ['header', '.toolbar', '#inspector', '.panel-card']) {
    for (const element of document.querySelectorAll(selector)) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      panelOverflow = Math.max(panelOverflow, box.right - vw, -box.left);
    }
  }
  const rects = [...document.querySelectorAll('#diagram g.node rect')].map((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  });
  const zeroSizedNodes = rects.filter((box) => box.width === 0 || box.height === 0).length;
  let overlappingNodePairs = 0;
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      if (
        a.x < b.x + b.width - 0.5 &&
        b.x < a.x + a.width - 0.5 &&
        a.y < b.y + b.height - 0.5 &&
        b.y < a.y + a.height - 0.5
      ) {
        overlappingNodePairs += 1;
      }
    }
  }
  return {
    pageScrollWidth: document.documentElement.scrollWidth,
    innerWidth: vw,
    panelOverflow: Math.ceil(Math.max(0, panelOverflow)),
    nodeCount: rects.length,
    overlappingNodePairs,
    zeroSizedNodes,
  };
})()`;

interface Measurement {
  readonly pageScrollWidth: number;
  readonly innerWidth: number;
  readonly panelOverflow: number;
  readonly nodeCount: number;
  readonly overlappingNodePairs: number;
  readonly zeroSizedNodes: number;
}

async function drillWithPointer(cdp: CdpConnection, sessionId: string): Promise<number> {
  let previousDepth = 1;
  for (let step = 0; step < 3; step += 1) {
    const target = await evaluate<{ x: number; y: number } | null>(
      cdp,
      sessionId,
      `(() => {
        const node = document.querySelector('#diagram g.node.expandable');
        if (!node) return null;
        node.scrollIntoView({ block: 'center', inline: 'center' });
        const box = node.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      })()`,
    );
    if (target === null) break;
    const hit = await evaluate<boolean>(
      cdp,
      sessionId,
      `(() => {
        const element = document.elementFromPoint(${String(target.x)}, ${String(target.y)});
        return Boolean(element && element.closest && element.closest('#diagram g.node'));
      })()`,
    );
    if (!hit) break;
    await cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mousePressed', x: target.x, y: target.y, button: 'left', clickCount: 1 },
      sessionId,
    );
    await cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', clickCount: 1 },
      sessionId,
    );
    await waitFrames(cdp, sessionId);
    const depth = await evaluate<number>(
      cdp,
      sessionId,
      "document.querySelectorAll('#breadcrumb .crumb').length",
    );
    if (depth <= previousDepth) break;
    previousDepth = depth;
  }
  return previousDepth;
}

export interface BrowserGateOptions {
  readonly executable?: string | null;
  readonly screenshotDir?: string;
}

export async function runBrowserGate(
  options: BrowserGateOptions = {},
): Promise<ArchitectureBrowserGateRecord> {
  const executable =
    options.executable === undefined ? discoverChromiumExecutable() : options.executable;
  if (executable === null) {
    return summarizeBrowserGate({
      browser: null,
      observations: [],
      skipReason: 'no Chromium/Chrome executable found (set CHROMIUM_EXECUTABLE or install Chrome)',
    });
  }

  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { topology: CrossRepoTopologyLike };
  const model = buildArchitectureExplorer(fixture.topology, { systemName: 'pallets' });
  const html = renderArchitectureExplorerHtml(model, { title: 'Architecture browser gate' });
  const chrome = await launchChrome(executable, html);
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

    let consoleErrors = 0;
    let requests: string[] = [];
    chrome.cdp.on('Runtime.exceptionThrown', (_params, eventSession) => {
      if (eventSession === sessionId) consoleErrors += 1;
    });
    chrome.cdp.on('Runtime.consoleAPICalled', (params, eventSession) => {
      if (eventSession === sessionId && params['type'] === 'error') consoleErrors += 1;
    });
    chrome.cdp.on('Log.entryAdded', (params, eventSession) => {
      const entry = params['entry'] as { level?: unknown } | undefined;
      if (eventSession === sessionId && entry?.level === 'error') consoleErrors += 1;
    });
    chrome.cdp.on('Network.requestWillBeSent', (params, eventSession) => {
      const request = params['request'] as { url?: unknown } | undefined;
      if (eventSession === sessionId && typeof request?.url === 'string')
        requests.push(request.url);
    });

    const observations: ArchitectureViewportObservation[] = [];
    for (const viewport of ARCHITECTURE_VIEWPORTS) {
      await chrome.cdp.send(
        'Emulation.setDeviceMetricsOverride',
        {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: viewport.width < 600,
        },
        sessionId,
      );
      await chrome.cdp.send(
        'Emulation.setTouchEmulationEnabled',
        { enabled: viewport.width < 600, maxTouchPoints: 1 },
        sessionId,
      );
      consoleErrors = 0;
      requests = [];
      await chrome.cdp.send('Page.navigate', { url: chrome.documentUrl }, sessionId);
      await waitForPage(chrome.cdp, sessionId, chrome.documentUrl);
      const measured = await evaluate<Measurement>(chrome.cdp, sessionId, MEASURE_SCRIPT);
      if (options.screenshotDir !== undefined) {
        const shot = (await chrome.cdp.send(
          'Page.captureScreenshot',
          { format: 'png' },
          sessionId,
        )) as { data?: string };
        if (typeof shot.data === 'string') {
          writeFileSync(
            join(options.screenshotDir, `r283-${viewport.name}.png`),
            Buffer.from(shot.data, 'base64'),
          );
        }
      }
      const drillDepth = await drillWithPointer(chrome.cdp, sessionId);
      const externalRequests = new Set(
        requests.filter((url) => url !== chrome.documentUrl && url !== 'about:blank'),
      ).size;
      observations.push({
        name: viewport.name,
        width: viewport.width,
        height: viewport.height,
        pageScrollWidth: measured.pageScrollWidth,
        innerWidth: measured.innerWidth,
        panelOverflow: measured.panelOverflow,
        nodeCount: measured.nodeCount,
        overlappingNodePairs: measured.overlappingNodePairs,
        zeroSizedNodes: measured.zeroSizedNodes,
        drillDepth,
        consoleErrors,
        externalRequests,
      });
    }
    return summarizeBrowserGate({ browser: chrome.browser, observations });
  } finally {
    chrome.cdp.close();
    chrome.child.kill('SIGKILL');
    await new Promise<void>((resolveExit) => {
      if (chrome.child.exitCode !== null || chrome.child.signalCode !== null) {
        resolveExit();
        return;
      }
      const timer = setTimeout(resolveExit, 2_000);
      chrome.child.once('exit', () => {
        clearTimeout(timer);
        resolveExit();
      });
    });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmSync(chrome.profile, { recursive: true, force: true });
        break;
      } catch {
        await sleep(50);
      }
    }
  }
}

function readCommittedRecord(): ArchitectureBrowserGateRecord {
  const parsed = JSON.parse(readFileSync(RECORD, 'utf8')) as ArchitectureBrowserGateRecord;
  if (parsed.schema !== 1 || parsed.gate !== 'G5' || !Array.isArray(parsed.viewports)) {
    throw new Error('committed architecture browser gate record is malformed');
  }
  return parsed;
}

function summaryLine(record: ArchitectureBrowserGateRecord): string {
  return (
    `status=${record.status} viewports=${String(record.summary.viewportsChecked)} ` +
    `issues=${String(record.summary.issues)} drillDepthMin=${String(record.summary.drillDepthMin)} ` +
    `overlapping=${String(record.summary.overlappingNodePairs)} consoleErrors=${String(record.summary.consoleErrors)}`
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const json = args.includes('--json');
  const screenshotIndex = args.indexOf('--screenshots');
  const screenshotDir = screenshotIndex >= 0 ? args[screenshotIndex + 1] : undefined;
  const record = await runBrowserGate(screenshotDir === undefined ? {} : { screenshotDir });

  if (json) {
    process.stdout.write(`${JSON.stringify(record)}\n`);
    process.exitCode = record.status === 'fail' ? 1 : 0;
    return;
  }
  if (write) {
    writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    process.stdout.write(`${summaryLine(record)}\n`);
    process.exitCode = record.status === 'fail' ? 1 : 0;
    return;
  }
  if (record.status === 'skipped') {
    const committed = readCommittedRecord();
    process.stdout.write(
      `${summaryLine(record)} committed=${committed.status} reason=${String(record.skipReason)}\n`,
    );
    return;
  }
  const committed = readCommittedRecord();
  if (
    record.status === 'fail' ||
    browserGateComparable(committed) !== browserGateComparable(record)
  ) {
    process.stderr.write(
      `architecture browser gate drifted from ${RECORD}\ncommitted: ${browserGateComparable(committed)}\n` +
        `measured:  ${browserGateComparable(record)}\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${summaryLine(record)}\n`);
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && resolve(invokedPath) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
