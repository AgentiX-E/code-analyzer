/**
 * **The emission-profile switch, followed from the dispatch input to the row on the board.** (R-310, R-313)
 *
 * `scripts/martian-decomposition.mjs` priced a category gate on the committed Martian artifact: dropping everything
 * outside `bug + security + performance` after the shipped twelve-comment cut reads **F1 33.63 against 27.57** (273
 * comments / 75 credited goldens against 429 / 83). R-313 priced a corroboration gate the same way: keeping only
 * findings at least two lanes reached reads **F1 0.4145 all / 0.4150 Core** on the R-312 paid matrix against
 * 0.2991 / 0.2844. The product can be told either policy by name (`--emission defects`, `--emission corroborated`);
 * this file holds the benchmark side to the same promise:
 *
 *   1. the dispatch input and the environment variable the harness reads, defaulting to the shipped policy;
 *   2. the category list and the agreement threshold come from the product's own profile table, not from copies in
 *      the harness;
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
    expect(HARNESS).toContain(
      "EMISSION !== 'shipped' && EMISSION !== 'defects' && EMISSION !== 'corroborated'",
    );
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

  it('takes the corroboration threshold from the product’s own profile steps rather than restating two', () => {
    expect(HARNESS).toContain('EMISSION_PROFILES');
    expect(HARNESS).toContain("step.kind === 'require-agreement'");
    // **No hard-coded `agreement >= 2` in the harness**: the threshold is `CORROBORATED_EMISSION_STEPS`'s `min`.
    expect(HARNESS).not.toMatch(/agreement\s*>=\s*2/u);
  });

  it('gates the ranked pool before the budget, the order the product applies, and records that order', () => {
    expect(HARNESS).toContain('emission: EMISSION');
    // **The gate runs over the engine's pre-cap ranked pool**, so a finding the cap would have kept out still
    // competes for a slot when the profile admits it - the order `review pr --emission ...` applies, where the
    // policy's gate precedes its twelve-comment budget (R-314, §337).
    expect(HARNESS).toContain("emissionOrder: 'gate-before-budget'");
    expect(HARNESS).toContain(
      'engine.lastRanked.map((entry) => correctedFor.get(entry.finding) ?? entry.finding)',
    );
    expect(HARNESS).toContain(
      'const admitted = rankedPool.filter((finding) => admittedByProfile(finding));',
    );
    // **The budget is the profile's own budget step**, read from the product's table rather than restated here.
    expect(HARNESS).toContain(
      "const PROFILE_BUDGET = EMISSION_PROFILES[EMISSION].find((step) => step.kind === 'budget').k;",
    );
    expect(HARNESS).toContain('const posted = new Set(ordered);');
    // **Emitted means posted by this order**, because a gate-first fill can reach a candidate the engine's own cap
    // did not keep - the flag cannot require membership in the cap any more.
    expect(HARNESS).toContain('emitted: posted.has(f)');
    expect(HARNESS).not.toContain('emittedBeforeCap.has(entry.finding) && posted.has(f)');
    // **The cap-then-gate order is gone**: the profile filter no longer reads the engine's post-cap slice.
    expect(HARNESS).not.toContain('rankedOrder.filter((finding) => admittedByProfile(finding))');
  });

  it('re-cuts the pool matrix when the pre-cap flag is on instead of a matrix that run never wrote', () => {
    // **A declared dispatch input that fails the job it configures is a defect**: the pre-cap run writes
    // `martian-pool-matrix.json` and `martian-pool-comparison.json`, so a Re-cut step hard-wired to the
    // emitted-run filenames would fail after the judge had already been paid for.
    expect(WORKFLOW).toMatch(
      /if \[ "\$MARTIAN_PRECAP" = "on" \]; then\s+matrix=benchmarks\/martian-pool-matrix\.json\s+field=benchmarks\/martian-pool-comparison\.json/u,
    );
    expect(WORKFLOW).toContain('node scripts/martian-selection-curve.mjs "$matrix"');
  });

  it('checks the pooled price before any step that writes into the benchmark tree', () => {
    // **A check that reads a committed record after the run has overwritten it fails on the run, not on the record.**
    // The pre-cap judge pass writes `benchmarks/martian-pool-matrix.json`; the check of `martian-pooled-price.json`
    // derives its price from the committed matrices, so it has to run before the first step that writes them. Run
    // `51008354459` paid for its judge and then failed at this ordering; the reading itself was complete.
    const check = WORKFLOW.indexOf(
      'node scripts/martian-pooled-price.mjs --check benchmarks/martian-pooled-price.json',
    );
    const writes = WORKFLOW.indexOf('run: node .github/scripts/field-comparison.mjs');
    expect(check).toBeGreaterThan(-1);
    expect(writes).toBeGreaterThan(-1);
    expect(check).toBeLessThan(writes);
  });

  it('reads MARTIAN_EMISSION_BUDGET, refuses a budget outside 1..64, and records it in the configuration', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_EMISSION_BUDGET'] ?? ''");
    expect(HARNESS).toContain('MARTIAN_EMISSION_BUDGET is');
    expect(HARNESS).toMatch(
      /EMISSION_BUDGET === undefined \? \{\} : \{ emissionBudget: EMISSION_BUDGET \}/u,
    );
  });

  it('is declared as a dispatch input with shipped as its default and defects and corroborated dispatchable', () => {
    expect(WORKFLOW).toMatch(
      /emission:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'shipped'\n\s+options: \['shipped', 'defects', 'corroborated'\]/u,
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
    const corroborated = engineOf(
      { configuration: { remarks: 'off', emission: 'corroborated' } },
      null,
    ) as Record<string, unknown>;
    expect(corroborated['emission']).toBe('corroborated');
    // **An unknown name is still dropped** rather than echoed into a row a reader would trust.
    const unknown = engineOf(
      { configuration: { remarks: 'off', emission: 'corroborated-maybe' } },
      null,
    ) as Record<string, unknown>;
    expect('emission' in unknown).toBe(false);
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
