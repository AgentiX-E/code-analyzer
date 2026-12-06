#!/usr/bin/env node
/**
 * **Liveness over the real extractor, recomputed from SHA-pinned fixtures and held to hand verdicts.**
 *
 *   pnpm exec tsx scripts/liveness-gate.mjs --out docs/formal-liveness.json [--check]
 *
 * The product logic is TypeScript; this runner imports `extractFsm` (the same reader the safety
 * pipeline uses) and `verifyLiveness` (R-216) and recomputes each case from source bytes. `--out` writes
 * a deterministic artifact; `--check` refuses a hand-edited artifact, a drifted fixture, a changed
 * terminal declaration or a verdict that disagrees with the hand reading.
 *
 * $0 cost: no LLM, no model, no network, no secret, no API key.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { extractFsm } from '../packages/intelligence/src/formal/fsm-extract.ts';
import { verifyLiveness } from '../packages/intelligence/src/formal/liveness.ts';

const CORPUS_PATH = resolve(process.cwd(), 'benchmarks/liveness-corpus.json');

function die(message) {
  console.error(`LIVENESS-GATE: ${message}`);
  process.exit(1);
}

const argv = process.argv.slice(2);
let outPath = null;
let check = false;
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--out') outPath = resolve(process.cwd(), argv[(i += 1)]);
  else if (argv[i] === '--check') check = true;
  else die(`unknown argument ${argv[i]}`);
}
if (outPath === null) die('--out <path> is required (use --check to hold a committed artifact)');

if (!existsSync(CORPUS_PATH)) die(`corpus not found: ${CORPUS_PATH}`);
const corpusText = readFileSync(CORPUS_PATH, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
let corpus;
try {
  corpus = JSON.parse(corpusText);
} catch {
  die('corpus is not valid JSON');
}
if (corpus.schema !== 'liveness-corpus/v1') die('corpus has wrong schema');

function recompute() {
  const cases = [];
  for (const entry of corpus.cases) {
    const fixture = corpus.fixtures[entry.fixture];
    if (fixture === undefined) die(`case ${entry.id}: unknown fixture ${entry.fixture}`);
    const fixturePath = resolve(process.cwd(), fixture.path);
    if (!existsSync(fixturePath)) die(`case ${entry.id}: fixture not found ${fixture.path}`);
    const source = readFileSync(fixturePath, 'utf8');
    const sourceSha = createHash('sha256').update(source).digest('hex');
    if (sourceSha !== fixture.sha256) die(`case ${entry.id}: fixture sha256 drifted`);

    const replaySource =
      entry.replayEdit === undefined
        ? undefined
        : source.replace(entry.replayEdit.from, entry.replayEdit.to);
    if (entry.replayEdit !== undefined && replaySource === source) {
      die(`case ${entry.id}: replayEdit did not change the fixture`);
    }

    const extracted = extractFsm({
      name: entry.input.machine,
      file: entry.input.file,
      source,
      initial: entry.input.initial,
      invariants: [],
    });
    const verdict = verifyLiveness({
      extracted,
      replaySource: replaySource ?? source,
      terminals: entry.input.terminals,
    });

    const hand = entry.hand;
    if (verdict.kind !== hand.kind) {
      die(`case ${entry.id}: kind ${verdict.kind} differs from hand ${hand.kind}`);
    }
    if (verdict.kind === 'confirmed-liveness-finding') {
      if (verdict.trap !== hand.trap)
        die(`case ${entry.id}: trap ${verdict.trap} differs from hand ${hand.trap}`);
      if (JSON.stringify(verdict.counterexample) !== JSON.stringify(hand.counterexample)) {
        die(`case ${entry.id}: counterexample differs from hand`);
      }
      const texts = verdict.groundedHops.map((h) => h.anchor.text).join('\n');
      if (!texts.includes(hand.replayContains)) die(`case ${entry.id}: replay text not grounded`);
    }
    if (verdict.kind === 'holds' && verdict.reachableCount !== hand.reachableCount) {
      die(
        `case ${entry.id}: reachableCount ${verdict.reachableCount} differs from hand ${hand.reachableCount}`,
      );
    }
    if (verdict.kind === 'model-false-positive') {
      if (
        JSON.stringify([verdict.brokenHop.from, verdict.brokenHop.to]) !==
        JSON.stringify(hand.brokenHop)
      ) {
        die(`case ${entry.id}: brokenHop differs from hand`);
      }
    }
    cases.push({ id: entry.id, kind: verdict.kind, verdict });
  }
  return {
    schema: 'formal-liveness/v1',
    corpusSha,
    toolName: corpus.toolName,
    toolVersion: corpus.toolVersion,
    cases,
  };
}

const artifact = recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  const committed = readFileSync(outPath, 'utf8');
  if (committed !== text) die('committed artifact differs from recomputation');
  console.log(
    `LIVENESS-GATE check green: ${artifact.cases.length} cases, ${corpusSha.slice(0, 12)}`,
  );
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(
    `LIVENESS-GATE out green: wrote ${outPath} (${artifact.cases.length} cases, ${corpusSha.slice(0, 12)})`,
  );
}
