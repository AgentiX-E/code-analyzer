// @code-analyzer — the walkthrough browser gate: the panorama and the explorer viewer in a real Chromium (R-395)
//
// **A stage asserted in a string is not a stage that moves.** The explorer page ships two interactive
// presentations of the same architecture model: the five-stage panorama (camera tween, autoplay, rail, keyboard,
// `#stage=` deep link, reduced motion) and the interactive diagram viewer (controls, export SVG/PNG). This script
// builds the real page with the shipped CLI over the committed two-repository fixture, opens it over `file://`,
// drives every stage and control with real pointer and keyboard events, and writes the verdicts to
// `benchmarks/walkthrough-browser-gate.json`.
//
// **A missing browser is SKIPPED, never PASS.**
//
// Usage:
//     tsx scripts/walkthrough-browser-gate.ts --json
//     tsx scripts/walkthrough-browser-gate.ts --write
//     tsx scripts/walkthrough-browser-gate.ts --screenshots <dir>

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
const RECORD = resolve(ROOT, 'benchmarks', 'walkthrough-browser-gate.json');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'cross-repo-coordination-real.json');
const HTML_BUDGET = 400_000;
const PANORAMA_SCRIPT_BUDGET = 9_000;
const VIEWER_SCRIPT_BUDGET = 22_000;

export interface WalkthroughGateRecord {
  readonly schema: 1;
  readonly gate: 'ARCHITECTURE-WALKTHROUGH';
  readonly status: 'pass' | 'fail' | 'skipped';
  readonly skipReason?: string;
  readonly browser: { readonly name: string; readonly version: string } | null;
  readonly checks: Readonly<Record<string, boolean>>;
  readonly consoleErrors: number;
  readonly externalRequests: number;
  readonly screenshots: readonly string[];
  readonly htmlBytes: number | null;
  readonly htmlSha256: string | null;
  readonly panoramaScriptBytes: number | null;
  readonly viewerScriptBytes: number | null;
}

export interface WalkthroughGateOptions {
  readonly executable?: string | null;
  readonly screenshotDir?: string;
}

interface StageMeta {
  readonly index: number;
  readonly caption: string;
  readonly nodes: number;
  readonly edges: number;
}

interface PanoramaReading {
  readonly stage: number;
  readonly caption: string | null;
  readonly facts: readonly string[];
  readonly railCurrent: string | null;
  readonly prevDisabled: boolean;
  readonly nextDisabled: boolean;
  readonly playText: string;
  readonly nodes: readonly {
    readonly id: string;
    readonly stage: number;
    readonly visible: boolean;
  }[];
  readonly edges: readonly {
    readonly id: string;
    readonly stage: number;
    readonly visible: boolean;
  }[];
  readonly cameraTransform: string | null;
  readonly cameraScale: string | null;
  readonly transitionDuration: string;
  readonly reduced: string | null;
  readonly hash: string;
  readonly railCount: number;
  readonly embeddedStages: readonly StageMeta[];
  readonly viewerActions: readonly string[];
  readonly viewerStep: string | null;
  readonly viewerSteps: string | null;
  readonly panoramaScriptBytes: number;
  readonly viewerScriptBytes: number;
}

const READING = `(() => {
  const root = document.querySelector('[data-panorama]');
  if (!root) return null;
  const svg = root.querySelector('[data-panorama-svg]');
  const items = svg ? [...svg.querySelectorAll('[data-stage]')] : [];
  const nodes = items.filter((el) => el.hasAttribute('data-id')).map((el) => ({
    id: el.getAttribute('data-id'),
    stage: Number(el.getAttribute('data-stage')),
    visible: el.style.display !== 'none',
  }));
  const edges = items.filter((el) => el.hasAttribute('data-edge')).map((el) => ({
    id: el.getAttribute('data-edge'),
    stage: Number(el.getAttribute('data-stage')),
    visible: el.style.display !== 'none',
  }));
  const camera = root.querySelector('[data-panorama-camera]');
  const dataEl = root.querySelector('[data-panorama-data]');
  const data = dataEl ? JSON.parse(dataEl.textContent || '{}') : {};
  const viewer = document.querySelector('[data-viewer]');
  const railCurrentEl = root.querySelector('[data-panorama-stage][aria-current="step"]');
  const playBtn = root.querySelector('[data-panorama-action="play"]');
  const prevBtn = root.querySelector('[data-panorama-action="prev"]');
  const nextBtn = root.querySelector('[data-panorama-action="next"]');
  const scriptTexts = [...document.querySelectorAll('script')]
    .filter((el) => !el.getAttribute('type'))
    .map((el) => el.textContent || '');
  const panoramaScript = scriptTexts.find((text) => text.includes("querySelector('[data-panorama]')")) || '';
  const viewerScript = scriptTexts.find((text) => text.includes("querySelector('[data-viewer]')")) || '';
  return {
    stage: Number(root.getAttribute('data-stage')),
    caption: (root.querySelector('[data-panorama-caption]') || {}).textContent || null,
    facts: [...root.querySelectorAll('.panorama-fact')].map((el) => el.textContent),
    railCurrent: railCurrentEl ? railCurrentEl.getAttribute('data-panorama-stage') : null,
    prevDisabled: prevBtn ? prevBtn.disabled : false,
    nextDisabled: nextBtn ? nextBtn.disabled : false,
    playText: playBtn ? playBtn.textContent.trim() : '',
    nodes,
    edges,
    cameraTransform: camera ? camera.style.transform : null,
    cameraScale: root.getAttribute('data-camera-scale'),
    transitionDuration: camera ? getComputedStyle(camera).transitionDuration : '',
    reduced: root.getAttribute('data-reduced-motion'),
    hash: location.hash,
    railCount: root.querySelectorAll('[data-panorama-stage]').length,
    embeddedStages: (data.stages || []).map((stage) => ({
      index: stage.index,
      caption: stage.caption,
      nodes: stage.nodes,
      edges: stage.edges,
    })),
    viewerActions: [...document.querySelectorAll('[data-viewer-action]')].map((el) => el.getAttribute('data-viewer-action')),
    viewerStep: viewer ? viewer.getAttribute('data-step') : null,
    viewerSteps: viewer ? viewer.getAttribute('data-steps') : null,
    panoramaScriptBytes: panoramaScript.length,
    viewerScriptBytes: viewerScript.length,
  };
})()`;

/** Build the explorer page with the shipped CLI over the committed fixture. */
export function buildExplorerPage(workDir: string): {
  readonly html: string;
  readonly out: string;
} {
  const out = join(workDir, 'explorer.html');
  const env: NodeJS.ProcessEnv = { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' };
  const result = spawnSync(
    TSX,
    [
      'packages/cli/src/index.ts',
      'architecture',
      'explore',
      '--topology',
      FIXTURE,
      '--title',
      'Walkthrough gate',
      '--system-name',
      'pallets',
      '-o',
      out,
    ],
    { cwd: ROOT, encoding: 'utf8', env, timeout: 120_000 },
  );
  if (result.status !== 0) {
    throw new Error(`architecture explore failed: ${result.stderr || result.stdout}`);
  }
  return { html: readFileSync(out, 'utf8'), out };
}

async function readPanorama(cdp: CdpConnection, sessionId: string): Promise<PanoramaReading> {
  const reading = await evaluate<PanoramaReading | null>(cdp, sessionId, READING);
  if (reading === null) throw new Error('no panorama figure on the page');
  return reading;
}

async function openPage(
  cdp: CdpConnection,
  sessionId: string,
  url: string,
  stage: number,
): Promise<void> {
  await cdp.send('Page.navigate', { url }, sessionId);
  await waitUntil(
    cdp,
    sessionId,
    `document.readyState === 'complete' && Boolean(document.querySelector('[data-panorama]')) && document.querySelector('[data-panorama]').getAttribute('data-stage') === '${String(stage)}' && Boolean(document.querySelector('[data-viewer]'))`,
    `panorama page at ${url} stage ${String(stage)}`,
  );
  await evaluate(
    cdp,
    sessionId,
    'document.fonts ? document.fonts.ready.then(() => true) : Promise.resolve(true)',
    true,
  );
}

function visibleMatches(reading: PanoramaReading, stage: number): boolean {
  return (
    reading.stage === stage &&
    reading.nodes.every((node) => node.visible === node.stage <= stage) &&
    reading.edges.every((edge) => edge.visible === edge.stage <= stage)
  );
}

/**
 * Run the gate: build the page, open it in Chromium and measure the panorama and the embedded viewer.
 */
export async function runWalkthroughBrowserGate(
  options: WalkthroughGateOptions = {},
): Promise<WalkthroughGateRecord> {
  const executable =
    options.executable === undefined ? discoverChromiumExecutable() : options.executable;
  if (executable === null) {
    return {
      schema: 1,
      gate: 'ARCHITECTURE-WALKTHROUGH',
      status: 'skipped',
      skipReason: 'no Chromium/Chrome executable found (set CHROMIUM_EXECUTABLE or install Chrome)',
      browser: null,
      checks: {},
      consoleErrors: 0,
      externalRequests: 0,
      screenshots: [],
      htmlBytes: null,
      htmlSha256: null,
      panoramaScriptBytes: null,
      viewerScriptBytes: null,
    };
  }

  const workDir = mkdtempSync(join(tmpdir(), 'walkthrough-gate-'));
  const checks: Record<string, boolean> = {};
  const screenshots: string[] = [];
  let consoleErrors = 0;
  let externalRequests = 0;
  let page: { readonly html: string; readonly out: string };
  try {
    page = buildExplorerPage(workDir);
  } catch (error) {
    rmSync(workDir, { recursive: true, force: true });
    throw error;
  }
  const htmlBytes = Buffer.byteLength(page.html);
  const htmlSha256 = createHash('sha256').update(page.html).digest('hex');
  const fileUrl = pathToFileURL(page.out).href;
  checks['explorer-html-within-budget'] = htmlBytes <= HTML_BUDGET;
  const chrome = await launchChrome(executable, 'walkthrough-gate-');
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
    if (options.screenshotDir !== undefined) mkdirSync(options.screenshotDir, { recursive: true });

    // 1 — open the page and read the panorama at stage 0.
    await openPage(chrome.cdp, sid, fileUrl, 0);
    const initial = await readPanorama(chrome.cdp, sid);
    const panoramaScriptBytes = initial.panoramaScriptBytes;
    const viewerScriptBytes = initial.viewerScriptBytes;
    checks['panorama-rendered-five-stages'] =
      initial.stage === 0 &&
      initial.railCount === 5 &&
      initial.embeddedStages.length === 5 &&
      initial.embeddedStages.every((stage, index) => stage.index === index) &&
      initial.facts.length > 0 &&
      initial.caption !== null &&
      initial.caption.length > 0 &&
      initial.nodes.length > 0 &&
      initial.edges.length > 0;
    checks['scripts-within-budget'] =
      panoramaScriptBytes > 0 &&
      panoramaScriptBytes <= PANORAMA_SCRIPT_BUDGET &&
      viewerScriptBytes > 0 &&
      viewerScriptBytes <= VIEWER_SCRIPT_BUDGET;
    if (options.screenshotDir !== undefined) {
      const shot = join(options.screenshotDir, 'walkthrough-panorama-stage-0.png');
      await captureScreenshot(chrome.cdp, sid, shot);
      screenshots.push('walkthrough-panorama-stage-0.png');
    }

    // 2 — every rail stage shows exactly its own details: caption, facts, visible nodes and edges.
    let stagesOk = true;
    for (let stage = 0; stage < initial.embeddedStages.length; stage += 1) {
      if (stage > 0) {
        await pointerClick(chrome.cdp, sid, `[data-panorama-stage="${String(stage)}"]`);
        await waitUntil(
          chrome.cdp,
          sid,
          `document.querySelector('[data-panorama]').getAttribute('data-stage') === '${String(stage)}'`,
          `panorama stage ${String(stage)}`,
        );
      }
      const reading = await readPanorama(chrome.cdp, sid);
      const meta = initial.embeddedStages[stage] as StageMeta;
      stagesOk =
        stagesOk &&
        visibleMatches(reading, stage) &&
        reading.railCurrent === String(stage) &&
        reading.caption === meta.caption &&
        reading.facts.length > 0 &&
        reading.nodes.filter((node) => node.visible).length === meta.nodes &&
        reading.edges.filter((edge) => edge.visible).length === meta.edges;
    }
    checks['stages-show-their-own-detail'] = stagesOk;
    if (options.screenshotDir !== undefined) {
      // Let the 640 ms camera tween settle before the screenshot, so the picture is the destination frame.
      await sleep(700);
      const shot = join(options.screenshotDir, 'walkthrough-panorama-stage-4.png');
      await captureScreenshot(chrome.cdp, sid, shot);
      screenshots.push('walkthrough-panorama-stage-4.png');
    }

    // 3 — buttons step back and forth and disable at the ends.
    const atEnd = await readPanorama(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-panorama-action="prev"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama]').getAttribute('data-stage') === '3'",
      'panorama prev',
    );
    const backed = await readPanorama(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-panorama-action="next"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama]').getAttribute('data-stage') === '4'",
      'panorama next',
    );
    const forward = await readPanorama(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-panorama-stage="0"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama]').getAttribute('data-stage') === '0'",
      'panorama home',
    );
    const home = await readPanorama(chrome.cdp, sid);
    checks['rail-and-buttons-step-stages'] =
      atEnd.nextDisabled && !atEnd.prevDisabled && backed.stage === 3 && forward.stage === 4;
    checks['buttons-disable-at-the-ends'] =
      home.prevDisabled && !home.nextDisabled && atEnd.nextDisabled && !atEnd.prevDisabled;

    // 4 — keyboard arrows and space drive the figure without a pointer.
    await evaluate(chrome.cdp, sid, "document.querySelector('[data-panorama]').focus()");
    await pressKey(chrome.cdp, sid, 'ArrowRight', 'ArrowRight', 39);
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama]').getAttribute('data-stage') === '1'",
      'arrow right',
    );
    await pressKey(chrome.cdp, sid, 'ArrowLeft', 'ArrowLeft', 37);
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama]').getAttribute('data-stage') === '0'",
      'arrow left',
    );
    await pressKey(chrome.cdp, sid, ' ', 'Space', 32);
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama-action=\"play\"]').textContent.trim() === 'Pause'",
      'space starts play',
    );
    await pressKey(chrome.cdp, sid, ' ', 'Space', 32);
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama-action=\"play\"]').textContent.trim() === 'Play'",
      'space pauses',
    );
    checks['keyboard-arrows-and-space'] = true;

    // 5 — autoplay advances at the dwell and pauses on request.
    await pointerClick(chrome.cdp, sid, '[data-panorama-action="play"]');
    await sleep(2700);
    const playing = await readPanorama(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-panorama-action="play"]');
    await sleep(200);
    const paused = await readPanorama(chrome.cdp, sid);
    await sleep(700);
    const stillPaused = await readPanorama(chrome.cdp, sid);
    checks['autoplay-advances-and-pauses'] =
      playing.stage > 0 &&
      playing.playText === 'Pause' &&
      paused.playText === 'Play' &&
      paused.stage === stillPaused.stage;

    // 6 — the camera tween sits on the transform: 640 ms transition, moved and rescaled between extremes.
    await openPage(chrome.cdp, sid, fileUrl, 0);
    const start = await readPanorama(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-panorama-stage="4"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama]').getAttribute('data-stage') === '4'",
      'stage 4 for camera',
    );
    await sleep(750);
    const end = await readPanorama(chrome.cdp, sid);
    checks['camera-tweens-between-stages'] =
      start.transitionDuration.includes('0.64s') &&
      start.cameraTransform !== null &&
      end.cameraTransform !== null &&
      start.cameraTransform !== end.cameraTransform &&
      Number(start.cameraScale) > Number(end.cameraScale);

    // 7 — `#stage=` survives a reload and the other hash parameters are kept.
    await openPage(chrome.cdp, sid, `${fileUrl}#stage=3`, 3);
    const linked = await readPanorama(chrome.cdp, sid);
    const stageThreeCaption = (initial.embeddedStages[3] as StageMeta).caption;
    await chrome.cdp.send('Page.reload', {}, sid);
    await sleep(200);
    await waitUntil(
      chrome.cdp,
      sid,
      "document.readyState === 'complete' && Boolean(document.querySelector('[data-panorama]')) && document.querySelector('[data-panorama]').getAttribute('data-stage') === '3'",
      'reload restores stage 3',
    );
    const reloaded = await readPanorama(chrome.cdp, sid);
    checks['deep-link-reload-restores-stage'] =
      linked.stage === 3 &&
      linked.caption === stageThreeCaption &&
      visibleMatches(reloaded, 3) &&
      reloaded.caption === stageThreeCaption &&
      reloaded.hash.includes('stage=3');

    await openPage(chrome.cdp, sid, `${fileUrl}#keep=yes&stage=2`, 2);
    await pointerClick(chrome.cdp, sid, '[data-panorama-action="next"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama]').getAttribute('data-stage') === '3'",
      'stage 3 keeping lens',
    );
    const kept = await readPanorama(chrome.cdp, sid);
    checks['hash-keeps-other-parameters'] =
      kept.hash.includes('keep=yes') && kept.hash.includes('stage=3');

    // 8 — prefers-reduced-motion: no tween and Play jumps to the last stage.
    await chrome.cdp.send(
      'Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] },
      sid,
    );
    await openPage(chrome.cdp, sid, fileUrl, 0);
    const reducedStart = await readPanorama(chrome.cdp, sid);
    await pointerClick(chrome.cdp, sid, '[data-panorama-action="play"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-panorama]').getAttribute('data-stage') === '4'",
      'reduced motion jumps to last stage',
    );
    const reducedEnd = await readPanorama(chrome.cdp, sid);
    checks['reduced-motion-cuts-instant'] =
      reducedStart.reduced === 'true' &&
      reducedStart.transitionDuration === '0s' &&
      reducedEnd.stage === 4 &&
      reducedEnd.playText === 'Play';
    await chrome.cdp.send('Emulation.setEmulatedMedia', { features: [] }, sid);

    // 9 — the embedded viewer: fourteen controls, next steps, SVG export has no script, PNG is a raster.
    await openPage(chrome.cdp, sid, fileUrl, 0);
    const viewer = await readPanorama(chrome.cdp, sid);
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
    checks['explorer-viewer-embedded'] =
      viewer.viewerActions.length === 14 &&
      expectedActions.every((action, index) => viewer.viewerActions[index] === action) &&
      viewer.viewerStep === '1' &&
      Number(viewer.viewerSteps) > 1;
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="next"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer]').getAttribute('data-step') === '2'",
      'viewer step 2',
    );
    const stepped = await readPanorama(chrome.cdp, sid);
    checks['viewer-next-steps'] = stepped.viewerStep === '2';
    if (options.screenshotDir !== undefined) {
      const shot = join(options.screenshotDir, 'walkthrough-explorer-viewer.png');
      await captureScreenshot(chrome.cdp, sid, shot);
      screenshots.push('walkthrough-explorer-viewer.png');
    }
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="export-svg"]');
    const svgExport = await evaluate<{
      visible: boolean;
      length: number;
      parses: boolean;
      scripts: number;
      citations: number;
    }>(
      chrome.cdp,
      sid,
      `(() => {
        const text = document.querySelector('[data-viewer-export-svg]').value;
        const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
        return {
          visible: !document.querySelector('[data-viewer-export]').hidden,
          length: text.length,
          parses: doc.querySelector('parsererror') === null && doc.documentElement.tagName === 'svg',
          scripts: doc.querySelectorAll('script').length + (text.includes('<script') ? 1 : 0),
          citations: doc.querySelectorAll('metadata citation').length,
        };
      })()`,
    );
    checks['viewer-export-svg-has-no-script'] =
      svgExport.visible && svgExport.length > 1000 && svgExport.parses && svgExport.scripts === 0;
    await pointerClick(chrome.cdp, sid, '[data-viewer-action="export-png"]');
    await waitUntil(
      chrome.cdp,
      sid,
      "document.querySelector('[data-viewer]').getAttribute('data-export-png') === 'ready'",
      'png ready',
      10_000,
    );
    const png = await evaluate<{
      readonly src: string;
      readonly width: number;
      readonly height: number;
    }>(
      chrome.cdp,
      sid,
      `(() => {
        const image = document.querySelector('[data-viewer-export-png]');
        return { src: image.src.slice(0, 32), width: image.naturalWidth, height: image.naturalHeight };
      })()`,
    );
    checks['viewer-export-png-is-a-raster'] =
      png.src.startsWith('data:image/png;base64,') && png.width > 100 && png.height > 50;

    checks['no-console-errors'] = consoleErrors === 0;
    checks['no-external-requests'] = externalRequests === 0;
    const passed = Object.values(checks).every(Boolean);
    return {
      schema: 1,
      gate: 'ARCHITECTURE-WALKTHROUGH',
      status: passed ? 'pass' : 'fail',
      browser: chrome.browser,
      checks,
      consoleErrors,
      externalRequests,
      screenshots,
      htmlBytes,
      htmlSha256,
      panoramaScriptBytes,
      viewerScriptBytes,
    };
  } finally {
    await closeChrome(chrome);
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const json = args.includes('--json');
  const shotIndex = args.indexOf('--screenshots');
  const screenshotDir = shotIndex >= 0 ? args[shotIndex + 1] : undefined;
  const record = await runWalkthroughBrowserGate(
    screenshotDir === undefined ? {} : { screenshotDir },
  );
  if (json) {
    process.stdout.write(`${JSON.stringify(record)}\n`);
    process.exitCode = record.status === 'fail' ? 1 : 0;
    return;
  }
  if (write) {
    writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  }
  const failed = Object.entries(record.checks)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);
  process.stdout.write(
    `status=${record.status} checks=${String(Object.keys(record.checks).length)} failed=${failed.join(',') || 'none'} ` +
      `htmlBytes=${String(record.htmlBytes)} consoleErrors=${String(record.consoleErrors)} externalRequests=${String(record.externalRequests)}\n`,
  );
  process.exitCode = record.status === 'fail' ? 1 : 0;
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && resolve(invokedPath) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
