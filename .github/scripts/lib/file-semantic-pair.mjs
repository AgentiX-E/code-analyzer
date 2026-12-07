// **A pair is read on the metric it was registered against, and the two arms have to be the same experiment.**
//
// `docs/EVAL-CONTRACT.md` §242.4 registered the code window with a claim and a refusal condition written before the run:
// *the window raises file-semantic F1 on the same rows*, and *if the paired difference is under the paired test's own
// resolution, the window is refused on this corpus*. `aacr-ablation-compare.mjs` cannot read that sentence, and the
// reason is not an oversight: its registrations are stated on the artifact's top-level `f1`, which is the **legacy**
// arithmetic, while §240 established that the legacy arithmetic credits cross-file verdicts the product's own scorer
// refuses. Reading §242.4 through `compare` would answer a question about a different number.
//
// **So the pair is read here, on `scoring.fileSemantic.our`, and nowhere else.** This file owns three things and refuses
// to own a fourth:
//
//   1. **The pairing.** Two artifacts are a pair only if they read the same rows. Same corpus slice, same pull requests,
//      same goldens per pull request, and a `configuration` block that differs in `codeContext` and in nothing else. A
//      comparison across two dispatches is what §241 priced at 1.62 points of spread; a comparison of two artifacts that
//      silently differ in a second key is that spread with a sign attached.
//   2. **The coverage sets.** `coverage.byPullRequest` already records, per pull request, which goldens were reached. The
//      keys are `${pullRequestKey}#${goldenIndex}`, the key `pairedComparison` documents, so the statistic is the shared
//      one and not a second implementation. A missing coverage table is a refusal: "no coverage recorded" is not "no
//      golden covered", and scoring it as zero would invent a denominator.
//   3. **The test's own resolution, as a number.** The pre-registered refusal says *under the paired test's own
//      resolution*, which is only a condition if the resolution can be computed. It is: at `n` discordant pairs, the
//      smallest split that reaches a two-sided exact p of 0.05 defines the smallest difference this instrument can see,
//      and that difference divided by the golden count is a figure the verdict can be compared against.
//
// **What it does not own is the score.** Precision, recall and F1 come out of the artifact's own
// `scoring.fileSemantic.our`, which `scoreCorpusFileSemantic` wrote. Recomputing them here would be the second
// implementation of the corpus's arithmetic that §226, §229 and §230.5 each paid for once.

import { pairedComparison, exactMcNemar } from './paired-test.mjs';

/** Why a pair was refused. Named, because a caller that cannot tell two refusals apart cannot fix either. */
export const PAIR_REFUSALS = {
  /** One of the two artifacts carries no file-semantic reading, so there is nothing to compare. */
  NO_SCORE: 'no-score',
  /** One of the two artifacts carries no coverage table, so the pairing has no rows. */
  NO_COVERAGE: 'no-coverage',
  /** The two artifacts did not read the same corpus slice. */
  DIFFERENT_SLICE: 'different-slice',
  /** The two artifacts did not read the same pull requests. */
  DIFFERENT_ROWS: 'different-rows',
  /** The two artifacts differ in a configuration key other than the one under test. */
  EXTRA_VARIED_FIELD: 'extra-varied-field',
  /** The key under test does not actually differ, so neither artifact is the device side. */
  NOT_VARIED: 'not-varied',
};

/** A refusal with a code, so the CLI can exit non-zero and name the missing thing. */
export class PairRefusal extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PairRefusal';
    this.code = code;
  }
}

/** The key both arms must key a golden by: `${pullRequestKey}#${goldenIndex}`, as `pairedComparison` documents. */
export function coverageKey(pullRequestKey, goldenIndex) {
  return `${pullRequestKey}#${goldenIndex}`;
}

/**
 * **The goldens one artifact reached, keyed the way the paired test keys them.**
 *
 * The pull request key is the URL the coverage row carries, not a row position: two arms that read the same rows in a
 * different order would agree on every key and disagree on every index, and the corpus has already been read in an order
 * that changed once.
 */
export function coverageSetOf(artifact) {
  const rows = artifact?.coverage?.byPullRequest;
  if (!Array.isArray(rows)) {
    throw new PairRefusal(
      PAIR_REFUSALS.NO_COVERAGE,
      'the artifact carries no coverage.byPullRequest, so the pairing has no rows to intersect; a pair without coverage is a pair of headlines',
    );
  }
  const keys = new Set();
  for (const row of rows) {
    const pr = row?.pr;
    if (typeof pr !== 'string' || pr === '') {
      throw new PairRefusal(
        PAIR_REFUSALS.NO_COVERAGE,
        'a coverage row carries no pull request key',
      );
    }
    if (!Array.isArray(row.covered)) {
      throw new PairRefusal(
        PAIR_REFUSALS.NO_COVERAGE,
        `the coverage row for ${pr} carries no list of covered goldens`,
      );
    }
    for (const index of row.covered) {
      if (!Number.isInteger(index)) {
        throw new PairRefusal(
          PAIR_REFUSALS.NO_COVERAGE,
          `the coverage row for ${pr} carries a non-integer golden index`,
        );
      }
      keys.add(coverageKey(pr, index));
    }
  }
  return keys;
}

/** The artifact's own file-semantic reading, refused rather than defaulted when it is absent. */
export function fileSemanticOf(artifact, side) {
  const score = artifact?.scoring?.fileSemantic?.our;
  if (!score || typeof score !== 'object') {
    throw new PairRefusal(
      PAIR_REFUSALS.NO_SCORE,
      `the ${side} artifact carries no scoring.fileSemantic.our, so there is no registered figure to compare`,
    );
  }
  for (const field of ['precision', 'recall', 'f1', 'goldens', 'findings']) {
    if (typeof score[field] !== 'number' || !Number.isFinite(score[field])) {
      throw new PairRefusal(
        PAIR_REFUSALS.NO_SCORE,
        `the ${side} artifact's fileSemantic.our.${field} is not a number`,
      );
    }
  }
  return score;
}

/**
 * **The smallest difference this instrument can see, at this many discordant pairs.**
 *
 * The two-sided exact McNemar tail over `n` discordant pairs depends only on the smaller of the two arms. Scanning that
 * arm upward from balance gives the first split whose p is at or under `alpha`, and the distance of that split from
 * balance is the smallest imbalance the test resolves. Divided by the golden count it is a coverage figure a verdict can
 * be compared with - which is what "under the paired test's own resolution" has to mean if it is a condition.
 */
export function resolutionAt(discordant, goldens, alpha = 0.05) {
  if (!Number.isInteger(discordant) || discordant < 0) {
    throw new TypeError(
      `discordant pairs must be a non-negative integer, received ${JSON.stringify(discordant)}`,
    );
  }
  if (!Number.isInteger(goldens) || goldens <= 0) {
    throw new TypeError(`goldens must be a positive integer, received ${JSON.stringify(goldens)}`);
  }
  if (discordant === 0) return { pValue: 1, split: 0, difference: 0, resolution: Infinity };
  // **Scanned from balance downward, because the answer is the smallest significant difference.** A scan from zero
  // upward would return the first split it met - the most lopsided one, which is the *easiest* to resolve - and the
  // resolution would be the corpus's largest visible effect rather than its smallest.
  for (let smaller = Math.floor(discordant / 2); smaller >= 0; smaller -= 1) {
    const pValue = exactMcNemar(discordant - smaller, smaller);
    if (pValue <= alpha) {
      const difference = discordant - 2 * smaller;
      return { pValue, split: smaller, difference, resolution: difference / goldens };
    }
  }
  // **`Infinity` rather than a large number.** A test that cannot reach its own alpha at any split has no resolution,
  // and a verdict compared against a placeholder would be a verdict about the placeholder.
  return { pValue: 1, split: Math.floor(discordant / 2), difference: 0, resolution: Infinity };
}

/** Every configuration key whose value differs between the two artifacts. */
export function variedFields(withArtifact, withoutArtifact) {
  const on = withArtifact?.configuration ?? {};
  const off = withoutArtifact?.configuration ?? {};
  const keys = new Set([...Object.keys(on), ...Object.keys(off)]);
  return [...keys].filter((key) => JSON.stringify(on[key]) !== JSON.stringify(off[key])).sort();
}

/**
 * **The pairing's preconditions, checked before any arithmetic runs.**
 *
 * Each one is a failure this repository has already paid for once: a slice that differed between two dispatches, rows read
 * in a different order, and a pair whose artifacts differed in a second key besides the device (§44 refused exactly that
 * run with *the two artifacts are not the same experiment*).
 */
export function assertPaired(withArtifact, withoutArtifact, variedField) {
  // **A device may entail a second key, and the pair must say so rather than be refused.** `agent: on` carries
  // `codeContext: true` by construction - the reader cannot be switched on without being shown the file - so an
  // `agent: pair` dispatch differs in two keys and is still one device. The declared set is the experiment;
  // anything outside it is refused exactly as before.
  const declared = (Array.isArray(variedField) ? variedField : [variedField]).slice().sort();
  const onSlice = withArtifact?.corpusSlice;
  const offSlice = withoutArtifact?.corpusSlice;
  if (JSON.stringify(onSlice) !== JSON.stringify(offSlice)) {
    throw new PairRefusal(
      PAIR_REFUSALS.DIFFERENT_SLICE,
      `the arms read different slices: ${JSON.stringify(onSlice)} against ${JSON.stringify(offSlice)}`,
    );
  }
  const onPrs = withArtifact?.prsReviewed;
  const offPrs = withoutArtifact?.prsReviewed;
  if (onPrs !== offPrs) {
    throw new PairRefusal(
      PAIR_REFUSALS.DIFFERENT_ROWS,
      `the arms reviewed a different number of pull requests: ${String(onPrs)} against ${String(offPrs)}`,
    );
  }
  const varied = variedFields(withArtifact, withoutArtifact);
  if (varied.length === 0) {
    throw new PairRefusal(
      PAIR_REFUSALS.NOT_VARIED,
      'the two artifacts carry identical configurations, so neither is the device side',
    );
  }
  const extra = varied.filter((key) => !declared.includes(key));
  const missing = declared.filter((key) => !varied.includes(key));
  if (extra.length > 0 || missing.length > 0) {
    throw new PairRefusal(
      PAIR_REFUSALS.EXTRA_VARIED_FIELD,
      `the arms differ in ${varied.join(', ') || 'nothing'} where the experiment declares ${declared.join(', ')}, so the difference is not the device's`,
    );
  }
}

/**
 * **The reading §242.4 pre-registered, computed from the two artifacts and nothing else.**
 *
 * `confirmed` requires all three of the sentence's clauses at once: the registered metric moved in the registered
 * direction, the paired test's exact p is at or under 0.05, and the coverage difference is at least the resolution that
 * test can see at its own discordance. **A positive F1 delta alone is not a confirmation**, because F1 also moves when
 * precision moves on unchanged coverage, and this test cannot see the precision half.
 */
export function readPair(withArtifact, withoutArtifact, options = {}) {
  const variedField = options.variedField ?? 'codeContext';
  const declared = Array.isArray(variedField) ? variedField : [variedField];
  assertPaired(withArtifact, withoutArtifact, variedField);

  const onScore = fileSemanticOf(withArtifact, 'with');
  const offScore = fileSemanticOf(withoutArtifact, 'without');
  if (onScore.goldens !== offScore.goldens) {
    throw new PairRefusal(
      PAIR_REFUSALS.DIFFERENT_ROWS,
      `the arms scored a different number of goldens: ${String(onScore.goldens)} against ${String(offScore.goldens)}`,
    );
  }

  const onCoverage = coverageSetOf(withArtifact);
  const offCoverage = coverageSetOf(withoutArtifact);
  const paired = pairedComparison(onCoverage, offCoverage);
  const discordant = paired.oursOnly + paired.theirsOnly;
  const goldens = onScore.goldens;
  const resolution = resolutionAt(discordant, goldens);
  const deltaF1 = onScore.f1 - offScore.f1;
  const deltaRecall = onScore.recall - offScore.recall;
  const deltaPrecision = onScore.precision - offScore.precision;
  const coverageDelta = (paired.oursOnly - paired.theirsOnly) / goldens;

  const significant = paired.pValue <= 0.05;
  const aboveResolution =
    Number.isFinite(resolution.resolution) && Math.abs(coverageDelta) >= resolution.resolution;
  let verdict;
  if (!significant || !aboveResolution) verdict = 'refused-under-resolution';
  else if (deltaF1 > 0) verdict = 'confirmed';
  else if (deltaF1 < 0) verdict = 'reversed';
  else verdict = 'refused-under-resolution';

  return {
    variedField: declared.join(' + '),
    verdict,
    with: {
      precision: onScore.precision,
      recall: onScore.recall,
      f1: onScore.f1,
      findings: onScore.findings,
      coveredGoldens: onScore.coveredGoldens ?? onScore.covered ?? null,
    },
    without: {
      precision: offScore.precision,
      recall: offScore.recall,
      f1: offScore.f1,
      findings: offScore.findings,
      coveredGoldens: offScore.coveredGoldens ?? offScore.covered ?? null,
    },
    delta: { precision: deltaPrecision, recall: deltaRecall, f1: deltaF1, coverage: coverageDelta },
    paired: {
      both: paired.both,
      withOnly: paired.oursOnly,
      withoutOnly: paired.theirsOnly,
      discordant,
      pValue: paired.pValue,
      testVerdict: paired.verdict,
    },
    resolution: {
      goldens,
      coverage: resolution.resolution,
      splitDifference: resolution.difference,
      atSmallerArm: resolution.split,
      alpha: 0.05,
    },
    slices: {
      with: withArtifact?.corpusSlice ?? null,
      without: withoutArtifact?.corpusSlice ?? null,
      pullRequests: withArtifact?.prsReviewed ?? null,
      corpus: withArtifact?.corpus ?? null,
    },
  };
}

/** The reading as the markdown this repository quotes, so a report cannot restate it differently. */
export function renderPair(reading) {
  const pct = (value) => `${(value * 100).toFixed(2)} %`;
  const signed = (value) => `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(2)}`;
  const resolution = Number.isFinite(reading.resolution.coverage)
    ? `${(reading.resolution.coverage * 100).toFixed(2)} points`
    : 'unresolvable at this many discordant pairs';
  return [
    `| arm | precision | recall | F1 | findings |`,
    `| --- | ---: | ---: | ---: | ---: |`,
    `| with ${reading.variedField} | ${pct(reading.with.precision)} | ${pct(reading.with.recall)} | ${pct(reading.with.f1)} | ${reading.with.findings} |`,
    `| without it | ${pct(reading.without.precision)} | ${pct(reading.without.recall)} | ${pct(reading.without.f1)} | ${reading.without.findings} |`,
    `| **difference** | ${signed(reading.delta.precision)} | ${signed(reading.delta.recall)} | ${signed(reading.delta.f1)} | ${reading.with.findings - reading.without.findings} |`,
    '',
    `Paired over ${reading.resolution.goldens} goldens: ${reading.paired.both} both, ${reading.paired.withOnly} with-only, ${reading.paired.withoutOnly} without-only, exact p = ${reading.paired.pValue.toPrecision(3)}. The smallest difference this test resolves at ${reading.paired.discordant} discordant pairs is ${resolution}; the observed coverage difference is ${signed(reading.delta.coverage)} points. **Verdict: ${reading.verdict}.**`,
  ].join('\n');
}
