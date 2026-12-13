/**
 * **A gate that audits one artifact is a gate one artifact can satisfy.**
 *
 * `aacr-record-audit.yml` replayed `benchmarks/aacr-run-47794625583.json` and nothing else. The fourteen recorded runs in
 * this repository each carry a published figure, a keep bitmap and the emission steps they claim to have applied - and
 * **the only way those three can disagree is with each other**, so a run that drifted would have kept its figure and lost
 * its audit. The step now loops over the population, and this file holds the loop to the population rather than to a
 * filename.
 *
 * **The floor is a ratchet and not an equality.** A later round buys more runs; the step then audits more of them without
 * anybody editing it. What the floor catches is the other direction - an artifact removed or renamed, which silently
 * shrinks what "every recorded run" means.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'aacr-record-audit.yml'), 'utf8');

describe('the record audit covers the population, not one file', () => {
  it('loops over every recorded run', () => {
    expect(WORKFLOW).toContain('for artifact in benchmarks/aacr-run-*.json');
    // **`set -euo pipefail` and a non-zero from any iteration**, because a loop whose body swallows its exit status is a
    // loop that prints fourteen lines and fails on none of them.
    expect(WORKFLOW).toContain('set -euo pipefail');
  });

  it('fails when the population shrinks', () => {
    expect(WORKFLOW).toMatch(/if \[ "\$\{count\}" -lt \d+ \]/u);
    expect(WORKFLOW).toContain('the population shrank');
  });

  it('is holding a floor the committed runs can meet', () => {
    const runs = readdirSync(join(ROOT, 'benchmarks')).filter(
      (name) => name.startsWith('aacr-run-') && name.endsWith('.json'),
    );
    const floor = /if \[ "\$\{count\}" -lt (\d+) \]/u.exec(WORKFLOW);
    expect(floor).not.toBeNull();
    expect(runs.length).toBeGreaterThanOrEqual(Number(floor?.[1]));
  });
});
