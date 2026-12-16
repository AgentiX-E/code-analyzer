// @code-analyzer — aggregate the Step C per-set sweep records into one pre-registered adoption verdict.
//
// Each set's sweep record (written by sweep.ts on the Runner at one pinned revision) holds the same six official
// arms' `armMetrics`, scored through one scorer. This script feeds them into the shipped `decidePolicyAdoption` for
// every candidate arm against the product floor and prints the machine-readable verdict. No re-ranking, no model,
// no network — the rule is identical on a laptop and on the Runner.
//
// usage: npx tsx benchmarks/recall-eval/sweep-finalize.ts --record R.json [--record R.json ...] --out verdict.json

import { readFileSync, writeFileSync } from 'node:fs';

import {
  decidePolicyAdoption,
  type ArmMetrics,
  type PolicyAdoption,
  type PolicySetResult,
} from '../../packages/infra/src/memory/recall-comparison.js';

interface SweepRecord {
  readonly set: string;
  readonly revision: string | null;
  readonly arms: Readonly<Record<string, ArmMetrics>>;
  readonly config: Readonly<Record<string, string | null>> | undefined;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function main(): void {
  const paths: string[] = [];
  for (let index = 0; index < process.argv.length; index += 1) {
    if (process.argv[index] === '--record') {
      const value = process.argv[index + 1];
      if (value === undefined) throw new Error('missing --record path');
      paths.push(value);
    }
  }
  if (paths.length === 0) throw new Error('at least one --record is required');
  const records = paths.map((path) => readJson<SweepRecord>(path));
  const rows: PolicySetResult[] = records.map(({ set, arms }) => ({ set, arms }));
  const floor = 'product';
  const candidates = [...new Set(records.flatMap((record) => Object.keys(record.arms)))].filter(
    (name) => name !== floor && name !== 'official',
  );
  const verdicts: Record<string, PolicyAdoption> = {};
  for (const candidate of candidates) {
    verdicts[candidate] = decidePolicyAdoption(rows, floor, candidate);
  }

  const out: Record<string, unknown> = {
    revision: records[0]?.revision ?? null,
    sets: records.map((record) => record.set),
    config: records[0]?.config ?? {},
    floor,
    verdicts,
    adopted: Object.entries(verdicts)
      .filter(([, verdict]) => verdict.adopted)
      .map(([name]) => name),
  };
  writeFileSync(argument('--out'), `${JSON.stringify(out, null, 2)}\n`, 'utf8');

  console.log('| candidate | found@8 | floor | Δ | regressed sets | adopted |');
  console.log('| --- | ---: | ---: | ---: | --- | --- |');
  for (const [candidate, verdict] of Object.entries(verdicts)) {
    console.log(
      `| ${candidate} | ${verdict.candidateFoundAt8} | ${verdict.defaultFoundAt8} | ` +
        `${verdict.candidateFoundAt8 - verdict.defaultFoundAt8 >= 0 ? '+' : ''}${verdict.candidateFoundAt8 - verdict.defaultFoundAt8} | ` +
        `${verdict.regressedSets.join(', ') || 'none'} | ${verdict.adopted} |`,
    );
  }
  console.log(`RECALL_EVAL_FINALIZE adopted=${out.adopted.join(',') || 'none'}`);
}

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index === -1 ? undefined : process.argv[index + 1];
  if (value === undefined) throw new Error(`missing ${name}`);
  return value;
}

try {
  main();
} catch (error: unknown) {
  console.error(error);
  process.exitCode = 1;
}
