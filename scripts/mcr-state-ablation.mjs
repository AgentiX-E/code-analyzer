#!/usr/bin/env node
// @code-analyzer — Decision-layer ablation on the real MCR-Bench py.jsonl corpus (R-184)
//
// **What this measures, and what it does not.** MCR-Bench (arXiv:2608.27442) reports 25.1% of false negatives from
// cross-round forgetting and 32.5% of false positives from state-time misalignment on LLM output. This job does NOT
// re-measure those and emits NO end-to-end F1. It answers the narrower device question: on the *annotated* defect
// cards, how much does a single-round reader lose, and how much does a state-aware session recover by construction?
// The artifact states this in `scope` so a number here can never be mistaken for a leaderboard score.
//
// **The corpus is real, pinned and verified.** py.jsonl is fetched at the pinned git blob SHA
// `11bb0c9333fc969666087ab752bea159abdddda9` (Apache-2.0, DeepSoftwareAnalytics/MCR-bench). `--verify-sha` recomputes
// the git blob SHA of the bytes read and refuses a corpus that drifted. No invented scenario supplies any number.
//
// Usage:
//   node scripts/mcr-state-ablation.mjs --corpus .cache/mcr-bench/py.jsonl --out benchmarks/mcr-state-ablation.json
//   node scripts/mcr-state-ablation.mjs --check --out benchmarks/mcr-state-ablation.json   # gate a committed artifact

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { ablateTask, aggregateAblation } from './lib/mcr-state-ablation.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const PINNED_BLOB = '11bb0c9333fc969666087ab752bea159abdddda9';

function argv(tokens) {
  const options = { corpus: null, out: null, check: false, verifySha: true, json: false };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--check') options.check = true;
    else if (token === '--json') options.json = true;
    else if (token === '--no-verify-sha') options.verifySha = false;
    else if (token === '--corpus') options.corpus = tokens[(at += 1)] ?? null;
    else if (token === '--out') options.out = tokens[(at += 1)] ?? null;
  }
  return options;
}

/** Git blob SHA-1 of a byte buffer: sha1("blob <len>\0" + content). */
function gitBlobSha(bytes) {
  const header = Buffer.from(`blob ${bytes.length}\0`, 'utf8');
  return createHash('sha1')
    .update(Buffer.concat([header, bytes]))
    .digest('hex');
}

/** Parse a raw MCR-Bench task row into the ablation module's AblationTask. */
function parseRow(raw) {
  const match = /^(.+)_round(\d+)$/.exec(raw.task_id);
  if (match === null) throw new Error(`unparseable task_id: ${String(raw.task_id)}`);
  const pr = match[1];
  const roundNumber = Number(match[2]);
  const cards = (raw.ground_truth?.defects ?? []).map((d) => ({
    defectId: String(d.defect_id),
    state: String(d.state),
    previousState: String(d.previous_state),
  }));
  return { pr, roundNumber, cards, taskId: raw.task_id };
}

/** Group parsed rows by PR into AblationTask[] (rounds sorted by number inside foldObligations). */
function groupIntoTasks(rows) {
  const byPr = new Map();
  for (const row of rows) {
    if (!byPr.has(row.pr)) byPr.set(row.pr, []);
    byPr.get(row.pr).push({
      round: row.roundNumber,
      defects: row.cards,
    });
  }
  return [...byPr.entries()].map(([pr, rounds]) => ({ taskId: pr, rounds }));
}

function readCorpus(path) {
  const full = resolve(REPO, path);
  if (!existsSync(full)) throw new Error(`corpus not found: ${path}`);
  return readFileSync(full);
}

function measure(options) {
  const bytes = readCorpus(options.corpus);
  const sha = gitBlobSha(bytes);
  if (options.verifySha && sha !== PINNED_BLOB) {
    throw new Error(`corpus SHA drift: got ${sha}, expected ${PINNED_BLOB}`);
  }

  const rows = bytes
    .toString('utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));
  const tasks = groupIntoTasks(rows.map(parseRow));
  const provenance = `DeepSoftwareAnalytics/MCR-bench@${PINNED_BLOB} dataset/py.jsonl`;

  const perTask = tasks.map((t) => ablateTask(t));
  const aggregate = aggregateAblation(tasks, provenance);

  // Ground-truth lifecycle audit. MCR-Bench's `defects` are ANNOTATED state cards, i.e. what a reviewer SHOULD have
  // found. They are closed: every defect's last mention is Resolved. That is why the paper's 25.1% forgetting FN and
  // 32.5% misalignment FP cannot be read out of this file — those are MODEL-output errors. Recording that honestly is
  // the point: a number here must never be mistaken for a re-measurement of the paper's figures.
  const transitions = new Map();
  const lastState = new Map(); // defectId -> { round, state }
  for (const row of rows) {
    const m = /^(.+)_round(\d+)$/.exec(row.task_id);
    const pr = m[1];
    const rnd = Number(m[2]);
    for (const d of row.ground_truth?.defects ?? []) {
      const key = `${pr}::${String(d.defect_id)}`;
      const prev = lastState.get(key);
      if (prev === undefined || rnd >= prev.round)
        lastState.set(key, { round: rnd, state: String(d.state) });
      const t = `${String(d.previous_state)}->${String(d.state)}`;
      transitions.set(t, (transitions.get(t) ?? 0) + 1);
    }
  }
  const finalStates = {};
  for (const { state } of lastState.values()) finalStates[state] = (finalStates[state] ?? 0) + 1;
  const totalDefects = lastState.size;
  const closedDefects = finalStates.Resolved ?? 0;

  // Reopened is a first-class state in this corpus and the real driver of the regression fix in R-184.
  const reopenedRows = [];
  for (const row of rows) {
    for (const d of row.ground_truth?.defects ?? []) {
      if (String(d.state) === 'Reopened') {
        reopenedRows.push({
          taskId: row.task_id,
          defectId: String(d.defect_id),
          previousState: String(d.previous_state),
        });
      }
    }
  }

  // The obligation fold at the END of each PR is empty exactly because the annotation is closed. Record it as an
  // audit invariant, not as a capability claim.
  const endObligations = perTask.reduce((sum, t) => sum + t.obligations.length, 0);
  const endForgotten = perTask.reduce((sum, t) => sum + t.forgotten.length, 0);

  return {
    schemaVersion: 2,
    scope:
      'Ground-truth lifecycle AUDIT of the real MCR-Bench py.jsonl. NOT an end-to-end LLM F1 and NOT a re-measurement ' +
      "of the paper's 25.1% forgetting FN / 32.5% misalignment FP — those are MODEL-output errors and cannot be read " +
      'from annotated cards, which are closed by construction. The audit records that closure and the 7 real ' +
      'Reopened (regression) rows that drive the R-184 product fix.',
    corpus: {
      source: 'https://github.com/DeepSoftwareAnalytics/MCR-bench',
      file: 'MCR-bench/dataset/py.jsonl',
      blobSha: sha,
      verified: options.verifySha,
      license: 'Apache-2.0',
      paper: 'arXiv:2608.27442 (ISSTA 2026)',
      rawRows: rows.length,
      prs: tasks.length,
    },
    audit: {
      totalDefects,
      finalStates,
      closedDefects,
      closureRate: totalDefects === 0 ? null : closedDefects / totalDefects,
      endObligations,
      endForgotten,
      transitionDistribution: Object.fromEntries([...transitions.entries()].sort()),
      reopenedCount: reopenedRows.length,
      reopenedRows: reopenedRows.slice(0, 12),
    },
    // Kept for continuity with the decision-layer module: on closed annotations every obligation is eventually met.
    decisionLayer: aggregate,
    examples: perTask
      .filter((t) => t.forgettingFN.length > 0)
      .slice(0, 3)
      .map((t) => ({ taskId: t.taskId, obligations: t.obligations, forgettingFN: t.forgettingFN })),
  };
}

function checkArtifact(artifact) {
  const problems = [];
  if (artifact.corpus?.blobSha !== PINNED_BLOB) {
    problems.push(`blobSha ${String(artifact.corpus?.blobSha)} != pinned ${PINNED_BLOB}`);
  }
  const a = artifact.audit ?? {};
  if (a.totalDefects !== 407 || a.closedDefects !== 407 || a.closureRate !== 1) {
    problems.push(
      `corpus not closed as audited: defects=${String(a.totalDefects)} closed=${String(a.closedDefects)}`,
    );
  }
  if (a.reopenedCount !== 7) {
    problems.push(`expected 7 real Reopened rows, got ${String(a.reopenedCount)}`);
  }
  if (a.endObligations !== 0 || a.endForgotten !== 0) {
    problems.push(
      `closed annotation must end with zero obligations, got ${String(a.endObligations)}/${String(a.endForgotten)}`,
    );
  }
  if (!String(artifact.scope ?? '').includes('NOT an end-to-end LLM F1')) {
    problems.push('artifact must declare the scope limit');
  }
  return problems;
}

const options = argv(process.argv.slice(2));
try {
  if (options.check) {
    if (options.out === null || !existsSync(resolve(REPO, options.out))) {
      throw new Error('--check requires --out pointing at a committed artifact');
    }
    const artifact = JSON.parse(readFileSync(resolve(REPO, options.out), 'utf8'));
    const problems = checkArtifact(artifact);
    if (problems.length > 0) throw new Error(`artifact check failed: ${problems.join('; ')}`);
    console.log(
      `mcr-state-ablation: ${options.out} consistent (${String(artifact.audit.totalDefects)} defects, ${String(artifact.audit.reopenedCount)} Reopened, closure ${String(artifact.audit.closureRate)})`,
    );
  } else {
    if (options.corpus === null || options.out === null) {
      throw new Error('expected --corpus <path> --out <path>');
    }
    const artifact = measure(options);
    writeFileSync(resolve(REPO, options.out), `${JSON.stringify(artifact, null, 2)}\n`);
    const a = artifact.audit;
    console.log(
      `mcr-state-ablation: ${String(artifact.corpus.rawRows)} rows / ${String(artifact.corpus.prs)} PRs; ` +
        `closure ${String(a.closureRate)} (${String(a.closedDefects)}/${String(a.totalDefects)}), ` +
        `Reopened ${String(a.reopenedCount)}, end obligations ${String(a.endObligations)}`,
    );
  }
} catch (error) {
  console.error(`mcr-state-ablation: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
