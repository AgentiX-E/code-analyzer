// @code-analyzer/intelligence — R-215: RED-first tests for the self-contained formal Web view.
// The renderer consumes a single already-gated FormalDelivery and must never re-derive a finding.

import { describe, expect, it } from 'vitest';

import {
  deliverFormalVerdict,
  type FormalDelivery,
  type FormalDeliveryInput,
  type FormalLanguage,
} from '../../formal/deliver.js';
import { toFormalWebView, type WebViewMeta } from '../../formal/web-view.js';

const DOUBLE_CHARGE_SOURCE = [
  'class Payment {',
  '  state = "idle";',
  '  next() { switch (this.state) {',
  "    case 'idle': this.state = 'paying'; break;",
  "    case 'paying': this.state = 'done'; break;",
  "    case 'done': this.state = 'paying'; break;",
  '  } }',
  '}',
].join('\n');

const META: WebViewMeta = {
  machine: 'payment-flow',
  file: 'payment.ts',
  toolName: 'code-analyzer',
  toolVersion: '1.0.0',
  language: 'typescript',
  invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
};

function delivery(overrides: Partial<FormalDeliveryInput> = {}): FormalDelivery {
  return deliverFormalVerdict({
    machine: META.machine,
    file: META.file,
    source: DOUBLE_CHARGE_SOURCE,
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    toolName: META.toolName,
    toolVersion: META.toolVersion,
    invariantSentences: META.invariantSentences,
    ...overrides,
  });
}

describe('toFormalWebView', () => {
  it('is self-contained: no external script, stylesheet, image or fetch', () => {
    const html = toFormalWebView(delivery(), META);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toMatch(/\bsrc\s*=/i);
    expect(html).not.toMatch(/fetch\s*\(/);
    expect(html).not.toMatch(/href\s*=\s*["']https?:/i);
  });

  it('names the machine, the source file and the gated verdict kind', () => {
    const d = delivery();
    const html = toFormalWebView(d, META);
    expect(html).toContain('payment-flow');
    expect(html).toContain('payment.ts');
    expect(html).toContain(d.verdict.kind);
  });

  it('renders grounded hops with a file:line anchor and the literal source text', () => {
    const d = delivery();
    expect(d.verdict.kind).toBe('confirmed-finding');
    const html = toFormalWebView(d, META);
    expect(html).toContain('payment.ts:');
    expect(html).toContain('&#39;paying&#39;');
  });

  it('degrades a drifted source to a false-positive view with no grounded finding', () => {
    const d = delivery({ replaySource: 'class Payment { /* edited */ }' });
    const html = toFormalWebView(d, META);
    expect(html).toContain('model-false-positive');
    expect(html).toContain('no grounded defect');
    expect(html).not.toContain('class="finding');
  });

  it('degrades a budget-exceeded verdict without claiming a defect', () => {
    const d = delivery({ cap: 1 });
    const html = toFormalWebView(d, META);
    expect(html).toContain('budget-exceeded');
    expect(html).toContain('no grounded defect');
  });

  it('renders a holds verdict as safe with the reachable count', () => {
    const d = delivery({ invariants: [{ id: 'NeverDone', forbidden: ['no-such-state'] }] });
    expect(d.verdict.kind).toBe('holds');
    const html = toFormalWebView(d, META);
    expect(html).toContain('holds');
    expect(html).toContain('no grounded defect');
    const reachable = d.verdict.kind === 'holds' ? d.verdict.reachableCount : -1;
    expect(html).toContain(String(reachable));
  });

  it('HTML-escapes machine names and invariant sentences (no injection)', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const d = delivery();
    const html = toFormalWebView(d, {
      ...META,
      machine: evil,
      invariantSentences: { NoDoubleCharge: evil },
    });
    expect(html).not.toContain(evil);
    expect(html).toContain('&lt;img');
    expect(html).toContain('&gt;');
  });

  it('carries the source sha so an artifact can be reconciled to judged bytes', () => {
    const d = delivery();
    const html = toFormalWebView(d, META);
    expect(html).toContain(d.sourceSha);
  });

  it('offers all five panels as clickable anchors', () => {
    const html = toFormalWebView(delivery(), META);
    for (const id of ['verdict', 'evidence', 'diagram', 'replay', 'sarif']) {
      expect(html).toContain(`href="#${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
  });

  it('is deterministic: the same delivery and meta produce byte-identical HTML', () => {
    const d = delivery();
    expect(toFormalWebView(d, META)).toBe(toFormalWebView(d, META));
  });

  it('renders all eight language selections through the same gate', () => {
    const languages: FormalLanguage[] = [
      'typescript',
      'java',
      'javascript',
      'python',
      'groovy',
      'kotlin',
      'swift',
      'arkts',
    ];
    for (const language of languages) {
      const html = toFormalWebView(delivery(), { ...META, language });
      expect(html).toContain(`data-language="${language}"`);
      expect(html).toContain('<!DOCTYPE html>');
    }
  });

  it('shows the declared reader sentence, never a guessed token', () => {
    const html = toFormalWebView(delivery(), META);
    expect(html).toContain('a second charge must never happen');
  });

  it('falls back to the invariant id when no reader sentence was declared', () => {
    const html = toFormalWebView(delivery(), { ...META, invariantSentences: {} });
    expect(html).toContain('NoDoubleCharge');
  });

  it('renders a cross-check disagreement with its field and detail, claiming no defect', () => {
    const base = delivery({ invariants: [{ id: 'NeverDone', forbidden: ['no-such-state'] }] });
    const disagree: FormalDelivery = {
      ...base,
      hasDefect: false,
      verdict: {
        kind: 'disagree',
        reasons: [{ field: 'violations', detail: 'engines differ on the path' }],
      },
    };
    const html = toFormalWebView(disagree, META);
    expect(html).toContain('disagree');
    expect(html).toContain('violations: engines differ on the path');
    expect(html).toContain('no grounded defect');
    expect(html).not.toContain('class="finding');
  });
});
