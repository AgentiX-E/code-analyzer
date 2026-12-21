#!/usr/bin/env node
/**
 * Spec-discovery gate — an assertion in a test becomes a verification rule only after explicit
 * acceptance. For each of the eight checked languages it reads a SHA-pinned source/test pair,
 * discovers the candidate, proves the undecided and rejected candidates leave the verdict at
 * `holds`, proves the accepted candidate produces the grounded counterexample, and proves a
 * commented-out assertion produces zero candidates. The Groovy fixture writes its assertion with a
 * Spock `where:` table, so the gate also proves a bound state is resolved from the table.
 *
 *   pnpm exec tsx scripts/verify-spec-gate.mjs --out benchmarks/verify-spec.json [--check]
 *
 * $0: no LLM, no network, no secret, no API key.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { deliverFormalVerdict } from '../packages/intelligence/src/formal/deliver.ts';
import { discoverInvariantCandidates, resolveCandidates } from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-spec/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-spec.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-SPEC-GATE: ${message}`);
  process.exit(1);
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-spec-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = sha256(corpusText);
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-spec-corpus/v1') die('wrong corpus schema');

function readPinned(path, expected) {
  const full = resolve(process.cwd(), path);
  if (!existsSync(full)) die(`fixture not found: ${path}`);
  const text = readFileSync(full, 'utf8');
  if (sha256(text) !== expected) die(`fixture SHA-256 drifted: ${path}`);
  return text;
}

function verdictFor(entry, source, invariants) {
  return deliverFormalVerdict({
    machine: corpus.machine,
    file: entry.sourceFile,
    source,
    language: entry.lang,
    initial: entry.initial,
    invariants,
    toolName: 'code-analyzer',
    toolVersion: '0.1.0',
    invariantSentences: {},
  });
}

function recompute() {
  const languages = {};
  let positiveCount = 0;
  for (const entry of corpus.languages) {
    const source = readPinned(entry.sourceFile, entry.sourceSha256);
    const testSource = readPinned(entry.testFile, entry.testSha256);
    const candidates = discoverInvariantCandidates({
      lang: entry.lang,
      sourceFile: entry.sourceFile,
      source,
      testFile: entry.testFile,
      testSource,
    });
    if (candidates.length !== 1) {
      die(`${entry.lang}: expected one candidate, found ${candidates.length}`);
    }
    const candidate = candidates[0];
    if (
      candidate.invariant.forbidden.length !== 1 ||
      candidate.invariant.forbidden[0] !== entry.state
    ) {
      die(`${entry.lang}: candidate forbidden state drifted`);
    }
    const anchorLine = testSource.split('\n')[candidate.line - 1];
    if (
      candidate.line < 1 ||
      anchorLine === undefined ||
      anchorLine.trim() !== candidate.anchor ||
      !testSource.includes(entry.state)
    ) {
      die(`${entry.lang}: candidate is not anchored to the assertion line`);
    }

    const commented = testSource
      .split('\n')
      .map((line) => `// ${line}`)
      .join('\n');
    const commentedCandidates = discoverInvariantCandidates({
      lang: entry.lang,
      sourceFile: entry.sourceFile,
      source,
      testFile: entry.testFile,
      testSource: commented,
    });
    if (commentedCandidates.length !== 0) die(`${entry.lang}: commented assertion still matched`);

    const undecided = resolveCandidates(candidates, {});
    const rejected = resolveCandidates(candidates, { [candidate.id]: 'rejected' });
    const accepted = resolveCandidates(candidates, { [candidate.id]: 'accepted' });
    if (undecided.invariants.length !== 0 || rejected.invariants.length !== 0) {
      die(`${entry.lang}: undecided or rejected candidate entered the invariant set`);
    }
    if (accepted.invariants.length !== 1) die(`${entry.lang}: accepted candidate lost its rule`);

    const undecidedVerdict = verdictFor(entry, source, undecided.invariants);
    const rejectedVerdict = verdictFor(entry, source, rejected.invariants);
    const acceptedVerdict = verdictFor(entry, source, accepted.invariants);
    if (undecidedVerdict.verdict.kind !== 'holds') {
      die(`${entry.lang}: undecided verdict was ${undecidedVerdict.verdict.kind}`);
    }
    if (rejectedVerdict.verdict.kind !== 'holds') {
      die(`${entry.lang}: rejected verdict was ${rejectedVerdict.verdict.kind}`);
    }
    if (acceptedVerdict.verdict.kind !== 'confirmed-finding') {
      die(`${entry.lang}: accepted verdict was ${acceptedVerdict.verdict.kind}`);
    }
    const violation = acceptedVerdict.verdict.violations.find(
      (item) => item.invariantId === candidate.invariant.id,
    );
    if (!violation || violation.counterexample.at(-1) !== entry.state) {
      die(`${entry.lang}: accepted counterexample did not end at ${entry.state}`);
    }
    if (violation.counterexample[0] !== entry.initial) {
      die(`${entry.lang}: counterexample did not start at ${entry.initial}`);
    }
    positiveCount += 1;
    languages[entry.lang] = {
      candidateId: candidate.id,
      invariantId: candidate.invariant.id,
      testFile: entry.testFile,
      testLine: candidate.line,
      anchor: candidate.anchor,
      forbidden: candidate.invariant.forbidden,
      undecidedVerdict: undecidedVerdict.verdict.kind,
      rejectedVerdict: rejectedVerdict.verdict.kind,
      acceptedVerdict: acceptedVerdict.verdict.kind,
      counterexample: violation.counterexample,
      commentedCandidates: commentedCandidates.length,
    };
  }
  if (positiveCount !== 8) die(`expected eight checked languages, saw ${positiveCount}`);

  return {
    schema: SCHEMA,
    corpusSha,
    languages,
    checks: {
      checkedLanguages: positiveCount,
      allCandidatesAcceptedOnly: true,
      undecidedAndRejectedHold: true,
      acceptedFindingsGrounded: true,
      commentedAssertionsIgnored: true,
    },
  };
}

const artifact = recompute();
const artifactText = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== artifactText) {
    die('committed artifact drifted from recomputation');
  }
  console.log(
    `VERIFY-SPEC-GATE check green: ${artifact.checks.checkedLanguages} languages, acceptance required, commented assertions ignored`,
  );
} else {
  writeFileSync(outPath, artifactText, 'utf8');
  console.log(`VERIFY-SPEC-GATE wrote ${outPath}`);
}
