// @code-analyzer/intelligence E2E — R-215 user story: a maintainer wants to hand a reviewer ONE file that opens
// from disk, with no server, no CDN and no network, and let the reviewer click from the verdict to the exact source
// line that grounds a finding. A SARIF file can be opened by a scanner but not clicked by a person; the Web view is
// the human surface of the same gated delivery.
//
// This is an end-to-end scenario, not a unit test of the renderer: it writes a real source file to a temporary
// checkout, produces the delivery through the same single `deliverFormalVerdict` gate the CLI/PR/MCP surfaces use,
// renders the Web view through the package's public entry point, writes it to disk and reads it back. Nothing is
// hand-inserted into the verdict and no source line is fabricated, so every claim in the page is traceable to real
// bytes that were replayed by the oracle.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  deliverFormalVerdict,
  toFormalWebView,
  type WebViewMeta,
} from '@code-analyzer/intelligence';

const DOUBLE_CHARGE_SOURCE = [
  'export class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
  '',
].join('\n');

const META: WebViewMeta = {
  machine: 'payment-flow',
  file: 'payment.ts',
  toolName: 'code-analyzer',
  toolVersion: '1.0.0',
  language: 'typescript',
  invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
};

let checkout: string;
let pagePath: string;

beforeEach(() => {
  checkout = mkdtempSync(join(tmpdir(), 'formal-web-view-'));
  pagePath = join(checkout, 'verdict.html');
});

afterEach(() => {
  rmSync(checkout, { recursive: true, force: true });
});

describe('E2E: a grounded finding becomes one clickable file a reviewer can open', () => {
  it('produces a self-contained page whose grounded evidence is the real source lines', () => {
    const sourcePath = join(checkout, 'payment.ts');
    writeFileSync(sourcePath, DOUBLE_CHARGE_SOURCE, 'utf8');
    const judged = readFileSync(sourcePath, 'utf8');

    const delivery = deliverFormalVerdict({
      machine: META.machine,
      file: 'payment.ts',
      source: judged,
      initial: 'idle',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      toolName: META.toolName,
      toolVersion: META.toolVersion,
      invariantSentences: META.invariantSentences,
    });
    expect(delivery.verdict.kind).toBe('confirmed-finding');

    const html = toFormalWebView(delivery, META);
    writeFileSync(pagePath, html, 'utf8');
    const reopened = readFileSync(pagePath, 'utf8');

    expect(reopened).toBe(html);
    expect(reopened).toContain('<!DOCTYPE html>');
    expect(reopened).not.toMatch(/<script\b/i);
    expect(reopened).not.toMatch(/\bsrc\s*=/i);
    expect(reopened).not.toMatch(/fetch\s*\(/);
    // The literal source line that grounds the second charge is in the page, escaped once.
    expect(reopened).toContain('this.state = &#39;paying&#39;');
    expect(reopened).toContain('payment.ts:');
    expect(reopened).toContain(delivery.sourceSha);
    expect(reopened).toContain('a second charge must never happen');
  });

  it('refuses to show a stale finding when the source drifted after the verdict', () => {
    const delivery = deliverFormalVerdict({
      machine: META.machine,
      file: 'payment.ts',
      source: DOUBLE_CHARGE_SOURCE,
      replaySource: 'export class Payment { /* the guard was removed */ }',
      initial: 'idle',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      toolName: META.toolName,
      toolVersion: META.toolVersion,
      invariantSentences: META.invariantSentences,
    });
    expect(delivery.hasDefect).toBe(false);

    const html = toFormalWebView(delivery, META);
    writeFileSync(pagePath, html, 'utf8');
    const reopened = readFileSync(pagePath, 'utf8');

    expect(reopened).toContain('model-false-positive');
    expect(reopened).toContain('no grounded defect');
    expect(reopened).not.toContain('class="finding');
  });
});
