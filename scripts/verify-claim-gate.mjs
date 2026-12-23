#!/usr/bin/env node
/**
 * Verification claim gate — scans every committed Markdown document (excluding archive/history) for
 * universal claims that outrun the evidence, and proves the gate catches injected over-claims.
 *
 *   pnpm exec tsx scripts/verify-claim-gate.mjs --out benchmarks/verify-claims.json [--check]
 *
 * $0: no LLM, no network, no secret.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { claimGate } from '../packages/verify/src/index.ts';

const SCHEMA = 'verify-claims/v1';
// `.cache` holds the e2e fixed fixtures (`tests/e2e/scratch-root.ts`), which are git-ignored scratch checkouts
// with their own README.md files; scanning them made the gate race the parallel test that writes them.
const SKIP = new Set(['node_modules', '.git', 'dist', 'coverage', 'archive', '.turbo', '.cache']);
const NEGATIVE_CONTROLS = [
  'all supported languages are proven',
  'proven for all supported languages',
  'guarantees zero vulnerabilities',
  '100% sound',
];
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outPath = resolve(
  process.cwd(),
  outIndex >= 0 ? args[outIndex + 1] : 'benchmarks/verify-claims.json',
);
const check = args.includes('--check');

function die(message) {
  console.error(`VERIFY-CLAIM-GATE: ${message}`);
  process.exit(1);
}

function markdownFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...markdownFiles(path));
    else if (name.endsWith('.md')) out.push(path);
  }
  return out.sort();
}

function recompute() {
  const root = process.cwd();
  const files = markdownFiles(root);
  if (files.length < 50) die(`only ${files.length} markdown files scanned; the walk is broken`);
  const scanned = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const hits = claimGate(text);
    if (hits.length > 0) {
      die(`${relative(root, file)} contains forbidden claim(s): ${hits.join(', ')}`);
    }
    scanned.push(relative(root, file).split('\\').join('/'));
  }
  const negative = NEGATIVE_CONTROLS.map((sample) => {
    const hits = claimGate(sample);
    if (hits.length === 0) die(`negative control escaped the gate: ${sample}`);
    return { sample, hits };
  });
  return {
    schema: SCHEMA,
    documentsScanned: scanned.length,
    documents: scanned,
    negativeControls: negative,
  };
}

const artifact = recompute();
const text = `${JSON.stringify(artifact, null, 2)}\n`;
if (check) {
  if (!existsSync(outPath)) die(`artifact not found for --check: ${outPath}`);
  if (readFileSync(outPath, 'utf8') !== text) die('committed artifact drifted from recomputation');
  console.log(
    `VERIFY-CLAIM-GATE check green: ${artifact.documentsScanned} documents, ${artifact.negativeControls.length} negative controls rejected`,
  );
} else {
  writeFileSync(outPath, text, 'utf8');
  console.log(
    `VERIFY-CLAIM-GATE wrote ${artifact.documentsScanned} documents, sha256=${createHash('sha256').update(text).digest('hex').slice(0, 12)}`,
  );
}
