#!/usr/bin/env node
/**
 * **A grounded finding is delivered as SARIF 2.1.0 with a stable fsmTrace/v1 fingerprint, and this
 * gate holds the delivered logs and their suppression controls to their corpus.**
 *
 * Run with tsx (the product logic is TypeScript):
 *   pnpm exec tsx scripts/fsm-sarif-gate.mjs <corpus> --out <artifact> [--check]
 *
 * R-201 is the M3 SARIF delivery slice. The verdicts come from R-200's SHA-pinned
 * `benchmarks/fsm-extract.json` (grounded findings and refused negative controls); synthetic
 * `holds`/`disagree`/`budget-exceeded` verdicts cover the remaining suppression branches. `--out`
 * writes `fsm-sarif/v1` carrying the corpus SHA-256, the pinned verdict-artifact SHA-256, and for
 * every case the full SARIF log, its result count and its hand-enumerated fsmTrace/v1 fingerprints.
 * `--check` recomputes from the pinned artifact and refuses: a changed corpus, a drifted verdict
 * artifact, a hand-edited log, a wrong result count, or a fingerprint that no longer matches the
 * rule + shortest path.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key. The fingerprints are FNV-1a over
 * hand-enumerated rule + path, verified against the golden in the corpus.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { toSarifLog } from '../packages/intelligence/src/formal/sarif.ts';

const SCHEMA = 'fsm-sarif/v1';
const args = process.argv.slice(2);
const corpusPath = args.find((arg) => !arg.startsWith('-'));

function usage() {
  console.error(
    'usage: fsm-sarif-gate.mjs <corpus.json> [--out <artifact.json>] [--check]  (run via pnpm exec tsx)',
  );
  process.exit(2);
}

function die(message) {
  console.error(`FSM-SARIF-GATE: ${message}`);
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
if (corpus?.schema !== 'fsm-sarif-corpus/v1') die('wrong corpus schema');

/** Read the pinned verdict artifact and refuse a byte drift before trusting any verdict. */
const verdictPath = resolve(process.cwd(), corpus.verdictArtifact.path);
if (!existsSync(verdictPath)) die(`verdict artifact not found: ${verdictPath}`);
const verdictText = readFileSync(verdictPath, 'utf8');
const verdictSha = createHash('sha256').update(verdictText).digest('hex');
if (verdictSha !== corpus.verdictArtifact.sha256) die('verdict artifact sha256 drifted');
let verdictArtifact;
try {
  verdictArtifact = JSON.parse(verdictText);
} catch {
  die('verdict artifact is not valid JSON');
}
if (verdictArtifact?.schema !== 'fsm-extract/v1') die('verdict artifact has wrong schema');

/** Resolve one corpus case to a SourceFsmVerdict from the pinned artifact or a synthetic literal. */
function verdictFor(entry) {
  if (entry.from === 'artifactCase') {
    const found = verdictArtifact.cases.find((c) => c.id === entry.id);
    if (found === undefined) die(`case ${entry.id}: artifact case not found`);
    return found;
  }
  if (entry.from === 'artifactControl') {
    const found = verdictArtifact.negativeControls.find((c) => c.id === entry.control);
    if (found === undefined) die(`case ${entry.id}: negative control ${entry.control} not found`);
    return {
      kind: found.kind,
      invariantId: 'NoDoubleCharge',
      brokenHop: found.brokenHop,
      reason: 'source drifted after extraction',
    };
  }
  if (entry.from === 'synthetic') return entry.verdict;
  die(`case ${entry.id}: unknown verdict source ${entry.from}`);
}

/** Rebuild every SARIF log from the pinned verdicts; the result is the artifact body. */
function recompute() {
  const logs = corpus.cases.map((entry) => {
    const verdict = verdictFor(entry);
    const sarif = toSarifLog(verdict, corpus.meta);
    const fingerprints = sarif.runs[0].results.map((r) => r.partialFingerprints['fsmTrace/v1']);
    if (sarif.runs[0].results.length !== entry.hand.resultCount) {
      die(
        `case ${entry.id}: recomputed ${sarif.runs[0].results.length} results, hand says ${entry.hand.resultCount}`,
      );
    }
    if (JSON.stringify(fingerprints) !== JSON.stringify(entry.hand.fingerprints)) {
      die(
        `case ${entry.id}: fingerprints ${JSON.stringify(fingerprints)} differ from hand ${JSON.stringify(entry.hand.fingerprints)}`,
      );
    }
    return { id: entry.id, resultCount: fingerprints.length, fingerprints, sarif };
  });
  const sourcePath = relative(process.cwd(), resolvedCorpus);
  return {
    schema: SCHEMA,
    source: { path: sourcePath, sha256: corpusSha },
    verdictArtifact: { path: corpus.verdictArtifact.path, sha256: verdictSha },
    logs,
  };
}

const artifact = recompute();
const outIndex = args.indexOf('--out');
const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined;

if (outPath === undefined && !args.includes('--check')) {
  console.log(
    `FSM-SARIF ${artifact.logs.length} logs, ` +
      `${artifact.logs.reduce((n, l) => n + l.resultCount, 0)} results delivered, ` +
      `${artifact.logs.filter((l) => l.resultCount === 0).length} suppressions`,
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
  if (committed?.source?.sha256 !== artifact.source.sha256) die('corpus sha256 drifted');
  if (committed?.verdictArtifact?.sha256 !== artifact.verdictArtifact.sha256)
    die('verdict artifact sha256 drifted');
  if (JSON.stringify(committed.logs) !== JSON.stringify(artifact.logs)) die('SARIF logs drifted');
  console.log(
    `FSM-SARIF-GATE OK ${artifact.logs.length} logs, ` +
      `${artifact.logs.reduce((n, l) => n + l.resultCount, 0)} results delivered, ` +
      `${artifact.logs.filter((l) => l.resultCount === 0).length} suppressions, ` +
      `sha256=${artifact.source.sha256.slice(0, 12)}`,
  );
  process.exit(0);
}

writeFileSync(resolve(process.cwd(), outPath), `${JSON.stringify(artifact, null, 2)}\n`);
console.log(`wrote ${outPath}: ${artifact.logs.length} SARIF logs`);
