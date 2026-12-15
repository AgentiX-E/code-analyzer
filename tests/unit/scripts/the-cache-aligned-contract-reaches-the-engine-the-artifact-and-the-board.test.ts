/**
 * **The cache-aligned contract switch, followed from the dispatch input to the row on the board.**
 *
 * R-269 wires the cache-aligned pull-request contract behind an off-by-default switch. A switch that reaches the
 * engine and not the artifact is a measurement of nothing, so this file asserts:
 *
 *   1. the environment variable and its dispatch input, defaulting to `off` (the byte-identical shipped prompt);
 *   2. the constructor argument and the `configuration.cachePrefix` key that attribute the arm;
 *   3. the `generationSpend` block that carries the vendor's cache split beside the board row;
 *   4. the record reader that carries the key and leaves older records without inventing it;
 *   5. the pre-registered decision table in `docs/EVAL-CONTRACT.md` §302 exists before the dispatch.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { engineOf } from '../../../scripts/martian-field.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');
const CONTRACT = readFileSync(join(ROOT, 'docs', 'EVAL-CONTRACT.md'), 'utf8');

function constructorOptions(): string {
  const start = HARNESS.indexOf('new LLMReviewEngine(');
  expect(start, 'the harness no longer constructs the engine').toBeGreaterThan(-1);
  return HARNESS.slice(start, HARNESS.indexOf(');', start));
}

describe('the cache-aligned contract reaches the engine, the artifact and the board', () => {
  it('is read from the environment the workflow sets, defaulting to off', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_CACHE_PREFIX'] ?? 'off'");
    expect(WORKFLOW).toContain('MARTIAN_CACHE_PREFIX:');
    expect(WORKFLOW).toContain("inputs.cache_prefix || 'off'");
  });

  it('is passed to the engine constructor beside the other prompt switches', () => {
    expect(constructorOptions()).toContain('cachePrefix: CACHE_PREFIX');
    expect(constructorOptions()).toContain('contextProjection: CONTEXT_PROJECTION');
    expect(constructorOptions()).toContain('defectShapes: DEFECT_SHAPES');
  });

  it('is recorded in the artifact with the cache split a verdict needs', () => {
    expect(HARNESS).toContain("cachePrefix: CACHE_PREFIX ? 'on' : 'off'");
    expect(HARNESS).toContain('generationSpend: generationSpendOf(ledger)');
    for (const field of [
      'cacheHitTokens: totals.cacheHitTokens',
      'promptTokens: totals.promptTokens',
      'cacheMissTokens: totals.cacheMissTokens',
      'completionTokens: totals.completionTokens',
      'costUsd: round(totals.costUsd, 6)',
      'cacheHitRatio: totals.cacheHitRatio === null ? null : round(totals.cacheHitRatio, 4)',
      'byTag: ledger.byTag().map',
    ]) {
      expect(HARNESS).toContain(field);
    }
  });

  it('is declared as a dispatch input with off as its default and on still dispatchable', () => {
    expect(WORKFLOW).toMatch(
      /cache_prefix:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'off'\n\s+options: \['off', 'on'\]/u,
    );
  });

  it('is read back by the record rather than mistaken for an unset switch', () => {
    expect(
      engineOf({ configuration: { remarks: 'off', laneSet: 'shipped', cachePrefix: 'on' } }, null),
    ).toEqual({
      remarks: 'off',
      source: 'recorded',
      laneSet: 'shipped',
      cachePrefix: 'on',
    });
    // Older records predate the key and are carried without it rather than defaulted to a layout they never ran.
    expect(engineOf({ configuration: { remarks: 'off', laneSet: 'shipped' } }, null)).toEqual({
      remarks: 'off',
      source: 'recorded',
      laneSet: 'shipped',
    });
  });

  it('keeps its pre-registered decision table in the eval contract', () => {
    expect(CONTRACT).toContain('### 302 R-269');
    expect(CONTRACT).toContain('`cacheHitTokens >= 400,000`');
    expect(CONTRACT).toContain('`cacheHitTokens < 200,000`');
    expect(CONTRACT).toContain('`0.2965`');
    expect(CONTRACT).toContain('generationSpend');
  });
});
