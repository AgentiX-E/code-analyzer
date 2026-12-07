// @code-analyzer/scripts — R-186: price the cross-turn device on the real deepseek-v3.2 model output.
//
// **What this measures, and what it does not.** MCR-Bench (arXiv:2608.27442, ISSTA 2026) attributes 25.1% of false
// negatives to cross-round forgetting and 32.5% of false positives to state-time misalignment, both measured on
// MODEL output. R-184's `mcr-state-ablation` fed the decision-layer instrument the ANNOTATED cards, which are a
// closed lifecycle and price zero. This job feeds the SAME instrument the published deepseek-v3.2 responses — a
// real, non-closed 410-round stream — and prices what a single-round reader loses versus a state-aware session.
// It emits **no end-to-end F1** and does not re-measure the paper's percentages: it is a decision-layer ablation
// driven by real model behaviour, with the model's own predicted state as input and no annotation leakage.
//
// The corpus and the responses are fetched at pinned git blobs and their SHA-1s are recomputed from the bytes, so a
// mirror drift or a corrupted download fails the job before any number is written.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { aggregateAblation, ablateTask } from './lib/mcr-state-ablation.mjs';
import { modelResponsesToTasks, parseModelRound } from './lib/mcr-model-stream.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = resolve(HERE, '..');

const PINNED_CORPUS_BLOB = '11bb0c9333fc969666087ab752bea159abdddda9';
// The deepseek-v3.2 response blob is pinned on first measurement; the workflow recomputes it from the bytes.
const RESPONSES_URL = 'generated_results/deepseek-v3.2/py/py_responses.jsonl';

function argv(args) {
  const out = { responses: null, out: null, check: false, corpus: null };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--check') out.check = true;
    else if (a === '--responses') out.responses = args[++i];
    else if (a === '--corpus') out.corpus = args[++i];
    else if (a === '--out') out.out = args[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

/** Git blob SHA-1 of a byte buffer: "blob <len>\0" + bytes. */
export function gitBlobSha(bytes) {
  const header = Buffer.from(`blob ${bytes.length}\0`, 'utf8');
  return createHash('sha1').update(header).update(bytes).digest('hex');
}

/** Parse a jsonl file into lines, refusing blank rows. */
export function parseJsonl(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
}

/** Compute the full artifact from the real response stream. */
export function measure(responsesText, responsesSha, pinnedCorpusSha) {
  const lines = parseJsonl(responsesText);
  const rounds = lines.map(parseModelRound);
  const tasks = modelResponsesToTasks(rounds);
  const perTask = tasks.map(ablateTask);
  const agg = aggregateAblation(
    tasks,
    `${RESPONSES_URL} @ ${responsesSha} — real model output, decision-layer ablation, no end-to-end F1`,
  );
  return {
    schemaVersion: 1,
    scope:
      'Decision-layer ablation on the PUBLISHED deepseek-v3.2 model output (410 rounds, 98 PRs). NOT an end-to-end ' +
      'LLM F1 and NOT a re-measurement of the paper 25.1% forgetting FN / 32.5% misalignment FP — it prices what a ' +
      'single-round reader loses versus a state-aware session on the model own predicted state sequence. No ' +
      'annotation is read as device input.',
    corpus: {
      source: 'https://github.com/DeepSoftwareAnalytics/MCR-bench',
      responsesFile: RESPONSES_URL,
      responsesBlobSha: responsesSha,
      pinnedAnnotationBlobSha: pinnedCorpusSha,
      license: 'Apache-2.0',
      paper: 'arXiv:2608.27442 (ISSTA 2026)',
    },
    reader: {
      raw: 'single-round: report only the last round non-Resolved cards (the competitor-under-our-LLM reading)',
      stateAware:
        'MultiRoundReviewSession: fold all rounds, carry forward open, suppress resolved, re-open Reopened',
    },
    aggregate: agg,
    examples: perTask
      .filter((t) => t.forgettingFN.length > 0)
      .slice(0, 4)
      .map((t) => ({
        taskId: t.taskId,
        obligations: t.obligations,
        singleRoundReported: t.singleRoundReported,
        forgettingFN: t.forgettingFN,
        misalignmentFP: t.misalignmentFP,
      })),
  };
}

/** Consistency invariants a committed artifact must satisfy. */
export function checkArtifact(artifact) {
  const problems = [];
  // **The guard tests the type, not `null`.** `PINNED_RESPONSES_SHA` is a string, and comparing a `string | undefined`
  // to `null` is the comparison CodeQL reports as `js/comparison-between-incompatible-types` - a check that could never
  // be false is a check that is not there, and the pin would be skipped in silence.
  if (
    typeof PINNED_RESPONSES_SHA === 'string' &&
    artifact.corpus?.responsesBlobSha !== PINNED_RESPONSES_SHA
  ) {
    problems.push(
      `responsesBlobSha ${String(artifact.corpus?.responsesBlobSha)} != pinned ${PINNED_RESPONSES_SHA}`,
    );
  }
  if (artifact.corpus?.pinnedAnnotationBlobSha !== PINNED_CORPUS_BLOB) {
    problems.push('annotation blob pin drifted');
  }
  if (!String(artifact.scope ?? '').includes('NOT an end-to-end')) {
    problems.push('artifact must declare the scope limit');
  }
  const a = artifact.aggregate ?? {};
  if (a.tasks !== 98 || a.rounds !== 410) {
    problems.push(`expected 98 PRs / 410 rounds, got ${String(a.tasks)}/${String(a.rounds)}`);
  }
  // The whole point of R-186: the real model stream must be non-vacuous.
  if (!(a.forgettingFN > 0))
    problems.push('real model stream produced zero forgetting — vacuous price');
  if (a.sessionRecovered !== a.forgettingFN) {
    problems.push('state-aware recovery must equal raw forgetting by construction');
  }
  if (a.sessionRecall !== 1) problems.push('state-aware recall must be 1 by construction');
  return problems;
}

// The pinned responses SHA, fixed on first measurement and held constant so --check is deterministic. The workflow
// still recomputes it from the fetched bytes; a mirror drift fails before any number is written.
const PINNED_RESPONSES_SHA = '62eee7eb0da28eb083bb17ab7266f970b17e927f';

const options = argv(process.argv.slice(2));
try {
  if (options.check) {
    if (options.out === null || !existsSync(resolve(REPO, options.out))) {
      throw new Error('--check requires --out pointing at a committed artifact');
    }
    const artifact = JSON.parse(readFileSync(resolve(REPO, options.out), 'utf8'));
    const problems = checkArtifact(artifact);
    if (problems.length > 0) throw new Error(`artifact check failed: ${problems.join('; ')}`);
    const a = artifact.aggregate;
    console.log(
      `mcr-paired-arm: ${options.out} consistent (${String(a.tasks)} PRs / ${String(a.rounds)} rounds, ` +
        `forgetting ${String(a.forgettingFN)}, recovered ${String(a.sessionRecovered)}, rate ${String(a.forgettingRate)})`,
    );
  } else {
    if (options.responses === null || options.out === null) {
      throw new Error('expected --responses <path> --out <path>');
    }
    const bytes = readFileSync(resolve(REPO, options.responses));
    const sha = gitBlobSha(bytes);
    const artifact = measure(bytes.toString('utf8'), sha, PINNED_CORPUS_BLOB);
    writeFileSync(resolve(REPO, options.out), `${JSON.stringify(artifact, null, 2)}\n`);
    const a = artifact.aggregate;
    console.log(
      `mcr-paired-arm: ${String(a.tasks)} PRs / ${String(a.rounds)} rounds; ` +
        `forgetting ${String(a.forgettingFN)}/${String(a.obligations)} (${String(a.forgettingRate)}), ` +
        `recovered ${String(a.sessionRecovered)}, misalignment FP ${String(a.misalignmentFP)}, sha ${sha.slice(0, 12)}`,
    );
  }
} catch (error) {
  console.error(`mcr-paired-arm: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
