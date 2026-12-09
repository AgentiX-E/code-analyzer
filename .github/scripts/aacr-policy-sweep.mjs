// **An emission policy is a decision, and a decision that has never been priced is a guess with a bill attached.**
//
// Every round before this one bought a policy the same way: change a prompt or a cut, dispatch fifty pull requests, read
// the difference. That works when the policy changes *what the model says* - a prompt, a lane, a reading. It is the wrong
// instrument for a policy that changes *which of the already-paid-for findings are posted*, because the judge verdicts for
// those findings are already in the artifact. **A cut applied after the verdicts is arithmetic over data this repository
// already owns, and arithmetic over owned data costs nothing.**
//
// **So this file prices a policy without calling a model**, and it exists because two rounds in a row asked a question the
// artifact could already answer:
//
//   - R-231 measured a contract at **0.1875** marginal precision against a **0.1826** break-even, and the lesson recorded
//     was that volume is worth nothing at this operating point (§247.3). That is a statement about *one* policy family.
//   - The corpus tables then showed the defect-shaped categories at **0.53** precision and the remark-shaped ones at
//     **0.28** - and nobody had asked what the *cut* could do about the difference, because a cut had never been treated as
//     a device with a measurement.
//
// **What makes this an instrument rather than a spreadsheet.** The two things a re-scoring tool usually gets wrong are the
// cut and the credit, and both are borrowed here rather than re-implemented:
//
//   1. **The cut is `applyEmissionPolicy`** - the same function the product ships and the benchmark scores. A sweep with its
//      own copy of the six steps would price a policy no run applies.
//   2. **The credit is a maximum bipartite matching per pull request**, which is the protocol §5612 records. This module
//      owns that one function because the bench keeps it inline, and the next paragraph is how the copy is kept honest.
//
// **The copy is checked against every published figure, not against a hope.** `aacr-policy-sweep.test.ts` replays the
// artifact's own `operatingPoints` - the cuts the bench already scored with its own arithmetic - and asserts this module
// reproduces their emitted count, true positives and F1 **exactly**. A second implementation that agrees on twelve
// published rows is a second implementation; one that agrees on none is a bug with a table beside it.
//
// **And the split is not decoration.** A policy chosen on the same fifty pull requests it is reported on is a policy fitted
// to its own answer sheet. Every row below is therefore printed three times: the whole corpus, a calibration half chosen by
// a stable hash of the pull request URL, and the held-out half. **A policy that wins only on the half it was chosen on is
// reported as such**, and the header of §248 says which of these three columns the decision was allowed to use.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

/**
 * **The maximum matching, in the one place this repository now has a second copy of it.**
 *
 * `matches[findingIndex]` is the list of goldens one finding was judged to describe; the corpus credits a golden once, so
 * the covered set is a matching rather than a union - **a finding that lost a golden to another finding does not get to
 * count it again**, which is the difference between 132 credited goldens and the 143 the union would print.
 *
 * Kuhn's augmenting-path walk, because the graph is tiny (one pull request, tens of findings, tens of goldens) and because
 * an augmenting walk is the textbook statement of "maximum", which is what the protocol names. **Greedy is not used**: it
 * loses a golden whenever the first finding to claim one is the only finding that could have claimed another.
 */
export function maximumMatching(matches) {
  const goldenToFinding = new Map();
  const augment = (finding, seen) => {
    for (const golden of matches[finding] ?? []) {
      if (seen.has(golden)) continue;
      seen.add(golden);
      const holder = goldenToFinding.get(golden);
      if (holder === undefined || augment(holder, seen)) {
        goldenToFinding.set(golden, finding);
        return true;
      }
    }
    return false;
  };
  let credited = 0;
  for (let finding = 0; finding < matches.length; finding += 1) {
    if (augment(finding, new Set())) credited += 1;
  }
  return credited;
}

/** The four numbers every row of the table is made of, and the three ratios derived from them. */
export function ratios({ emitted, truePositives, goldens }) {
  const falsePositives = emitted - truePositives;
  const falseNegatives = goldens - truePositives;
  const precision = emitted === 0 ? 0 : truePositives / emitted;
  const recall = goldens === 0 ? 0 : truePositives / goldens;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { emitted, truePositives, falsePositives, falseNegatives, precision, recall, f1 };
}

/**
 * **One policy over one set of pull requests.**
 *
 * The findings arrive already in rank order (`rankedFindings` is the ranked list the run built), and the budget step
 * preserves that order, so a cut is "the first k in the order the run would have posted them" rather than "the k with the
 * highest score" - **which is the same thing until a score ties, and the run's own order is the one a reader was shown.**
 *
 * The extra predicates are *pre-filters* rather than steps: a severity floor and a corroboration rule are not emission
 * steps the product has, and pricing them here is how the next step gets a number before it gets code. A pre-filter is
 * applied before the policy's own steps so the budget spends its slots on survivors, which is the behaviour the shipped
 * policy already has for the `test` category.
 */
export function scorePolicy({ pulls, policy, applyPolicy, pullFilter = () => true }) {
  let emitted = 0;
  let truePositives = 0;
  let goldens = 0;
  for (const pull of pulls) {
    if (!pullFilter(pull)) continue;
    const kept = pull.findings.filter((finding) => policy.allow(finding));
    const cut = applyPolicy(kept, policy.steps);
    emitted += cut.kept.length;
    truePositives += maximumMatching(cut.kept.map((finding) => finding.matchedGoldens));
    goldens += pull.goldens;
  }
  return ratios({ emitted, truePositives, goldens });
}

/** A stable half, from the pull request's own URL: the same corpus splits the same way on every machine and every run. */
export function halfOf(url) {
  return createHash('sha256').update(String(url)).digest()[0] % 2 === 0 ? 'calibration' : 'holdout';
}

const none = () => true;

/**
 * **The policies, each one a hypothesis rather than a knob position.**
 *
 * The list is deliberately short and every entry names the mechanism a reader would argue with:
 *
 *   - `shipped` and `previous` are the two points the artifact already publishes, and they are in the sweep so every other
 *     row is a difference from a figure this document can be checked against.
 *   - `budget-n` prices the one axis §247.5 says is the last volume device in the tree.
 *   - `defect-profile` is the profile `category-prior.ts` says the product ships, measured here as the artifact never was:
 *     the benchmark ran `advisory`, so **the published figures are the full emission and not the posted one.**
 *   - `no-low` is the severity floor's own claim taken literally: a finding we call `low` is by our definition an
 *     improvement, and the corpus's answer key is not made of improvements. If that sentence is true, dropping them is
 *     free precision; if it is false, this row says by how much.
 *   - `corroborated-tail` is the only *structural* policy: the first ten slots keep whatever the run ranked, and the last
 *     two have to be named by more than one lane. It exists because agreement is the one signal the artifacts carry that
 *     costs nothing to read (`features.agreement`) and that no shipped cut uses.
 *   - `named-symbol` requires the finding to name an identifier from the diff, which is the "concrete subject" rule the
 *     prompt states and which the artifact already records per finding.
 */
export const POLICIES = Object.freeze([
  { name: 'shipped (drop test, drop test paths, budget 12)', steps: 'shipped', allow: none },
  { name: 'previous (drop test, budget 12)', steps: 'previous', allow: none },
  { name: 'budget 4', steps: [{ kind: 'budget', k: 4 }], allow: none },
  { name: 'budget 6', steps: [{ kind: 'budget', k: 6 }], allow: none },
  { name: 'budget 8', steps: [{ kind: 'budget', k: 8 }], allow: none },
  { name: 'budget 10', steps: [{ kind: 'budget', k: 10 }], allow: none },
  { name: 'budget 16', steps: [{ kind: 'budget', k: 16 }], allow: none },
  {
    name: 'defect profile',
    steps: 'shipped',
    allow: (f) => !['architecture', 'performance', 'style', 'test'].includes(f.category),
  },
  {
    name: 'defect profile, budget 8',
    steps: [{ kind: 'budget', k: 8 }],
    allow: (f) => !['architecture', 'performance', 'style', 'test'].includes(f.category),
  },
  { name: 'no low severity', steps: 'shipped', allow: (f) => f.severity !== 'low' },
  {
    name: 'no low severity, budget 8',
    steps: [{ kind: 'budget', k: 8 }],
    allow: (f) => f.severity !== 'low',
  },
  {
    name: 'defect profile, no low',
    steps: 'shipped',
    allow: (f) =>
      f.severity !== 'low' &&
      !['architecture', 'performance', 'style', 'test'].includes(f.category),
  },
  {
    name: 'defect profile, no low, budget 8',
    steps: [{ kind: 'budget', k: 8 }],
    allow: (f) =>
      f.severity !== 'low' &&
      !['architecture', 'performance', 'style', 'test'].includes(f.category),
  },
  // **The preset the product ships, read from the product rather than restated here.** `defect profile, budget 8` is the
  // *same intent* expressed as a pre-filter, and the two are not the same policy: the filter keeps a `bug` finding that
  // stands on a test path, and `FOCUSED_EMISSION_STEPS` drops it. A sweep that only had the restatement would be pricing
  // a policy nobody can select.
  { name: 'focused (product preset)', steps: 'focused', allow: none },
  { name: 'named symbol', steps: 'shipped', allow: (f) => f.features?.namesSymbol === true },
  {
    name: 'defect profile + named symbol, budget 8',
    steps: [{ kind: 'budget', k: 8 }],
    allow: (f) =>
      f.features?.namesSymbol === true &&
      !['architecture', 'performance', 'style', 'test'].includes(f.category),
  },
]);

/**
 * **The steps by name, resolved once, so a policy row cannot name a shape the product does not have.**
 *
 * `presets` is supplied by the caller for the same reason the cut is: the product's constants are imported by the command
 * line from `dist/` and by a test from source, and a library that imported them would be unloadable in a job that has not
 * built the packages. **A preset is passed in, never restated** - that is the whole point of the row.
 */
function resolveSteps(steps, presets) {
  if (Array.isArray(steps)) return steps;
  if (steps === 'focused') {
    const preset = presets.focused;
    if (preset === undefined) return null;
    return preset;
  }
  throw new Error(`a sweep policy named "${String(steps)}" that resolves to nothing`);
}

/**
 * **The artifact, read into the shape a policy can be applied to.**
 *
 * Three things are read and nothing is inferred: the findings in rank order with the goldens each was judged to describe,
 * the goldens each pull request carries, and the two step lists the run itself applied.
 *
 * **The steps are read out of the artifact rather than assumed here**, because the Martian artifact records
 * `pullRequestBudget: 16` while its own published points are `budget 12` - the engine's internal budget and the emission
 * rule are two numbers, and a sweep that guessed one of them would price a corpus against a rule it never ran. Reading
 * `emissionRules.shipped.steps` also makes the reproduction claim structural: **the first row is the artifact's own rule
 * applied to the artifact's own verdicts, so a row that disagrees with the published figure is a bug in this file rather
 * than a difference of opinion.**
 */
export function stepsFrom(artifact, key) {
  const steps = artifact.emissionRules?.[key]?.steps;
  if (!Array.isArray(steps) || steps.length === 0) return null;
  return steps.map((step) => ({ ...step }));
}

export function readArtifact(path) {
  const artifact = JSON.parse(readFileSync(path, 'utf8'));
  const shippedSteps = stepsFrom(artifact, 'shipped');
  // **Not every artifact publishes a previous point**, and a corpus that never had one is not a corpus whose previous
  // point is "no steps": the Martian artifact records `shipped` and `laneGate` and nothing else. The row is therefore
  // dropped rather than invented, because an invented `previous` row would print the full emission under a name that
  // means "the point before §106".
  const previousSteps = stepsFrom(artifact, 'previousShipped');
  if (shippedSteps === null) {
    throw new Error(
      `${path} does not record emissionRules.shipped.steps, so no policy can be replayed`,
    );
  }
  return { artifact, ...readShape(artifact), shippedSteps, previousSteps };
}

function readShape(artifact) {
  const goldensByPull = new Map(
    (artifact.coverage?.byPullRequest ?? []).map((row) => [row.pr, row.goldens]),
  );
  const byPull = new Map();
  for (const finding of artifact.rankedFindings ?? []) {
    if (!byPull.has(finding.pr)) byPull.set(finding.pr, []);
    byPull.get(finding.pr).push({
      ...finding,
      matchedGoldens: finding.matchedGoldens ?? [],
    });
  }
  const pulls = [...goldensByPull.entries()].map(([pr, goldens]) => ({
    pr,
    goldens,
    findings: byPull.get(pr) ?? [],
  }));
  return { pulls };
}

/** Every policy, scored on the whole corpus and on both halves, with the two published points resolved from the artifact. */
/**
 * **One run, two arms: the pool the shipped cap keeps, and the pool a higher cap keeps.**
 *
 * `sameSiteConcerns` is how many findings one overlapping range may keep, and **every published figure was measured at
 * 1**, so the findings a higher cap keeps have never been judged. The merge is a deterministic greedy pass in
 * severity-then-lane order, so **the rank-0 rows of a cap-3 run are byte-for-byte the survivors a cap-1 run would have
 * produced** - which makes `sameSiteRank` a subset key rather than a separate run, and makes this split a **paired
 * contrast with no generation noise at all**: the same candidates, the same judge, one file.
 *
 * **Why a split and not a second dispatch.** A pair of dispatches varies the model's own sampling as well as the device,
 * and this repository has measured that noise at 1.51 points (§247.6) against bars of 2.0. Reading both arms out of one
 * artifact removes that term entirely, and it costs nothing: the verdicts are already paid for.
 */
export function rankSplitOf(pulls) {
  const first = pulls.map((pull) => ({
    ...pull,
    findings: pull.findings.filter((finding) => (finding.sameSiteRank ?? 0) === 0),
  }));
  const kept = pulls.reduce((total, pull) => total + pull.findings.length, 0);
  const firstKept = first.reduce((total, pull) => total + pull.findings.length, 0);
  return { pulls: first, kept, firstKept, split: kept - firstKept };
}

export function sweep({
  pulls,
  shippedSteps,
  previousSteps,
  applyPolicy,
  splitPool = false,
  presets = {},
}) {
  const calibrationPulls = pulls.filter((pull) => halfOf(pull.pr) === 'calibration');
  const holdoutPulls = pulls.filter((pull) => halfOf(pull.pr) === 'holdout');
  const rankSplit = rankSplitOf(pulls);
  // **Only when the artifact carries ranks.** A cap-1 run has every row at 0, so the split is the identity and printing
  // it twice would be a table with two identical columns under two names.
  const split = splitPool && rankSplit.split > 0;
  const scored = [];
  for (const policy of POLICIES) {
    const steps =
      policy.steps === 'shipped'
        ? shippedSteps
        : policy.steps === 'previous'
          ? previousSteps
          : resolveSteps(policy.steps, presets);
    if (steps === null) continue;
    const row = { policy: policy.name, steps: describe(steps) };
    for (const [label, subset] of [
      ['full', pulls],
      ['calibration', calibrationPulls],
      ['holdout', holdoutPulls],
    ]) {
      row[label] = scorePolicy({
        pulls: subset,
        policy: { steps, allow: policy.allow },
        applyPolicy,
      });
    }
    if (split) {
      // **The same policy, the same cut, the smaller pool** - so a difference between `full` and `firstAtSite` is the
      // price of the merge rule and nothing else.
      row['firstAtSite'] = scorePolicy({
        pulls: rankSplit.pulls,
        policy: { steps, allow: policy.allow },
        applyPolicy,
      });
      row['firstAtSiteCalibration'] = scorePolicy({
        pulls: rankSplit.pulls.filter((pull) => halfOf(pull.pr) === 'calibration'),
        policy: { steps, allow: policy.allow },
        applyPolicy,
      });
      row['firstAtSiteHoldout'] = scorePolicy({
        pulls: rankSplit.pulls.filter((pull) => halfOf(pull.pr) === 'holdout'),
        policy: { steps, allow: policy.allow },
        applyPolicy,
      });
    }
    scored.push(row);
  }
  return {
    pulls: pulls.length,
    goldens: pulls.reduce((total, pull) => total + pull.goldens, 0),
    findings: pulls.reduce((total, pull) => total + pull.findings.length, 0),
    ...(split
      ? { pool: { kept: rankSplit.kept, firstAtSite: rankSplit.firstKept, split: rankSplit.split } }
      : {}),
    rows: scored,
  };
}

function describe(steps) {
  return steps
    .map((step) => {
      if (step.kind === 'budget') return `budget ${String(step.k)}`;
      if (step.kind === 'drop') return `drop ${step.categories.join('+')}`;
      if (step.kind === 'drop-path-class') return `drop paths ${step.classes.join('+')}`;
      return step.kind;
    })
    .join(', ');
}

/**
 * **What the competitor emits, by the category it files under, on the same pull requests.**
 *
 * The baseline records one row per competitor comment with the goldens it was judged to describe, so the question "what
 * does the competitor have that we do not" has an arithmetic answer rather than a reading of their README: **their
 * per-category volume beside ours, on the same verdicts, against the same goldens.**
 *
 * **The intersection is named rather than assumed.** The recorded baseline is wider than any one run's slice (95 pull
 * requests against this corpus's 50), and a per-category table over 95 compared with a table over 50 is two tables. Only
 * the pull requests the artifact also scored are counted, and the count is published beside the table.
 */
export function competitorProfile(baseline, pulls) {
  const keys = new Set(pulls.map((pull) => pull.pr));
  const rows = new Map();
  let scored = 0;
  for (const [pr, record] of Object.entries(baseline.pulls ?? {})) {
    if (!keys.has(pr)) continue;
    scored += 1;
    for (const detail of record.detail ?? []) {
      const category = String(detail.category ?? 'other');
      const row = rows.get(category) ?? { category, emitted: 0, credited: 0 };
      row.emitted += 1;
      if ((detail.matchedGoldens ?? []).length > 0) row.credited += 1;
      rows.set(category, row);
    }
  }
  const ordered = [...rows.values()]
    .map((row) => ({ ...row, precision: row.emitted === 0 ? 0 : row.credited / row.emitted }))
    .sort((a, b) => b.emitted - a.emitted);
  return {
    pullsInBaseline: Object.keys(baseline.pulls ?? {}).length,
    pullsCompared: scored,
    emitted: ordered.reduce((total, row) => total + row.emitted, 0),
    credited: ordered.reduce((total, row) => total + row.credited, 0),
    rows: ordered,
  };
}

/** The markdown row a document quotes, so a table in `EVAL-CONTRACT.md` and this artifact cannot drift apart. */
export function markdownTable(result) {
  const pct = (x) => (x * 100).toFixed(2);
  const split = result.rows.some((row) => row.firstAtSite !== undefined);
  const lines = split
    ? [
        '| policy | emitted | TP | P | R | F1 | F1 (first at site) | F1 (calibration) | F1 (holdout) |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      ]
    : [
        '| policy | emitted | TP | P | R | F1 | F1 (calibration) | F1 (holdout) |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
      ];
  for (const row of result.rows) {
    lines.push(
      `| ${row.policy} | ${String(row.full.emitted)} | ${String(row.full.truePositions ?? row.full.truePositives)} | ` +
        `${pct(row.full.precision)} | ${pct(row.full.recall)} | ${pct(row.full.f1)} | ` +
        (split ? `${pct(row.firstAtSite.f1)} | ` : '') +
        `${pct(row.calibration.f1)} | ${pct(row.holdout.f1)} |`,
    );
  }
  return lines.join('\n');
}

const isCli = process.argv[1] !== undefined && process.argv[1].endsWith('aacr-policy-sweep.mjs');
if (isCli) {
  const [artifactPath, outPath, corpus] = process.argv.slice(2);
  if (artifactPath === undefined) {
    process.stderr.write(
      'usage: aacr-policy-sweep.mjs <bench-artifact.json> <out.json> <aacr|martian>\n',
    );
    process.exit(2);
  }
  // **The cut is the product's own function, and it is imported here rather than at the top of the file.** A module-level
  // import of `dist/` would make this file unloadable in any job that has not built the packages first - which is the
  // unit-test job - and a script that can only be tested after a build is a script whose arithmetic has no test. **The
  // library takes the cut as an argument; the command line resolves it, and the test passes the source.**
  const { applyEmissionPolicy } =
    await import('../../packages/intelligence/dist/review/emission-policy.js');
  const loaded = readArtifact(artifactPath);
  // **The pool split is on by default and inert on every artifact that has no ranks**, which is every artifact this
  // repository published before §250: a cap-1 run has every row at 0, and a table that printed two identical columns
  // under two names would be a table inviting a reader to subtract them.
  const { FOCUSED_EMISSION_STEPS } =
    await import('../../packages/intelligence/dist/review/emission-policy.js');
  const result = sweep({
    ...loaded,
    applyPolicy: applyEmissionPolicy,
    splitPool: true,
    presets: { focused: FOCUSED_EMISSION_STEPS },
  });
  const competitorPath = process.argv.includes('--competitor')
    ? process.argv[process.argv.indexOf('--competitor') + 1]
    : undefined;
  const payload = {
    comment: [
      'A policy is a decision, and this file is the price of every one of them at the verdicts the artifact already owns.',
      'No model was called to produce it: the cuts come from the product engine and the credit from a maximum matching',
      'replayed against every published operating point.',
    ],
    measuredAt: new Date().toISOString().slice(0, 10),
    where: 'local-replay',
    corpus,
    source: artifactPath,
    published: {
      shipped: loaded.artifact.operatingPoints?.[0] ?? null,
      emissionRules: loaded.artifact.emissionRules ?? null,
    },
    ...result,
    ...(competitorPath === undefined
      ? {}
      : {
          competitor: competitorProfile(
            JSON.parse(readFileSync(competitorPath, 'utf8')),
            loaded.pulls,
          ),
        }),
  };
  if (outPath !== undefined) writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
  process.stdout.write(`${markdownTable(result)}\n`);
}
