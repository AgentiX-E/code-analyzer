#!/usr/bin/env node
/**
 * Verification trust gate — recomputes the accepted spec and every forbidden proof hole from a
 * pinned corpus. $0: no LLM, no network, no secret.
 *
 *   pnpm exec tsx scripts/verify-trust-gate.mjs --out benchmarks/verify-trust.json [--check]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { trustGate } from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-trust/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-trust.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-TRUST-GATE: ${message}`);
  process.exit(1);
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-trust-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-trust-corpus/v1') die('wrong corpus schema');

function recompute() {
  const cases = corpus.cases.map((entry) => {
    const verdict = trustGate({
      specText: entry.specText,
      sourceHash: entry.sourceHash,
      releaseHash: entry.releaseHash,
      trustedNotes: entry.trustedNotes,
    });
    if (verdict.ok !== entry.expect.ok)
      die(`case ${entry.id}: ok=${verdict.ok}, expected ${entry.expect.ok}`);
    if (JSON.stringify(verdict.violations) !== JSON.stringify(entry.expect.violations)) {
      die(
        `case ${entry.id}: violations ${JSON.stringify(verdict.violations)} differ from expected`,
      );
    }
    return { id: entry.id, ok: verdict.ok, violations: verdict.violations };
  });
  const rejected = cases.filter((c) => !c.ok).length;
  if (rejected < 7) die(`expected at least seven rejected controls, saw ${rejected}`);
  return { schema: SCHEMA, corpusSha, cases, rejected };
}

const artifact = recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== text) die('committed artifact drifted from recomputation');
  console.log(
    `VERIFY-TRUST-GATE check green: ${artifact.cases.length} cases, ${artifact.rejected} rejected`,
  );
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(
    `VERIFY-TRUST-GATE wrote ${artifact.cases.length} cases, ${artifact.rejected} rejected`,
  );
}
