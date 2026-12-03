#!/usr/bin/env node
/**
 * **The JavaScript extraction class is held to a hand-enumerated corpus, grounded by the SAME R-200
 * replay oracle (guarded in R-207) as the TypeScript/Java/Python/Groovy/Kotlin/Swift readers.** A
 * JavaScript state-machine finding is spoken only when every counterexample hop replays to source
 * bytes; this gate holds the grounded verdicts and the refused negative controls to their corpus.
 *
 * Run with tsx (the product logic is TypeScript):
 *   pnpm exec tsx --tsconfig tsconfig.tests.json scripts/javascript-fsm-extract-gate.mjs <corpus> --out <artifact> [--check]
 *
 * R-211 adds the seventh extraction class (JavaScript quoted-string switch cases with a terminating
 * semicolon on a separate assignment line). It reuses `verifyJavaScriptSourceFsm`, which delegates to the R-200
 * language-neutral core: extract -> crossCheck -> replay, re-reading BOTH the case label line and
 * the assignment line. `--out` writes `javascript-fsm-extract/v1` carrying the corpus SHA-256, every
 * fixture SHA-256, every hand-enumerable verdict, and every negative control that MUST downgrade to
 * model-false-positive. `--check` recomputes from the fixture bytes and refuses: a changed corpus, a
 * drifted fixture, a hand-edited verdict, a finding whose hops no longer ground, or a negative
 * control that stopped being refused.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key. Every number is hand-enumerated from
 * the transition tables, never read from a third-party checker.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { verifyJavaScriptSourceFsm } from '../packages/intelligence/src/formal/javascript-fsm-extract.ts';

const SCHEMA = 'javascript-fsm-extract/v1';
const args = process.argv.slice(2);
const corpusPath = args.find((arg) => !arg.startsWith('-'));

function usage() {
  console.error(
    'usage: javascript-fsm-extract-gate.mjs <corpus.json> [--out <artifact.json>] [--check]  (run via pnpm exec tsx)',
  );
  process.exit(2);
}

function die(message) {
  console.error(`JAVASCRIPT-FSM-EXTRACT-GATE: ${message}`);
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
if (corpus?.schema !== 'javascript-fsm-extract-corpus/v1') die('wrong corpus schema');

/** Read a pinned fixture and refuse a byte drift before trusting any verdict. */
function readFixture(source, caseId) {
  const path = resolve(process.cwd(), source.path);
  if (!existsSync(path)) die(`case ${caseId}: fixture not found: ${path}`);
  const text = readFileSync(path, 'utf8');
  const sha = createHash('sha256').update(text).digest('hex');
  if (sha !== source.sha256) die(`case ${caseId}: fixture sha256 drifted (${sha})`);
  return text;
}

/** Recompute every case and negative control from fixture bytes; the result is the artifact body. */
function recompute() {
  const cases = corpus.cases.map((entry) => {
    const source = readFixture(entry.source, entry.id);
    const verdict = verifyJavaScriptSourceFsm({ ...entry.input, source });
    if (verdict.kind !== entry.hand.kind) {
      die(`case ${entry.id}: recomputed ${verdict.kind}, hand says ${entry.hand.kind}`);
    }
    if (JSON.stringify(verdict) !== JSON.stringify(entry.hand)) {
      die(
        `case ${entry.id}: recomputed verdict differs from hand enumeration ` +
          `(got ${JSON.stringify(verdict)}, hand ${JSON.stringify(entry.hand)})`,
      );
    }
    return { id: entry.id, fixtureSha256: entry.source.sha256, ...verdict };
  });

  const negativeControls = corpus.negativeControls.map((entry) => {
    const parent = corpus.cases.find((c) => c.id === entry.case);
    if (parent === undefined) die(`control ${entry.id}: unknown case ${entry.case}`);
    const source = readFixture(parent.source, entry.case);
    const driftedSource = source.replace(entry.edit.from, entry.edit.to);
    if (driftedSource === source) die(`control ${entry.id}: edit did not change the fixture`);
    const verdict = verifyJavaScriptSourceFsm({
      ...parent.input,
      source,
      replaySource: driftedSource,
    });
    if (verdict.kind !== entry.hand.kind) {
      die(`control ${entry.id}: recomputed ${verdict.kind}, expected ${entry.hand.kind}`);
    }
    if (verdict.kind === 'model-false-positive') {
      if (JSON.stringify(verdict.brokenHop) !== JSON.stringify(entry.hand.brokenHop)) {
        die(`control ${entry.id}: broken hop differs from hand enumeration`);
      }
    }
    return {
      id: entry.id,
      case: entry.case,
      kind: verdict.kind,
      ...(verdict.kind === 'model-false-positive' ? { brokenHop: verdict.brokenHop } : {}),
    };
  });

  const sourcePath = relative(process.cwd(), resolvedCorpus);
  return {
    schema: SCHEMA,
    source: { path: sourcePath, sha256: corpusSha },
    cases,
    negativeControls,
  };
}

const artifact = recompute();
const outIndex = args.indexOf('--out');
const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined;

if (outPath === undefined && !args.includes('--check')) {
  console.log(
    `JAVASCRIPT-FSM-EXTRACT ${artifact.cases.length} grounded cases (${artifact.cases.map((c) => c.kind).join(',')}), ` +
      `${artifact.negativeControls.length} negative controls refused`,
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
  if (committed?.source?.path !== artifact.source.path) die('corpus path drifted');
  if (JSON.stringify(committed.cases) !== JSON.stringify(artifact.cases))
    die('case verdicts drifted');
  if (JSON.stringify(committed.negativeControls) !== JSON.stringify(artifact.negativeControls))
    die('negative-control outcomes drifted');
  console.log(
    `JAVASCRIPT-FSM-EXTRACT-GATE OK ${artifact.cases.length} grounded cases, ${artifact.negativeControls.length} negative controls refused, sha256=${artifact.source.sha256.slice(0, 12)}`,
  );
  process.exit(0);
}

writeFileSync(resolve(process.cwd(), outPath), `${JSON.stringify(artifact, null, 2)}\n`);
console.log(
  `wrote ${outPath}: ${artifact.cases.length} cases, ${artifact.negativeControls.length} negative controls`,
);
