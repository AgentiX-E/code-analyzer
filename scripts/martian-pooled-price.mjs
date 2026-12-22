#!/usr/bin/env node
// @code-analyzer — The pooled price of an emission cut across every committed Martian record
//
//     node scripts/martian-pooled-price.mjs --out benchmarks/martian-pooled-price.json
//     node scripts/martian-pooled-price.mjs --check benchmarks/martian-pooled-price.json
//
// **Why a pooled price rather than one record's re-cut.** R-313 pre-registered the corroborated gate on a single
// record's verdicts - the R-312 shipped matrix re-cut at `agreement >= 2` reads all F1 0.4145 / Core 0.4150 - and the
// paid confirmation (`50994324434`) read 0.3546 / 0.3480. The single record was the highest draw of the four this
// repository already held: **pooled over those four, the same cut reads 35.58 / 34.85**, and the confirmation matched
// that estimate to 0.12 points (all) and 0.05 (Core). A single-record re-cut is a point, not an expectation; a device's
// pre-registered price has to be the pooled mean across the committed records, or a pre-registration is just picking
// the friendliest sample.
//
// **What the pooling says about the threshold axis**, on the same verdicts and no model call:
//
//   - `agreement >= 3` reads 38.46 / 37.77 on the confirmation record - high enough to look like it clears the floors -
//     but pools to 35.68 / 35.25 across the five records: no robust gain over `>= 2` (35.56 / 34.84). The 38.46 is
//     that record's own draw, more than two points above the mean it is drawn from, and it is refused here rather
//     than shipped against the sample that chose it.
//   - `agreement >= 2` without the `testing` and `performance` lanes is the only cut in the registered set that is
//     non-negative on every record (all and Core), pooling +0.77 / +0.72 - a direction, below the 2.81-point floor
//     `packages/intelligence/config/promotion-rule.json` promotes by.
//
// **The gate-before-budget re-fill is counted, not estimated**: the R-313 confirmation run's own pre-cap pool
// (`benchmarks/martian-precap-corroborated.json`) holds 609 candidates, 260 of them corroborated, and ten of those
// ten sat beyond the engine's twelve-comment cap - the order the harness used until R-314 posted 250 of them. The
// R-314 refill confirmation (`51008354459`, `benchmarks/martian-pool-matrix-corroborated-refill.json`) is the sixth
// record: under the corrected order its fresh pool holds 596 candidates, 245 corroborated, and all 245 were posted
// (the profile budget never bound), reading all F1 37.80 / Core 37.72 against the pooled pre-registration estimate
// 35.58 / 34.85. **The §337 refusals were decided on the five-record register**; with the sixth record added the
// threshold-3 cut pools 36.36 / 36.00 and the lean cut is non-negative on six of six records (+0.79 / +0.76 mean),
// still refused and registered respectively by the same pooled rule.
//
// Every number this file writes is a function of committed artifacts and committed golden categories, so the record
// can be recomputed and checked (`--check`) without buying anything.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { matchingOf } from './lib/judge-matrix.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The version of this record, so a reader can refuse one it does not know. */
export const POOLED_VERSION = 'martian-pooled-price-v1';

/**
 * **The matrices that make up the pool, in the order their records were bought.**
 *
 * The first four were produced by the shipped-arm reviewer - the four independent generations the repository held
 * before R-313 - the fifth is the R-313 corroborated confirmation run, and the sixth is the R-314 gate-first refill
 * confirmation. **The R-313 confirmation record is held out of the estimate it tests** (`PRE_CONFIRMATION_RECORDS`),
 * which is the whole point of pooling: an estimate computed on the record it is compared against is a re-cut of that
 * record, not a prediction. The sixth record was bought against that prediction and is kept in the register so every
 * committed record is priced; the five-record decisions in §337 are pinned by their own test.
 */
export const POOLED_RECORDS = Object.freeze([
  { name: 'shipped-r312', matrix: 'benchmarks/martian-judge-matrix.json' },
  { name: 'pool', matrix: 'benchmarks/martian-pool-matrix.json' },
  { name: 'wide-pool', matrix: 'benchmarks/martian-wide-pool-matrix.json' },
  { name: 'defect-shape-pool', matrix: 'benchmarks/martian-defect-shape-pool-matrix.json' },
  { name: 'corroborated', matrix: 'benchmarks/martian-judge-matrix-corroborated.json' },
  {
    name: 'corroborated-refill',
    matrix: 'benchmarks/martian-pool-matrix-corroborated-refill.json',
  },
]);

/** How many leading records form the pre-confirmation pool. */
export const PRE_CONFIRMATION_RECORDS = 4;

/**
 * **The cuts this record prices.** Each is a filter over the rows a shipped-arm run emitted, so every figure is a
 * maximum matching over verdicts the runs already paid for - the same arithmetic the model-visible policy applies.
 */
export const POOLED_CUTS = Object.freeze([
  { key: 'shipped', agreementMin: null, excludeLanes: [] },
  { key: 'agreement-2', agreementMin: 2, excludeLanes: [] },
  { key: 'agreement-3', agreementMin: 3, excludeLanes: [] },
  { key: 'agreement-4', agreementMin: 4, excludeLanes: [] },
  { key: 'agreement-2-lean', agreementMin: 2, excludeLanes: ['testing', 'performance'] },
]);

/** How many producers reached a recorded row: its agreement feature, or one when the run recorded none. */
function agreementOf(row) {
  const value = row?.evidence?.agreement;
  return typeof value === 'number' && Number.isFinite(value) ? value : 1;
}

/** Precision, recall and F1 from the three counts, with the same zero-guards the board uses. */
function countsToMetrics(truePositives, emitted, goldens) {
  const precision = emitted === 0 ? 0 : truePositives / emitted;
  const recall = goldens === 0 ? 0 : truePositives / goldens;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

/**
 * **The golden categories of every pull request**, read from the committed corpus so the Core profile is re-indexed
 * from the same answer key the board publishes.
 */
export function goldenCategoriesOf(directory) {
  const categories = {};
  for (const file of readdirSync(directory)) {
    if (!file.endsWith('.json')) continue;
    const rows = JSON.parse(readFileSync(join(directory, file), 'utf8'));
    for (const row of rows) {
      if (typeof row?.url !== 'string') continue;
      categories[row.url] = (row.comments ?? []).map((comment) => String(comment?.category ?? ''));
    }
  }
  return categories;
}

/**
 * **One cut of one record's emitted rows, scored on both denominators.**
 *
 * `emitted !== false` keeps the shipped slice of a pool record; the agreement and lane filters are the cut; the true
 * positives are a maximum matching inside each pull request, computed once for all 173 goldens and once over the
 * Core profile's re-indexed goldens.
 */
export function priceCut(matrix, goldenCategories, cut) {
  let emitted = 0;
  let truePositives = 0;
  let coreTruePositives = 0;
  let goldens = 0;
  let coreGoldens = 0;
  for (const [url, entry] of Object.entries(matrix?.prs ?? {})) {
    const rows = (entry?.tools?.['agentix-e']?.rows ?? []).filter((row) => {
      if (row?.emitted === false) return false;
      if (cut.agreementMin !== null && agreementOf(row) < cut.agreementMin) return false;
      if (cut.excludeLanes.includes(String(row?.lane ?? ''))) return false;
      return true;
    });
    const core = profileIndex(goldenCategories[url] ?? [], 'core');
    emitted += rows.length;
    truePositives += matchingOf(rows).truePositives;
    coreTruePositives += matchingOf(
      rows.map((row) => ({
        ...row,
        matches: (row.matches ?? [])
          .map((golden) => core.get(golden))
          .filter((golden) => golden !== undefined),
      })),
    ).truePositives;
    goldens += Number(entry?.goldens ?? 0);
    coreGoldens += core.size;
  }
  const all = countsToMetrics(truePositives, emitted, goldens);
  const coreMetrics = countsToMetrics(coreTruePositives, emitted, coreGoldens);
  return {
    emitted,
    truePositives,
    coreTruePositives,
    goldens,
    coreGoldens,
    precision: all.precision,
    recall: all.recall,
    f1: all.f1,
    corePrecision: coreMetrics.precision,
    coreRecall: coreMetrics.recall,
    coreF1: coreMetrics.f1,
  };
}

/**
 * **How many candidates the gate-first order restores.** For each pull request the pre-cap pool is in the engine's
 * ranked order; the old order posted `cap-12` intersected with the gate, the gate-first order posts the gate then
 * `budget`. `refill` counts the rows the gate-first order posts that the old order did not.
 */
export function refillOf(precap, options) {
  let pool = 0;
  let emitted = 0;
  let admitted = 0;
  let gateFirst = 0;
  let refill = 0;
  const isAdmitted = (row) => agreementOf(row) >= options.agreementMin;
  for (const tools of Object.values(precap ?? {})) {
    const rows = tools?.['agentix-e'] ?? [];
    pool += rows.length;
    const posted = new Set();
    rows.forEach((row, at) => {
      if (row?.emitted !== false) posted.add(at);
    });
    emitted += posted.size;
    const admittedAt = [];
    rows.forEach((row, at) => {
      if (isAdmitted(row)) admittedAt.push(at);
    });
    admitted += admittedAt.length;
    // **The budget only binds on the pull-request arm** - the file arm posts everything admitted - so the order is
    // signed by how many admitted rows each pull request actually posts: twelve for the profile, or all of them
    // when the pull request has fewer.
    const chosen = admittedAt.slice(0, options.budget);
    gateFirst += chosen.length;
    for (const at of chosen) if (!posted.has(at)) refill += 1;
  }
  return { pool, emitted, admitted, gateFirst, refill };
}

/** The mean of a numeric field over priced rows, for the pooled block. */
function meanOf(rows, field) {
  if (rows.length === 0) return 0;
  return rows.reduce((sum, row) => sum + row[field], 0) / rows.length;
}

/** The whole record, as a function of the committed artifacts. */
function buildRecord(root) {
  const categories = goldenCategoriesOf(join(root, 'benchmarks', 'martian', 'golden_comments'));
  const records = POOLED_RECORDS.map((record) => {
    const matrix = JSON.parse(readFileSync(join(root, record.matrix), 'utf8'));
    const cuts = {};
    for (const cut of POOLED_CUTS) cuts[cut.key] = priceCut(matrix, categories, cut);
    return { name: record.name, matrix: record.matrix, cuts };
  });
  const pooledOf = (subset) => {
    const cuts = {};
    for (const cut of POOLED_CUTS) {
      const rows = subset.map((record) => record.cuts[cut.key]);
      cuts[cut.key] = {
        meanF1: meanOf(rows, 'f1'),
        meanCoreF1: meanOf(rows, 'coreF1'),
        meanPrecision: meanOf(rows, 'precision'),
        meanRecall: meanOf(rows, 'recall'),
      };
    }
    return { records: subset.length, cuts };
  };
  const preConfirmation = pooledOf(records.slice(0, PRE_CONFIRMATION_RECORDS));
  const all = pooledOf(records);
  const confirmation = records[PRE_CONFIRMATION_RECORDS];
  const estimate = preConfirmation.cuts['agreement-2'];
  const measured = confirmation.cuts['agreement-2'];
  const precap = JSON.parse(
    readFileSync(join(root, 'benchmarks', 'martian-precap-corroborated.json'), 'utf8'),
  );
  return {
    version: POOLED_VERSION,
    records,
    pooled: { preConfirmation, all },
    prediction: {
      device: 'agreement-2',
      estimatedOn: PRE_CONFIRMATION_RECORDS,
      preConfirmationMeanF1: estimate.meanF1,
      preConfirmationMeanCoreF1: estimate.meanCoreF1,
      measuredOn: confirmation.name,
      measuredF1: measured.f1,
      measuredCoreF1: measured.coreF1,
      errorPointsAll: (measured.f1 - estimate.meanF1) * 100,
      errorPointsCore: (measured.coreF1 - estimate.meanCoreF1) * 100,
    },
    refill: {
      ...refillOf(precap, { budget: 12, agreementMin: 2 }),
      budget: 12,
      agreementMin: 2,
    },
  };
}

/** What the CLI prints, one line per pooled cut, because the block a reader wants is the five-row table. */
function print(record) {
  console.log(
    `POOLED-PRICE ${String(record.pooled.all.records)} records · pre-confirmation ${String(record.pooled.preConfirmation.records)}`,
  );
  for (const cut of POOLED_CUTS) {
    const pre = record.pooled.preConfirmation.cuts[cut.key];
    const every = record.pooled.all.cuts[cut.key];
    console.log(
      `  ${cut.key.padEnd(18)} pre all ${(pre.meanF1 * 100).toFixed(2)} core ${(pre.meanCoreF1 * 100).toFixed(2)} · ` +
        `all records all ${(every.meanF1 * 100).toFixed(2)} core ${(every.meanCoreF1 * 100).toFixed(2)}`,
    );
  }
  console.log(
    `  prediction agreement-2 · estimated ${(record.prediction.preConfirmationMeanF1 * 100).toFixed(2)} / ` +
      `${(record.prediction.preConfirmationMeanCoreF1 * 100).toFixed(2)} · measured ` +
      `${(record.prediction.measuredF1 * 100).toFixed(2)} / ${(record.prediction.measuredCoreF1 * 100).toFixed(2)}`,
  );
  console.log(
    `  gate-first re-fill · pool ${String(record.refill.pool)} · emitted ${String(record.refill.emitted)} · ` +
      `admitted ${String(record.refill.admitted)} · gate-first ${String(record.refill.gateFirst)} · ` +
      `refill ${String(record.refill.refill)}`,
  );
}

function main() {
  const args = process.argv.slice(2);
  let out = null;
  let check = null;
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at];
    if (arg === '--out') {
      out = args[at + 1] ?? null;
      at += 1;
    } else if (arg === '--check') {
      check = args[at + 1] ?? null;
      at += 1;
    } else {
      console.error(`POOLED-PRICE does not know ${String(arg)}`);
      process.exit(2);
    }
  }
  const record = buildRecord(ROOT);
  if (check !== null) {
    const committed = JSON.parse(readFileSync(check, 'utf8'));
    if (JSON.stringify(committed) !== JSON.stringify(record)) {
      console.error(
        `POOLED-PRICE: ${check} does not match the pooled price derived from the committed records`,
      );
      process.exit(1);
    }
    console.log(`POOLED-PRICE ${check} matches the committed records`);
    return;
  }
  print(record);
  if (out !== null) {
    writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`POOLED-PRICE wrote ${out}`);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
