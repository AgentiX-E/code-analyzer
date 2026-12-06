// @code-analyzer/scripts — the determinism arm is dispatchable, paired, and priced on one key
//
// R-222 built the generation-side determinism device in the product (off by default). A device nobody can dispatch is
// a device nobody can price, and a pair that differs in more than one key is not a price. This file locks the three
// seams that make the measurement real: the planner buys a clean pair, the workflow declares and maps the input, and
// the harness records the switch in the artifact beside the engine that received it.
//
// **What this does not claim**: that the device wins. That is the paid paired run's number, read from the artifact.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { BASE, planMatrix } from '../../../.github/scripts/aacr-plan-matrix.mjs';
import { INPUT_VARS } from '../../../.github/scripts/aacr-plan-matrix-cli.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'aacr-bench.yml'), 'utf8');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'aacr-bench.mjs'), 'utf8');

describe('the determinism arm can be bought as one clean pair', () => {
  it('has a BASE key so every row records which side of the device it ran', () => {
    expect(BASE).toHaveProperty('determinism');
  });

  it('pair buys the baseline and one arm differing only in determinism', () => {
    const rows = planMatrix({ determinism: 'pair' });
    expect(rows).toHaveLength(2);
    expect(rows[0]!['determinism']).toBe('off');
    expect(rows[1]!['determinism']).toBe('on');
    const differing = Object.keys(BASE).filter((k) => rows[0]![k] !== rows[1]![k]);
    expect(differing).toEqual(['determinism']);
  });

  it('on alone buys one arm, and every row still carries all keys', () => {
    const rows = planMatrix({ determinism: 'on' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!['determinism']).toBe('on');
    const keys = Object.keys(BASE).sort();
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(keys);
  });

  it('is a declared workflow input, mapped by the planner and exported to the harness', () => {
    expect(INPUT_VARS).toContain('determinism');
    expect(WORKFLOW).toMatch(/determinism:/u);
    expect(WORKFLOW).toMatch(/AACR_DETERMINISM:/u);
  });

  it('is read by the harness, passed to the engine, and recorded in the artifact', () => {
    expect(HARNESS).toMatch(/AACR_DETERMINISM/u);
    expect(HARNESS.match(/determinism: DETERMINISM/gu) ?? []).toHaveLength(2);
  });
});
