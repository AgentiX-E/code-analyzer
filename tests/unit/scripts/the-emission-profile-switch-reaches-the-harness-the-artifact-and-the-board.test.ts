/**
 * **The emission-profile switch, followed from the dispatch input to the row on the board.** (R-310)
 *
 * `scripts/martian-decomposition.mjs` priced a category gate on the committed Martian artifact: dropping everything
 * outside `bug + security + performance` after the shipped twelve-comment cut reads **F1 33.63 against 27.57** (273
 * comments / 75 credited goldens against 429 / 83). The product can now be told that policy by name
 * (`--emission defects`); this file holds the benchmark side to the same promise:
 *
 *   1. the dispatch input and the environment variable the harness reads, defaulting to the shipped policy;
 *   2. the category list comes from the product's own `DEFECT_CATEGORIES`, not from a copy in the harness;
 *   3. the filter runs before the reviews and candidates are written, and `configuration.emission` records the arm;
 *   4. the record reader carries the key and does not invent it for older records.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { engineOf } from '../../../scripts/martian-field.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');

describe('the emission profile reaches the harness, the artifact and the board', () => {
  it('reads MARTIAN_EMISSION, defaults to the shipped policy, and refuses a name that is not a profile', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_EMISSION'] ?? 'shipped'");
    expect(HARNESS).toContain("EMISSION !== 'shipped' && EMISSION !== 'defects'");
    expect(HARNESS).toContain('MARTIAN_EMISSION is');
  });

  it('takes the three category names from the product rather than restating them', () => {
    expect(HARNESS).toContain(
      "await import('../../packages/intelligence/dist/review/emission-policy.js')",
    );
    expect(HARNESS).toContain('DEFECT_CATEGORIES');
    // **No second copy of the three names in the harness**: a local literal would drift from `DEFECT_EMISSION_STEPS`.
    expect(HARNESS).not.toMatch(
      /\[\s*['"]bug['"]\s*,\s*['"]security['"]\s*,\s*['"]performance['"]\s*\]/u,
    );
  });

  it('filters the written reviews by the profile and records the arm in the artifact', () => {
    expect(HARNESS).toContain('emission: EMISSION');
    expect(HARNESS).toContain(
      'const admitted = rankedOrder.filter((finding) => admittedByProfile(finding));',
    );
    expect(HARNESS).toMatch(
      /const ordered =\s*EMISSION_BUDGET === undefined\s*\?\s*admitted\s*:\s*admitted\.slice\(0, EMISSION_BUDGET\);/u,
    );
    expect(HARNESS).toContain('const posted = new Set(ordered);');
    expect(HARNESS).toContain('emitted: emittedBeforeCap.has(entry.finding) && posted.has(f)');
  });

  it('reads MARTIAN_EMISSION_BUDGET, refuses a budget outside 1..64, and records it in the configuration', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_EMISSION_BUDGET'] ?? ''");
    expect(HARNESS).toContain('MARTIAN_EMISSION_BUDGET is');
    expect(HARNESS).toMatch(
      /EMISSION_BUDGET === undefined \? \{\} : \{ emissionBudget: EMISSION_BUDGET \}/u,
    );
  });

  it('is declared as a dispatch input with shipped as its default and defects dispatchable', () => {
    expect(WORKFLOW).toMatch(
      /emission:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'shipped'\n\s+options: \['shipped', 'defects'\]/u,
    );
    expect(WORKFLOW).toContain("MARTIAN_EMISSION: ${{ inputs.emission || 'shipped' }}");
  });

  it('declares the optional budget as a dispatch input and passes it to the scoring step', () => {
    expect(WORKFLOW).toMatch(
      /emission_budget:\n\s+description: '[^']*'\n\s+required: false\n\s+type: string\n\s+default: ''/u,
    );
    expect(WORKFLOW).toContain("MARTIAN_EMISSION_BUDGET: ${{ inputs.emission_budget || '' }}");
  });

  it('is read back by the record rather than mistaken for the shipped arm', () => {
    const defects = engineOf(
      { configuration: { remarks: 'off', emission: 'defects' } },
      null,
    ) as Record<string, unknown>;
    expect(defects['emission']).toBe('defects');
    expect(defects['remarks']).toBe('off');
    // **Older records predate the key** and are carried without it rather than defaulted to a profile they never ran.
    const older = engineOf({ configuration: { remarks: 'off' } }, null) as Record<string, unknown>;
    expect('emission' in older).toBe(false);
  });

  it('reads the budget override back with the profile and ignores one outside 1..64', () => {
    const capped = engineOf(
      { configuration: { remarks: 'off', emission: 'defects', emissionBudget: 4 } },
      null,
    ) as Record<string, unknown>;
    expect(capped['emission']).toBe('defects');
    expect(capped['emissionBudget']).toBe(4);
    const malformed = engineOf(
      { configuration: { remarks: 'off', emission: 'defects', emissionBudget: 'four' } },
      null,
    ) as Record<string, unknown>;
    expect('emissionBudget' in malformed).toBe(false);
  });
});
