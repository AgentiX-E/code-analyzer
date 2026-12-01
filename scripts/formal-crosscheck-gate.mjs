#!/usr/bin/env node
/**
 * **A state-machine verdict is a claim two independent engines must sign, and this gate holds the
 * signed claims to the corpus that produced them.**
 *
 * Run with tsx (the product logic is TypeScript): `pnpm exec tsx scripts/formal-crosscheck-gate.mjs <corpus> --out <artifact> [--check]`.
 *
 * R-198 closes register row 39 — the only `NONE` row — with the minimal, zero-dependency slice of
 * the formal cross-check designed in PLAN-2026-11-24.md §4.2 and probed in `formal-probe/`. The probe
 * established that two independent engines on the same model report the same state count; this gate
 * turns that into a committed artifact a Runner recomputes. `--out` writes `formal-crosscheck/v1`
 * carrying the corpus path and SHA-256, every case's hand-enumerable reachable count and violation,
 * and every mutation's required `disagree` field. `--check` recomputes from the corpus bytes and
 * refuses an artifact whose input drifted, whose engines no longer agree, whose hand count is wrong,
 * or whose mutation stopped being caught.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key. The numbers in the corpus are written
 * by hand from the transition tables, not read from pnueli, tla-checker or TLC — reintroducing a
 * third-party tool's digits is exactly what the probe's F8 note forbids.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import {
  crossCheck,
  reachableByBfs,
  reachableByFixpoint,
  reconcile,
} from '../packages/intelligence/src/formal/cross-check.ts';

const SCHEMA = 'formal-crosscheck/v1';
const args = process.argv.slice(2);
const corpusPath = args.find((arg) => !arg.startsWith('-'));

function usage() {
  console.error(
    'usage: formal-crosscheck-gate.mjs <corpus.json> [--out <artifact.json>] [--check]  (run via pnpm exec tsx)',
  );
  process.exit(2);
}

function die(message) {
  console.error(`FORMAL-CROSSCHECK-GATE: ${message}`);
  process.exit(1);
}

if (corpusPath === undefined) usage();
const resolvedCorpus = resolve(process.cwd(), corpusPath);
if (!existsSync(resolvedCorpus)) die(`corpus not found: ${resolvedCorpus}`);

const corpusText = readFileSync(resolvedCorpus, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
let corpus;
try {
  corpus = JSON.parse(corpusText);
} catch {
  die('corpus is not valid JSON');
}
if (corpus?.schema !== 'formal-crosscheck-corpus/v1') die('wrong corpus schema');

/** Recompute every case and mutation from the corpus; the returned object is the artifact body. */
function recompute() {
  const cases = corpus.cases.map((entry) => {
    const verdict = crossCheck(entry.ir);
    if (verdict.kind !== 'agree') {
      die(
        `case ${entry.id}: engines ${verdict.kind} — expected agree (${JSON.stringify(verdict.reasons ?? '')})`,
      );
    }
    // The hand-written count and counterexamples are the oracle; a drift here is a real change.
    const reachableMatch = verdict.reachableCount === entry.handReachable;
    const violationsMatch =
      JSON.stringify(verdict.violations) === JSON.stringify(entry.handViolations);
    if (!reachableMatch || !violationsMatch) {
      die(
        `case ${entry.id}: recomputation differs from hand count ` +
          `(reachable ${verdict.reachableCount} vs ${entry.handReachable}; ` +
          `violations ${JSON.stringify(verdict.violations)} vs ${JSON.stringify(entry.handViolations)})`,
      );
    }
    // Both engines independently sign the same numbers; a gate that only ran crossCheck could
    // hide an engine that stopped contributing.
    const bfs = reachableByBfs(entry.ir);
    const fix = reachableByFixpoint(entry.ir);
    if ('budgetExceeded' in bfs || 'budgetExceeded' in fix)
      die(`case ${entry.id}: unexpected budget-exceeded`);
    if (bfs.reachable.join(',') !== fix.reachable.join(','))
      die(`case ${entry.id}: engines disagree on reachable`);

    return {
      id: entry.id,
      reachableCount: verdict.reachableCount,
      violations: verdict.violations,
    };
  });

  const mutations = corpus.mutations.map((entry) => {
    const verdict = reconcile(entry.correct, entry.mutated);
    if (verdict.kind !== 'disagree')
      die(`mutation ${entry.id}: engines ${verdict.kind} — expected disagree`);
    if (!verdict.reasons.some((reason) => reason.field === entry.expectField)) {
      die(
        `mutation ${entry.id}: no ${entry.expectField} reason (got ${JSON.stringify(verdict.reasons)})`,
      );
    }
    return { id: entry.id, kind: verdict.kind, fields: verdict.reasons.map((r) => r.field) };
  });

  // Store the corpus path relative to cwd so an absolute and a relative invocation agree —
  // the identity is the bytes (SHA-256), and the path is only a reader's hint.
  const sourcePath = relative(process.cwd(), resolvedCorpus);
  return { schema: SCHEMA, source: { path: sourcePath, sha256: corpusSha }, cases, mutations };
}

const artifact = recompute();
const outIndex = args.indexOf('--out');
const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined;

if (outPath === undefined && !args.includes('--check')) {
  // Default: print a one-line summary for a human reader.
  console.log(
    `FORMAL-CROSSCHECK ${artifact.cases.length} cases agree (${artifact.cases.map((c) => c.reachableCount).join(',')} reachable), ` +
      `${artifact.mutations.length} mutations caught`,
  );
  process.exit(0);
}

if (args.includes('--check')) {
  if (outPath === undefined) die('--check needs --out <artifact.json>');
  const resolvedOut = resolve(process.cwd(), outPath);
  if (!existsSync(resolvedOut)) die(`artifact not found: ${resolvedOut}`);
  let committed;
  try {
    committed = JSON.parse(readFileSync(resolvedOut, 'utf8'));
  } catch {
    die('committed artifact is not valid JSON');
  }
  if (committed?.schema !== SCHEMA) die('committed artifact has wrong schema');
  if (committed?.source?.sha256 !== artifact.source.sha256) die('corpus SHA-256 drifted');
  if (committed?.source?.path !== artifact.source.path) die('corpus path drifted');
  if (JSON.stringify(committed.cases) !== JSON.stringify(artifact.cases))
    die('case verdicts drifted');
  if (JSON.stringify(committed.mutations) !== JSON.stringify(artifact.mutations))
    die('mutation outcomes drifted');
  console.log(
    `FORMAL-CROSSCHECK-GATE OK ${artifact.cases.length} cases agree, ${artifact.mutations.length} mutations caught, sha256=${artifact.source.sha256.slice(0, 12)}`,
  );
  process.exit(0);
}

writeFileSync(resolve(process.cwd(), outPath), `${JSON.stringify(artifact, null, 2)}\n`);
console.log(
  `wrote ${outPath}: ${artifact.cases.length} cases, ${artifact.mutations.length} mutations`,
);
