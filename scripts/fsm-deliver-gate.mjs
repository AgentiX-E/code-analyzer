#!/usr/bin/env node
/**
 * **One gated verdict is composed into all four §5.2.9 artefacts, and the bundle is held to its
 * corpus — with a no-defect guarantee for every downgrade.**
 *
 * Run with tsx (the product logic is TypeScript):
 *   pnpm exec tsx scripts/fsm-deliver-gate.mjs <corpus> --out <artifact> [--check]
 *
 * R-203 is the orchestration layer over R-198..202. Each case pins a real source fixture by
 * SHA-256; the gate refuses a byte drift before trusting any bundle. `--out` writes `fsm-deliver/v1`
 * carrying the corpus SHA-256, the pinned fixture digests and, per case, the verdict kind, the
 * source sha256, the hand-asserted artefact flags and the four rendered strings. `--check` recomputes
 * from the pinned fixtures and refuses: a changed corpus, a drifted fixture, a hand assertion that
 * no longer holds, a verdict that changed, or a defect rendered for a suppressed verdict in ANY
 * of the four artefacts.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key. Every artefact is a pure function
 * of one source-derived verdict, checked against hand-enumerated golden assertions in the corpus.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { deliverFormalVerdict } from '../packages/intelligence/src/formal/deliver.ts';

const SCHEMA = 'fsm-deliver/v1';
const args = process.argv.slice(2);
const corpusPath = args.find((arg) => !arg.startsWith('-'));

function usage() {
  console.error(
    'usage: fsm-deliver-gate.mjs <corpus.json> [--out <artifact.json>] [--check]  (run via pnpm exec tsx)',
  );
  process.exit(2);
}

function die(message) {
  console.error(`FSM-DELIVER-GATE: ${message}`);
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
if (corpus?.schema !== 'fsm-deliver-corpus/v1') die('wrong corpus schema');

/** Read a fixture by its declared key and refuse a byte drift before trusting it. */
function fixture(key) {
  const spec = corpus.fixtures[key];
  if (spec === undefined) die(`fixture ${key}: not declared in corpus`);
  const path = resolve(process.cwd(), spec.path);
  if (!existsSync(path)) die(`fixture ${key}: file not found: ${path}`);
  const text = readFileSync(path, 'utf8');
  const sha = createHash('sha256').update(text).digest('hex');
  if (sha !== spec.sha256) die(`fixture ${key}: sha256 drifted`);
  return { spec, text, sha };
}

/** Every substring assertion, and the absence assertions that prove anti-fabrication. */
function assertHand(id, hand, out) {
  const contains = (label, text, needle) => {
    if (!text.toLowerCase().includes(needle.toLowerCase())) {
      die(`case ${id}: ${label} missing hand substring "${needle}"`);
    }
  };
  for (const needle of hand.reportContains) contains('report', out.report, needle);
  for (const needle of hand.chartContains) contains('chart', out.chart, needle);
  for (const needle of hand.replayContains) contains('replay', out.replay, needle);
  for (const needle of hand.chartAbsent) {
    if (out.chart.toLowerCase().includes(needle.toLowerCase())) {
      die(`case ${id}: chart unexpectedly contains "${needle}"`);
    }
  }
  if (out.verdict.kind !== hand.verdict) {
    die(`case ${id}: verdict ${out.verdict.kind} differs from hand ${hand.verdict}`);
  }
  if (out.hasDefect !== hand.hasDefect) {
    die(`case ${id}: hasDefect ${out.hasDefect} differs from hand ${hand.hasDefect}`);
  }
  const results = out.sarif.runs[0].results;
  if (results.length !== hand.sarifResultCount) {
    die(
      `case ${id}: sarif result count ${results.length} differs from hand ${hand.sarifResultCount}`,
    );
  }
  if (hand.ruleId !== '' && results[0]?.ruleId !== hand.ruleId) {
    die(`case ${id}: sarif ruleId ${results[0]?.ruleId} differs from hand ${hand.ruleId}`);
  }
  if (out.fingerprints.length !== hand.fingerprintCount) {
    die(
      `case ${id}: fingerprint count ${out.fingerprints.length} differs from hand ${hand.fingerprintCount}`,
    );
  }
  // The bundle-wide invariant: a suppressed verdict speaks no defect in any artefact.
  if (!out.hasDefect) {
    if (results.length !== 0) die(`case ${id}: suppressed verdict produced SARIF results`);
    if (out.chart.includes('classDef breaks'))
      die(`case ${id}: suppressed verdict chart marks breaks`);
    if (out.report.includes('replay') && out.report.includes('still present')) {
      die(`case ${id}: suppressed verdict report names a grounded path`);
    }
    if (!out.replay.includes('no grounded defect')) {
      die(`case ${id}: suppressed verdict replay is not a no-defect test`);
    }
  }
}

/** Rebuild every bundle from the pinned fixtures; the result is the artifact body. */
function recompute() {
  const fixtures = {};
  for (const key of Object.keys(corpus.fixtures)) fixtures[key] = fixture(key);
  const bundles = corpus.cases.map((entry) => {
    const fx = fixtures[entry.fixture];
    const input = entry.input;
    const deliveryInput = {
      machine: input.machine,
      file: input.file,
      source: fx.text,
      initial: input.initial,
      invariants: input.invariants,
      invariantSentences: input.invariantSentences,
      toolName: corpus.toolName,
      toolVersion: corpus.toolVersion,
      informationUri: corpus.informationUri,
      ...(entry.cap === undefined ? {} : { cap: entry.cap }),
      ...(entry.replayEdit === undefined
        ? {}
        : {
            replaySource: fx.text.replace(entry.replayEdit.from, entry.replayEdit.to),
          }),
    };
    const out = deliverFormalVerdict(deliveryInput);
    assertHand(entry.id, entry.hand, out);
    return {
      id: entry.id,
      verdict: out.verdict.kind,
      hasDefect: out.hasDefect,
      sourceSha: out.sourceSha,
      fingerprints: out.fingerprints,
      sarif: out.sarif,
      report: out.report,
      chart: out.chart,
      replay: out.replay,
    };
  });
  return {
    schema: SCHEMA,
    source: { path: relative(process.cwd(), resolvedCorpus), sha256: corpusSha },
    fixtures: Object.fromEntries(
      Object.entries(fixtures).map(([k, v]) => [k, { path: v.spec.path, sha256: v.sha }]),
    ),
    bundles,
  };
}

const artifact = recompute();
const outIndex = args.indexOf('--out');
const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined;

if (outPath === undefined && !args.includes('--check')) {
  console.log(
    `FSM-DELIVER ${artifact.bundles.length} bundles, ` +
      `${artifact.bundles.filter((b) => b.hasDefect).length} grounded defects, ` +
      `${artifact.bundles.filter((b) => !b.hasDefect).length} downgrades`,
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
  if (JSON.stringify(committed.bundles) !== JSON.stringify(artifact.bundles)) {
    die('bundles drifted');
  }
  console.log(
    `FSM-DELIVER-GATE OK ${artifact.bundles.length} bundles, ` +
      `${artifact.bundles.filter((b) => b.hasDefect).length} grounded defects, ` +
      `${artifact.bundles.filter((b) => !b.hasDefect).length} downgrades, ` +
      `sha256=${artifact.source.sha256.slice(0, 12)}`,
  );
  process.exit(0);
}

writeFileSync(resolve(process.cwd(), outPath), `${JSON.stringify(artifact, null, 2)}\n`);
console.log(`wrote ${outPath}: ${artifact.bundles.length} bundles`);
