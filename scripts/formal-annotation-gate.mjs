#!/usr/bin/env node
/**
 * **The `formal annotate` PR surface is held to a hand-enumerated golden in both output shapes.**
 *
 * Run with tsx (the product logic is TypeScript):
 *   pnpm exec tsx --tsconfig tsconfig.tests.json scripts/formal-annotation-gate.mjs <corpus> --out <artifact> [--check]
 *
 * R-205 is the PR check-run annotation surface over the R-203 bundle. Each case pins a real source
 * fixture by SHA-256, writes a real `code-analyzer/formal-spec/1` spec, and drives the ACTUAL command
 * action (`executeFormalAnnotate`) for both `workflow` and `checks` formats — not a re-implementation.
 * `--out` writes `formal-annotation/v1` carrying the corpus SHA-256, the pinned fixture digests and,
 * per case, the exit code, the Checks JSON result and the workflow command string. `--check` recomputes
 * from the pinned fixtures and refuses: a changed corpus, a drifted fixture, a changed verdict, a wrong
 * exit code, a fabricated annotation on a suppressed verdict, or a lost fingerprint/path/line/level.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key. Every artefact is a pure function of
 * one source-derived verdict, held to hand-enumerated golden assertions in the corpus.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { executeFormalAnnotate } from '../packages/cli/src/commands/formal-annotate.ts';
import { FORMAL_SPEC_SCHEMA } from '../packages/cli/src/commands/formal.ts';

const SCHEMA = 'formal-annotation/v1';
const args = process.argv.slice(2);
const corpusPath = args.find((arg) => !arg.startsWith('-'));

function usage() {
  console.error(
    'usage: formal-annotation-gate.mjs <corpus.json> [--out <artifact.json>] [--check]  (run via pnpm exec tsx)',
  );
  process.exit(2);
}

function die(message) {
  console.error(`FORMAL-ANNOTATION-GATE: ${message}`);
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
if (corpus?.schema !== 'formal-annotation-corpus/v1') die('wrong corpus schema');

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
  files['/spec.json'] = JSON.stringify({ schema: FORMAL_SPEC_SCHEMA, ...spec });
  executeFormalAnnotate('/spec.json', { format }, io);
  return captured;
}

/** Assert the hand contract for one case across both formats. */
function assertHand(id, hand, out) {
  if (out.checks.schema !== 'code-analyzer/annotation-result/1') {
    die(`case ${id}: wrong checks result schema`);
  }
  if (out.exitCode !== hand.exitCode) {
    die(`case ${id}: exit code ${out.exitCode} differs from hand ${hand.exitCode}`);
  }
  if (out.checks.hasDefect !== hand.hasDefect) {
    die(`case ${id}: hasDefect ${out.checks.hasDefect} differs from hand ${hand.hasDefect}`);
  }
  const annotations = out.checks.annotations;
  if (annotations.length !== hand.annotationCount) {
    die(
      `case ${id}: annotation count ${annotations.length} differs from hand ${hand.annotationCount}`,
    );
  }
  if (hand.annotationCount > 0) {
    const a = annotations[0];
    if (a.path !== hand.path)
      die(`case ${id}: annotation path ${a.path} differs from hand ${hand.path}`);
    if (a.start_line !== hand.startLine) die(`case ${id}: annotation start_line drifted`);
    if (a.end_line !== hand.endLine) die(`case ${id}: annotation end_line drifted`);
    if (a.annotation_level !== hand.level) die(`case ${id}: annotation level drifted`);
    if (a.title !== hand.title) die(`case ${id}: annotation title drifted`);
    for (const needle of hand.messageContains) {
      if (!a.message.includes(needle)) die(`case ${id}: annotation message missing "${needle}"`);
    }
    if (!a.message.includes(hand.fingerprint)) die(`case ${id}: annotation lost the fingerprint`);
  }
  // The workflow shape must agree with the checks shape, character for character on the prefix.
  if (hand.annotationCount > 0) {
    if (!out.workflow.startsWith(hand.workflowPrefix)) die(`case ${id}: workflow prefix drifted`);
    for (const needle of hand.workflowContains) {
      if (!out.workflow.includes(needle)) die(`case ${id}: workflow command missing "${needle}"`);
    }
  } else {
    if (out.workflow.trim() !== '')
      die(`case ${id}: suppressed verdict produced a workflow annotation`);
    if (annotations.length !== 0)
      die(`case ${id}: suppressed verdict produced a checks annotation`);
  }
}

/** Recompute every case from the pinned fixtures; the result is the artifact body. */
function recompute() {
  const fixtures = {};
  for (const key of Object.keys(corpus.fixtures)) fixtures[key] = fixture(key);
  const cases = corpus.cases.map((entry) => {
    const fx = fixtures[entry.fixture];
    const checksOut = runCase(entry, fx.text, 'checks');
    const workflowOut = runCase(entry, fx.text, 'workflow');
    const parsed = {
      checks: JSON.parse(checksOut.stdout.trim()),
      workflow: workflowOut.stdout.trim(),
      exitCode: checksOut.exitCode,
    };
    assertHand(entry.id, entry.hand, parsed);
    if (workflowOut.exitCode !== parsed.exitCode) {
      die(`case ${entry.id}: workflow exit code differs from checks`);
    }
    return {
      id: entry.id,
      exitCode: parsed.exitCode,
      hasDefect: parsed.checks.hasDefect,
      checks: parsed.checks,
      workflow: parsed.workflow,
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
    `FORMAL-ANNOTATION-GATE: --check OK (${artifact.cases.length} cases, corpus ${corpusSha.slice(0, 12)}…)`,
  );
} else {
  writeFileSync(outPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
  console.log(
    `FORMAL-ANNOTATION-GATE: wrote ${relative(process.cwd(), outPath)} (${artifact.cases.length} cases)`,
  );
}
