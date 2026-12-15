// @code-analyzer/scripts — the one thing that is allowed to change the reviewer the product ships
//
// **The failure this file exists to end.** Three iterations of experiments produced figures, and every one of them
// ended in a markdown table and a hand edit - or in nothing at all, because nobody made the edit. **A device that was
// measured to help and never reached the engine is a device the product does not have**, and a device that reached the
// engine without being measured is a product change with no evidence behind it. Both are the same defect: **the
// experiment and the product were two places, and nothing joined them.**
//
// **So the join is a program with a rule and a record.** `packages/intelligence/config/promotion-rule.json` states what
// counts as evidence *before* the numbers arrive. This file applies it to a set of arm artifacts and either rewrites
// `packages/intelligence/config/review-defaults.json` - from which the engine's compiled defaults and the harness's own
// arms are both read - or refuses and says which of nine named conditions refused it.
//
// **Why a within-run comparison rather than a stored number.** The baseline arm is the arm whose knobs equal the
// configuration that currently ships, and it is *in the same run* as the challengers: same corpus slice, same pull
// requests, same goldens, same judge. **A promotion therefore never compares a figure against a remembered figure**, so
// the drift a stored baseline accumulates - a corpus that moved, a judge that was replaced, a harness that added a
// field - cannot be mistaken for a device that helped.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { pairedComparison } from './lib/paired-test.mjs';
import {
  GENERATED_PATH,
  KNOB_NAMES,
  readPromotionRule,
  readReviewDefaults,
  renderDefaultsModule,
} from './lib/review-defaults.mjs';

const round = (value) => Math.round(value * 10_000) / 10_000;

/**
 * **Where each knob's value is written in an artifact, and what has to be true for the run to have *read* it.**
 *
 * The second half is not pedantry. **R-67 was dispatched at a budget of 20 and its artifact said 20, and the run's
 * headline was what the engine emits with nothing cut at all** - because `maxFindingsPerPullRequest` is read inside
 * `reviewPullRequest` and nowhere else, so the number travelled to the artifact and not to the arm. **A knob that is
 * recorded and not applied is a challenger that never ran**, and §128 of `docs/EVAL-CONTRACT.md` is the readback of
 * what that cost. Every entry below therefore also names the field that proves the value arrived where it was read.
 */
export const KNOB_EVIDENCE = Object.freeze({
  // Read in `reviewPullRequest` only. The proof is the pull-request arm's own budget, which the engine writes from the
  // option it received: a `configuration.pullRequestArmBudget` that disagrees with `pullRequestArm.budgetPerPullRequest`
  // is a number that described a call nobody made.
  maxFindingsPerPullRequest: {
    read: (artifact) => artifact?.configuration?.pullRequestArmBudget,
    applied: (artifact, value) => artifact?.pullRequestArm?.budgetPerPullRequest === value,
    where: 'configuration.pullRequestArmBudget, proven by pullRequestArm.budgetPerPullRequest',
  },
  // Read by both arms as an engine-level option, and recorded by the harness from the same environment variable the
  // engine reads. The proof is therefore that the artifact records a boolean at all: an artifact that omits it is a
  // figure whose reviewer is unnamed.
  codeContext: {
    read: (c) => c?.configuration?.codeContext,
    applied: (c) => typeof c?.configuration?.codeContext === 'boolean',
    where: 'configuration.codeContext',
  },
  adjudicate: {
    read: (c) => c?.configuration?.adjudicate,
    applied: (c) => typeof c?.configuration?.adjudicate === 'boolean',
    where: 'configuration.adjudicate',
  },
  remarks: {
    read: (c) => c?.configuration?.remarks?.enabled,
    applied: (c) => typeof c?.configuration?.remarks?.enabled === 'boolean',
    where: 'configuration.remarks.enabled',
  },
  /**
   * **A merge proves itself by merging, and a boolean proves only that somebody wrote a boolean.**
   *
   * This knob's evidence was `typeof … === 'boolean'` until R-239, which is the R-67 shape one device further along: the
   * harness writes `secondConcern` from the switch it read, so the field proves the *switch was recorded* and nothing
   * about the pass that spends it. §255.3 had already found the vacuous case one level up — a fold over a cap of one —
   * and the same arithmetic applies here: **at `sameSiteConcerns: 1` a site keeps one finding, so `secondConcern: true`
   * is a reviewer that cannot merge and an arm that is the shipped one under the merge's name.**
   *
   * So the evidence reads the published comments, which is the same instrument the fold is proved with: `sameSiteRank`
   * is written on every survivor by the merge that kept it, `0` is the finding the site kept first, and **a row above
   * zero is a comment that exists only because the merge kept a second concern at that site.** The field is written for
   * every row precisely so that its value is a fact about the run rather than about the shape of the artifact.
   *
   * **And a folded arm names the same fact in the other shape, which is why the test is a disjunction.** The fold
   * replaces a site's members with the one comment that names them all, so a folded run **removes exactly the rows that
   * would have carried a rank above zero** — asking only for `sameSiteRank > 0` would refuse the arm that proves the
   * merge most completely. `foldedConcerns` above one is the same sentence: this comment exists because its site kept
   * more than one concern. Either field is the merge's own writing, and neither is the switch.
   *
   * **A run that merges nowhere is refused rather than trusted**, and that is deliberate: `keptAsSecondConcern: 0` is
   * what an honest run with nothing to merge reports *and* what a run whose pass never executed reports, so accepting it
   * would be accepting the ambiguity. The cost of the strictness is one refusal a round can read; the cost of the
   * alternative is a promotion of nothing.
   */
  secondConcern: {
    read: (c) => c?.configuration?.secondConcern,
    applied: (artifact, value) => {
      if (typeof value !== 'boolean') return false;
      if (!value) return true;
      const cap = artifact?.configuration?.sameSiteConcerns;
      if (!Number.isInteger(cap) || cap < 2) return false;
      return (artifact?.rankedFindings ?? []).some(
        (finding) => (finding?.sameSiteRank ?? 0) > 0 || (finding?.foldedConcerns ?? 0) > 1,
      );
    },
    where:
      'configuration.secondConcern at a sameSiteConcerns above one, proven by a ranked finding that kept a second concern at its site (sameSiteRank above zero, or a foldedConcerns above one)',
  },
  sameSiteConcerns: {
    read: (c) => c?.configuration?.sameSiteConcerns,
    applied: (c) => Number.isInteger(c?.configuration?.sameSiteConcerns),
    where: 'configuration.sameSiteConcerns',
  },
  languageChecklist: {
    read: (c) => c?.configuration?.languageChecklist,
    applied: (c) => typeof c?.configuration?.languageChecklist === 'boolean',
    where: 'configuration.languageChecklist',
  },
  /**
   * **The one knob whose absence reads as `false`, and the reason that is an inference rather than a guess.**
   *
   * `foldSameSite` and the artifact field that records it shipped in the same commit (R-235), so an artifact that carries
   * a `configuration` block but no `foldSameSite` was produced by an engine that had no fold to turn on - **false is
   * what it ran, not what it might have run.** Reading absence as `undefined` instead would refuse every figure this
   * repository has published as an unnamed reviewer, which would make the history unpromotable to protect a distinction
   * nothing can act on. **An artifact with no `configuration` block at all is still refused**, because then there is no
   * evidence about which release produced it.
   */
  foldSameSite: {
    read: (c) =>
      c?.configuration?.foldSameSite ?? (c?.configuration === undefined ? undefined : false),
    /**
     * **A fold is proven by a comment that names more than one concern, not by the flag that asked for it.**
     *
     * The flag alone is the R-67 shape one device later: §255.3 names a fold over a cap of one, where every site keeps a
     * single concern and the arm is the reviewer that ships under the fold's name. The harness now derives the cap from
     * the mode so a dispatch cannot ask for that, but **this file is what decides a promotion**, and a promoter that
     * accepted the flag would be trusting a guard it does not run.
     *
     * Every ranked finding carries `foldedConcerns`, the number of concerns the comment it survived names. R-235's
     * folded artifact reads 131 / 89 / 260 over 480 findings - **349 comments naming two or three concerns** - and the
     * shipped artifact reads `undefined` on all 504 of its own. So the field distinguishes a fold that happened from one
     * that was requested, and the cost of asking is one pass over findings already in the artifact.
     *
     * **A reviewer with the fold off is not asked to prove anything**, which keeps every figure this repository has
     * already published promotable: before R-235 there was no fold to have folded.
     */
    applied: (artifact, value) => {
      if (typeof value !== 'boolean') return false;
      if (!value) return true;
      return (artifact?.rankedFindings ?? []).some((finding) => (finding?.foldedConcerns ?? 0) > 1);
    },
    where:
      'configuration.foldSameSite, proven by a ranked finding whose foldedConcerns is above one',
  },
  /**
   * **The generation-prompt sweep (R-267).** A pre-R-267 artifact carries a configuration block with no
   * `defectShapes` key and ran the prompt before the sweep existed, so absence reads as `false` for the same reason
   * `foldSameSite` does: the old engine had no sweep to run. An artifact with no configuration block is still refused.
   * A `true` arm proves itself by the boolean the harness wrote from the same switch it passed to the engine; a `false`
   * arm needs no evidence beyond being recorded, because there is no sweep to have happened.
   */
  defectShapes: {
    read: (c) =>
      c?.configuration?.defectShapes ?? (c?.configuration === undefined ? undefined : false),
    applied: (c, value) => {
      if (typeof value !== 'boolean') return false;
      if (!value) return true;
      return typeof c?.configuration?.defectShapes === 'boolean';
    },
    where: 'configuration.defectShapes',
  },
});

/** The knobs an artifact actually describes, with the evidence that the run read them. */
export function knobsOf(artifact) {
  const knobs = {};
  const missing = [];
  const unproven = [];
  for (const name of KNOB_NAMES) {
    const evidence = KNOB_EVIDENCE[name];
    const value = evidence.read(artifact);
    if (value === undefined || value === null) {
      missing.push(name);
      continue;
    }
    knobs[name] = value;
    if (!evidence.applied(artifact, value)) unproven.push(name);
  }
  return { knobs, missing, unproven };
}

/**
 * **The coverage set a paired test needs: `pull request # golden`, for every golden this arm matched.**
 *
 * A count cannot be paired. **Two arms that matched ninety goldens each may have matched ninety different ones**, and a
 * comparison between two counts is a comparison of two marginal totals - which is the statistic McNemar's test exists
 * to replace. `null` when the artifact predates `coveredGoldens`, because a set cannot be invented from a count and a
 * promoter that guessed would be promoting an unpaired difference.
 */
export function coverageOf(artifact) {
  const rows = artifact?.pullRequestArm?.perPullRequest;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const set = new Set();
  for (const row of rows) {
    if (!Array.isArray(row?.coveredGoldens)) return null;
    for (const index of row.coveredGoldens) set.add(`${String(row.pr)}#${String(index)}`);
  }
  return set;
}

/** A metric by dotted path, because the rule names one and the rule is a file. */
export function metricAt(artifact, path) {
  let node = artifact;
  for (const key of path.split('.')) {
    if (node === null || typeof node !== 'object') return null;
    node = node[key];
  }
  return typeof node === 'number' ? node : null;
}

const sameKnobs = (a, b) => KNOB_NAMES.every((name) => a?.[name] === b?.[name]);

/**
 * **The decision, as a value rather than as an edit.**
 *
 * Every refusal is a named reason, because a promoter that only said "no" would leave the next dispatch guessing which
 * of nine conditions it failed. **The list of refusals is the report**, and the outcome is `hold` whenever any
 * challenger was refused for a reason that is not "it lost".
 */
export function promote({ arms, defaults, rule }) {
  const rejections = [];
  const metricPath = rule.metric;

  // ---- every arm has to be readable at all -------------------------------------------------
  const read = [];
  for (const arm of arms) {
    const { knobs, missing, unproven } = knobsOf(arm.artifact);
    if (missing.length > 0) {
      rejections.push({
        arm: arm.label,
        reason: 'not-recorded',
        detail: `the artifact does not record ${missing.join(', ')}, so the run's reviewer is unnamed`,
      });
      continue;
    }
    if (unproven.length > 0) {
      rejections.push({
        arm: arm.label,
        reason: 'not-applied',
        detail: `${unproven.join(', ')} was recorded but the artifact carries no evidence the run read it (${KNOB_EVIDENCE[unproven[0]].where})`,
      });
      continue;
    }
    const score = metricAt(arm.artifact, metricPath);
    if (score === null) {
      rejections.push({
        arm: arm.label,
        reason: 'not-scored',
        detail: `the artifact carries no ${metricPath}`,
      });
      continue;
    }
    read.push({ label: arm.label, artifact: arm.artifact, knobs, score });
  }

  if (read.length === 0) {
    return { outcome: 'hold', reason: 'no-readable-arm', champion: null, rejections, metricPath };
  }

  // ---- the baseline is the arm that is the configuration currently shipped ------------------
  const baseline = read.find((arm) => sameKnobs(arm.knobs, defaults.knobs));
  if (baseline === undefined) {
    return {
      outcome: 'hold',
      reason: 'no-baseline',
      champion: null,
      rejections,
      metricPath,
      detail:
        'no arm in this set ran the configuration that ships, so the comparison would be against a remembered number rather than against a measured one',
    };
  }

  // ---- a promotion is a comparison inside one run or it is not a comparison ----------------
  const corpusKey = (artifact) =>
    JSON.stringify([
      artifact?.corpusSlice?.skip ?? null,
      artifact?.corpusSlice?.requested ?? null,
      artifact?.prsReviewed ?? null,
      artifact?.datasetRows ?? null,
    ]);
  const baselineCorpus = corpusKey(baseline.artifact);
  const comparable = [];
  for (const arm of read) {
    const shortSample =
      (arm.artifact?.prsReviewed ?? 0) < rule.minimumSample.pullRequests ||
      (arm.artifact?.pullRequestArm?.perPullRequest ?? []).reduce(
        (total, row) => total + (row.goldens ?? 0),
        0,
      ) < rule.minimumSample.goldens;
    if (shortSample) {
      rejections.push({
        arm: arm.label,
        reason: 'incomplete-sample',
        detail: `below the registered minimum of ${String(rule.minimumSample.pullRequests)} pull requests and ${String(rule.minimumSample.goldens)} goldens`,
      });
      continue;
    }
    if (corpusKey(arm.artifact) !== baselineCorpus) {
      rejections.push({
        arm: arm.label,
        reason: 'unpaired-corpus',
        detail:
          'a different slice of the corpus from the baseline, so a difference would be a difference of rows',
      });
      continue;
    }
    const coverage = coverageOf(arm.artifact);
    if (coverage === null) {
      rejections.push({
        arm: arm.label,
        reason: 'unpaired-coverage',
        detail:
          'the artifact carries no per-golden coverage, so the two arms cannot be paired and McNemar cannot be computed',
      });
      continue;
    }
    comparable.push({ ...arm, coverage });
  }

  if (comparable.length === 0) {
    return { outcome: 'hold', reason: 'no-comparable-arm', champion: null, rejections, metricPath };
  }

  // ---- rank, and treat everything inside the instrument's resolution as one rank ------------
  const ranked = comparable.slice().sort((a, b) => b.score - a.score);
  const top = ranked[0];
  const band = ranked.filter((arm) => top.score - arm.score < rule.minimumDelta);
  // **A tie is broken by the rule and not by the order of the directories**: cheaper first, because two arms that a
  // corpus cannot tell apart should not be promoted for being more expensive.
  const costOf = (arm) => arm.artifact?.spend?.totalCacheNeutralUsd ?? Number.POSITIVE_INFINITY;
  const cheapest = band.slice().sort((a, b) => costOf(a) - costOf(b))[0];

  const baselineCoverage = coverageOf(baseline.artifact);
  const paired = pairedComparison(cheapest.coverage, baselineCoverage);
  const delta = round(cheapest.score - baseline.score);

  const refuse = (reason, detail) => ({
    outcome: 'hold',
    reason,
    champion: null,
    rejections,
    metricPath,
    baseline: { label: baseline.label, knobs: baseline.knobs, score: baseline.score },
    candidate: { label: cheapest.label, knobs: cheapest.knobs, score: cheapest.score },
    paired,
    delta,
    detail,
  });

  if (sameKnobs(cheapest.knobs, baseline.knobs)) {
    return refuse(
      'no-challenger',
      'the best arm in this set is the configuration that already ships, which is a result rather than a promotion',
    );
  }
  // **There is no "the challenger is worse" branch, and its absence is a theorem rather than an omission.** The baseline
  // is one of the arms, so a challenger that is behind it cannot be the best arm; and the resolution band is centred on
  // the best arm, so every arm inside it scored above the baseline. A `delta <= 0` branch would therefore be a branch no
  // arm can reach - and a branch no arm can reach is a reason string a report can print about a case that never
  // happened, which is the shape this repository's dead-branch rule exists to refuse.
  if (delta < rule.minimumDelta) {
    return refuse(
      'below-resolution',
      `the challenger is ${String(delta)} ahead, inside the instrument's own resolution of ${String(rule.minimumDelta)} - a noise draw rather than a device`,
    );
  }
  if (rule.requirePaired && paired.pValue > 0.05) {
    return refuse(
      'not-significant',
      `the challenger found ${String(paired.oursOnly)} goldens the baseline did not and missed ${String(paired.theirsOnly)} the baseline found, exact McNemar p = ${paired.pValue.toFixed(4)}`,
    );
  }

  const precision = metricAt(cheapest.artifact, 'pullRequestArm.precision');
  const recall = metricAt(cheapest.artifact, 'pullRequestArm.recall');
  if (precision !== null && precision < rule.guards.precision) {
    return refuse(
      'guard-regressed',
      `precision ${String(precision)} is below the registered floor of ${String(rule.guards.precision)}`,
    );
  }
  if (recall !== null && recall < rule.guards.recall) {
    return refuse(
      'guard-regressed',
      `recall ${String(recall)} is below the registered floor of ${String(rule.guards.recall)}`,
    );
  }

  return {
    outcome: 'promote',
    reason: 'beats-baseline',
    metricPath,
    delta,
    paired,
    rejections,
    baseline: { label: baseline.label, knobs: baseline.knobs, score: baseline.score },
    champion: {
      label: cheapest.label,
      knobs: cheapest.knobs,
      score: cheapest.score,
      precision,
      recall,
      pullRequests: cheapest.artifact?.prsReviewed ?? null,
      goldens: (cheapest.artifact?.pullRequestArm?.perPullRequest ?? []).reduce(
        (total, row) => total + (row.goldens ?? 0),
        0,
      ),
      runId: cheapest.artifact?.provenance?.runId ?? null,
      commit: cheapest.artifact?.provenance?.sha ?? null,
    },
  };
}

/** The configuration file with the champion's knobs and the record of who won them. */
export function defaultsWith(decision, defaults, { resolvedAt, runUrl = null, ruleVersion }) {
  return {
    ...defaults,
    knobs: { ...decision.champion.knobs },
    provenance: {
      decision: 'promoted',
      resolvedBy: 'aacr-promote.mjs',
      resolvedAt,
      ruleVersion,
      incumbent: {
        experiment: decision.baseline.label,
        metric: { [decision.metricPath]: decision.baseline.score },
        knobs: decision.baseline.knobs,
      },
      champion: {
        experiment: decision.champion.label,
        metric: { [decision.metricPath]: decision.champion.score },
        precision: decision.champion.precision,
        recall: decision.champion.recall,
        delta: decision.delta,
        pullRequests: decision.champion.pullRequests,
        goldens: decision.champion.goldens,
        mcnemarP: round(decision.paired.pValue),
        gained: decision.paired.oursOnly,
        lost: decision.paired.theirsOnly,
        runId: decision.champion.runId,
        runUrl,
      },
      whyHeld: [],
    },
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * **The self-test runs the rule against a fixture whose answer was written before the arithmetic was.**
 *
 * Six arms: a baseline, one challenger worth +0.06 with a clean pairing, one worth +0.01 (inside the resolution), one
 * whose budget was recorded and never applied, one on a different corpus slice, and one that is cheaper but no better.
 * **The four refusals are the assertions**; a promoter that promoted any of them would be promoting noise, and a
 * promoter that refused the first would be a promoter nobody runs twice.
 */
export function selfTest() {
  const fail = (message) => {
    throw new Error(`promotion self-test failed: ${message}`);
  };

  const knobs = {
    maxFindingsPerPullRequest: 12,
    sameSiteConcerns: 1,
    secondConcern: false,
    codeContext: false,
    adjudicate: false,
    remarks: false,
    languageChecklist: false,
    foldSameSite: false,
    defectShapes: false,
  };
  const fixture = (
    label,
    overrides,
    { f1, precision = 0.5, recall = 0.5, skip = 0, unapplied = false, covered = [] } = {},
  ) => ({
    label,
    artifact: {
      configuration: {
        languageChecklist: false,
        codeContext: knobs.codeContext,
        adjudicate: false,
        remarks: { enabled: false },
        secondConcern: false,
        sameSiteConcerns: 1,
        foldSameSite: false,
        defectShapes: knobs.defectShapes,
        pullRequestArmBudget: knobs.maxFindingsPerPullRequest,
        ...overrides,
      },
      pullRequestArm: {
        f1,
        precision,
        recall,
        budgetPerPullRequest: unapplied ? 12 : (overrides.pullRequestArmBudget ?? 12),
        perPullRequest: [
          { pr: 'p#1', goldens: 200, covered: covered.length, coveredGoldens: covered },
          { pr: 'p#2', goldens: 200, covered: 0, coveredGoldens: [] },
        ],
      },
      corpusSlice: { skip, requested: 40 },
      prsReviewed: 40,
      datasetRows: 200,
      spend: { totalCacheNeutralUsd: 10 },
    },
  });

  // **A discordance a corpus of forty pull requests can actually produce**: the baseline finds five goldens, the
  // challenger finds those four plus eight, and loses one. `oursOnly = 8, theirsOnly = 1` gives an exact McNemar tail of
  // 0.039 - significant - while +0.01 on five goldens does not, which is the distinction the rule exists to make.
  const base = [0, 1, 2, 3, 50];
  const arms = [
    fixture('baseline', {}, { f1: 0.2, covered: base }),
    fixture(
      'worth-0.06',
      { codeContext: true },
      { f1: 0.26, covered: [10, 11, 12, 13, 14, 15, 16, 17, 50, 1, 2, 3] },
    ),
    fixture('worth-0.01', { adjudicate: true }, { f1: 0.21, covered: [0, 1, 2, 3, 50, 60] }),
    fixture(
      'recorded-not-applied',
      { pullRequestArmBudget: 20 },
      { f1: 0.3, unapplied: true, covered: base },
    ),
    fixture('other-corpus', { remarks: { enabled: true } }, { f1: 0.3, skip: 50, covered: base }),
    fixture('cheaper-no-better', { sameSiteConcerns: 2 }, { f1: 0.2, covered: base }),
  ];

  const rule = {
    version: 1,
    metric: 'pullRequestArm.f1',
    primary: 'f1',
    minimumDelta: 0.0281,
    guards: { precision: 0.2, recall: 0.15 },
    minimumSample: { pullRequests: 30, goldens: 300 },
    requirePaired: true,
    requireApplied: true,
    tieBreak: ['f1', 'precision', 'cost'],
  };

  const decision = promote({ arms, defaults: { knobs }, rule });
  if (decision.outcome !== 'promote')
    fail(`the one real challenger was not promoted: ${JSON.stringify(decision)}`);
  if (decision.champion.label !== 'worth-0.06')
    fail(`promoted ${decision.champion.label}, not worth-0.06`);
  if (!decision.champion.knobs.codeContext)
    fail('the promoted configuration did not carry the winning knob');
  if (Math.abs(decision.delta - 0.06) > 1e-9) fail(`delta read as ${String(decision.delta)}`);

  const reasons = new Set(decision.rejections.map((entry) => entry.reason));
  for (const reason of ['not-applied', 'unpaired-corpus']) {
    if (!reasons.has(reason)) fail(`a refusal reason went unreported: ${reason}`);
  }

  // **And the refusal that is not an error.** A set whose best arm is the baseline is a run that measured nothing,
  // and promoting it would rewrite the file on every dispatch.
  const held = promote({
    arms: [fixture('baseline', {}, { f1: 0.2, covered: base })],
    defaults: { knobs },
    rule,
  });
  if (held.outcome !== 'hold' || held.reason !== 'no-challenger')
    fail(`one arm that is the baseline produced ${held.outcome}/${String(held.reason)}`);

  // **The two-sided refusal of a small win**, which is the assertion the whole rule is for: +0.01 is inside the
  // resolution and the promoter must say so by name rather than promoting it quietly.
  const inside = promote({
    arms: [
      fixture('baseline', {}, { f1: 0.2, covered: base }),
      fixture('small', { codeContext: true }, { f1: 0.21, covered: [...base, 4] }),
    ],
    defaults: { knobs },
    rule,
  });
  if (inside.outcome !== 'hold' || inside.reason !== 'below-resolution')
    fail(`a win inside the resolution produced ${inside.outcome}/${String(inside.reason)}`);

  return 'promotion: 8 assertions hold';
}

/**
 * **Where an arm's artifact is, and what the arm is called.**
 *
 * Two properties, both learned the hard way in R-241.
 *
 * **The search goes as deep as the layout does.** `upload-artifact` stores every file at its path relative to the
 * upload's least common ancestor, and that ancestor is the repository root (the upload carries `docs/*.html` as well as
 * `benchmarks/aacr-bench.json`). So `download-artifact` leaves `/tmp/arms/<artifact-name>/benchmarks/aacr-bench.json`,
 * and the one-level `expand` this replaced looked for `/tmp/arms/<artifact-name>/aacr-bench.json`, found nothing, and
 * would have failed at `an arm's artifact could not be read at /tmp/arms/aacr-bench.json` - **at the step that exists to
 * join a measurement to the product, in the job whose only output is that join.**
 *
 * **The label is the artifact's name, not the folder that happens to hold the JSON.** Every arm carries its artifact at
 * `…/benchmarks/aacr-bench.json`, so a label taken from the JSON's own directory is the word `benchmarks` for the
 * challenger and for the baseline alike: the record then says `arms: ["benchmarks", "benchmarks"]` and cannot answer
 * **what did this replace**, which is the first question of a revert. The label is therefore the first path segment
 * below the root the caller named, which is the artifact name in the workflow's layout and the directory name in a
 * hand-made one.
 */
function armDirectories(root, depth = 0) {
  try {
    readFileSync(join(root, 'aacr-bench.json'));
    return [root];
  } catch {
    // Not an arm itself; it may be a directory of arms.
  }
  if (depth >= 3) return [];
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => armDirectories(join(root, entry.name), depth + 1))
    .sort();
}

function labelOf(root, directory) {
  const parts = relative(resolve(root), resolve(directory))
    .split(sep)
    .filter((part) => part.length > 0 && part !== '.');
  const first = parts[0];
  if (first === undefined || first === 'benchmarks') {
    const name = root
      .replace(/[\\/]+$/u, '')
      .split(/[\\/]/u)
      .pop();
    return name === undefined || name.length === 0 ? directory : name;
  }
  return first;
}

/**
 * The arms a set of positional arguments names, each with the artifact it holds and the name the record will print.
 *
 * **An empty list is not an answer.** A root that holds no artifact at any of three levels is a dispatch that asked the
 * promoter to decide about nothing, and the caller turns that into a refusal rather than into "no challenger".
 */
export function readArtifacts(roots) {
  const found = roots.flatMap((root) =>
    armDirectories(root).map((directory) => ({ root, directory })),
  );
  const directories = [...new Set(found.map((entry) => entry.directory))];
  return directories.map((directory) => {
    const owner = found.find((entry) => entry.directory === directory);
    const path = join(directory, 'aacr-bench.json');
    let artifact;
    try {
      artifact = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new Error(`an arm's artifact could not be read at ${path}: ${String(error)}`);
    }
    return { label: labelOf(owner.root, directory), artifact };
  });
}

/**
 * **The arguments, split into what is a directory and what is a value.**
 *
 * This existed as three lines inside `main` until R-241, and those three lines read **every** argument that did not start
 * with `--` as an arm directory - including the value of `--out` and of `--run-url`. So the invocation the workflow
 * actually makes (`--write --out /tmp/promotion.json --run-url … /tmp/arms`) parsed `/tmp/promotion.json` as an arm and
 * died with `an arm's artifact could not be read`, **at the one step whose entire purpose is to join a measurement to the
 * product**. Nothing had ever run it: `promote: on` had not been dispatched since `--out` was added, so the CLI was a
 * flag that existed and a path that was never walked - the §128 shape, in the shell rather than in the engine.
 *
 * A flag that takes a value is declared here once, and its value is consumed rather than scanned; `--out=path` is
 * accepted because a reader who writes it should not have to learn that this file only takes the spaced form.
 */
export function parseArguments(argv) {
  const takesValue = new Set(['--out', '--run-url']);
  const flags = new Set();
  const values = new Map();
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith('--')) {
      positionals.push(argument);
      continue;
    }
    const equals = argument.indexOf('=');
    if (equals !== -1) {
      const name = argument.slice(0, equals);
      if (!takesValue.has(name)) {
        flags.add(argument);
        continue;
      }
      values.set(name, argument.slice(equals + 1));
      continue;
    }
    if (!takesValue.has(argument)) {
      flags.add(argument);
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`${argument} needs a value`);
    values.set(argument, value);
    index += 1;
  }
  return {
    positionals,
    flags,
    outPath: values.get('--out') ?? null,
    runUrl: values.get('--run-url') ?? null,
  };
}

async function main() {
  const { positionals, flags, outPath, runUrl } = parseArguments(process.argv.slice(2));
  if (flags.has('--self-test')) {
    process.stdout.write(`${selfTest()}\n`);
    return;
  }

  const arms = readArtifacts(positionals);
  if (arms.length === 0)
    throw new Error(
      'no arm directories were given, or none of them holds a benchmarks/aacr-bench.json: pass one download directory per artifact',
    );

  const write = flags.has('--write');

  const defaults = readReviewDefaults();
  const rule = readPromotionRule();
  const decision = promote({ arms, defaults, rule });

  const record = {
    ...decision,
    ruleVersion: rule.version,
    resolvedAt: new Date().toISOString().slice(0, 10),
    // **The arms by the name the artifact was uploaded under**, so the record answers "what did this replace" without a
    // reader having to open two JSON files and compare knobs to find out which one won.
    arms: arms.map((arm) => arm.label),
  };
  process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);

  if (outPath !== null) writeFileSync(outPath, `${JSON.stringify(record, null, 2)}\n`);

  if (write && decision.outcome === 'promote') {
    const next = defaultsWith(decision, defaults, {
      resolvedAt: record.resolvedAt,
      runUrl,
      ruleVersion: rule.version,
    });
    writeFileSync(
      join(process.cwd(), 'packages/intelligence/config/review-defaults.json'),
      `${JSON.stringify(next, null, 2)}\n`,
    );
    // **The module the engine compiles, in the same breath as the JSON it is rendered from.** Two writes rather than
    // one because the engine cannot import JSON through `tsc` without pointing at a file the build never copies; the
    // guard test re-renders and compares, so a half-written pair is a red build rather than a silent disagreement.
    writeFileSync(GENERATED_PATH, renderDefaultsModule(next));
    process.stdout.write(
      'promoted: packages/intelligence/config/review-defaults.json was rewritten\n',
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  });
}
