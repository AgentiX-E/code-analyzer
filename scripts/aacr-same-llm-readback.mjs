#!/usr/bin/env node
// @code-analyzer — the same-LLM AACR competitor row, read from the paid artifact rather than typed out of it
//
// **A same-LLM head-to-head is two facts that a prose table loses first.** The competitor must have run under our
// reviewer's model (its own CLI, our endpoint and key), and both arms must have been judged by one judge on the same
// row set — pairwise and, when bought, the corpus's file-level semantic protocol. The artifact records both; a
// document that retypes the numbers cannot show either. This readback derives the committed row from the artifact,
// refuses an arm whose model or judge disagrees with ours, and recomputes each arm's precision, recall and F1 from
// its own counts so a record that drifted from its arithmetic fails a test rather than printing a table.
//
//     node scripts/aacr-same-llm-readback.mjs /tmp/run-51075064789 --run-url <url> --out benchmarks/aacr-same-llm-<run>.json
//
// The argument is a run directory as downloaded by `gh run download`, an artifact directory holding `benchmarks/`, or
// the artifact file itself.
//
// The record is a reduced view of one artifact's `secondReviewer` and `scoring.fileSemantic` blocks: the slice, the
// arms under both instruments, the pairing (replayed vs recorded rows), the paired deltas and the same-model guard.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const round = (value) => Math.round(Number(value) * 10_000) / 10_000;

/** One unit in the last published place; rounding each operand moves their difference by at most half of one. */
const ROUNDING_SLACK = 0.0001 + 1e-9;

function argv(tokens) {
  const options = { run: null, out: null, runUrl: '' };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--out') options.out = tokens[(at += 1)] ?? null;
    else if (token === '--run-url') options.runUrl = tokens[(at += 1)] ?? '';
    else if (token === '--help' || token === '-h') options.run = null;
    else if (!token.startsWith('-') && options.run === null) options.run = token;
    else throw new Error(`unknown argument "${token}"`);
  }
  return options;
}

/**
 * The artifact under a run directory, or a refusal that names the layout.
 *
 * `gh run download` unwraps each artifact into its own subdirectory, so the benchmarks live one level below the
 * directory the run was downloaded into; both layouts are accepted, and so is the artifact file itself, rather than
 * making the caller find the subdirectory.
 */
function findArtifact(run) {
  if (existsSync(run) && statSync(run).isFile()) return run;
  const candidates = [join(run, 'benchmarks', 'aacr-bench.json'), join(run, 'aacr-bench.json')];
  if (existsSync(run) && !existsSync(candidates[0]) && !existsSync(candidates[1])) {
    for (const entry of readdirSync(run, { withFileTypes: true })) {
      if (entry.isDirectory())
        candidates.push(join(run, entry.name, 'benchmarks', 'aacr-bench.json'));
    }
  }
  const found = candidates.find((path) => existsSync(path));
  if (found === undefined)
    throw new Error(
      `no aacr-bench.json under ${resolve(run)}: pass the artifact directory (the one that holds benchmarks/)`,
    );
  return found;
}

/** One arm's rate card from its counts, rounded the way the harness publishes it. */
function ratesOf(counts) {
  return {
    emitted: counts.emitted,
    truePositives: counts.truePositives,
    falsePositives: counts.falsePositives,
    falseNegatives: counts.falseNegatives,
    precision: round(counts.precision),
    recall: round(counts.recall),
    f1: round(counts.f1),
  };
}

/** A corpus-arithmetic or file-level reading with its three rates rounded to four decimals. */
function ratesRounded(reading) {
  if (reading === null || reading === undefined) return null;
  return {
    ...reading,
    precision: round(reading.precision),
    recall: round(reading.recall),
    f1: round(reading.f1),
  };
}

/** A paired delta with its three fields rounded to four decimals, or `null` when it was withheld. */
function deltaRounded(delta) {
  if (delta === null || delta === undefined) return null;
  return {
    precision: round(delta.precision),
    recall: round(delta.recall),
    f1: round(delta.f1),
  };
}

/** The same-model guard: one reviewer model, one judge model, the competitor driven by its own CLI. */
function assertSameModel(artifact, competitor) {
  const reviewerModel = artifact.configuration?.reviewer?.model ?? null;
  if (typeof reviewerModel !== 'string' || reviewerModel === '')
    throw new Error(
      'the artifact does not name the reviewer model (`configuration.reviewer.model`), so no same-LLM claim can be checked',
    );
  if (competitor.model !== reviewerModel)
    throw new Error(
      `the competitor ran under ${String(competitor.model)} while our reviewer ran under ${reviewerModel}; ` +
        'this is not a same-LLM row',
    );
  const judgeModel = artifact.judge?.model ?? null;
  if (judgeModel !== reviewerModel)
    throw new Error(
      `the judge is ${String(judgeModel)} while the reviewer is ${reviewerModel}; a pair judged under another ` +
        'model is not a same-LLM head-to-head',
    );
  return {
    reviewer: reviewerModel,
    competitor: competitor.model,
    judge: judgeModel,
    competitorEndpoint: competitor.endpoint ?? null,
  };
}

/**
 * Read a same-LLM competitor row out of a paid AACR artifact.
 *
 * Refuses an artifact with no competitor arm, an arm that was switched off rather than recorded or replayed, and an
 * arm that ran under another model than our reviewer or judge. Keeps a degenerate competitor file-level reading as
 * `null` with its reason rather than a zero, because zero is a number a reader can subtract.
 */
export function sameLlmRowOf(artifact, { runUrl = '' } = {}) {
  const competitor = artifact?.secondReviewer;
  if (!competitor || typeof competitor !== 'object')
    throw new Error(
      'the artifact carries no competitor arm (`secondReviewer`), so there is no same-LLM row to read',
    );
  if (competitor.mode !== 'record' && competitor.mode !== 'replay')
    throw new Error(
      `the competitor arm was switched off (mode ${JSON.stringify(competitor.mode)}); a replayed or recorded arm ` +
        'is required',
    );
  const sameModel = assertSameModel(artifact, competitor);
  const fileSemantic = artifact.scoring?.fileSemantic ?? null;
  const oursEmitted = Number(artifact.truePositives ?? 0) + Number(artifact.falsePositives ?? 0);

  return {
    version: 1,
    measuredAt: String(artifact.measuredAt ?? ''),
    run: runUrl,
    corpus: artifact.corpus ?? null,
    slice: artifact.corpusSlice ?? null,
    pullRequestsReviewed: artifact.prsReviewed ?? null,
    goldens: fileSemantic?.fileLevel?.goldens ?? null,
    judge: {
      model: artifact.judge?.model ?? null,
      endpoint: artifact.judge?.endpoint ?? null,
      prompt: artifact.judge?.prompt ?? null,
    },
    instruments: {
      pairwise: artifact.judge?.prompt ?? null,
      fileLevel: fileSemantic?.fileLevelJudge?.protocol ?? null,
      fileSemanticJudge: artifact.configuration?.fileSemanticJudge === true,
    },
    sameModel,
    arms: {
      ours: {
        pairwise: ratesOf({
          emitted: oursEmitted,
          truePositives: artifact.truePositives,
          falsePositives: artifact.falsePositives,
          falseNegatives: artifact.falseNegatives,
          precision: artifact.precision,
          recall: artifact.recall,
          f1: artifact.f1,
        }),
        fullEmission: artifact.fullEmission ?? null,
        corpusArithmetic: ratesRounded(fileSemantic?.our),
        fileLevel: ratesRounded(fileSemantic?.fileLevel),
      },
      competitor: {
        pairwise: ratesOf({
          emitted: competitor.findings,
          truePositives: competitor.truePositives,
          falsePositives: competitor.falsePositives,
          falseNegatives: competitor.falseNegatives,
          precision: competitor.precision,
          recall: competitor.recall,
          f1: competitor.f1,
        }),
        corpusArithmetic: ratesRounded(fileSemantic?.competitor),
        fileLevel: ratesRounded(fileSemantic?.fileLevelCompetitor),
        pairing: {
          mode: competitor.mode,
          tool: competitor.tool ?? null,
          replayed: Number(competitor.replayed ?? 0),
          recorded: Number(competitor.recorded ?? 0),
          covered: Array.isArray(competitor.coveredKeys) ? competitor.coveredKeys.length : null,
          missing: Array.isArray(competitor.missing) ? competitor.missing.length : null,
          unread: Array.isArray(competitor.unread) ? competitor.unread.length : null,
          verifiedBy: competitor.verifiedBy ?? null,
          judgeUnanswered: competitor.judgeUnanswered ?? null,
        },
      },
    },
    paired: {
      fileLevelDelta: deltaRounded(fileSemantic?.fileLevelDelta),
      fileLevelCompetitorDelta: deltaRounded(fileSemantic?.fileLevelCompetitorDelta),
      degenerateReason: fileSemantic?.degenerateReason ?? null,
      pairedCorpus: artifact.pairedCorpus ?? null,
      mcnemar: artifact.mcnemar ?? null,
    },
    spend: artifact.spend ?? null,
    whatThisIsNot: [
      'not a subtraction across row sets: both arms are scored on the same slice and goldens',
      'not a board rank: the slice is 25 pre-registered rows, not the competitor-published 50-PR figure',
      'not a device promotion: no engine default, profile or cut changes with this row',
    ],
  };
}

function checkRates(label, rates) {
  const { truePositives: tp, falsePositives: fp, falseNegatives: fn } = rates;
  const emitted = tp + fp;
  if (rates.emitted !== emitted)
    throw new Error(`${label} emitted is ${String(rates.emitted)} but TP+FP is ${String(emitted)}`);
  for (const [field, expected] of [
    ['precision', round(tp / (tp + fp))],
    ['recall', round(tp / (tp + fn))],
    ['f1', round((2 * tp) / (2 * tp + fp + fn))],
  ]) {
    if (Number(rates[field]) !== expected)
      throw new Error(
        `${label} ${field} is ${String(rates[field])} but its counts read ${String(expected)}`,
      );
  }
}

function checkDelta(label, delta, ours, theirs) {
  if (delta === null || delta === undefined || ours === null || theirs === null) return;
  for (const field of ['precision', 'recall', 'f1']) {
    const expected = round(Number(ours[field]) - Number(theirs[field]));
    // **The published delta is computed before either operand is rounded**, so it may differ from the difference of
    // the two published operands by one unit in the last place: 0.6528 - 0.4444 = 0.2084 while
    // round(0.65278 - 0.44444) = 0.2083. Anything further apart is a disagreement, not a rounding.
    if (Math.abs(round(delta[field]) - expected) > ROUNDING_SLACK)
      throw new Error(
        `${label} ${field} is ${String(delta[field])} but the paired arms read ${String(expected)}`,
      );
  }
}

/** Recompute every published rate and paired delta from the counts, naming the field that disagrees. */
export function assertSameLlmRow(row) {
  checkRates('ours pairwise', row.arms.ours.pairwise);
  checkRates('competitor pairwise', row.arms.competitor.pairwise);
  checkDelta(
    'fileLevelDelta',
    row.paired.fileLevelDelta,
    row.arms.ours.fileLevel,
    row.arms.ours.corpusArithmetic,
  );
  checkDelta(
    'fileLevelCompetitorDelta',
    row.paired.fileLevelCompetitorDelta,
    row.arms.ours.fileLevel,
    row.arms.competitor.fileLevel,
  );
  return true;
}

function main() {
  const options = argv(process.argv.slice(2));
  if (options.run === null) {
    process.stderr.write(
      'usage: node scripts/aacr-same-llm-readback.mjs <run artifact directory> [--out <file>] [--run-url <url>]\n',
    );
    process.exitCode = 2;
    return;
  }

  const artifact = JSON.parse(readFileSync(findArtifact(options.run), 'utf8'));
  const row = sameLlmRowOf(artifact, { runUrl: options.runUrl });
  assertSameLlmRow(row);
  const text = `${JSON.stringify(row, null, 2)}\n`;
  if (options.out === null) {
    process.stdout.write(text);
    return;
  }
  writeFileSync(resolve(options.out), text);
  const ours = row.arms.ours.fileLevel?.f1 ?? row.arms.ours.pairwise.f1;
  const theirs = row.arms.competitor.fileLevel?.f1 ?? row.arms.competitor.pairwise.f1;
  process.stdout.write(
    `${options.out}: same-llm row · ${String(row.pullRequestsReviewed)} PR · ours file-level F1 ${String(ours)} · competitor F1 ${String(theirs)}\n`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
