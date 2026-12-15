/**
 * **The context-projection switch, followed from the dispatch input to the row on the board.**
 *
 * R-268 wires the context-economy contract (R-267, §299) into the review prompt path behind an off-by-default switch.
 * **A switch that reaches the engine and not the artifact is a measurement of nothing**, so this file asserts:
 *
 *   1. the environment variable and its dispatch input, defaulting to `off` (the byte-identical shipped prompt);
 *   2. validation against the engine option and the constructor argument;
 *   3. the `configuration.contextProjection` key and the `contextProjection` receipt block that price the saving;
 *   4. the record reader that carries the key and leaves older records without inventing it;
 *   5. the pre-registered decision table in `docs/EVAL-CONTRACT.md` §300 exists before the dispatch.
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

describe('the context projection reaches the engine, the artifact and the board', () => {
  it('is read from the environment the workflow sets, defaulting to off', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_CONTEXT_PROJECTION'] ?? 'off'");
    expect(WORKFLOW).toContain('MARTIAN_CONTEXT_PROJECTION:');
    expect(WORKFLOW).toContain("inputs.context_projection || 'off'");
  });

  it('is passed to the engine constructor beside the defect-shape switch', () => {
    expect(constructorOptions()).toContain('contextProjection: CONTEXT_PROJECTION');
    expect(constructorOptions()).toContain('defectShapes: DEFECT_SHAPES');
  });

  it('is recorded in the artifact with its receipt totals, because that is what the comparison sees', () => {
    expect(HARNESS).toContain("contextProjection: CONTEXT_PROJECTION ? 'on' : 'off'");
    expect(HARNESS).toContain('contextProjection: CONTEXT_PROJECTION ? projectionTotals : null');
    expect(HARNESS).toContain('projectionTotals.savedTokens += receipt.savedTokens');
    expect(HARNESS).toContain('projectionTotals.reasons[receipt.reason]');
  });

  it('is declared as a dispatch input with off as its default and on still dispatchable', () => {
    expect(WORKFLOW).toMatch(
      /context_projection:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'off'\n\s+options: \['off', 'on'\]/u,
    );
  });

  it('is read back by the record rather than mistaken for an unset switch', () => {
    expect(
      engineOf(
        { configuration: { remarks: 'off', laneSet: 'shipped', contextProjection: 'on' } },
        null,
      ),
    ).toEqual({
      remarks: 'off',
      source: 'recorded',
      laneSet: 'shipped',
      contextProjection: 'on',
    });
    // Older records predate the key and are carried without it rather than defaulted to a prompt they never ran.
    expect(engineOf({ configuration: { remarks: 'off', laneSet: 'shipped' } }, null)).toEqual({
      remarks: 'off',
      source: 'recorded',
      laneSet: 'shipped',
    });
  });

  it('keeps its pre-registered decision table in the eval contract', () => {
    expect(CONTRACT).toContain('### 300 R-268');
    expect(CONTRACT).toContain('contextProjection.savedTokens > 0');
    expect(CONTRACT).toContain('`0.2965`');
    expect(CONTRACT).toMatch(/max_pairs`?\s*\|\s*`?6000/u);
  });
});
