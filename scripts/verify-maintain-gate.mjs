#!/usr/bin/env node
/**
 * Verification maintenance gate — a moved or removed source anchor blocks the sync marker.
 * $0: no LLM, no network, no secret.
 *
 *   pnpm exec tsx scripts/verify-maintain-gate.mjs --out benchmarks/verify-maintain.json [--check]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { maintain, nextSyncMarker } from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-maintain/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-maintain.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-MAINTAIN-GATE: ${message}`);
  process.exit(1);
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-maintain-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-maintain-corpus/v1') die('wrong corpus schema');

function recompute() {
  const cases = corpus.cases.map((entry) => {
    const verdict = maintain(entry.before, entry.after, corpus.anchors);
    if (verdict.status !== entry.expectStatus) {
      die(`case ${entry.id}: status ${verdict.status}, expected ${entry.expectStatus}`);
    }
    const marker = nextSyncMarker('old', verdict, 'next');
    if (marker !== entry.expectMarker) {
      die(`case ${entry.id}: marker ${marker}, expected ${entry.expectMarker}`);
    }
    return { id: entry.id, status: verdict.status, broken: verdict.broken.length, marker };
  });
  if (cases.filter((c) => c.broken > 0 && c.marker !== 'old').length > 0) {
    die('a broken anchor advanced the sync marker');
  }
  return { schema: SCHEMA, corpusSha, cases };
}

const artifact = recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== text) die('committed artifact drifted from recomputation');
  console.log(`VERIFY-MAINTAIN-GATE check green: ${artifact.cases.length} drift cases`);
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(`VERIFY-MAINTAIN-GATE wrote ${artifact.cases.length} cases`);
}
