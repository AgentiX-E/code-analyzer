#!/usr/bin/env node
/**
 * Verification provisioning gate — a missing or truncated backend artifact is never a pass.
 * $0: no LLM, no network, no secret.
 *
 *   pnpm exec tsx scripts/verify-provision-gate.mjs --out benchmarks/verify-provision.json [--check]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { verifyChecksums } from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-provision/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-provision.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-PROVISION-GATE: ${message}`);
  process.exit(1);
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-provision-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-provision-corpus/v1') die('wrong corpus schema');

function recompute() {
  const cases = corpus.cases.map((entry) => {
    const report = verifyChecksums(corpus.manifest, (name) => entry.present[name]);
    for (const key of ['ok', 'missing', 'mismatched', 'checked']) {
      if (JSON.stringify(report[key]) !== JSON.stringify(entry.expect[key])) {
        die(
          `case ${entry.id}: ${key}=${JSON.stringify(report[key])}, expected ${JSON.stringify(entry.expect[key])}`,
        );
      }
    }
    return { id: entry.id, ...report };
  });
  return { schema: SCHEMA, corpusSha, cases };
}

const artifact = recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== text) die('committed artifact drifted from recomputation');
  console.log(`VERIFY-PROVISION-GATE check green: ${artifact.cases.length} provisioning cases`);
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(`VERIFY-PROVISION-GATE wrote ${artifact.cases.length} cases`);
}
