#!/usr/bin/env node
// @code-analyzer — The two-reviewer figure on the whole AACR pool, written where CI can re-derive it
//
// The head-to-head this repository quotes was drawn on 47 pull requests, because the competitor arm had been bought on 47
// of the fifty in that slice. **A figure over a fifth of the answer key is a figure whose interval is most of its gap**,
// and the 2026-12-12 record-mode runs grew the record to 161 of the pool's 196 pull requests.
//
//     node scripts/aacr-head-to-head-pool.mjs \
//       --pool benchmarks/aacr-pool-196.json \
//       --baseline benchmarks/aacr/competitor-baseline.json \
//       --out benchmarks/aacr-head-to-head-pool.json
//
//     node scripts/aacr-head-to-head-pool.mjs ... --check      # re-derive and fail if it moved
//
// **The output carries no timestamp and no absolute path**, so it is a function of two committed files and nothing else:
// a reading that could not be re-derived in CI would be a reading a reader has to trust, and this repository's whole
// argument is that a figure nothing recomputes is a figure that drifts.
//
// **It computes no score of its own.** `scripts/lib/like-for-like.mjs` remains the only scorer - a second implementation
// of a score is a second score - and the volume table is the same instrument `aacr-like-for-like.mjs --volume` prints.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { atVolume, likeForLike, sharedRows } from './lib/like-for-like.mjs';
import { shippedPool } from './lib/shipped-pool.mjs';

/** The figure at one volume, rounded so two runs of the same files produce the same bytes. */
function at(point) {
  return {
    comments: point.emitted,
    truePositives: point.protocol.tp,
    precision: Number(point.protocol.precision.toFixed(4)),
    recall: Number(point.protocol.recall.toFixed(4)),
    f1: Number(point.protocol.f1.toFixed(4)),
  };
}

/**
 * **The reading, from the two files and nothing else.**
 *
 * `ourSlug` is the label the pool's own artifact prints, so the figure says which side is which rather than relying on
 * the order of two arguments.
 */
export function poolHeadToHead({ pool, baseline }) {
  const findings = Array.isArray(pool?.rankedFindings) ? pool.rankedFindings : [];
  // **The rows the union read, not the rows it wrote about**: a pull request this arm reviewed and left silent is a row
  // it holds, and dropping it would take its reference comments out of the denominator (§265.8).
  const reviewedPulls = Object.keys(pool?.goldensByPull ?? {});
  const level = likeForLike({ ourFindings: findings, competitorBaseline: baseline, reviewedPulls });
  const rows = [
    { side: 'this repository', ...at(level.sides.ours) },
    { side: 'the competitor', ...at(level.sides.theirs) },
  ];
  // **The list the product posts**, not the pre-cut pool: the volume test thins the shipped cut, which is the list a
  // reader would actually be shown.
  const theirVolume = level.sides.theirs.emitted;
  const oursAtTheirVolume = atVolume({
    findings: shippedPool(sharedRows(findings, baseline, { reviewedPulls })),
    goldens: level.goldens,
    total: theirVolume,
  });
  return {
    comment:
      'Two reviewers, one corpus, one judge, one ground truth: the AACR pool the competitor has a recorded verdict on, ' +
      'both arms scored by the corpus protocol on the pull requests both hold. Regenerate with ' +
      '`node scripts/aacr-head-to-head-pool.mjs --pool benchmarks/aacr-pool-196.json --baseline ' +
      'benchmarks/aacr/competitor-baseline.json --out benchmarks/aacr-head-to-head-pool.json`; CI re-derives it in ' +
      '`tests/unit/scripts/the-head-to-head-is-drawn-on-the-whole-pool.test.ts`.',
    corpus: 'Alibaba-Aone/aacr-bench (Apache-2.0)',
    judge: baseline?.corpus?.judge?.model ?? null,
    judgePrompt: baseline?.corpus?.judge?.prompt ?? null,
    competitor: baseline?.competitor?.tool ?? null,
    pullRequests: level.pullRequests,
    goldens: level.goldens,
    sides: rows,
    gapF1: Number((rows[0].f1 - rows[1].f1).toFixed(4)),
    // **The registered test for whether a gap is volume**: cut this repository's list to the number of comments the
    // competitor posts and re-score. §86.3 put the line at 2x the precision; this is the arithmetic, not the verdict.
    atTheCompetitorsVolume: {
      comments: theirVolume,
      ...at(oursAtTheirVolume),
      verdict:
        oursAtTheirVolume.protocol.f1 > level.sides.theirs.protocol.f1
          ? 'this repository still leads at the competitor’s own volume'
          : 'this repository does not lead at the competitor’s own volume, so part of the gap is emission volume',
    },
  };
}

function argv(tokens) {
  const options = {
    pool: null,
    baseline: null,
    out: null,
    check: null,
    json: false,
    emitSelection: null,
  };
  for (let at2 = 0; at2 < tokens.length; at2 += 1) {
    const token = tokens[at2];
    if (token === '--pool') options.pool = tokens[(at2 += 1)] ?? null;
    else if (token === '--baseline') options.baseline = tokens[(at2 += 1)] ?? null;
    else if (token === '--out') options.out = tokens[(at2 += 1)] ?? null;
    else if (token === '--check') options.check = tokens[(at2 += 1)] ?? null;
    else if (token === '--emit-selection') options.emitSelection = tokens[(at2 += 1)] ?? null;
    else if (token === '--json') options.json = true;
    else throw new Error(`unknown argument "${token}"`);
  }
  return options;
}

const read = (path) => {
  const full = resolve(path);
  if (!existsSync(full)) throw new Error(`no file at ${full}`);
  return JSON.parse(readFileSync(full, 'utf8'));
};

export function main(tokens) {
  let options;
  try {
    options = argv(tokens);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    return null;
  }
  if (options.pool === null || options.baseline === null) {
    console.error(
      'usage: node scripts/aacr-head-to-head-pool.mjs --pool <pool.json> --baseline <competitor-baseline.json> ' +
        '[--out <reading.json>] [--check <reading.json>] [--json]',
    );
    process.exitCode = 2;
    return null;
  }

  const pool = read(options.pool);
  const baseline = read(options.baseline);
  const reading = poolHeadToHead({ pool, baseline });
  const text = `${JSON.stringify(reading, null, 2)}\n`;

  /**
   * **The rows both arms hold, written in the one shape `competitor-cut.mjs` reads a selection in.**
   *
   * The same-ranker figure - the competitor's output through the actionability gate this repository applies to its own
   * comments - is computed by that instrument and not here, because **a second implementation of a score is a second
   * score**. This flag is what lets the documented command reach it without a person assembling a selection by hand.
   */
  if (options.emitSelection !== null) {
    const shared = sharedRows(
      Array.isArray(pool?.rankedFindings) ? pool.rankedFindings : [],
      baseline,
      { reviewedPulls: Object.keys(pool?.goldensByPull ?? {}) },
    );
    const keys = shared.rows.map((row) => String(row.pr ?? ''));
    writeFileSync(
      resolve(options.emitSelection),
      `${JSON.stringify({ coverage: { byPullRequest: keys.map((pr) => ({ pr })) } }, null, 2)}\n`,
    );
    console.log(
      `AACR-POOL wrote ${String(keys.length)} shared pull requests to ${resolve(options.emitSelection)}`,
    );
  }
  if (options.json) process.stdout.write(text);

  if (options.check !== null) {
    const current = readFileSync(resolve(options.check), 'utf8');
    if (current !== text) {
      console.error(
        `${options.check}: the reading does not reproduce, so one of the three files moved`,
      );
      process.exitCode = 1;
      return reading;
    }
    console.log(`AACR-POOL reproduces ${options.check} byte for byte`);
    return reading;
  }

  if (options.out !== null) writeFileSync(resolve(options.out), text);
  for (const side of reading.sides) {
    console.log(
      `${side.side.padEnd(18)} ${String(side.comments).padStart(5)} comments  tp ${String(side.truePositives).padStart(4)}  ` +
        `P ${side.precision.toFixed(4)}  R ${side.recall.toFixed(4)}  F1 ${side.f1.toFixed(4)}`,
    );
  }
  console.log(
    `AACR-POOL ${String(reading.pullRequests)} pull requests · ${String(reading.goldens)} reference comments · ` +
      `gap ${reading.gapF1.toFixed(4)} F1`,
  );
  console.log(
    `  at their volume (${String(reading.atTheCompetitorsVolume.comments)} comments): ` +
      `P ${reading.atTheCompetitorsVolume.precision.toFixed(4)} F1 ${reading.atTheCompetitorsVolume.f1.toFixed(4)} - ` +
      reading.atTheCompetitorsVolume.verdict,
  );
  if (options.out !== null) console.log(`AACR-POOL wrote ${resolve(options.out)}`);
  return reading;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
