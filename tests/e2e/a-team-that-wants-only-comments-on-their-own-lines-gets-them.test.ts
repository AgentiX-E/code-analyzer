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
// `grounded` used to get an empty review. §277 turned that empty review into a **named inapplicable step** - a corpus that
// records nothing is not a corpus that denied everything - and the case below asserts the new answer, because an empty
// review and a whole review are equally wrong as a silent outcome and only one of them is loud.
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
  it('posts 257 comments and keeps 143 of them right, against 263 and 144 for the shipped policy', () => {
    // §270's record for this run: precision `0.5387 → 0.5564`, a trade that spends 14 comments to lose 3 credited
    // reference comments. **The preset is worth +1.77 precision points on these fifty pull requests**, which is the whole
    // claim it makes.
    const result = posted(load(SOURCE), LOCAL_EMISSION_STEPS);
    // **The gate sees more than the cap would have posted**: 28 ungrounded comments survive the drop steps, and 14 of them
    // would have been inside the top twelve. The 28 is what a reader is told was removed; the 14 is what the count of
    // posted comments would have differed by if the budget had run first.
    expect(result).toEqual({ emitted: 257, credited: 143, ungrounded: 28 });
    expect(143 / 257).toBeGreaterThan(144 / 263);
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

  it('gives the whole review back to a harness that forgets to say where its comments sit, and names the step it could not run', () => {
    // **Absent is not a denial.** The rows below are the artifact's own, mapped without `features.grounded` - the shape a
    // caller produces by accident - and a step that read that silence as false would publish an empty review over 400
    // findings, which is a reviewer who said nothing rather than a requirement that could not be asked. §277 makes the step
    // inapplicable instead: every finding survives, nothing is counted as ungrounded, and the outcome names the reason so a
    // reader comparing two counts can see why this one is larger.
    const unmapped = load(SOURCE);
    const outcome = applyEmissionPolicy(unmapped, LOCAL_EMISSION_STEPS);
    // **271 and not 400**: the requirement keeps all 400 findings that survived the drop steps, and the preset's own budget
    // then spends twelve per pull request - so the count is the policy before §277, which is the only count that can be
    // right when the step that was supposed to cut did not run.
    expect(outcome.kept).toHaveLength(271);
    expect(outcome.droppedUngrounded).toBe(0);
    expect(outcome.inapplicable).toEqual([
      {
        step: 'require-grounded',
        reason: 'no finding in this report records whether it stands on a changed line',
      },
    ]);
    // **The 400 is the population the step was asked about and declined to judge**, and it is the difference between the
    // findings the drops left and the ones the budget removed.
    expect(unmapped.length).toBe(480);
    expect(
      outcome.kept.length +
        outcome.droppedByCategory.reduce((n, e) => n + e.count, 0) +
        outcome.droppedByPathClass.reduce((n, e) => n + e.count, 0) +
        outcome.truncated,
    ).toBe(unmapped.length);
    expect(
      unmapped.length -
        outcome.droppedByCategory.reduce((n, e) => n + e.count, 0) -
        outcome.droppedByPathClass.reduce((n, e) => n + e.count, 0),
    ).toBe(400);
  });

  it('posts the scoped point as the default, which is what §277 changed about this story', () => {
    // **The preset and the policy are now one rule**, so the story's second half is that the team does not have to ask: the
    // shipped policy posts 263 comments with 144 credited where it posted 271 with 146 before the confirmation.
    const shipped = posted(load(SOURCE), SHIPPED_EMISSION_STEPS);
    const preset = posted(load(SOURCE), LOCAL_EMISSION_STEPS);
    expect(shipped).toEqual({ emitted: 263, credited: 144, ungrounded: 10 });
    expect(preset).toEqual({ emitted: 257, credited: 143, ungrounded: 28 });
    // **Strictly between the two**, because the exemption keeps the design remarks the unscoped requirement removes.
    expect(shipped.emitted).toBeGreaterThan(preset.emitted);
  });
});
