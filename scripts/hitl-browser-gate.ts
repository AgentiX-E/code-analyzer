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

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ToolRegistry } from '../packages/mcp/src/index.js';
import { createServer } from '../packages/server/src/http-server.js';
import { HitlService } from '../packages/server/src/hitl/service.js';
import { createAuthProxy } from '../packages/server/src/proxy/auth-proxy.js';

import {
  buildWebBundle as buildBundle,
  captureScreenshot,
  closeChrome,
  discoverChromiumExecutable,
  evaluate,
  launchChrome,
  pointerClick,
  pressKey,
  sleep,
  tabToTestId,
  waitUntil,
} from './lib/browser-gate-driver.js';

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

const REVIEWER_KEY = 'gate-reviewer-key';
const VIEWER_KEY = 'gate-viewer-key';
const FORGED_KEY = 'gate-forged-key';

async function startFixtureServer(): Promise<{
  origin: string;
  apiOrigin: string;
  service: HitlService;
  reviewerKey: string;
  viewerKey: string;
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
  // **The landing screen calls the store on mount**, so the fixture server answers `list_projects` the way the real
  // one does; a registry that only holds `index_status` turns the default tab into a 404 in the console.
  registry.register(
    'list_projects',
    'Fixture project list for the landing screen',
    {},
    async () => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify({ items: [], total: 0, returned: 0, hasMore: false }),
        },
      ],
    }),
    'all',
    'read',
  );
  registry.register(
    'index_status',
    'Fixture index status for the dashboard shell',
    {},
    async () => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            projectId: 'fixture',
            status: 'ready',
            nodeCount: 0,
            edgeCount: 0,
            fileCount: 0,
          }),
        },
      ],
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
      auth: {
        enabled: true,
        apiKeys: [],
        principals: [
          { apiKey: REVIEWER_KEY, id: 'human:reviewer', roles: ['reviewer'] },
          { apiKey: VIEWER_KEY, id: 'human:viewer', roles: ['viewer'] },
        ],
      },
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
    apiKey: REVIEWER_KEY,
  });
  const origin = await proxy.listen();
  return {
    origin,
    apiOrigin,
    service,
    reviewerKey: REVIEWER_KEY,
    viewerKey: VIEWER_KEY,
    close: async () => {
      await proxy.close();
      await api.stop();
    },
  };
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
    buildBundle(WEB_DIR);
  }

  const screenshots: string[] = [];
  debug('starting fixture server');
  const fixture = await startFixtureServer();
  debug('launching chromium');
  const chrome = await launchChrome(executable, 'hitl-browser-gate-');
  debug('chromium ready');
  const checks: Record<string, boolean> = {};
  let consoleErrors = 0;
  let requests: string[] = [];
  try {
    const unauthenticated = await fetch(`${fixture.apiOrigin}/api/v1/hitl/tasks`, {
      headers: { connection: 'close' },
    });
    checks['api-requires-key'] = unauthenticated.status === 401;
    await unauthenticated.text();
    const wrongKey = await fetch(`${fixture.apiOrigin}/api/v1/hitl/tasks`, {
      headers: { connection: 'close', 'x-api-key': FORGED_KEY },
    });
    checks['api-rejects-wrong-key'] = wrongKey.status === 403;
    await wrongKey.text();
    const sseWithoutKey = await fetch(`${fixture.apiOrigin}/api/v1/hitl/tasks/hitl-demo/events`, {
      headers: { connection: 'close' },
    });
    checks['sse-requires-key'] = sseWithoutKey.status === 401;
    await sseWithoutKey.text();
    const viewerAnswer = await fetch(`${fixture.apiOrigin}/api/v1/hitl/tasks/hitl-queued/answers`, {
      method: 'POST',
      headers: {
        connection: 'close',
        'content-type': 'application/json',
        'x-api-key': fixture.viewerKey,
      },
      body: JSON.stringify({
        answerId: 'viewer-attempt',
        revision: 2,
        verdict: 'approve',
        by: 'human:viewer',
      }),
    });
    const viewerBody = (await viewerAnswer.json()) as { code?: unknown };
    checks['viewer-cannot-answer'] =
      viewerAnswer.status === 403 && viewerBody.code === 'E_HITL_FORBIDDEN';
    const proxiedTasks = await fetch(`${fixture.origin}/api/v1/hitl/tasks`);
    const proxiedBody = (await proxiedTasks.json()) as { tasks?: unknown[] };
    checks['proxy-injects-key'] =
      proxiedTasks.status === 200 &&
      Array.isArray(proxiedBody.tasks) &&
      proxiedBody.tasks.length === 2;
    const forgedThroughProxy = await fetch(`${fixture.origin}/api/v1/hitl/tasks`, {
      headers: {
        connection: 'close',
        'x-api-key': FORGED_KEY,
        authorization: `Bearer ${FORGED_KEY}`,
      },
    });
    checks['proxy-overwrites-forged-key'] = forgedThroughProxy.status === 200;
    await forgedThroughProxy.text();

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
    // **The first-visit onboarding dialog is a modal backdrop**, so a reader (and this gate) dismisses it with Skip
    // before clicking a tab; the dismissal persists, so the deep-link navigation below does not show it again.
    await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const skip = document.querySelector('.onboarding-backdrop .secondary');
        if (!skip) return false;
        skip.click();
        return true;
      })()`,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "!document.querySelector('.onboarding-backdrop')",
      'onboarding dismissed',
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
    // **A bare tab selects the first task without writing a parameter**, so `#/hitl-review` stays bare until
    // a reader picks a task (which writes `?task=<id>` through the shell).
    const bareTabInUrl = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/hitl-review'",
    );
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

    const keyExposedInBrowser = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      `(() => {
        const key = ${JSON.stringify(fixture.reviewerKey)};
        return (
          document.documentElement.outerHTML.includes(key) ||
          location.href.includes(key) ||
          performance.getEntriesByType('resource').some((entry) => entry.name.includes(key))
        );
      })()`,
    );
    checks['browser-holds-no-key'] = !keyExposedInBrowser;

    await chrome.cdp.send('Page.bringToFront', {}, sessionId);
    const keyboardFocused = await tabToTestId(chrome.cdp, sessionId, 'diff-line-2');
    if (keyboardFocused) {
      await pressKey(chrome.cdp, sessionId, 'Enter', 'Enter', 13);
      await sleep(75);
    }
    const keyboardSelection = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "document.querySelector('.hitl-selection-summary')?.textContent?.includes('Selected src/refund.ts:2') ?? false",
    );
    checks['keyboard-line-selection'] = keyboardFocused && keyboardSelection;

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
    const answeredTaskResponse = await fetch(`${fixture.apiOrigin}/api/v1/hitl/tasks/hitl-demo`, {
      headers: { connection: 'close', 'x-api-key': fixture.reviewerKey },
    });
    const answeredTaskBody = (await answeredTaskResponse.json()) as {
      task?: { answer?: { by?: unknown; verdict?: unknown } | null };
    };
    checks['answer-bound-to-principal'] =
      answeredTaskResponse.status === 200 &&
      answeredTaskBody.task?.answer?.by === 'human:reviewer' &&
      answeredTaskBody.task?.answer?.verdict === 'request-changes';
    const reviewResponse = await fetch(`${fixture.apiOrigin}/api/v1/hitl/tasks/hitl-demo/review`, {
      headers: { connection: 'close', 'x-api-key': fixture.reviewerKey },
    });
    const reviewBody = (await reviewResponse.json()) as {
      review?: { annotations?: Array<{ author?: unknown; status?: unknown }> };
    };
    checks['annotation-bound-to-principal'] =
      reviewResponse.status === 200 &&
      (reviewBody.review?.annotations ?? []).some(
        (annotation) => annotation.author === 'human:reviewer' && annotation.status === 'open',
      );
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
    const queuedTaskInUrl = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/hitl-review?task=hitl-queued' && document.querySelector('.hitl-task-item.active')?.textContent?.includes('Review release notes') === true",
    );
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

    // **A link that names a task opens it directly**: a fresh document at `#/hitl-review?task=hitl-queued` selects
    // the queued task, marks its row active and keeps the address bar and the browser title.
    await chrome.cdp.send(
      'Page.navigate',
      { url: `${fixture.origin}/?deep=1#/hitl-review?task=hitl-queued` },
      sessionId,
    );
    await waitUntil(
      chrome.cdp,
      sessionId,
      "document.querySelector('.hitl-review-panel') && document.querySelector('.hitl-task-header h2')?.textContent === 'Review release notes' && document.querySelector('.hitl-task-item.active')?.textContent?.includes('Review release notes') === true && Boolean(document.querySelector('[data-testid=\"unified-diff\"]'))",
      'deep link opened the queued task',
    );
    const deepLinkTask = await evaluate<boolean>(
      chrome.cdp,
      sessionId,
      "location.hash === '#/hitl-review?task=hitl-queued' && document.title === 'HITL Review · Code Analyzer'",
    );
    checks['task-selection-in-url'] = bareTabInUrl && queuedTaskInUrl;
    checks['deep-link-task'] = deepLinkTask;

    const externalUrls = [
      ...new Set(
        requests.filter((url) => !url.startsWith(fixture.origin) && url !== 'about:blank'),
      ),
    ];
    const externalRequests = externalUrls.length;
    checks['no-console-errors'] = consoleErrors === 0;
    checks['no-external-requests'] = externalRequests === 0;
    checks['no-key-in-request-urls'] = requests.every(
      (url) => !url.includes(fixture.reviewerKey) && !url.includes(fixture.viewerKey),
    );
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
        bareTabInUrl,
        queuedTaskInUrl,
        deepLinkTask,
        answerBy: answeredTaskBody.task?.answer?.by ?? null,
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
