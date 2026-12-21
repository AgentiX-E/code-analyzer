#!/usr/bin/env node
/**
 * Verification mutation gate — removing the payment back-edge must kill the grounded finding.
 * "A check that never failed has not been shown to check anything."
 * $0: no LLM, no network, no secret.
 *
 *   pnpm exec tsx scripts/verify-mutation-gate.mjs --out benchmarks/verify-mutation.json [--check]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { deliverFormalVerdict } from '../packages/intelligence/src/formal/deliver.ts';

const SCHEMA = 'verify-mutation/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-mutation.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-MUTATION-GATE: ${message}`);
  process.exit(1);
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-mutation-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-mutation-corpus/v1') die('wrong corpus schema');

const fixturePath = resolve(process.cwd(), corpus.fixture.path);
if (!existsSync(fixturePath)) die(`fixture not found: ${corpus.fixture.path}`);
const source = readFileSync(fixturePath, 'utf8');
if (createHash('sha256').update(source).digest('hex') !== corpus.fixture.sha256) {
  die('fixture SHA-256 drifted');
}

function run(bytes) {
  return deliverFormalVerdict({
    machine: corpus.machine,
    file: 'payment-double-charge.ts',
    source: bytes,
    initial: corpus.initial,
    invariants: corpus.invariants,
    toolName: 'code-analyzer',
    toolVersion: '0.1.0',
    invariantSentences: { NoDoubleCharge: 'a payment must never be charged twice' },
  });
}

function recompute() {
  const base = run(source);
  const mutatedSource = source.replace(corpus.mutation.from, corpus.mutation.to);
  if (mutatedSource === source) die('mutation did not change the fixture');
  const mutated = run(mutatedSource);
  if (!base.hasDefect) die('base fixture did not produce a grounded finding');
  if (mutated.hasDefect) die('mutation did not kill the finding');
  if (base.verdict.kind === mutated.verdict.kind) die('mutation did not change the verdict kind');
  return {
    schema: SCHEMA,
    corpusSha,
    fixture: { path: corpus.fixture.path, sha256: corpus.fixture.sha256 },
    base: { kind: base.verdict.kind, hasDefect: base.hasDefect, sourceSha: base.sourceSha },
    mutated: {
      kind: mutated.verdict.kind,
      hasDefect: mutated.hasDefect,
      sourceSha: mutated.sourceSha,
    },
    killed: true,
  };
}

const artifact = recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== text) die('committed artifact drifted from recomputation');
  console.log(
    `VERIFY-MUTATION-GATE check green: ${artifact.base.kind} -> ${artifact.mutated.kind}, mutation killed`,
  );
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(`VERIFY-MUTATION-GATE wrote ${outPath}: mutation killed`);
}
