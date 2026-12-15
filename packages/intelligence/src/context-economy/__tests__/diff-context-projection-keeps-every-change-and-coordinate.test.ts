// @code-analyzer/intelligence — the diff-context projector and the invariants it runs under
//
// R-268 wires the context-economy contract into the review prompt path behind an off-by-default switch. This file
// settles the compressor without a model: long runs of unchanged context lines collapse to one line-numbered marker,
// every added and removed line stays byte-identical, the new-file line numbers stay recoverable from the marker and the
// hunk header, UTF-8 offsets are byte offsets rather than code units, and a diff with nothing safe to drop is returned
// as the original string by `projectContext`'s conservative fallback.

import { describe, expect, it } from 'vitest';

import { diffContextCompressor } from '../diff-context.js';
import { copiedSpansMatch, projectContext } from '../projection.js';

const DIFF = [
  'diff --git a/src/retry.py b/src/retry.py',
  'index 1111111..2222222 100644',
  '--- a/src/retry.py',
  '+++ b/src/retry.py',
  '@@ -10,10 +10,11 @@ def retry():',
  '     retry_context_line_zero = current_attempt * backoff_seconds',
  '     retry_context_line_one = retry_context_line_zero % retry_budget',
  '     retry_context_line_two = retry_context_line_one + jitter_window',
  '-    old_call()',
  '+    new_call()',
  '     retry_context_line_three = retry_context_line_two + base_delay',
  '     retry_context_line_four = retry_context_line_three * retry_multiplier',
  '     retry_context_line_five = retry_context_line_four + retry_timeout',
].join('\n');

const UNICODE = [
  'diff --git a/注释.ts b/注释.ts',
  '@@ -1,5 +1,6 @@',
  ' // 你好 😀 这是足够长的中文上下文注释第一行用来让省略有意义',
  ' // 你好 😀 这是足够长的中文上下文注释第二行用来让省略有意义',
  ' // 你好 😀 这是足够长的中文上下文注释第三行用来让省略有意义',
  '+const value = 1;',
  ' // 你好 😀 这是足够长的中文上下文注释第四行用来让省略有意义',
  ' // 你好 😀 这是足够长的中文上下文注释第五行用来让省略有意义',
  ' // 你好 😀 这是足够长的中文上下文注释第六行用来让省略有意义',
].join('\n');

const SHORT = [
  '@@ -1,3 +1,4 @@',
  '     const keepOne = alpha + beta + gamma;',
  '     const keepTwo = delta + epsilon + zeta;',
  '+const added = 1;',
  '     const trailingSingle = eta + theta;',
].join('\n');

describe('diffContextCompressor', () => {
  it('keeps every change line verbatim and replaces long context runs with line-numbered markers', () => {
    const compression = diffContextCompressor(DIFF);
    expect(compression.text.length).toBeLessThan(DIFF.length);
    expect(compression.text).toContain('-    old_call()');
    expect(compression.text).toContain('+    new_call()');
    expect(compression.text).not.toContain('retry_context_line_zero');
    expect(compression.text).not.toContain('retry_context_line_four');
    expect(compression.text).not.toContain('retry_context_line_five');
    expect(compression.text).toContain('retry_context_line_three');
    expect(compression.text).toContain(
      '... [2 unchanged context lines omitted; next new-file line is 12] ...',
    );
    expect(compression.text).toContain(
      '... [2 unchanged context lines omitted; next new-file line is 17] ...',
    );
    expect(compression.text).toContain('retry_context_line_two');
    // The kept lines are declared as copied spans and every span matches byte for byte.
    expect(compression.spans.length).toBeGreaterThan(0);
    expect(copiedSpansMatch(DIFF, compression.text, compression.spans)).toBe(true);
  });

  it('passes the invariants through projectContext and reports the saving in bytes and tokens', () => {
    const result = projectContext(DIFF, diffContextCompressor);
    expect(result.receipt.outcome).toBe('projected');
    expect(result.receipt.reason).toBe('projected');
    expect(result.receipt.savedBytes).toBeGreaterThan(0);
    expect(result.receipt.savedTokens).toBeGreaterThan(0);
    expect(result.receipt.spansChecked).toBeGreaterThan(0);
    expect(result.text).toBe(diffContextCompressor(DIFF).text);
  });

  it('counts UTF-8 bytes rather than UTF-16 code units for non-ASCII context', () => {
    const result = projectContext(UNICODE, diffContextCompressor);
    expect(result.receipt.outcome).toBe('projected');
    expect(result.text).toContain('+const value = 1;');
    expect(copiedSpansMatch(UNICODE, result.text, diffContextCompressor(UNICODE).spans)).toBe(true);
  });

  it('leaves a diff with insufficient context untouched and reports not-smaller-bytes', () => {
    const tiny = ['diff --git a/a.ts b/a.ts', '@@ -1,1 +1,1 @@', '-old', '+new'].join('\n');
    const result = projectContext(tiny, diffContextCompressor);
    expect(result.receipt.outcome).toBe('original');
    expect(result.receipt.reason).toBe('not-smaller-bytes');
    expect(result.text).toBe(tiny);
  });

  it('keeps both ends of a long run between two changes and a marker in its middle', () => {
    const middle = [
      '@@ -1,8 +1,8 @@',
      '+    const firstChange = computeFirstValue(input);',
      '     const middleContextOne = alpha * beta + gamma * delta;',
      '     const middleContextTwo = epsilon + zeta * eta;',
      '     const middleContextThree = theta + iota * kappa;',
      '     const middleContextFour = lambda + mu * nu;',
      '+    const secondChange = computeSecondValue(input);',
    ].join('\n');
    const compression = diffContextCompressor(middle);
    expect(compression.text).toContain('const firstChange');
    expect(compression.text).toContain('const secondChange');
    expect(compression.text).toContain('middleContextOne');
    expect(compression.text).toContain('middleContextFour');
    expect(compression.text).not.toContain('middleContextTwo');
    expect(compression.text).toContain(
      '... [2 unchanged context lines omitted; next new-file line is 5] ...',
    );
  });

  it('uses the singular marker when a run of three lines between changes drops one line', () => {
    const between = [
      '@@ -1,5 +1,5 @@',
      '+    const first = one();',
      '     const contextAlpha = alpha + beta + gamma;',
      '     const contextBeta = delta + epsilon + zeta + eta + theta + iota + kappa + lambda + mu;',
      '     const contextGamma = eta + theta + iota;',
      '+    const second = two();',
    ].join('\n');
    const compression = diffContextCompressor(between);
    expect(compression.text).toContain('contextAlpha');
    expect(compression.text).toContain('contextGamma');
    expect(compression.text).not.toContain('contextBeta');
    expect(compression.text).toContain(
      '... [1 unchanged context line omitted; next new-file line is 4] ...',
    );
  });

  it('keeps a run of short context lines whole when the marker would be larger than the dropped lines', () => {
    const shortRun = ['@@ -1,4 +1,5 @@', ' a', ' b', ' c', '+x'].join('\n');
    const compression = diffContextCompressor(shortRun);
    expect(compression.text).toBe(shortRun);
  });

  it('leaves lines outside hunks, a malformed hunk header and a trailing newline untouched', () => {
    const mixed = [
      'not a diff line at all',
      '@@ not-a-hunk-header',
      ' ctx outside any hunk',
      '@@ -1,4 +1,5 @@',
      ' ctx run with no change one long enough',
      ' ctx run with no change two long enough',
      ' ctx run with no change three long enough',
      '+added line',
      '@@ another malformed header',
      'tail',
      '',
    ].join('\n');
    const compression = diffContextCompressor(mixed);
    expect(compression.text.endsWith('\n')).toBe(true);
    expect(compression.text).toContain('not a diff line at all');
    expect(compression.text).toContain('@@ another malformed header');
    expect(copiedSpansMatch(mixed, compression.text, compression.spans)).toBe(true);
  });

  it('keeps a short context run whole rather than paying for a marker', () => {
    const compression = diffContextCompressor(SHORT);
    expect(compression.text).toBe(SHORT);
    expect(compression.spans.length).toBeGreaterThan(0);
  });
});
