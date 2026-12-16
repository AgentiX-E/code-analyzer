// @code-analyzer — browser discovery and fail-safe behaviour of the G5 architecture gate (R-283)
//
// These cases pin how the gate finds a Chromium executable (environment override, standard paths, Playwright cache
// preference) and that asking it to run without a browser records `skipped` rather than launching or passing.

import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  discoverChromiumExecutable,
  runBrowserGate,
} from '../../../scripts/architecture-browser-gate.js';

describe('discoverChromiumExecutable', () => {
  it('prefers an explicit environment override and falls back through the variable order', () => {
    const env = {
      CHROMIUM_EXECUTABLE: '/custom/chrome',
      CHROME_BIN: '/custom/bin/chrome',
      PLAYWRIGHT_CHROMIUM_EXECUTABLE: '/custom/pw/chrome',
    };
    expect(discoverChromiumExecutable({ env, exists: (path) => path === '/custom/chrome' })).toBe(
      '/custom/chrome',
    );
    expect(
      discoverChromiumExecutable({
        env,
        exists: (path) => path === '/custom/bin/chrome' || path === '/custom/pw/chrome',
      }),
    ).toBe('/custom/bin/chrome');
    expect(
      discoverChromiumExecutable({
        env: { PLAYWRIGHT_CHROMIUM_EXECUTABLE: '/custom/pw/chrome' },
        exists: (path) => path === '/custom/pw/chrome',
      }),
    ).toBe('/custom/pw/chrome');
  });

  it('ignores blank or missing environment values and uses a standard install path', () => {
    const env = { CHROMIUM_EXECUTABLE: '  ', CHROME_BIN: '/missing/chrome' };
    expect(
      discoverChromiumExecutable({
        env,
        exists: (path) => path === '/usr/bin/google-chrome',
      }),
    ).toBe('/usr/bin/google-chrome');
    expect(
      discoverChromiumExecutable({ env: {}, exists: (path) => path === '/usr/bin/chromium' }),
    ).toBe('/usr/bin/chromium');
  });

  it('scans the Playwright cache, preferring full chromium over the headless shell', () => {
    const homeDir = '/home/tester';
    const root = join(homeDir, '.cache', 'ms-playwright');
    const full = join(root, 'chromium-1208', 'chrome-linux64', 'chrome');
    const headless = join(
      root,
      'chromium_headless_shell-1208',
      'chrome-headless-shell-linux64',
      'chrome-headless-shell',
    );
    const entries = ['chromium-1208', 'chromium_headless_shell-1208', 'ffmpeg-1011'];
    expect(
      discoverChromiumExecutable({
        env: {},
        homeDir,
        exists: (path) => path === full || path === headless,
        readDirectory: () => entries,
      }),
    ).toBe(full);
    expect(
      discoverChromiumExecutable({
        env: {},
        homeDir,
        exists: (path) => path === headless,
        readDirectory: () => entries,
      }),
    ).toBe(headless);
    expect(
      discoverChromiumExecutable({
        env: {},
        homeDir,
        exists: () => false,
        readDirectory: () => entries,
      }),
    ).toBeNull();
  });

  it('uses PLAYWRIGHT_BROWSERS_PATH and treats unreadable cache roots as empty', () => {
    const root = '/opt/pw-browsers';
    const binary = join(root, 'chromium-1208', 'chrome-linux', 'chrome');
    expect(
      discoverChromiumExecutable({
        env: { PLAYWRIGHT_BROWSERS_PATH: root },
        homeDir: '/home/tester',
        exists: (path) => path === binary,
        readDirectory: (path) => (path === root ? ['chromium-1208'] : []),
      }),
    ).toBe(binary);
    expect(
      discoverChromiumExecutable({
        env: {},
        homeDir: '/home/tester',
        exists: () => false,
        readDirectory: () => {
          throw new Error('unreadable');
        },
      }),
    ).toBeNull();
  });
});

describe('runBrowserGate without a browser', () => {
  it('records skipped, never pass, and launches nothing', async () => {
    const record = await runBrowserGate({ executable: null });
    expect(record.status).toBe('skipped');
    expect(record.browser).toBeNull();
    expect(record.viewports).toEqual([]);
    expect(record.skipReason).toContain('Chromium');
  });
});
