/**
 * **The lane-set switch, followed from the dispatch input to the row on the board.**
 *
 * R-264 priced the generation gap: our pool reaches `101` of the corpus's `173` goldens and `29` competitor-only plus `43`
 * neither goldens sit in the corpus's `bug` category. **The shipped five lanes ask security, architecture, performance,
 * maintainability and testing questions; no lane asks the general behavioural question where those misses sit**, and
 * `wide` - the shipped set plus `behaviour` - is the device R-265 registers. **A switch that reaches the engine and not
 * the artifact is a measurement of nothing**, so this file asserts every link before a paid run can be dispatched:
 *
 *   1. the environment variable and its dispatch input;
 *   2. validation against the engine's own `LANE_SETS` and the `lanes` constructor option;
 *   3. the `configuration.laneSet` key that keeps a wide row from being mistaken for the shipped one;
 *   4. the record reader that carries the key into the board record, and leaves older records without inventing it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { engineOf } from '../../../scripts/martian-field.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');

/** The constructor's argument list, from `new LLMReviewEngine(` to the end of that statement. */
function constructorOptions(): string {
  const start = HARNESS.indexOf('new LLMReviewEngine(');
  expect(start, 'the harness no longer constructs the engine').toBeGreaterThan(-1);
  return HARNESS.slice(start, HARNESS.indexOf(');', start));
}

describe('the lane set reaches the engine, the artifact and the board', () => {
  it('is read from the environment the workflow sets', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_LANE_SET']");
    expect(WORKFLOW).toContain('MARTIAN_LANE_SET:');
    // **`shipped` is the product** and the default of the dispatch input; a missing input must not silently turn a run
    // into the wider arm.
    expect(WORKFLOW).toContain("inputs.lane_set || 'shipped'");
  });

  it('is validated against the engine sets and passed as its lanes', () => {
    // **One definition of what a lane set is**, imported from the module that builds the prompts, so a name cannot mean
    // one set to a script and another to the engine.
    expect(HARNESS).toContain('packages/intelligence/dist/review/llm/prompts.js');
    expect(HARNESS).toContain('LANE_SETS');
    expect(HARNESS).toMatch(/Object\.hasOwn\(LANE_SETS, LANE_SET\)/u);
    expect(constructorOptions()).toContain('lanes: LANES');
    // **Beside the two switches this board already records**, not instead of them: a run that lost one would report a
    // product that never existed.
    expect(constructorOptions()).toContain('remarks: REMARKS');
    expect(constructorOptions()).toContain('breadthContract: BREADTH');
  });

  it('is recorded in the artifact, because that is what the comparison sees', () => {
    expect(HARNESS).toContain('laneSet: LANE_SET');
    expect(HARNESS).toContain("remarks: REMARKS ? 'on' : 'off'");
    expect(HARNESS).toContain("breadth: BREADTH ? 'lane' : 'shared'");
  });

  it('is declared as a dispatch input with the shipped set as its default', () => {
    expect(WORKFLOW).toMatch(
      /lane_set:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'shipped'/u,
    );
    expect(WORKFLOW).toContain(
      "options: ['shipped', 'wide', 'behaviour', 'reviewer', 'stateful', 'lean']",
    );
  });

  it('is read back by the record rather than mistaken for an unset switch', () => {
    const configuration = engineOf({ configuration: { remarks: 'off', laneSet: 'wide' } }, null);
    expect(configuration).toEqual({
      remarks: 'off',
      source: 'recorded',
      laneSet: 'wide',
    });
    // **Older records predate the key**, and are carried without it rather than defaulted to a product they never named.
    expect(engineOf({ configuration: { remarks: 'off' } }, null)).toEqual({
      remarks: 'off',
      source: 'recorded',
    });
  });
});
