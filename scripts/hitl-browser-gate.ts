// @code-analyzer — HITL review browser gate: the inline review surface in a real Chromium
//
// The HITL panel is a real React view backed by the real server routes. This gate builds the web
// bundle, starts the real HTTP server with a HITL fixture (a review task with a diff, an external
// annotation and a second queued task), serves the bundle through the same origin, drives Chromium
// through the DevTools protocol, clicks lines, adds an annotation, sends feedback and measures the
// layout at desktop and phone widths. No browser means SKIPPED, never PASS.
//
// Usage:
//   tsx scripts/hitl-browser-gate.ts --json
//   tsx scripts/hitl-browser-gate.ts --screenshots <dir>

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ToolRegistry } from '../packages/mcp/src/index.js';
import { createServer } from '../packages/server/src/http-server.js';
import { HitlService } from '../packages/server/src/hitl/service.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WEB_DIR = join(ROOT, 'packages', 'web');
const WEB_DIST = join(WEB_DIR, 'dist');

export interface HitlBrowserGateRecord {
  readonly schema: 1;
  readonly gate: 'HITL-REVIEW';
  readonly status: 'pass' | 'fail' | 'skipped';
  readonly skipReason: string | null;
  readonly browser: { readonly name: string; readonly version: string } | null;
  readonly checks: Record<string, boolean>;
  readonly consoleErrors: number;
  readonly externalRequests: number;
  readonly screenshots: string[];
  readonly diagnostics?: Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function discoverChromiumExecutable(): string | null {
  const env = process.env;
  for (const key of ['CHROMIUM_EXECUTABLE', 'CHROME_BIN', 'PLAYWRIGHT_CHROMIUM_EXECUTABLE']) {
    const value = env[key];
    if (typeof value === 'string' && value.trim() !== '' && existsSync(value)) return value;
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
    if (existsSync(candidate)) return candidate;
  }
  const cacheRoots = [
    env['PLAYWRIGHT_BROWSERS_PATH'],
    join(homedir(), '.cache', 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
  ].filter((value): value is string => typeof value === 'string' && value !== '');
  for (const root of cacheRoots) {
    let entries: readonly string[];
    try {
      entries = readdirSync(root);
    } catch {
      continue;
    }
    const versions = entries
      .filter(
        (entry) => entry.startsWith('chromium-') || entry.startsWith('chromium_headless_shell-'),
      )
      .sort()
      .reverse();
    for (const version of versions) {
      for (const relative of [
        'chrome-linux64/chrome',
        'chrome-linux/chrome',
        'chrome-headless-shell-linux64/chrome-headless-shell',
      ]) {
        const candidate = join(root, version, relative);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

interface DevToolsInfo {
  readonly webSocketDebuggerUrl: string;
  readonly browser: string;
}

/**
 * Read the debugging port Chromium chose for `--remote-debugging-port=0` from its stderr.
 *
 * A pre-picked port can be taken by another browser gate or test between the probe and the bind;
 * letting Chromium pick removes that race, and the captured stderr names the exit code if it dies.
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
    { resolveValue: (value: unknown) => void; rejectValue: (error: Error) => void }
  >();
  private readonly handlers = new Map<string, EventHandler[]>();
  private nextId = 1;

  constructor(url: string) {
    this.socket = new WebSocket(url);
  }

  async open(): Promise<void> {
    await new Promise<void>((resolveOpen, rejectOpen) => {
      this.socket.addEventListener('open', () => resolveOpen(), { once: true });
      this.socket.addEventListener('error', () => rejectOpen(new Error('DevTools socket failed')), {
        once: true,
      });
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
      `page evaluation failed: ${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? 'unknown'}`,
    );
  }
  return response.result?.value as T;
}

async function pointerClick(
  cdp: CdpConnection,
  sessionId: string,
  selector: string,
): Promise<void> {
  const target = await evaluate<{ x: number; y: number } | null>(
    cdp,
    sessionId,
    `(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      element.scrollIntoView({ block: 'center', inline: 'center' });
      const box = element.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    })()`,
  );
  if (target === null) throw new Error(`click target not found: ${selector}`);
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
}

async function waitUntil(
  cdp: CdpConnection,
  sessionId: string,
  expression: string,
  description: string,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await evaluate<boolean>(cdp, sessionId, `Boolean(${expression})`).catch(() => false);
    if (ok) return;
    await sleep(75);
  }
  throw new Error(`timed out waiting for ${description}`);
}

async function captureScreenshot(
  cdp: CdpConnection,
  sessionId: string,
  file: string,
): Promise<void> {
  const shot = (await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)) as {
    data?: string;
  };
  if (typeof shot.data !== 'string') throw new Error('screenshot payload missing');
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

function buildWebBundle(): void {
  const vite = join(WEB_DIR, 'node_modules', '.bin', 'vite');
  const result = spawnSync(vite, ['build'], { cwd: WEB_DIR, encoding: 'utf8', timeout: 120_000 });
  if (result.status !== 0) {
    throw new Error(`web build failed: ${result.stderr || result.stdout}`);
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

async function startFixtureServer(): Promise<{
  origin: string;
  service: HitlService;
  close: () => Promise<void>;
}> {
  const service = new HitlService();
  service.openReviewTask({
    task: {
      id: 'hitl-demo',
      kind: 'artifact-review',
      title: 'Review refund calculation',
      revision: 1,
      requestedBy: 'agent:planner',
      at: 1_700_000_000_000,
      prompt: { instruction: 'Review the refund change and answer inline.' },
    },
    files: [
      {
        path: 'src/refund.ts',
        role: 'changed',
        before:
          'export function refund(amount: number) {\n  return amount * 2;\n}\n\nexport const currency = "USD";\n',
        after:
          'export function refund(amount: number) {\n  return amount;\n}\n\nexport const currency = "USD";\n',
      },
      {
        path: 'src/refund.test.ts',
        role: 'added',
        before: null,
        after:
          'import { refund } from "./refund";\n\nexport function testRefund() {\n  return refund(10) === 10;\n}\n',
      },
    ],
  });
  service.reviews.addExternalAnnotation('hitl-demo', {
    path: 'src/refund.ts',
    startLine: 2,
    endLine: 2,
    body: 'Linter: the previous multiplier was dead code in this branch.',
    source: 'eslint',
    at: 1_700_000_001_000,
  });
  service.openReviewTask({
    task: {
      id: 'hitl-queued',
      kind: 'artifact-review',
      title: 'Review release notes',
      revision: 2,
      requestedBy: 'agent:writer',
      at: 1_700_000_002_000,
      prompt: { instruction: 'Confirm the release notes before publishing.' },
    },
    files: [
      {
        path: 'docs/release-notes.md',
        role: 'modified',
        before: '# Release notes\n\n- Fixed refund rounding.\n',
        after: '# Release notes\n\n- Fixed refund rounding.\n- Added HITL review API.\n',
      },
    ],
  });

  const registry = new ToolRegistry();
  registry.register(
    'index_status',
    'Fixture index status for the dashboard shell',
    {},
    async () => ({
      content: [{ type: 'text', text: JSON.stringify({ nodes: 0, edges: 0, files: 0 }) }],
    }),
    'all',
    'read',
  );
  const api = await createServer({
    registry,
    hitl: service,
    config: {
      port: 0,
      host: '127.0.0.1',
      logging: { enabled: false, level: 'silent', includeBody: false, pretty: false },
    },
  });
  await api.start();
  const address = (
    api.app as { server: { address(): { port: number } | string | null } }
  ).server.address();
  const apiPort = typeof address === 'object' && address !== null ? address.port : 0;

  const sockets = new Set<{ destroy(): void }>();
  const webServer = createHttpServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      const proxy = httpRequest(
        {
          hostname: '127.0.0.1',
          port: apiPort,
          path: `${url.pathname}${url.search}`,
          method: request.method ?? 'GET',
          headers: { ...request.headers, host: `127.0.0.1:${String(apiPort)}` },
        },
        (upstream) => {
          response.writeHead(upstream.statusCode ?? 502, upstream.headers);
          upstream.pipe(response);
        },
      );
      proxy.on('error', () => {
        if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'text/plain' });
        response.end('upstream failed');
      });
      response.on('close', () => proxy.destroy());
      request.pipe(proxy);
      return;
    }
    const relative = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (relative.includes('..')) {
      response.writeHead(403);
      response.end('forbidden');
      return;
    }
    const file = join(WEB_DIST, decodeURIComponent(relative));
    if (!existsSync(file)) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(readFileSync(file));
  });
  webServer.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolveListen) => webServer.listen(0, '127.0.0.1', resolveListen));
  const webAddress = webServer.address();
  const webPort = typeof webAddress === 'object' && webAddress !== null ? webAddress.port : 0;
  return {
    origin: `http://127.0.0.1:${String(webPort)}`,
    service,
    close: async () => {
      webServer.closeAllConnections?.();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolveClose) => webServer.close(() => resolveClose()));
      await api.stop();
    },
  };
}

interface ChromeProcess {
  readonly child: ChildProcess;
  readonly profile: string;
  readonly cdp: CdpConnection;
  readonly browser: { name: string; version: string };
}

async function launchChrome(executable: string): Promise<ChromeProcess> {
  const profile = mkdtempSync(join(tmpdir(), 'hitl-browser-gate-'));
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
    };
  } catch (error) {
    child.kill('SIGKILL');
    rmSync(profile, { recursive: true, force: true });
    throw error;
  }
}

export interface HitlBrowserGateOptions {
  readonly executable?: string | null;
  readonly screenshotDir?: string;
  readonly skipBuild?: boolean;
}

export async function runHitlBrowserGate(
  options: HitlBrowserGateOptions = {},
): Promise<HitlBrowserGateRecord> {
  const executable =
    options.executable === undefined ? discoverChromiumExecutable() : options.executable;
  if (executable === null) {
    return {
      schema: 1,
      gate: 'HITL-REVIEW',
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
    debug('building web bundle');
    buildWebBundle();
  }

  const screenshots: string[] = [];
  debug('starting fixture server');
  const fixture = await startFixtureServer();
  debug('launching chromium');
  const chrome = await launchChrome(executable);
  debug('chromium ready');
  const checks: Record<string, boolean> = {};
  let consoleErrors = 0;
  let requests: string[] = [];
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

    const consoleErrorTexts: string[] = [];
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
      if (eventSession === sessionId && typeof request?.url === 'string')
        requests.push(request.url);
    });

    await chrome.cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
      sessionId,
    );
    await chrome.cdp.send('Page.navigate', { url: `${fixture.origin}/` }, sessionId);
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.readyState === 'complete' && document.querySelector('.tab-nav')",
      'web shell',
    );
    // The shell's default Graph tab polls the index status through the fixture registry, so every
    // request on the page succeeds and console errors are scored across the whole session.
    await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const tab = [...document.querySelectorAll('.tab-nav button')].find((button) => button.textContent === 'HITL Review');
        if (!tab) return false;
        tab.click();
        return true;
      })()`,
    );
    debug('tab clicked');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.hitl-review-panel') && document.querySelector('[data-testid=\"unified-diff\"]')",
      'HITL review panel',
    );
    debug('panel loaded');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelectorAll('.hitl-task-item').length === 2 && document.querySelectorAll('.hitl-annotation-card').length === 1 && [...document.querySelectorAll('.hitl-status')].some((el) => el.textContent === 'open') && document.querySelector('.stream-badge')?.textContent === 'live'",
      'live task snapshot',
    );

    const initial = await evaluate<{
      title: string;
      tasks: number;
      files: number;
      rows: number;
      annotations: number;
      scrollWidth: number;
      innerWidth: number;
      zeroSized: number;
      hasSchema: boolean;
      hasOpenUi: boolean;
    }>(
      chrome.cdp,
      sessionId,
      `(() => {
        const rows = [...document.querySelectorAll('.diff-row')];
        return {
          title: document.querySelector('.hitl-task-header h2')?.textContent ?? '',
          tasks: document.querySelectorAll('.hitl-task-item').length,
          files: document.querySelectorAll('.hitl-file-item').length,
          rows: rows.length,
          annotations: document.querySelectorAll('.hitl-annotation-card').length,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          zeroSized: rows.filter((row) => row.getBoundingClientRect().height === 0).length,
          hasSchema: Boolean(document.querySelector('[data-testid="decision-schema"]')),
          hasOpenUi: Boolean(document.querySelector('[data-testid="openui-preview"]')),
        };
      })()`,
    );
    checks['task-list-loaded'] = initial.tasks === 2;
    checks['task-selected'] = initial.title === 'Review refund calculation';
    checks['files-rendered'] = initial.files === 2;
    checks['diff-rows-rendered'] = initial.rows > 0 && initial.zeroSized === 0;
    checks['external-annotation-visible'] = initial.annotations === 1;
    checks['generative-ui-preview-present'] = initial.hasSchema && initial.hasOpenUi;
    checks['no-horizontal-overflow-desktop'] = initial.scrollWidth <= initial.innerWidth + 1;
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'hitl-review-desktop.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }

    // Click line 2 in the diff, type a comment and send feedback through the real route.
    await pointerClick(chrome.cdp, sessionId, '[data-testid="diff-line-2"]');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.hitl-selection-summary')?.textContent?.includes('Selected src/refund.ts:2')",
      'line selection',
    );
    await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const textarea = document.querySelector('textarea[aria-label="Annotation body"]');
        if (!textarea) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setter.call(textarea, 'Please keep the refund amount unchanged.');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "[...document.querySelectorAll('button')].some((button) => button.textContent === 'Add annotation' && !button.disabled)",
      'enabled add annotation',
    );
    await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const add = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Add annotation');
        if (!add || add.disabled) return false;
        add.click();
        return true;
      })()`,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelectorAll('.hitl-annotation-draft').length === 1 && !document.querySelector('button.hitl-send-feedback').disabled",
      'draft annotation and enabled send feedback',
    );
    await pointerClick(chrome.cdp, sessionId, 'button.hitl-send-feedback');
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.hitl-notice')?.textContent?.includes('Feedback sent')",
      'feedback notice',
    );
    const afterSubmit = await evaluate<{
      notice: string;
      status: string;
      approveDisabled: boolean;
      draftCount: number;
      annotations: number;
      closedLabel: string;
    }>(
      chrome.cdp,
      sessionId,
      `(() => {
        const status = [...document.querySelectorAll('.hitl-status')]
          .map((el) => el.textContent)
          .find((text) => text !== 'carried' && text !== 'eslint');
        return {
          notice: document.querySelector('.hitl-notice')?.textContent ?? '',
          status: document.querySelector('.hitl-task-header .hitl-status')?.textContent ?? '',
          approveDisabled: Boolean(document.querySelector('button.hitl-approve')?.disabled),
          draftCount: document.querySelectorAll('.hitl-annotation-draft').length,
          annotations: document.querySelectorAll('.hitl-annotation-card').length,
          closedLabel: status ?? '',
        };
      })()`,
    );
    checks['feedback-submitted'] = afterSubmit.notice.includes('Feedback sent');
    checks['task-closed-after-answer'] = afterSubmit.status === 'answered';
    checks['approve-disabled-after-close'] = afterSubmit.approveDisabled;
    checks['drafts-converted-to-annotations'] =
      afterSubmit.draftCount === 0 && afterSubmit.annotations === 2;
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'hitl-review-answered.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }

    // Phone width: switch to the queued task and check the single-column layout fits.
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
    await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const item = [...document.querySelectorAll('.hitl-task-item')].find((button) => button.textContent.includes('Review release notes'));
        if (!item) return false;
        item.click();
        return true;
      })()`,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.hitl-task-header h2')?.textContent === 'Review release notes' && [...document.querySelectorAll('.hitl-file-item')].some((el) => el.textContent?.includes('release-notes.md')) && document.querySelector('[data-testid=\"unified-diff\"]')",
      'second task at phone width',
    );
    await sleep(200);
    const phone = await evaluate<{ scrollWidth: number; innerWidth: number; rows: number }>(
      chrome.cdp,
      sessionId,
      `(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        rows: document.querySelectorAll('.diff-row').length,
      }))()`,
    );
    checks['no-horizontal-overflow-phone'] = phone.scrollWidth <= phone.innerWidth + 1;
    checks['phone-viewport-width'] = phone.innerWidth <= 400;
    checks['phone-diff-rendered'] = phone.rows > 0;
    if (options.screenshotDir !== undefined) {
      const file = join(options.screenshotDir, 'hitl-review-phone.png');
      await captureScreenshot(chrome.cdp, sessionId, file);
      screenshots.push(file);
    }

    const externalUrls = [
      ...new Set(
        requests.filter((url) => !url.startsWith(fixture.origin) && url !== 'about:blank'),
      ),
    ];
    const externalRequests = externalUrls.length;
    checks['no-console-errors'] = consoleErrors === 0;
    checks['no-external-requests'] = externalRequests === 0;
    if (consoleErrors > 0) debug(`console errors: ${consoleErrorTexts.join(' | ')}`);
    const failed = Object.entries(checks).filter(([, ok]) => !ok);
    return {
      schema: 1,
      gate: 'HITL-REVIEW',
      status: failed.length === 0 ? 'pass' : 'fail',
      skipReason: null,
      browser: chrome.browser,
      checks,
      consoleErrors,
      externalRequests,
      screenshots,
      diagnostics: {
        initial,
        afterSubmit,
        phone,
        consoleErrorTexts,
        externalUrls,
        userAgent: await evaluate<string>(chrome.cdp, sessionId, 'navigator.userAgent'),
      },
    };
  } finally {
    debug('closing chrome');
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
    debug('closing fixture server');
    await fixture.close();
    debug('closed');
  }
}

function debug(message: string): void {
  if (process.env['HITL_GATE_DEBUG'] === '1') process.stderr.write(`[hitl-gate] ${message}\n`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const skipBuild = args.includes('--skip-build');
  const screenshotIndex = args.indexOf('--screenshots');
  const screenshotDir = screenshotIndex >= 0 ? args[screenshotIndex + 1] : undefined;
  debug('starting gate');
  const record = await runHitlBrowserGate({
    ...(screenshotDir === undefined ? {} : { screenshotDir }),
    skipBuild,
  });
  debug('gate finished');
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
