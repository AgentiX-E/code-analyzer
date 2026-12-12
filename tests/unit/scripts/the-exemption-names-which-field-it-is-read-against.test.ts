// The exemption named a list of categories, and the population it was about is a lane:
//
// **§271 measured `require-grounded except architecture` and then reported a defect in the naming**: fifteen of the
// twenty-two comments the step still removed are `architecture`-lane findings filed as `bug`, so the name and the
// population disagree. A defect report is not a price, and this file is where the price is checked: the two lists keep
// different comments, the difference is one population, and what that population was worth is a division rather than an
// adjective.
//
// **What is asserted, and why each assertion could fail.** The partition first, because four cells that do not rebuild the
// ungrounded set are four sentences about three sets. Then the arms, because the difference between them has to be the one
// population that tells them apart. Then the control, because §271's price for the category arm is the number this file is
// a correction *to* - and a correction that quietly re-derived its own baseline would be comparing two corpora.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertGroundedTaxonomy,
  groundedTaxonomy,
  TAXONOMY_RULE,
} from '../../../scripts/aacr-grounded-taxonomy.mjs';

import type { TaxonomyReading } from '../../../scripts/aacr-grounded-taxonomy.mjs';

import {
  applyCut,
  cutFromSteps,
  describeCut,
  exemptFrom,
  laneOf,
  parseCut,
} from '../../../scripts/lib/operating-point.mjs';

const ARTIFACT = 'benchmarks/aacr-grounded-taxonomy.json';
const committed = (): TaxonomyReading =>
  JSON.parse(readFileSync(ARTIFACT, 'utf8')) as TaxonomyReading;

/** A reading rebuilt from the artifacts the script reads, so a tampering case can be checked against live arithmetic. */
function derived(): TaxonomyReading {
  return groundedTaxonomy({
    pool: JSON.parse(readFileSync('benchmarks/aacr-pool-196.json', 'utf8')),
    baseline: JSON.parse(readFileSync('benchmarks/aacr/competitor-baseline.json', 'utf8')),
    replications: [
      JSON.parse(readFileSync('benchmarks/aacr-run-48485564269-fold.json', 'utf8')),
      JSON.parse(readFileSync('benchmarks/aacr-run-48566655545-fold-b20.json', 'utf8')),
    ],
    categoryReading: JSON.parse(readFileSync('benchmarks/aacr-grounded-lane.json', 'utf8')),
  });
}

/** One finding, with only the fields a grounding step reads. */
const loose = (over: Record<string, unknown> = {}) => ({
  category: 'bug',
  grounded: false,
  ...over,
});

describe('the exemption names which field it is read against', () => {
  it('exempts by the pipeline’s filing when it is given the pipeline’s list', () => {
    // **The fifteen.** A comment the design lens filed and the report calls `bug` is invisible to a category list and
    // visible to a lane list - and the step keeps it without the comment having to claim it sits on a line.
    const kept = applyCut(
      [
        loose({ category: 'bug', lane: 'architecture' }),
        loose({ category: 'architecture', lane: 'bug' }),
        loose({ category: 'bug' }),
      ],
      [{ kind: 'require-grounded', exceptLanes: ['architecture'] }],
    );
    expect(kept.map((finding) => finding.category)).toEqual(['bug']);
  });

  it('exempts by the report’s category when it is given the report’s list', () => {
    const kept = applyCut(
      [
        loose({ category: 'bug', lane: 'architecture' }),
        loose({ category: 'architecture', lane: 'bug' }),
        loose({ category: 'bug' }),
      ],
      [{ kind: 'require-grounded', except: ['architecture'] }],
    );
    expect(kept.map((finding) => finding.lane)).toEqual(['bug']);
  });

  it('keeps a comment either list names when both are given', () => {
    // **One exemption in two taxonomies**, not two conditions: the caller who wants design remarks kept *and* wants
    // everything the design lens wrote kept is describing one population under two labels.
    const kept = applyCut(
      [
        loose({ category: 'bug', lane: 'architecture' }),
        loose({ category: 'architecture', lane: 'bug' }),
        loose({ category: 'bug', lane: 'security' }),
      ],
      [{ kind: 'require-grounded', except: ['architecture'], exceptLanes: ['architecture'] }],
    );
    expect(kept).toHaveLength(2);
  });

  it('reads an empty lane list as the unscoped step and a blank name as no name at all', () => {
    // **The two refusals that keep a forgotten list from becoming a policy.** `exceptLanes: []` is the step §270 refused,
    // and `['']` is a list whose one entry would match every finding whose lane nobody recorded.
    const scope = [loose({ category: 'bug', lane: '' }), loose({ category: 'bug', lane: 'bug' })];
    expect(applyCut(scope, [{ kind: 'require-grounded', exceptLanes: [] }])).toHaveLength(0);
    expect(applyCut(scope, [{ kind: 'require-grounded', exceptLanes: [''] }])).toHaveLength(0);
    expect(exemptFrom(['architecture'], { lane: 'architecture' }, 'lane')).toBe(true);
  });

  it('matches a name exactly, in neither direction of the alphabet', () => {
    // A prefix match would exempt a lane nobody named and a folded case would exempt one nobody named in lower case; the
    // product's lanes are lower case by convention and a policy that guessed is a policy that cannot be audited.
    for (const names of [['arch'], ['Architecture'], ['architecture '], [' architecture']]) {
      expect(exemptFrom(names, { lane: 'architecture' }, 'lane')).toBe(false);
    }
    expect(exemptFrom(['architecture'], { lens: 'architecture' }, 'lane')).toBe(true);
  });

  it('refuses a taxonomy it does not have rather than exempting nothing', () => {
    // **A typo must not be a deletion.** `by: 'lanes'` read as categories would exempt nothing and report a precision gain
    // that was really a removal - the failure mode §271 found, arrived at by a misspelling.
    expect(() => exemptFrom(['architecture'], { lane: 'architecture' }, 'lanes' as 'lane')).toThrow(
      /unknown exemption taxonomy/u,
    );
  });

  it('reads the producer’s filing from the artifact’s key and from the command’s', () => {
    expect(laneOf({ lane: 'architecture' })).toBe('architecture');
    expect(laneOf({ lens: 'architecture' })).toBe('architecture');
    expect(laneOf({ lane: 'architecture', lens: 'bug' })).toBe('architecture');
    expect(laneOf({})).toBe('');
  });

  it('says which taxonomy its exemption was written in, and the category label is unchanged', () => {
    expect(describeCut([{ kind: 'require-grounded', exceptLanes: ['architecture'] }])).toBe(
      'require grounded except lane architecture',
    );
    expect(
      describeCut([{ kind: 'require-grounded', except: ['architecture'], exceptLanes: ['bug'] }]),
    ).toBe('require grounded except architecture and lane bug');
    // **§271's rows were printed with this label**, and a label that moved would detach four published figures from the
    // row that prices them.
    expect(describeCut([{ kind: 'require-grounded', except: ['architecture'] }])).toBe(
      'require grounded except architecture',
    );
    expect(describeCut([{ kind: 'require-grounded' }])).toBe('require grounded');
  });

  it('spells each of the four forms and reads every one of them back', () => {
    // **The round trip is the contract between a frozen rule and a workflow input.** A cut that cannot survive its own
    // spelling is a cut a reader has to reconstruct from a table.
    const forms = [
      [{ kind: 'require-grounded' }],
      [{ kind: 'require-grounded', except: ['architecture'] }],
      [{ kind: 'require-grounded', exceptLanes: ['architecture'] }],
      [{ kind: 'require-grounded', except: ['architecture'], exceptLanes: ['bug', 'testing'] }],
    ] as const;
    for (const steps of forms) {
      const spelled = cutFromSteps(steps);
      expect(spelled).not.toBeNull();
      expect(parseCut(String(spelled))).toEqual(steps);
    }
    expect(cutFromSteps([{ kind: 'require-grounded', exceptLanes: ['architecture'] }])).toBe(
      'require:grounded-except-lane-architecture',
    );
    expect(
      cutFromSteps([{ kind: 'require-grounded', except: ['architecture'], exceptLanes: ['bug'] }]),
    ).toBe('require:grounded-except-architecture-lanes-bug');
  });

  it('refuses to spell a list it could read back two ways', () => {
    // **Two refusals, both about ambiguity.** An empty lane list is a list the writer failed to finish, and a category
    // named `lane-foo` would be claimed by the lane form - so neither is spelled. With both lists present the `-lanes-`
    // separator decides the split and the same category becomes spellable, which is why the refusal is conditional.
    expect(cutFromSteps([{ kind: 'require-grounded', exceptLanes: [] }])).toBeNull();
    expect(cutFromSteps([{ kind: 'require-grounded', except: ['lane-foo'] }])).toBeNull();
    expect(
      cutFromSteps([{ kind: 'require-grounded', except: ['lane-foo'], exceptLanes: ['bug'] }]),
    ).toBe('require:grounded-except-lane-foo-lanes-bug');
    expect(() => parseCut('require:grounded-except-lane-')).toThrow(/names no exempt lane/u);
    expect(() => parseCut('require:grounded-except-architecture-lanes-')).toThrow(
      /empty list on one side/u,
    );
  });
});

describe('the two lists priced against each other on the records §270 and §271 used', () => {
  it('partitions the ungrounded population into four cells that rebuild it', () => {
    // **The identity the whole file rests on.** `both`, `categoryOnly`, `laneOnly` and `neither` are disjoint and cover the
    // comments the shipped cut keeps and the requirement would remove - so the difference between the arms is exactly
    // `laneOnly - categoryOnly`, which is the next case.
    for (const record of committed().records) {
      const { split, ungrounded } = record;
      expect(
        split.both.comments +
          split.categoryOnly.comments +
          split.laneOnly.comments +
          split.neither.comments,
      ).toBe(ungrounded.comments);
    }
    expect(assertGroundedTaxonomy(committed())).toMatch(/grounded taxonomy green: 3 records/u);
  });

  it('finds the fifteen comments the category name could not see, and says what they are', () => {
    // **§271's number, reproduced from the artifact rather than quoted from a document**: on the pool the disagreement is
    // fifteen comments, fourteen of them filed `bug` and twelve high severity.
    const pool = committed().records[0];
    expect(pool).toBeDefined();
    const split = pool?.split;
    expect(split?.laneOnly.comments).toBe(15);
    expect(split?.laneOnly.byCategory).toEqual([
      { name: 'bug', count: 14 },
      { name: 'maintainability', count: 1 },
    ]);
    expect(split?.laneOnly.bySeverity).toEqual([
      { name: 'high', count: 12 },
      { name: 'low', count: 1 },
      { name: 'medium', count: 2 },
    ]);
    // **And the mirror**: one comment the category name reaches and the lane name does not, which is why the lane list is
    // not a superset of the category list and a reader may not assume it is.
    expect(split?.categoryOnly.comments).toBe(1);
  });

  it('prices the disagreement at the precision the two arms disagree by', () => {
    // **A number that could have been a sentence.** The category arm removes the fifteen and the lane arm keeps them, so
    // the points between the arms are their price: `0.0052` on the pool, `0.0003` per comment - and `0.0003` is not a
    // rounding error in a campaign whose resolution is `0.0281`, it is a tenth of it.
    for (const record of committed().records) {
      const { split, arms } = record;
      expect(split.laneOnlyPrecision).toBeCloseTo(
        arms.category.delta.precision - arms.lane.delta.precision,
        4,
      );
      if (split.laneOnly.comments > 0)
        expect(split.laneOnlyPerComment).toBeCloseTo(
          split.laneOnlyPrecision / split.laneOnly.comments,
          4,
        );
    }
    expect(committed().records[0]?.split.laneOnlyPrecision).toBe(0.0052);
    expect(committed().comparison.perComment).toEqual([0.0003, 0.0021, 0.0016]);
  });

  it('refuses both arms on retention, and the lane arm on the sign test as well', () => {
    // **The verdict is the conjunction of its conditions, and the two arms fail differently.** The category arm keeps
    // `0.485` of the unscoped device - §271's refusal, carried here unchanged - and the lane arm keeps `0.178` and moves
    // nine rows against three, which is a coin toss at `p 0.146`.
    const reading = committed();
    expect(reading.decision.category.because).toEqual([
      'the exemption keeps at least half the device',
    ]);
    expect(reading.decision.lane.because).toEqual([
      'the exemption keeps at least half the device',
      'the rows it moves are not the coin it is compared to',
    ]);
    expect(reading.pooled.category).toEqual({ better: 23, worse: 4, p: 0.0003 });
    expect(reading.pooled.lane).toEqual({ better: 9, worse: 3, p: 0.146 });
    // **So the taxonomy was a naming defect and not a measurement defect**: naming the lane keeps fifteen further comments
    // and pays for them with two thirds of the device's gain and with its significance.
    expect(reading.decision.category.shippable).toBe(false);
    expect(reading.decision.lane.shippable).toBe(false);
  });

  it('carries §271’s own price for the category arm instead of re-deriving it', () => {
    // **The control.** A category arm that disagreed with §271 by a tenth of a point would be an arm about another corpus,
    // and the comparison this file publishes would be a comparison to a figure nobody published.
    const reading = committed();
    const published = reading.published?.records ?? [];
    expect(published.map((record) => record.precision)).toEqual([0.0082, 0.0109, 0.0046]);
    for (const record of published) {
      const mine = reading.records.find((candidate) => candidate.name === record.name);
      expect(mine?.arms.category.delta.precision).toBe(record.precision);
      expect(mine?.arms.category.removed.comments).toBe(record.comments);
      expect(mine?.arms.category.exempt?.comments).toBe(record.exempt);
    }
  });

  it('is a function of the artifacts, so a re-run of the script is the committed reading', () => {
    expect(derived()).toEqual(committed());
    expect(TAXONOMY_RULE.retentionFloor).toBe(0.5);
    expect(TAXONOMY_RULE.categoryExcept).toEqual(['architecture']);
    expect(TAXONOMY_RULE.laneExcept).toEqual(['architecture']);
  });
});

describe('a reading that does not add up is refused rather than published', () => {
  /** The committed reading with one field replaced, and the assertion expected to refuse it. */
  function tampered(mutate: (reading: TaxonomyReading) => void): TaxonomyReading {
    const copy = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as TaxonomyReading;
    mutate(copy);
    return copy;
  }

  it('refuses a cell that no longer matches the exemption it belongs to', () => {
    const case1 = tampered((reading) => {
      const split = reading.records[0]?.split;
      if (split === undefined) throw new Error('no split');
      Object.assign(split.laneOnly, { comments: 16 });
    });
    expect(() => assertGroundedTaxonomy(case1)).toThrow(/splits the lane exemption into/u);
  });

  it('refuses an arm whose removal count its exemption denies', () => {
    const reading = tampered((copy) => {
      Object.assign(copy.records[0]!.arms.lane.removed, { comments: 9 });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(
      /removes a number of comments its own exemption denies/u,
    );
  });

  it('refuses an arm difference the partition does not explain', () => {
    const reading = tampered((copy) => {
      Object.assign(copy.records[1]!.arms.lane.point, { emitted: 400 });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(/more comments on the lane arm/u);
  });

  it('refuses an F1 its own counts deny', () => {
    const reading = tampered((copy) => {
      Object.assign(copy.records[0]!.arms.category.point, { f1: 0.9 });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(/F1 its own counts deny/u);
  });

  it('refuses a retention its own two deltas deny', () => {
    const reading = tampered((copy) => {
      Object.assign(copy.records[0]!.arms.lane, { retention: 0.9 });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(/retention its own deltas deny/u);
  });

  it('refuses a per-comment price its own division denies', () => {
    const reading = tampered((copy) => {
      Object.assign(copy.records[0]!.split, { laneOnlyPerComment: 0.5 });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(/a value its own division denies/u);
  });

  it('refuses a control that disagrees with §271', () => {
    // **The direction of the tampering is the point**: §271's row is moved, not this file's arm, because the control exists
    // to catch exactly that - a published price that no longer matches the arithmetic beside it.
    const reading = tampered((copy) => {
      Object.assign(copy.published!.records[0]!, { precision: 0.02 });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(/and 0\.02 in §271/u);
  });

  it('refuses a verdict that is not the conjunction of its conditions', () => {
    const reading = tampered((copy) => {
      Object.assign(copy.decision.lane, { shippable: true });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(
      /lane verdict is not the conjunction of its own conditions/u,
    );
  });

  it('refuses a pooled sign test that is not the sum of the records', () => {
    const reading = tampered((copy) => {
      Object.assign(copy.pooled.lane, { better: 40 });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(/pooled lane sign test/u);
  });

  it('refuses a comparison heading its records contradict', () => {
    const reading = tampered((copy) => {
      Object.assign(copy.comparison, { morePrecise: 'lane' });
    });
    expect(() => assertGroundedTaxonomy(reading)).toThrow(/the records say category/u);
  });

  it('refuses a reading of fewer than three records, and one filed under another version', () => {
    const two = tampered((copy) => {
      (
        copy.records as TaxonomyReading['records'] extends readonly (infer R)[] ? R[] : never
      ).splice(2, 1);
    });
    expect(() => assertGroundedTaxonomy(two)).toThrow(/not a replication/u);
    const renamed = tampered((copy) => {
      Object.assign(copy, { version: 'aacr-grounded-taxonomy-v0' });
    });
    expect(() => assertGroundedTaxonomy(renamed)).toThrow(/not this file's version/u);
  });
});

describe('the command line, which is how the workflow reads it', () => {
  const script = 'scripts/aacr-grounded-taxonomy.mjs';

  it('writes the committed bytes and reads them back', () => {
    const directory = mkdtempSync(join(tmpdir(), 'taxonomy-'));
    const out = join(directory, 'reading.json');
    execFileSync('node', [script, '--out', out]);
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(ARTIFACT, 'utf8'));
    const checked = execFileSync('node', [script, '--check', out], { encoding: 'utf8' });
    expect(checked).toMatch(/grounded taxonomy green/u);
  });

  it('refuses a tampered copy of its own artifact instead of overwriting it', () => {
    const directory = mkdtempSync(join(tmpdir(), 'taxonomy-'));
    const copy = join(directory, 'reading.json');
    const bytes = readFileSync(ARTIFACT, 'utf8').replace('"p": 0.0003', '"p": 0.003');
    writeFileSync(copy, bytes);
    expect(() => execFileSync('node', [script, '--check', copy], { stdio: 'pipe' })).toThrow(
      /not this run's/u,
    );
    // **And the assertion refuses it too**, because a reading whose bytes are right and whose arithmetic is not is the
    // more dangerous of the two. The tampering is structural rather than textual: one cell of the partition, moved.
    const reading = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as {
      records: { split: { laneOnly: { comments: number } } }[];
    };
    reading.records[0]!.split.laneOnly.comments += 1;
    writeFileSync(copy, `${JSON.stringify(reading, null, 2)}\n`);
    expect(() => execFileSync('node', [script, '--assert', copy], { stdio: 'pipe' })).toThrow();
  });
});
