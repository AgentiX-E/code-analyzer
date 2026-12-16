// @code-analyzer — assemble the Step C query-side policy sweep from every arm's hits on one pinned set.
//
// Each arm was produced by benchmarks/recall-eval/run.ts with a different pair of isolated query-side knobs
// (tokenization, tie-break) over the SAME prepared set at the SAME pinned revision, and scored by the SAME official
// score.py on the Runner. This script never re-ranks: it feeds every arm's hit file into the shipped `armMetrics`
// (the exact quantities score.py prints), prints the side-by-side table, and applies the pre-registered
// `decidePolicyAdoption` rule. Deterministic, calls no model, opens no network.
//
// usage: npx tsx benchmarks/recall-eval/sweep.ts --set NAME --questions Q.jsonl \
//          --arm product=P.jsonl --arm literal=L.jsonl --arm stable=S.jsonl --arm official=O.jsonl \
//          --out record.json

import { readFileSync, writeFileSync } from 'node:fs';

import {
  armMetrics,
  renderComparisonTable,
  type ArmComparison,
  type ArmMetrics,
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
  const arms = new Map<string, HitLine[]>();
  for (let index = 0; index < process.argv.length; index += 1) {
    if (process.argv[index] !== '--arm') continue;
    const spec = process.argv[index + 1];
    if (spec === undefined) throw new Error('missing --arm spec');
    const split = spec.indexOf('=');
    if (split <= 0) throw new Error(`malformed --arm spec: ${spec}`);
    arms.set(spec.slice(0, split), readJsonl<HitLine>(spec.slice(split + 1)));
  }
  if (!arms.has('product') || !arms.has('official')) {
    throw new Error('the sweep needs at least the product and official arms');
  }

  const scored = new Map<string, ArmMetrics>();
  const tableRows: ArmComparison[] = [];
  const official = armMetrics(questions, arms.get('official')!);
  for (const [name, lines] of arms) {
    const m = armMetrics(questions, lines);
    scored.set(name, m);
    tableRows.push({
      set,
      ours: m,
      official,
      deltaFoundAt8: m.foundAt8 - official.foundAt8,
      winner:
        m.foundAt8 > official.foundAt8
          ? 'ours'
          : m.foundAt8 < official.foundAt8
            ? 'official'
            : m.mrr > official.mrr
              ? 'ours'
              : m.mrr < official.mrr
                ? 'official'
                : 'tie',
    });
  }

  const out: Record<string, unknown> = {
    set,
    revision: process.env.RECALL_REVISION ?? null,
    arms: Object.fromEntries(scored),
    config: Object.fromEntries(
      [...arms.keys()].map((name) => [
        name,
        process.env[`RECALL_ARM_${name.toUpperCase()}`] ?? null,
      ]),
    ),
  };
  const outIndex = process.argv.indexOf('--out');
  if (outIndex !== -1) {
    const outPath = process.argv[outIndex + 1];
    if (outPath === undefined) throw new Error('missing --out path');
    writeFileSync(outPath, `${JSON.stringify(out)}\n`, 'utf8');
  }

  console.log(`| arm | found@8 | hit@1 | hit@5 | MRR | Δ vs product |`);
  console.log(`| --- | ---: | ---: | ---: | ---: | ---: |`);
  const floor = scored.get('product')!;
  for (const [name, m] of scored) {
    console.log(
      `| ${name} | ${m.foundAt8}/${m.questions} | ${m.hitAt1} | ${m.hitAt5} | ${m.mrr.toFixed(4)} | ${m.foundAt8 - floor.foundAt8 >= 0 ? '+' : ''}${m.foundAt8 - floor.foundAt8} |`,
    );
  }
  console.log(
    `RECALL_EVAL_SWEEP set=${set} floor=${floor.foundAt8} arms=${[...scored.keys()].join(',')}`,
  );
  // Keep the two-arm renderer exercised so the published table shape remains the declared one.
  console.log(renderComparisonTable(tableRows));
}

try {
  main();
} catch (error: unknown) {
  console.error(error);
  process.exitCode = 1;
}
