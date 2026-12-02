#!/usr/bin/env node
/**
 * **A grounded finding is rendered as a reader report, a Mermaid chart and a Vitest replay, and
 * this gate holds all three renderings and their anti-fabrication downgrades to their corpus.**
 *
 * Run with tsx (the product logic is TypeScript):
 *   pnpm exec tsx scripts/fsm-report-gate.mjs <corpus> --out <artifact> [--check]
 *
 * R-202 is the M3 report/test-generation slice. The verdicts come from R-200's SHA-pinned
 * `benchmarks/fsm-extract.json`; the IR and the declared reader sentences are hand-enumerated in
 * the corpus. `--out` writes `fsm-report/v1` carrying the corpus SHA-256, the pinned verdict
 * artifact SHA-256, and for every case the full report/chart/replay strings plus a `hasDefect`
 * flag. `--check` recomputes from the pinned artifact and refuses: a changed corpus, a drifted
 * verdict artifact, a hand-edited rendering, a hand assertion that no longer holds, or a defect
 * rendered for a suppressed verdict.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key. All renderings are pure functions
 * of an already-gated verdict, verified against hand-enumerated golden assertions in the corpus.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import {
  toMermaidChart,
  toReaderReport,
  toReplayTest,
} from '../packages/intelligence/src/formal/report.ts';

const SCHEMA = 'fsm-report/v1';
const args = process.argv.slice(2);
const corpusPath = args.find((arg) => !arg.startsWith('-'));

function usage() {
  console.error(
    'usage: fsm-report-gate.mjs <corpus.json> [--out <artifact.json>] [--check]  (run via pnpm exec tsx)',
  );
  process.exit(2);
}

function die(message) {
  console.error(`FSM-REPORT-GATE: ${message}`);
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
if (corpus?.schema !== 'fsm-report-corpus/v1') die('wrong corpus schema');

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
    const found = verdictArtifact.cases.find((c) => c.id === entry.case);
    if (found === undefined) die(`case ${entry.case}: artifact case not found`);
    return found;
  }
  if (entry.from === 'artifactControl') {
    const found = verdictArtifact.negativeControls.find((c) => c.id === entry.control);
    if (found === undefined) die(`control ${entry.control}: not found`);
    return {
      kind: found.kind,
      invariantId: 'NoDoubleCharge',
      brokenHop: found.brokenHop,
      reason: 'source drifted after extraction',
    };
  }
  if (entry.from === 'synthetic') return entry.value;
  die(`unknown verdict source ${entry.from}`);
}

/** Assert every hand-expected substring (case-insensitive) and absence. */
function assertHand(id, hand, report, chart, replay) {
  const check = (label, text, needle) => {
    if (!text.toLowerCase().includes(needle.toLowerCase())) {
      die(`case ${id}: ${label} missing hand substring "${needle}"`);
    }
  };
  for (const needle of hand.reportContains) check('report', report, needle);
  for (const needle of hand.chartContains) check('chart', chart, needle);
  for (const needle of hand.replayContains) check('replay', replay, needle);
  for (const needle of hand.chartAbsent) {
    if (chart.toLowerCase().includes(needle.toLowerCase())) {
      die(`case ${id}: chart unexpectedly contains "${needle}"`);
    }
  }
}

/** Rebuild every rendering from the pinned verdicts; the result is the artifact body. */
function recompute() {
  const renderings = corpus.cases.map((entry) => {
    const verdict = verdictFor(entry.verdict);
    const report = toReaderReport(verdict, corpus.meta);
    const chart = toMermaidChart(verdict, corpus.ir, corpus.meta);
    const replay = toReplayTest(verdict, corpus.meta);
    assertHand(entry.id, entry.hand, report, chart, replay);
    const hasDefect = verdict.kind === 'confirmed-finding';
    if (hasDefect !== entry.hand.hasDefect) {
      die(`case ${entry.id}: hasDefect ${hasDefect} differs from hand ${entry.hand.hasDefect}`);
    }
    return { id: entry.id, hasDefect, report, chart, replay };
  });
  const sourcePath = relative(process.cwd(), resolvedCorpus);
  return {
    schema: SCHEMA,
    source: { path: sourcePath, sha256: corpusSha },
    verdictArtifact: { path: corpus.verdictArtifact.path, sha256: verdictSha },
    renderings,
  };
}

const artifact = recompute();
const outIndex = args.indexOf('--out');
const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined;

if (outPath === undefined && !args.includes('--check')) {
  console.log(
    `FSM-REPORT ${artifact.renderings.length} renderings, ` +
      `${artifact.renderings.filter((r) => r.hasDefect).length} grounded defects, ` +
      `${artifact.renderings.filter((r) => !r.hasDefect).length} downgrades`,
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
  if (JSON.stringify(committed.renderings) !== JSON.stringify(artifact.renderings))
    die('renderings drifted');
  console.log(
    `FSM-REPORT-GATE OK ${artifact.renderings.length} renderings, ` +
      `${artifact.renderings.filter((r) => r.hasDefect).length} grounded defects, ` +
      `${artifact.renderings.filter((r) => !r.hasDefect).length} downgrades, ` +
      `sha256=${artifact.source.sha256.slice(0, 12)}`,
  );
  process.exit(0);
}

writeFileSync(resolve(process.cwd(), outPath), `${JSON.stringify(artifact, null, 2)}\n`);
console.log(`wrote ${outPath}: ${artifact.renderings.length} renderings`);
