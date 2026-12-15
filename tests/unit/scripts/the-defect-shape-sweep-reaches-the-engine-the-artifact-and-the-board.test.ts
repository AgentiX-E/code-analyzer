/**
 * **The defect-shape switch, followed from the dispatch input to the row on the board.**
 *
 * R-264's gap put `18` of `29` competitor-only and `19` of `43` neither goldens in the corpus's `bug` category (§292);
 * R-265 rejected a sixth lane (§295). R-266's device adds one shared `DEFECT-SHAPE SWEEP` paragraph to the shipped five
 * lanes. **A switch that reaches the engine and not the artifact is a measurement of nothing**, so this file asserts:
 *
 *   1. the environment variable and its dispatch input, defaulting to the shipped file's switch (on since R-267);
 *   2. validation against the engine option and the constructor argument;
 *   3. the `configuration.defectShapes` key that keeps the swept prompt from being mistaken for the shipped one;
 *   4. the record reader that carries the key and leaves older records without inventing it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { engineOf } from '../../../scripts/martian-field.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');

function constructorOptions(): string {
  const start = HARNESS.indexOf('new LLMReviewEngine(');
  expect(start, 'the harness no longer constructs the engine').toBeGreaterThan(-1);
  return HARNESS.slice(start, HARNESS.indexOf(');', start));
}

describe('the defect-shape sweep reaches the engine, the artifact and the board', () => {
  it('is read from the environment the workflow sets, defaulting to the shipped file switch', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_DEFECT_SHAPES']");
    expect(HARNESS).toContain('readReviewDefaults()');
    expect(HARNESS).toContain('SHIPPED.knobs.defectShapes');
    expect(WORKFLOW).toContain('MARTIAN_DEFECT_SHAPES:');
    expect(WORKFLOW).toContain("inputs.defect_shapes || 'on'");
  });

  it('is passed to the engine constructor beside the lane set and breadth switch', () => {
    expect(constructorOptions()).toContain('defectShapes: DEFECT_SHAPES');
    expect(constructorOptions()).toContain('lanes: LANES');
    expect(constructorOptions()).toContain('breadthContract: BREADTH');
  });

  it('is recorded in the artifact, because that is what the comparison sees', () => {
    expect(HARNESS).toContain("defectShapes: DEFECT_SHAPES ? 'on' : 'off'");
  });

  it('is declared as a dispatch input with on as its default and off still dispatchable', () => {
    expect(WORKFLOW).toMatch(
      /defect_shapes:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'on'\n\s+options: \['off', 'on'\]/u,
    );
  });

  it('is read back by the record rather than mistaken for an unset switch', () => {
    expect(
      engineOf({ configuration: { remarks: 'off', laneSet: 'shipped', defectShapes: 'on' } }, null),
    ).toEqual({
      remarks: 'off',
      source: 'recorded',
      laneSet: 'shipped',
      defectShapes: 'on',
    });
    // **Older records predate the key**, and are carried without it rather than defaulted to a prompt they never ran.
    expect(engineOf({ configuration: { remarks: 'off', laneSet: 'shipped' } }, null)).toEqual({
      remarks: 'off',
      source: 'recorded',
      laneSet: 'shipped',
    });
  });
});
