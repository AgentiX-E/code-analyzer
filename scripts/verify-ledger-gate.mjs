#!/usr/bin/env node
/**
 * Verification ledger gate — a green rerun writes `formally-verified`; a non-zero exit is refused.
 * $0: no LLM, no network, no secret.
 *
 *   pnpm exec tsx scripts/verify-ledger-gate.mjs --out benchmarks/verify-ledger.json [--check]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { VerdictLedger } from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-ledger/v1';
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-ledger.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-LEDGER-GATE: ${message}`);
  process.exit(1);
}

const corpusPath = resolve(process.cwd(), 'benchmarks/verify-ledger-corpus.json');
if (!existsSync(corpusPath)) die(`corpus not found: ${corpusPath}`);
const corpusText = readFileSync(corpusPath, 'utf8');
const corpusSha = createHash('sha256').update(corpusText).digest('hex');
const corpus = JSON.parse(corpusText);
if (corpus.schema !== 'verify-ledger-corpus/v1') die('wrong corpus schema');

function recompute() {
  const ledger = new VerdictLedger();
  for (const row of corpus.rows) ledger.append(row);
  const rejected = [];
  for (const row of corpus.rejected) {
    let refused = false;
    try {
      ledger.append(row);
    } catch {
      refused = true;
    }
    if (!refused) die(`rejected row ${row.obligationId} was accepted`);
    rejected.push({ obligationId: row.obligationId, refused });
  }
  if (ledger.count('formally-verified') !== 1) die('expected exactly one formally-verified row');
  if (ledger.count('timeout') !== 1) die('expected timeout to stay a distinct status');
  return {
    schema: SCHEMA,
    corpusSha,
    rows: ledger.rows().map((line) => JSON.parse(line)),
    counts: {
      verified: ledger.count('formally-verified'),
      timeout: ledger.count('timeout'),
      skipped: ledger.count('skipped'),
    },
    rejected,
  };
}

const artifact = recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== text) die('committed artifact drifted from recomputation');
  console.log(
    `VERIFY-LEDGER-GATE check green: ${artifact.rows.length} rows, ${artifact.rejected.length} rejected positive row`,
  );
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(
    `VERIFY-LEDGER-GATE wrote ${artifact.rows.length} rows, ${artifact.rejected.length} rejected`,
  );
}
