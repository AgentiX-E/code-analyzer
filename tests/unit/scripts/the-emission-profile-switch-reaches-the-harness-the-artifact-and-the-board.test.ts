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
    expect(HARNESS).toMatch(
      /EMISSION === 'defects'\s*\?\s*rankedOrder\.filter\(\(finding\) => admittedByProfile\(finding\)\)\s*:\s*rankedOrder/u,
    );
    expect(HARNESS).toContain(
      'emitted: emittedBeforeCap.has(entry.finding) && admittedByProfile(f)',
    );
  });

  it('is declared as a dispatch input with shipped as its default and defects dispatchable', () => {
    expect(WORKFLOW).toMatch(
      /emission:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'shipped'\n\s+options: \['shipped', 'defects'\]/u,
    );
    expect(WORKFLOW).toContain("MARTIAN_EMISSION: ${{ inputs.emission || 'shipped' }}");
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
});
