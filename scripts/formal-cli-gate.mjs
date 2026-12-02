#!/usr/bin/env node
/**
 * **The `formal verify` CLI surface is held to a hand-enumerated golden across all three output formats.**
 *
 * Run with tsx (the product logic is TypeScript):
 *   pnpm exec tsx scripts/formal-cli-gate.mjs <corpus> --out <artifact> [--check]
 *
 * R-204 is the surface over the R-203 bundle. Each case pins a real source fixture by SHA-256, writes a real
 * `code-analyzer/formal-spec/1` spec, and drives the ACTUAL `formal verify` command action through injected IO —
 * not a re-implementation of its logic. `--out` writes `formal-cli/v1` carrying the corpus SHA-256, the pinned
 * fixture digests and, per case, the exit code and the text/json/sarif contract. `--check` recomputes from the
 * pinned fixtures and refuses: a changed corpus, a drifted fixture, a hand assertion that no longer holds, a
 * changed verdict, a wrong exit code, or a defect rendered for a suppressed verdict in ANY format.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key. Every artefact is a pure function of one
 * source-derived verdict, checked against hand-enumerated golden assertions in the corpus.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { executeFormalVerify, FORMAL_SPEC_SCHEMA } from '../packages/cli/src/commands/formal.ts';

const SCHEMA = 'formal-cli/v1';
const args = process.argv.slice(2);
const corpusPath = args.find((arg) => !arg.startsWith('-'));

function usage() {
  console.error(
    'usage: formal-cli-gate.mjs <corpus.json> [--out <artifact.json>] [--check]  (run via pnpm exec tsx)',
  );
  process.exit(2);
}

function die(message) {
  console.error(`FORMAL-CLI-GATE: ${message}`);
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
if (corpus?.schema !== 'formal-cli-corpus/v1') die('wrong corpus schema');

/** Read a fixture by its declared key and refuse a byte drift before trusting any bundle. */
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

/** Drive one case's command action for one format and capture its IO. */
function runCase(entry, sourceText, format) {
  const replayText =
    entry.replayEdit === undefined
      ? undefined
      : sourceText.replace(entry.replayEdit.from, entry.replayEdit.to);
  const files = {
    '/spec.json': '',
    '/source.ts': sourceText,
    ...(replayText === undefined ? {} : { '/replay.ts': replayText }),
  };
  const captured = { stdout: '', stderr: '', exitCode: undefined, written: undefined };
  const io = {
    exists: (path) => path in files,
    readFile: (path) => {
      const value = files[path];
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
      return value;
    },
    writeFile: (_path, bytes) => {
      captured.written = bytes;
    },
    stdout: (text) => {
      captured.stdout += text;
    },
    stderr: (text) => {
      captured.stderr += text;
    },
    exit: (code) => {
      captured.exitCode = code;
    },
  };
  const spec = {
    sourcePath: '/source.ts',
    ...entry.spec,
    toolName: corpus.toolName,
    toolVersion: corpus.toolVersion,
  };
  // The command reads the spec bytes itself. `/source.ts` is the pinned fixture; `/replay.ts` is the
  // drifted fixture used only when the case declares a replaySourcePath. This drives the real command
  // action over the exact pinned bytes, not a re-implementation and not a Runner-specific path.
  files['/spec.json'] = JSON.stringify({ schema: FORMAL_SPEC_SCHEMA, ...spec });
  executeFormalVerify('/spec.json', { format }, io);
  return captured;
}

/** Assert the hand contract for one case across all three formats. */
function assertHand(id, hand, out) {
  const contains = (label, text, needle) => {
    if (!text.toLowerCase().includes(needle.toLowerCase())) {
      die(`case ${id}: ${label} missing hand substring "${needle}"`);
    }
  };
  for (const needle of hand.textContains) contains('text', out.text, needle);
  for (const needle of hand.textAbsent) {
    if (out.text.toLowerCase().includes(needle.toLowerCase())) {
      die(`case ${id}: text unexpectedly contains "${needle}"`);
    }
  }
  if (out.exitCode !== hand.exitCode) {
    die(`case ${id}: exit code ${out.exitCode} differs from hand ${hand.exitCode}`);
  }
  if (out.hasDefect !== hand.hasDefect) {
    die(`case ${id}: hasDefect ${out.hasDefect} differs from hand ${hand.hasDefect}`);
  }
  if (out.sarif.version !== '2.1.0')
    die(`case ${id}: SARIF version ${out.sarif.version} is not 2.1.0`);
  const results = out.sarif.runs[0].results;
  if (results.length !== hand.sarifResultCount) {
    die(
      `case ${id}: SARIF result count ${results.length} differs from hand ${hand.sarifResultCount}`,
    );
  }
  if (hand.ruleId !== '' && results[0]?.ruleId !== hand.ruleId) {
    die(`case ${id}: SARIF ruleId ${results[0]?.ruleId} differs from hand ${hand.ruleId}`);
  }
  const fingerprint = results[0]?.partialFingerprints?.['fsmTrace/v1'] ?? '';
  if (fingerprint !== hand.fingerprint) {
    die(`case ${id}: fingerprint ${fingerprint} differs from hand ${hand.fingerprint}`);
  }
  if (out.json.schema !== 'code-analyzer/formal-result/1')
    die(`case ${id}: wrong JSON result schema`);
  if (out.json.exitCode !== hand.exitCode) die(`case ${id}: JSON exit code differs from text`);
  // The bundle-wide anti-fabrication invariant survives the surface: no format speaks a refused finding.
  if (!hand.hasDefect) {
    if (out.text.includes('REFUTED')) die(`case ${id}: suppressed verdict text says REFUTED`);
    if (results.length !== 0) die(`case ${id}: suppressed verdict produced SARIF results`);
    if (out.json.delivery.hasDefect) die(`case ${id}: suppressed verdict JSON claims a defect`);
  }
}

/** Recompute every case from the pinned fixtures; the result is the artifact body. */
function recompute() {
  const fixtures = {};
  for (const key of Object.keys(corpus.fixtures)) fixtures[key] = fixture(key);
  const cases = corpus.cases.map((entry) => {
    const fx = fixtures[entry.fixture];
    const textOut = runCase(entry, fx.text, 'text');
    const jsonOut = runCase(entry, fx.text, 'json');
    const sarifOut = runCase(entry, fx.text, 'sarif');
    const parsed = {
      text: textOut.stdout.trim(),
      json: JSON.parse(jsonOut.stdout.trim()),
      sarif: JSON.parse(sarifOut.stdout.trim()),
      exitCode: textOut.exitCode,
      hasDefect: jsonOut.stdout.includes('"hasDefect": true'),
    };
    assertHand(entry.id, entry.hand, parsed);
    return {
      id: entry.id,
      exitCode: parsed.exitCode,
      hasDefect: parsed.hasDefect,
      text: parsed.text,
      json: parsed.json,
      sarif: parsed.sarif,
    };
  });
  return {
    schema: SCHEMA,
    source: { path: relative(process.cwd(), resolvedCorpus), sha256: corpusSha },
    fixtures: Object.fromEntries(
      Object.entries(fixtures).map(([k, v]) => [k, { path: v.spec.path, sha256: v.sha }]),
    ),
    cases,
  };
}

const artifact = recompute();
const outIndex = args.indexOf('--out');
const checkIndex = args.indexOf('--check');
if (outIndex < 0) usage();
const outPath = resolve(process.cwd(), args[outIndex + 1]);
if (checkIndex >= 0) {
  if (!existsSync(outPath)) die(`--check: artifact not found: ${outPath}`);
  const committed = readFileSync(outPath, 'utf8');
  const rebuilt = JSON.stringify(artifact, null, 2) + '\n';
  const normalize = (s) => JSON.stringify(JSON.parse(s), null, 2) + '\n';
  if (normalize(committed) !== normalize(rebuilt)) {
    die(
      '--check: committed artifact differs from recomputation (hand assertion, corpus or fixture drifted)',
    );
  }
  console.log(
    `FORMAL-CLI-GATE: --check OK (${artifact.cases.length} cases, corpus ${corpusSha.slice(0, 12)}…)`,
  );
} else {
  writeFileSync(outPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
  console.log(
    `FORMAL-CLI-GATE: wrote ${relative(process.cwd(), outPath)} (${artifact.cases.length} cases)`,
  );
}
