#!/usr/bin/env node
// @code-analyzer — the held-out confirmation, read back from the artifact rather than typed out of it
//
// **R-241 promoted the fold on one slice and promised a second.** The promotion's pair reviewed pull requests 51-150
// (`skip: 50`) and the fold scored 28.50 % at the governed cut against the shipped arm's 21.19 %. §260.6 wrote the
// falsifier down before the confirmation was bought: *a fold arm that loses on a held-out half of the slice* would make
// the promotion a slice effect. The confirmation is run `48708326353` — the same configuration, the first hundred pull
// requests (`skip: 0`), one arm, no competitor — and this file exists so that its numbers are **read from the artifact
// and written by arithmetic**, because a figure retyped into a document is a figure nobody can re-derive.
//
// **Two readings, both of them recorded, neither quoted for the other:**
//
// - the **governed cut** (`pullRequestArm.f1`) is what the product posts: twelve comments per pull request after the
//   policy's drops;
// - the **whole emission** (the artifact's headline) is what a board compares.
//
// **And one comparison that is not a subtraction across row sets.** The competitor's published 37.02 is over the 95 pull
// requests its baseline covers; ours is over a hundred of the corpus. Those two numbers may be placed beside each other
// and may not be subtracted — §121.2's rule, and the reason `scripts/lib/like-for-like.mjs` exists. The readback
// therefore carries the **shared-row** comparison too: the pull requests both artifacts hold, both sides cut the way each
// shipped, one scorer. That is the only figure here that is a difference between two reviewers rather than between two
// corpora.
//
//     node scripts/aacr-held-out-readback.mjs /tmp/run-48708326353 --run-url <url>
//     node scripts/aacr-held-out-readback.mjs /tmp/run --out benchmarks/aacr-held-out-48708326353.json

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

import { likeForLike, sharedRows } from './lib/like-for-like.mjs';
import { readReviewDefaults } from '../.github/scripts/lib/review-defaults.mjs';

const DEFAULT_BASELINE = join(process.cwd(), 'benchmarks', 'aacr', 'competitor-baseline.json');

function argv(tokens) {
  const options = { run: null, out: null, runUrl: null, baseline: DEFAULT_BASELINE };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--out') options.out = tokens[(at += 1)] ?? null;
    else if (token === '--run-url') options.runUrl = tokens[(at += 1)] ?? null;
    else if (token === '--baseline') options.baseline = tokens[(at += 1)] ?? null;
    else if (token === '--help' || token === '-h') options.run = null;
    else if (!token.startsWith('-') && options.run === null) options.run = token;
    else throw new Error(`unknown argument "${token}"`);
  }
  return options;
}

/** The artifact under a run directory, or a refusal that names the layout. */
function findArtifact(run) {
  const candidates = [join(run, 'benchmarks', 'aacr-bench.json'), join(run, 'aacr-bench.json')];
  const found = candidates.find((path) => existsSync(path));
  if (found === undefined)
    throw new Error(
      `no aacr-bench.json under ${resolve(run)}: pass the artifact directory (the one that holds benchmarks/)`,
    );
  return found;
}

/** A rate to four decimals, because a percentage printed to two is a figure two readings can share by accident. */
const round = (value) => Math.round(value * 10_000) / 10_000;

/**
 * **The guard that makes a readback a record of the product.**
 *
 * A readback whose configuration is not the one the tree carries is a figure about a reviewer that no longer exists - and
 * the likeliest cause is the one this repository has to be able to notice: **a promotion was reverted and the document
 * kept its numbers**. So the arithmetic refuses rather than writes, and it names which knob disagrees, because "the
 * configuration differs" is a sentence a reader cannot act on.
 *
 * Three keys, and not the eight the promotion covers: the readback is about the three the fold moved. A guard that
 * compared all eight would refuse the historical arms this file is also used to read.
 */
export function assertShippedConfiguration(configuration, shipped) {
  const keys = ['sameSiteConcerns', 'secondConcern', 'foldSameSite'];
  const differs = keys.filter((key) => configuration?.[key] !== shipped.knobs[key]);
  if (differs.length > 0)
    throw new Error(
      `the artifact's configuration is not what review-defaults.json carries: ${differs
        .map(
          (key) => `${key} ${String(configuration?.[key])} against ${String(shipped.knobs[key])}`,
        )
        .join(', ')}`,
    );
}

function main() {
  const options = argv(process.argv.slice(2));
  if (options.run === null) {
    process.stderr.write(
      'usage: node scripts/aacr-held-out-readback.mjs <run artifact directory> [--out <file>] [--run-url <url>] [--baseline <file>]\n',
    );
    process.exitCode = 2;
    return;
  }

  const artifact = JSON.parse(readFileSync(findArtifact(options.run), 'utf8'));
  const configuration = artifact.configuration ?? {};
  const shipped = readReviewDefaults();

  assertShippedConfiguration(configuration, shipped);

  const governed = artifact.pullRequestArm ?? {};
  const ours = {
    // **`findings` is the artifact's name for the comments the cut kept**, and it is not the same number as the emission's
    // count: the cut drops tests, test paths and everything past the twelfth comment, and a reader comparing the two
    // without the key would be comparing a pool with a post.
    comments: governed.findings ?? null,
    truePositives: governed.truePositives ?? null,
    falsePositives: governed.falsePositives ?? null,
    falseNegatives: governed.falseNegatives ?? null,
    precision: round(governed.precision ?? 0),
    recall: round(governed.recall ?? 0),
    f1: round(governed.f1 ?? 0),
  };
  const emission = {
    precision: round(artifact.precision ?? 0),
    recall: round(artifact.recall ?? 0),
    f1: round(artifact.f1 ?? 0),
  };

  const rows = artifact.rankedFindings ?? [];
  const baseline = JSON.parse(readFileSync(resolve(options.baseline), 'utf8'));
  const shared = sharedRows(rows, baseline);
  const comparison = likeForLike({ ourFindings: rows, competitorBaseline: baseline });
  const sides = comparison.sides ?? {};

  const record = {
    version: 1,
    measuredAt: String(artifact.measuredAt ?? ''),
    run: options.runUrl ?? '',
    arm: {
      // **`explicit` when the artifact predates the mode field**: the confirmation arm named its three knobs one by one,
      // which is the same reviewer as `shipped` and a different fact about how it was chosen.
      mode: configuration.secondConcernMode ?? 'explicit',
      budget: configuration.pullRequestArmBudget ?? configuration.pullRequestBudget ?? null,
      sameSiteConcerns: configuration.sameSiteConcerns,
      secondConcern: configuration.secondConcern,
      foldSameSite: configuration.foldSameSite,
    },
    slice: artifact.corpusSlice ?? null,
    pullRequestsReviewed: artifact.prsReviewed ?? null,
    integrity: {
      attempted: artifact.reviewIntegrity?.attempted ?? null,
      succeeded: artifact.reviewIntegrity?.succeeded ?? null,
      failed: artifact.reviewIntegrity?.failed ?? null,
      sound: artifact.reviewIntegrity?.sound === true,
    },
    credit: {
      before: artifact.credit?.before?.totalBalance ?? null,
      after: artifact.credit?.after?.totalBalance ?? null,
    },
    governed,
    governedRates: ours,
    emissionRates: emission,
    // **The only subtractable comparison in the tree, on this run's artifact**: the row set both artifacts hold, each
    // side cut the way it ships, one scorer.
    sharedRows: {
      pullRequests: shared.rows.length,
      goldens: shared.goldens,
      onlyThisRepository: shared.onlyThisRepository.length,
      onlyTheCompetitor: shared.onlyTheCompetitor.length,
      ours: {
        emitted: sides.ours?.emitted ?? null,
        protocol: sides.ours?.protocol ?? null,
        corpus: sides.ours?.corpus ?? null,
      },
      theirs: {
        emitted: sides.theirs?.emitted ?? null,
        protocol: sides.theirs?.protocol ?? null,
        corpus: sides.theirs?.corpus ?? null,
      },
    },
    gap: {
      protocol: round((sides.ours?.protocol?.f1 ?? 0) - (sides.theirs?.protocol?.f1 ?? 0)),
      corpus: round((sides.ours?.corpus?.f1 ?? 0) - (sides.theirs?.corpus?.f1 ?? 0)),
    },
    whatThisIsNot: [
      'not a paired comparison against the arm that shipped: this run bought one arm, on a slice disjoint from the promotion pair',
      'not a board figure for the competitor: their 37.02 is over the 95 pull requests their baseline covers, and a difference across row sets is not a difference between reviewers',
      'not evidence about the Martian board, whose budget and corpus are different and whose fold reading has not been bought',
    ],
  };

  const text = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out === null) process.stdout.write(text);
  else {
    writeFileSync(resolve(options.out), text);
    process.stdout.write(
      `${options.out}: governed ${String(record.governedRates.f1)}, emission ${String(record.emissionRates.f1)}, shared ${String(record.sharedRows.pullRequests)} rows\n`,
    );
  }
}

// **Only when it is the program being run**, because the page generator imports the guard above: a module that reviewed a
// download directory at import time would refuse to let another file read one function out of it.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
