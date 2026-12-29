// @code-analyzer — the shared Chromium driver behind the real-browser gates
//
// **A browser gate measures a layout, not a DOM string.** Both the HITL review gate and the landing-screen gate
// build the web bundle, start the real server, serve the bundle through the same origin, launch Chromium over the
// DevTools protocol (Node 22 has `fetch` and `WebSocket`, so no new dependency), measure geometry, click with real
// pointer events and save screenshots. The driver is one module so the two gates cannot drift on how they wait,
// click, evaluate or tear a browser down.
//
// **A missing browser is SKIPPED, never PASS.** `discoverChromiumExecutable` checks the explicit environment
// overrides, the standard install paths and the Playwright browser cache; a gate that gets null reports skipped.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export function discoverChromiumExecutable(): string | null {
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

export interface DevToolsInfo {
  readonly webSocketDebuggerUrl: string;
  readonly browser: string;
}

/**
 * Read the debugging port Chromium chose for `--remote-debugging-port=0` from its stderr.
 *
 * A pre-picked port can be taken by another browser gate or test between the probe and the bind;
 * letting Chromium pick removes that race, and the captured stderr names the exit code if it dies.
 */
export async function waitForDevToolsPort(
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

export async function waitForDevTools(port: number, timeoutMs = 20_000): Promise<DevToolsInfo> {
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

export type EventHandler = (params: Record<string, unknown>, sessionId: string | undefined) => void;

export class CdpConnection {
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

export async function evaluate<T>(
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

export async function pointerClick(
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

export async function pressKey(
  cdp: CdpConnection,
  sessionId: string,
  key: string,
  code: string,
  keyCode: number,
): Promise<void> {
  await cdp.send(
    'Input.dispatchKeyEvent',
    {
      type: key === 'Enter' ? 'keyDown' : 'rawKeyDown',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      ...(key === 'Enter' ? { text: '\r' } : {}),
    },
    sessionId,
  );
  await cdp.send(
    'Input.dispatchKeyEvent',
    {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
    },
    sessionId,
  );
}

/** Press Tab until the element with `data-testid` holds focus; returns false when it never does. */
export async function tabToTestId(
  cdp: CdpConnection,
  sessionId: string,
  testId: string,
  maxPresses = 200,
): Promise<boolean> {
  for (let press = 0; press < maxPresses; press += 1) {
    await pressKey(cdp, sessionId, 'Tab', 'Tab', 9);
    const activeTestId = await evaluate<string | null>(
      cdp,
      sessionId,
      "document.activeElement?.getAttribute('data-testid') ?? null",
    );
    if (activeTestId === testId) return true;
  }
  return false;
}

export async function waitUntil(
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

export async function captureScreenshot(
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

/** Build the web bundle. A non-zero exit is a gate failure, with the compiler's own output. */
export function buildWebBundle(webDir: string): void {
  const vite = join(webDir, 'node_modules', '.bin', 'vite');
  const result = spawnSync(vite, ['build'], { cwd: webDir, encoding: 'utf8', timeout: 120_000 });
  if (result.status !== 0) {
    throw new Error(`web build failed: ${result.stderr || result.stdout}`);
  }
}

export interface ChromeProcess {
  readonly child: ChildProcess;
  readonly profile: string;
  readonly cdp: CdpConnection;
  readonly browser: { readonly name: string; readonly version: string };
}

export async function launchChrome(
  executable: string,
  profilePrefix = 'browser-gate-',
): Promise<ChromeProcess> {
  const profile = mkdtempSync(join(tmpdir(), profilePrefix));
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

/** Close the DevTools socket, kill the browser, wait for its exit and remove the temporary profile. */
export async function closeChrome(chrome: ChromeProcess): Promise<void> {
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
