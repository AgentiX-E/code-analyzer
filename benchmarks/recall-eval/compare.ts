// @code-analyzer — assemble the same-run recall-eval comparison from the two arms' hits.
//
// Both arms are scored by the same vendored official score.py in the workflow; this script feeds their hit files
// and the question file into the shipped `compareArms` arithmetic and prints one markdown row plus a machine
// readable record. It runs once per set inside the recall-eval matrix job, so the two arms share the same prepared
// data, the same pinned revision and the same scorer — the only variable is the retriever.

// usage: npx tsx benchmarks/recall-eval/compare.ts --set NAME --questions Q.jsonl --ours OUR.jsonl --official OFF.jsonl [--out record.json]

import { readFileSync, writeFileSync } from 'node:fs';

import {
  compareArms,
  renderComparisonTable,
  type ArmComparison,
  type HitLine,
  type Question,
} from '../../packages/infra/src/memory/recall-comparison.js';

function readJsonl<T>(path: string): T[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as T);
}

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index === -1 ? undefined : process.argv[index + 1];
  if (value === undefined) throw new Error(`missing ${name}`);
  return value;
}

function main(): void {
  const set = argument('--set');
  const questions = readJsonl<Question>(argument('--questions'));
  const ours = readJsonl<HitLine>(argument('--ours'));
  const official = readJsonl<HitLine>(argument('--official'));
  const comparison: ArmComparison = compareArms(set, questions, ours, official);

  // Render through the shipped renderer so the table shape is the one the product declares.
  console.log(renderComparisonTable([comparison]));

  const outIndex = process.argv.indexOf('--out');
  if (outIndex !== -1) {
    const outPath = process.argv[outIndex + 1];
    if (outPath === undefined) throw new Error('missing --out path');
    writeFileSync(outPath, `${JSON.stringify({ set, comparison })}\n`, 'utf8');
  }

  const m = comparison.ours;
  const o = comparison.official;
  console.log(
    `RECALL_EVAL_COMPARE set=${set} ours_found=${m.foundAt8}/${m.questions} ` +
      `official_found=${o.foundAt8}/${o.questions} delta=${comparison.deltaFoundAt8} ` +
      `ours_mrr=${m.mrr.toFixed(4)} official_mrr=${o.mrr.toFixed(4)} winner=${comparison.winner}`,
  );
}

try {
  main();
} catch (error: unknown) {
  console.error(error);
  process.exitCode = 1;
}
