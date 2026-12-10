// A retry window shorter than the outage it retries is not a retry.
//
// `docs.yml` carried `--max-retries 3` and no `--retry-wait-time`, and the default wait is one second, so the job that
// decides whether this repository's documentation links are alive sampled a failing host three times inside three
// seconds and then reported the result as a documentation defect. It fired on 2026-12-10: one `[500]` from a vendor
// home page that answered `200` six minutes later from an unrelated address. These tests pin the arithmetic, and pin
// the two ways a future editor could make the numbers look better than the check: shrink the wait back, or let a
// failure through.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_RETRY_WAIT_SECONDS,
  MINIMUM_WINDOW_SECONDS,
  retryWindow,
} from '../../../scripts/link-retry-window.mjs';

const WORKFLOW = readFileSync(join(process.cwd(), '.github/workflows/docs.yml'), 'utf-8');

/** The scalar lychee is handed, lifted out of the workflow the way YAML would deliver it. */
function lycheeArgs(text: string): string {
  const start = text.indexOf('          args: >');
  expect(start, 'docs.yml must still hand lychee an args scalar').toBeGreaterThan(-1);
  const rest = text.slice(start + '          args: >'.length);
  const end = rest.indexOf('failIfEmpty:');
  return rest.slice(0, end === -1 ? undefined : end);
}

describe('retryWindow — what the flags actually buy', () => {
  it('reports the three second window that three retries and no wait is worth', () => {
    expect(retryWindow('--max-retries 3')).toEqual({
      retries: 3,
      waitSeconds: DEFAULT_RETRY_WAIT_SECONDS,
      windowSeconds: 3,
    });
  });

  it('multiplies the wait, because the wait is the term nobody wrote down', () => {
    expect(retryWindow('--max-retries 4 --retry-wait-time 5')).toEqual({
      retries: 4,
      waitSeconds: 5,
      windowSeconds: 20,
    });
  });

  it('reads the short form lychee accepts, rather than reporting a window the file does not have', () => {
    expect(retryWindow('--max-retries 2 -r 7')?.windowSeconds).toBe(14);
  });

  it('reads `=` as the separator, because a hand-edited scalar may use it', () => {
    expect(retryWindow('--max-retries=6 --retry-wait-time=4')?.windowSeconds).toBe(24);
  });

  it('says nothing rather than guessing when no retry count is given', () => {
    expect(retryWindow('--timeout 30 --verbose')).toBeNull();
  });
});

describe('the documentation job — the window it ships', () => {
  const args = lycheeArgs(WORKFLOW);
  const window = retryWindow(args);

  it('gives lychee a retry count at all', () => {
    expect(window).not.toBeNull();
  });

  it('waits long enough between retries for the window to cross a rotation', () => {
    expect(window?.waitSeconds).toBeGreaterThanOrEqual(5);
    expect(window?.windowSeconds).toBeGreaterThanOrEqual(MINIMUM_WINDOW_SECONDS);
  });

  it('does not compensate by accepting the status codes an outage produces', () => {
    // A widened `--accept` would make the window irrelevant: a `500` accepted on the first ask is never retried, and
    // the job would go green while measuring nothing. The retry budget is the only permitted compensation.
    for (const code of ['500', '502', '503', '504']) {
      expect(new RegExp(`--accept[^\\n]*\\b${code}\\b`).test(args)).toBe(false);
    }
  });

  it('does not let the step pass on error', () => {
    const step = WORKFLOW.slice(WORKFLOW.indexOf('- name: Check all links in markdown files'));
    const body = step.slice(0, step.indexOf('- name: Upload link check report'));
    expect(body).not.toContain('continue-on-error');
  });
});
