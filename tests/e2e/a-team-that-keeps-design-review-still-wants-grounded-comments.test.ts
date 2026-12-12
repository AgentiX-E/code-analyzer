// A team that keeps its design discussion in review, and still wants every other comment on a line it changed:
//
// A second user story about the same step, and the one §270 could not serve. The first team says "only comment on lines I
// changed"; the second says "yes, except design". A grounding requirement cannot judge a design remark - its subject is the
// shape of the change, not one of its lines - so a policy that applies it to `architecture` removes review the team asked
// to keep, and a policy that applies it to nothing removes the device.
//
// **What this case is for.** The scoped step has no preset in the product (§271 refused it one on the retention rule), so
// this file composes it the way a caller would: the shipped policy's own steps with the exemption named, driven through
// the `applyEmissionPolicy` entry the CLI calls, over the same judged artifact §270 and §271 price. **If the parameter
// could not be used by a caller, the measurement would be of a policy nobody can run.**
//
// Every figure asserted here is one `benchmarks/aacr-grounded-lane.json` publishes for the same fifty pull requests.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { SHIPPED_EMISSION_STEPS, applyEmissionPolicy } from '@code-analyzer/intelligence';

import type { EmissionStep } from '@code-analyzer/intelligence';

import { maximumMatching } from '../../.github/scripts/aacr-policy-sweep.mjs';

interface Ranked {
  readonly pr: string;
  readonly path: string;
  readonly category: string;
  readonly lane: string;
  readonly severity: string;
  readonly score: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly features?: { readonly grounded?: boolean };
  readonly matchedGoldens: readonly number[];
}

function load(path: string): Ranked[] {
  const artifact = JSON.parse(readFileSync(path, 'utf8')) as { rankedFindings: Ranked[] };
  return artifact.rankedFindings;
}

function subjects(findings: readonly Ranked[]) {
  return findings.map((finding) => ({
    ...finding,
    grounded: finding.features?.grounded === true,
  }));
}

/**
 * **The policy a caller writes when it wants the requirement without losing design review.**
 *
 * Composed from the shipped steps rather than hard-coded, so the case prices the same budget and the same drop steps every
 * published table quotes, with one step changed.
 */
const DESIGN_KEEPING_STEPS: readonly EmissionStep[] = [
  { kind: 'drop', categories: ['test'] },
  { kind: 'drop-path-class', classes: ['test'] },
  { kind: 'require-grounded', except: ['architecture'] },
  { kind: 'budget', k: 12 },
];

function posted(findings: readonly Ranked[], steps: readonly EmissionStep[]) {
  const byPull = new Map<string, Ranked[]>();
  for (const finding of findings) {
    const list = byPull.get(finding.pr) ?? [];
    list.push(finding);
    byPull.set(finding.pr, list);
  }
  let emitted = 0;
  let credited = 0;
  let ungrounded = 0;
  let designKept = 0;
  for (const list of byPull.values()) {
    const outcome = applyEmissionPolicy(subjects(list), steps);
    emitted += outcome.kept.length;
    ungrounded += outcome.droppedUngrounded;
    designKept += (outcome.kept as unknown as Ranked[]).filter(
      (finding) => finding.category === 'architecture',
    ).length;
    credited += maximumMatching(
      (outcome.kept as unknown as Ranked[]).map((finding) => finding.matchedGoldens),
    );
  }
  return { emitted, credited, ungrounded, designKept };
}

const SOURCE = 'benchmarks/aacr-run-48485564269-fold.json';

describe('a team that keeps design review still gets the rest of its comments on its own lines', () => {
  it('posts 263 comments and removes ten, having kept the eighteen design remarks the gate would have taken', () => {
    // **The three numbers and the population each one is about.** After the drop steps the gate is asked about 400 comments;
    // 28 of them are ungrounded and 18 of those are `architecture`, so the scoped step removes 10 and keeps 18 where the
    // unscoped one removes 28. The budget then posts **263** comments - one more than the unscoped policy's 257, because
    // the ten slots the gate frees are spent on comments it kept - and **eighty of the 263 are design remarks**, which is
    // the lane the caller asked to keep.
    const result = posted(load(SOURCE), DESIGN_KEEPING_STEPS);
    expect(result).toEqual({ emitted: 263, credited: 144, ungrounded: 10, designKept: 80 });
  });

  it('removes ten of the twenty-eight ungrounded comments the gate sees, and exempts eighteen', () => {
    // **The population the step is applied to**, before the budget hides any of it: 28 ungrounded, 18 of them exempt. A
    // report that quoted only the ten would look like a device that barely works; one that quoted only the eighteen would
    // look like a device that never runs.
    const gateOnly = posted(load(SOURCE), [
      { kind: 'drop', categories: ['test'] },
      { kind: 'drop-path-class', classes: ['test'] },
      { kind: 'require-grounded', except: ['architecture'] },
    ]);
    const unscopedGate = posted(load(SOURCE), [
      { kind: 'drop', categories: ['test'] },
      { kind: 'drop-path-class', classes: ['test'] },
      { kind: 'require-grounded' },
    ]);
    expect(unscopedGate.ungrounded).toBe(28);
    expect(gateOnly.ungrounded).toBe(10);
    expect(unscopedGate.ungrounded - gateOnly.ungrounded).toBe(18);
  });

  it('agrees with the published reading when the budget runs first, which is the order the instrument prices', () => {
    // **Two orders, two policies, and the artifact names one of them.** §271's instrument applies the shipped cut and then
    // the requirement, so its `removed` for this dispatch is nine - and a caller who runs the requirement before the budget
    // gets ten. The difference is one comment the cap would have hidden; neither number is wrong, and a file that asserted
    // one for the other would be quoting a population it did not measure.
    const shippedPoint = posted(load(SOURCE), [
      { kind: 'drop', categories: ['test'] },
      { kind: 'drop-path-class', classes: ['test'] },
      { kind: 'budget', k: 12 },
      { kind: 'require-grounded', except: ['architecture'] },
    ]);
    const reading = JSON.parse(readFileSync('benchmarks/aacr-grounded-lane.json', 'utf8')) as {
      records: { name: string; removed: { comments: number } }[];
    };
    const dispatch = reading.records[1];
    expect(dispatch).toBeDefined();
    expect(shippedPoint.ungrounded).toBe(dispatch?.removed.comments);
    expect(shippedPoint.emitted).toBe(262);
  });

  it('posts more comments than the unscoped policy and fewer than the shipped one', () => {
    // **The sandwich the parameter sits in**, and the reason it is a parameter rather than a preset: it is strictly more
    // permissive than `LOCAL_EMISSION_STEPS` and strictly less permissive than the shipped policy.
    const scoped = posted(load(SOURCE), DESIGN_KEEPING_STEPS);
    const shipped = posted(load(SOURCE), SHIPPED_EMISSION_STEPS);
    expect(scoped.emitted).toBeGreaterThan(257);
    expect(scoped.emitted).toBeLessThan(shipped.emitted);
    expect(shipped.emitted).toBe(271);
  });

  it('still posts nothing about a line the change did not touch, outside the lane it exempted', () => {
    // **The property, not a count.** A design remark may be about the whole change; every other comment that reaches a
    // reader has to stand on an added line, or the caller's request was answered in words only.
    const kept = applyEmissionPolicy(subjects(load(SOURCE)), DESIGN_KEEPING_STEPS).kept;
    const loose = (kept as unknown as (Ranked & { grounded: boolean })[]).filter(
      (finding) => finding.category !== 'architecture' && !finding.grounded,
    );
    expect(loose).toEqual([]);
  });
});
