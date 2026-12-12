// The user story the `local` preset exists for, proved on the corpus that measured it:
//
// A team adopting the reviewer says "only comment on lines my pull request actually changed". A comment about a line the
// change did not touch cannot be acted on in the diff view, and the reviewer already computes the fact that decides it -
// `weighFinding`'s `grounded`, the range intersection it gives the largest weight in the actionability score - but the
// shipped policy never reads it. Before this preset there was no way to ask for the trade.
//
// **This is an end-to-end case rather than a unit restatement**: it reads a published artifact's own judged findings, maps
// them through the public `EmissionSubject` shape the way a harness must, and drives them through the same
// `applyEmissionPolicy` entry the CLI calls. **The mapping is part of the test**, because a caller that forgets to carry
// `grounded` gets an empty review - and an empty review is the failure this file wants to be loud.
//
// Every figure asserted here is one `benchmarks/aacr-grounded-gate.json` publishes for the same fifty pull requests.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  LOCAL_EMISSION_STEPS,
  SHIPPED_EMISSION_STEPS,
  applyEmissionPolicy,
} from '@code-analyzer/intelligence';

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

/** **What a harness must do to the artifact's rows before a policy can read them.** */
function subjects(findings: readonly Ranked[]) {
  return findings.map((finding) => ({
    ...finding,
    grounded: finding.features?.grounded === true,
  }));
}

/** What a policy posts, pull request by pull request, and what those comments were judged to describe. */
function posted(findings: readonly Ranked[], steps: typeof LOCAL_EMISSION_STEPS) {
  const byPull = new Map<string, Ranked[]>();
  for (const finding of findings) {
    const list = byPull.get(finding.pr) ?? [];
    list.push(finding);
    byPull.set(finding.pr, list);
  }
  let emitted = 0;
  let credited = 0;
  let ungrounded = 0;
  for (const list of byPull.values()) {
    const outcome = applyEmissionPolicy(subjects(list), steps);
    emitted += outcome.kept.length;
    ungrounded += outcome.droppedUngrounded;
    credited += maximumMatching(
      (outcome.kept as unknown as Ranked[]).map((finding) => finding.matchedGoldens),
    );
  }
  return { emitted, credited, ungrounded };
}

const SOURCE = 'benchmarks/aacr-run-48485564269-fold.json';

describe('a team that asks for comments on its own lines gets them, and nothing else', () => {
  it('posts 257 comments and keeps 143 of them right, against 271 and 146 for the shipped policy', () => {
    // §270's record for this run: precision `0.5387 → 0.5564`, a trade that spends 14 comments to lose 3 credited
    // reference comments. **The preset is worth +1.77 precision points on these fifty pull requests**, which is the whole
    // claim it makes.
    const result = posted(load(SOURCE), LOCAL_EMISSION_STEPS);
    // **The gate sees more than the cap would have posted**: 28 ungrounded comments survive the drop steps, and 14 of them
    // would have been inside the top twelve. The 28 is what a reader is told was removed; the 14 is what the count of
    // posted comments would have differed by if the budget had run first.
    expect(result).toEqual({ emitted: 257, credited: 143, ungrounded: 28 });
    expect(143 / 257).toBeGreaterThan(146 / 271);
  });

  it('never posts a comment about a line the change did not touch, which is the request the caller made', () => {
    const artifacts = load(SOURCE);
    const kept = applyEmissionPolicy(subjects(artifacts), LOCAL_EMISSION_STEPS).kept;
    // **The property, not a count**: every comment that reaches a reader stands on an added line.
    expect((kept as unknown as { grounded: boolean }[]).every((finding) => finding.grounded)).toBe(
      true,
    );
    const dropped = artifacts.length - kept.length;
    expect(dropped).toBeGreaterThan(0);
  });

  it('tells the caller how many it removed, and accounts for every finding it was given', () => {
    const artifacts = load(SOURCE);
    const outcome = applyEmissionPolicy(subjects(artifacts), LOCAL_EMISSION_STEPS);
    // **A filter is not a cap**, and the report says so: the removals are counted as ungrounded, never as truncation.
    expect(outcome.droppedUngrounded).toBe(28);
    const sum = (entries: readonly { readonly count: number }[]) =>
      entries.reduce((total, entry) => total + entry.count, 0);
    // **The identity a reader relies on**: what came in is what was kept plus each named reason it did not.
    expect(
      outcome.kept.length +
        outcome.droppedUngrounded +
        sum(outcome.droppedByCategory) +
        sum(outcome.droppedByPathClass) +
        outcome.truncated,
    ).toBe(artifacts.length);
  });

  it('gives an empty review to a harness that forgets to say where its comments sit', () => {
    // **Absent is false**, and the failure is loud rather than silent: a caller that maps the artifact's rows without
    // carrying `features.grounded` loses every comment. The alternative - treating unknown as grounded - would make the
    // preset a no-op on the one caller that needed it, which is §54's defect with a new field name.
    const unmapped = load(SOURCE);
    const outcome = applyEmissionPolicy(unmapped, LOCAL_EMISSION_STEPS);
    expect(outcome.kept).toEqual([]);
    // **Four hundred, not four hundred and eighty**: the preset's drop steps run first and take eighty test findings with
    // them, so the gate is asked about the population that survived them and refuses all of it.
    expect(outcome.droppedUngrounded).toBe(400);
    expect(
      outcome.droppedUngrounded +
        outcome.droppedByCategory.reduce((n, e) => n + e.count, 0) +
        outcome.droppedByPathClass.reduce((n, e) => n + e.count, 0),
    ).toBe(unmapped.length);
  });

  it('leaves the shipped policy posting what it posted before', () => {
    // **The default is untouched**, so the figure every published table quotes is still the figure this build produces.
    const shipped = posted(load(SOURCE), SHIPPED_EMISSION_STEPS);
    expect(shipped.emitted).toBe(271);
    expect(shipped.credited).toBe(146);
  });
});
