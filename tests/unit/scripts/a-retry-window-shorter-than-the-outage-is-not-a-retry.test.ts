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
  checkWorkflow,
  lycheeArgs,
  readNumber,
  retryWindow,
} from '../../../scripts/link-retry-window.mjs';

const WORKFLOW = readFileSync(join(process.cwd(), '.github/workflows/docs.yml'), 'utf-8');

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

  it('matches a flag name literally rather than as a pattern', () => {
    // **The escape is a property of the function, not of its current callers.** Only two constant names reach it today,
    // and the first version escaped `-` alone - enough for both, wrong for the class. A backslash is a metacharacter, so
    // a name carrying one has to match itself; without escaping it, `--a\b` would be read as `--ab` and a checker would
    // report a window for a flag the file does not contain.
    expect(readNumber('--a\\b 7', '--a\\b')).toBe(7);
    expect(readNumber('--ab 7', '--a\\b')).toBeNull();
  });

  it('says nothing rather than guessing when no retry count is given', () => {
    expect(retryWindow('--timeout 30 --verbose')).toBeNull();
  });
});

describe('the documentation job — the window it ships', () => {
  const args = lycheeArgs(WORKFLOW);
  const window = retryWindow(args ?? '');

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
      expect(new RegExp(`--accept[^\\n]*\\b${code}\\b`).test(args ?? '')).toBe(false);
    }
  });

  it('does not let the step pass on error', () => {
    const step = WORKFLOW.slice(WORKFLOW.indexOf('- name: Check all links in markdown files'));
    const body = step.slice(0, step.indexOf('- name: Upload link check report'));
    expect(body).not.toContain('continue-on-error');
  });

  it('runs the arithmetic as a step, so a shortened window fails before lychee spends its requests', () => {
    const gate = WORKFLOW.indexOf('node scripts/link-retry-window.mjs');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(WORKFLOW.indexOf('- name: Check all links in markdown files'));
  });
});

describe('checkWorkflow — the gate the job runs on its own arguments', () => {
  const workflowWith = (args: string) =>
    `      - name: Check all links in markdown files\n        with:\n          args: >\n${args}\n          failIfEmpty: false\n`;

  it('passes the window this repository ships', () => {
    const result = checkWorkflow(WORKFLOW);
    expect(result.ok).toBe(true);
    expect(result.detail).toContain('20s window');
  });

  it('refuses the three second window the job carried for months', () => {
    const result = checkWorkflow(
      workflowWith('            --max-retries 3\n            --timeout 30'),
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('3s window');
  });

  it('refuses a scalar with no retry count rather than reading it as a pass', () => {
    expect(checkWorkflow(workflowWith('            --timeout 30')).ok).toBe(false);
  });

  it('refuses a workflow that no longer hands lychee a scalar at all', () => {
    expect(checkWorkflow('name: docs\non: push\n').detail).toContain('args: >');
  });
});
