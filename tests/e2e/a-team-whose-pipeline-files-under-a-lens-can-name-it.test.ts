// A team whose pipeline files its findings under a lens, and asks the gate to judge everything except what that lens wrote:
//
// **The same story one taxonomy over.** §271's exemption names a `category` - what a report says a finding *is* - and the
// population a reviewer's own pipeline files findings under is the `lane` its lens writes. On run `48485564269` the two
// names disagree about three comments: the category list keeps five design remarks and the lane list keeps eight comments,
// three of them filed as `bug` by the design lens and never seen by the category list at all.
//
// **What this case is for.** Making the lane list usable by a caller, and pinning the price of using it: the lane list posts
// two more comments than the category list, they earn no credit between them, and the two arms credit the same 144 goldens.
// **A parameter nobody can pass is a measurement of a policy nobody runs**, so the case drives the product entry the CLI
// calls, with both keys the pipeline writes (`lane` from the artifact, `lens` from `joinLensFindings`).
//
// Every figure asserted here is one `benchmarks/aacr-grounded-taxonomy.json` publishes for the same fifty pull requests.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { applyEmissionPolicy } from '@code-analyzer/intelligence';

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

/**
 * **The shape the command hands the policy**: a finding carries its producer under `lens`, which `joinLensFindings`
 * writes, and the artifact calls the same field `lane`. Both are passed here so a policy that read only one of them would
 * fail this case rather than pass it on the key the test happened to use.
 */
function subjects(findings: readonly Ranked[]) {
  return findings.map((finding) => ({
    ...finding,
    lens: finding.lane,
    grounded: finding.features?.grounded === true,
  }));
}

const BY_CATEGORY: readonly EmissionStep[] = [
  { kind: 'drop', categories: ['test'] },
  { kind: 'drop-path-class', classes: ['test'] },
  { kind: 'require-grounded', except: ['architecture'] },
  { kind: 'budget', k: 12 },
];

/** The same step, with the exemption written in the taxonomy the pipeline files findings under. */
const BY_LANE: readonly EmissionStep[] = [
  { kind: 'drop', categories: ['test'] },
  { kind: 'drop-path-class', classes: ['test'] },
  { kind: 'require-grounded', exceptLanes: ['architecture'] },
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
  let designLane = 0;
  for (const list of byPull.values()) {
    const outcome = applyEmissionPolicy(subjects(list), steps);
    emitted += outcome.kept.length;
    ungrounded += outcome.droppedUngrounded;
    designLane += (outcome.kept as unknown as Ranked[]).filter(
      (finding) => finding.lane === 'architecture',
    ).length;
    credited += maximumMatching(
      (outcome.kept as unknown as Ranked[]).map((finding) => finding.matchedGoldens),
    );
  }
  return { emitted, credited, ungrounded, designLane };
}

const SOURCE = 'benchmarks/aacr-run-48485564269-fold.json';

describe('a team that files findings under a lens can name that lens in the gate', () => {
  it('posts two more comments than the category list, and credits the same goldens', () => {
    // **The price of naming the pipeline's taxonomy, in both units.** Two more comments reach a reader and not one further
    // golden is credited: the three comments the category name removes are neither the design review the caller wanted to
    // keep nor anything the corpus rewards.
    const lane = posted(load(SOURCE), BY_LANE);
    const category = posted(load(SOURCE), BY_CATEGORY);
    expect(lane).toEqual({ emitted: 265, credited: 144, ungrounded: 7, designLane: 174 });
    expect(category).toEqual({ emitted: 263, credited: 144, ungrounded: 10, designLane: 172 });
    expect(lane.credited).toBe(category.credited);
    expect(lane.emitted - category.emitted).toBe(2);
  });

  it('removes three fewer ungrounded comments, which is the disagreement the instrument publishes', () => {
    // **Two files, one arithmetic.** The difference between the arms here is the `split.laneOnly` count the instrument
    // computed from the same artifact, so a change to either side of the campaign is a failing test on this line.
    const reading = JSON.parse(readFileSync('benchmarks/aacr-grounded-taxonomy.json', 'utf8')) as {
      records: { name: string; split: { laneOnly: { comments: number } } }[];
    };
    const dispatch = reading.records.find((record) => record.name === 'replication-1');
    expect(dispatch).toBeDefined();
    const lane = posted(load(SOURCE), BY_LANE);
    const category = posted(load(SOURCE), BY_CATEGORY);
    expect(category.ungrounded - lane.ungrounded).toBe(dispatch?.split.laneOnly.comments);
  });

  it('keeps more of the design lens’s own work, which is the reason a caller would ask for it', () => {
    // **The story, in one comparison**: a team that trusts its design lens more than the report's category label keeps two
    // further design-lane comments after the budget. Two and not three, because the cap spends one of the freed slots on a
    // comment from another lane.
    const lane = posted(load(SOURCE), BY_LANE);
    const category = posted(load(SOURCE), BY_CATEGORY);
    expect(lane.designLane).toBeGreaterThan(category.designLane);
    expect(lane.designLane - category.designLane).toBe(2);
  });

  it('posts nothing about a line the change did not touch outside the lane it exempted', () => {
    // **The property, not a count.** The exemption is a statement about a producer, not a licence for ungrounded comments
    // in general: every comment that reaches a reader from another lane stands on an added line.
    const kept = applyEmissionPolicy(subjects(load(SOURCE)), BY_LANE).kept;
    const loose = (kept as unknown as (Ranked & { grounded: boolean })[]).filter(
      (finding) => finding.lane !== 'architecture' && !finding.grounded,
    );
    expect(loose).toEqual([]);
  });

  it('sits between the policy that exempts nothing and the policy that requires nothing', () => {
    // **The sandwich the two lists sit in**, and the reason the lane list is a parameter rather than a default: it is more
    // permissive than the category list and less permissive than the shipped policy that asks no grounding question.
    const lane = posted(load(SOURCE), BY_LANE);
    const unscoped = posted(load(SOURCE), [
      { kind: 'drop', categories: ['test'] },
      { kind: 'drop-path-class', classes: ['test'] },
      { kind: 'require-grounded' },
      { kind: 'budget', k: 12 },
    ]);
    const shipped = posted(load(SOURCE), [
      { kind: 'drop', categories: ['test'] },
      { kind: 'drop-path-class', classes: ['test'] },
      { kind: 'budget', k: 12 },
    ]);
    expect(unscoped.emitted).toBe(257);
    expect(lane.emitted).toBeGreaterThan(257);
    expect(lane.emitted).toBeLessThan(shipped.emitted);
    expect(shipped.emitted).toBe(271);
  });
});
