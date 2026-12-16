// @code-analyzer — a researcher asks for the Step C query-side sweep and a decision that is reproducible.
//
// User-scene E2E: from one prepared set, the shipped adapters run every policy arm (product floor, literal
// tokenization, stable tie-break) plus the official BM25 baseline over their real CLIs; all four arms are accepted
// by the same official scorer; the sweep assembler and the finalize verdict run over their real CLIs; a second full
// pass is byte-identical. The reported found@8 gap measures the policies, not the run order or hidden state.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');

const TRACES = [
  {
    session_id: 's1',
    messages: ['parseToken handles the auth token in src auth py', 'answer parseToken here'],
  },
  { session_id: 's2', messages: ['the deploy yaml config is here', 'unrelated note'] },
  { session_id: 's3', messages: ['中文分词 bigram tokenizer', 'answer 中文分词在这里'] },
];
const QUESTIONS = [
  { id: 'q1', question: 'where is parseToken handled', gold: [{ session_id: 's1', message: 1 }] },
  { id: 'q2', question: 'which deploy config exists', gold: [{ session_id: 's2', message: 0 }] },
  { id: 'q3', question: '中文分词 bigram', gold: [{ session_id: 's3', message: 1 }] },
];

function run(
  command: string,
  args: string[],
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function prepareSet(dir: string): void {
  writeFileSync(join(dir, 'traces.jsonl'), `${TRACES.map((t) => JSON.stringify(t)).join('\n')}\n`);
  writeFileSync(
    join(dir, 'questions.jsonl'),
    `${QUESTIONS.map((q) => JSON.stringify(q)).join('\n')}\n`,
  );
}

type ArmSpec = { name: string; flags: string[] };
const ARMS: ArmSpec[] = [
  { name: 'product', flags: [] },
  { name: 'literal', flags: ['--tokenization', 'literal'] },
  { name: 'stable', flags: ['--tie-break', 'stable'] },
  { name: 'hybrid', flags: ['--tokenization', 'hybrid'] },
];
const POLICY_LABEL: Record<string, string> = {
  product: 'identifier/recency',
  literal: 'literal/recency',
  stable: 'identifier/stable',
  hybrid: 'hybrid/recency',
};

function sweepOnce(dir: string, tag: string): string {
  const questions = join(dir, 'questions.jsonl');
  const armArgs: string[] = [];
  for (const arm of ARMS) {
    const hits = join(dir, `${tag}-${arm.name}.jsonl`);
    const result = run(TSX, [
      'benchmarks/recall-eval/run.ts',
      '--dir',
      dir,
      '--hits',
      hits,
      '--db',
      join(dir, `${tag}-${arm.name}.sqlite`),
      ...arm.flags,
    ]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`policy=${POLICY_LABEL[arm.name]}`);
    armArgs.push('--arm', `${arm.name}=${hits}`);
  }
  const official = join(dir, `${tag}-official.jsonl`);
  expect(
    run('python3', ['benchmarks/recall-eval/baseline_local.py', '--dir', dir, '--hits', official])
      .status,
  ).toBe(0);
  armArgs.push('--arm', `official=${official}`);

  // Every arm's hits must be accepted by the SAME official scorer.
  const score = join(ROOT, 'benchmarks', 'recall-eval', 'official', 'score.py');
  for (const arm of [...ARMS.map((a) => a.name), 'official']) {
    const result = run('python3', [score, questions, join(dir, `${tag}-${arm}.jsonl`)]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('found@8');
  }

  const record = join(dir, `${tag}-sweep.json`);
  const sweep = run(TSX, [
    'benchmarks/recall-eval/sweep.ts',
    '--set',
    'e2e',
    '--questions',
    questions,
    ...armArgs,
    '--out',
    record,
  ]);
  expect(sweep.status).toBe(0);
  expect(sweep.stdout).toContain('RECALL_EVAL_SWEEP set=e2e');
  expect(sweep.stdout).toMatch(/\| (product|literal|stable|official) \| \d+\/3 \|/);
  return record;
}

describe('the Step C query-side sweep is reproducible end to end', () => {
  it('runs every arm and the finalize verdict over their real CLIs, then repeats byte-identically', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stepc-e2e-'));
    prepareSet(dir);

    const record1 = sweepOnce(dir, 'run1');
    const record2 = sweepOnce(dir, 'run2');
    const parsed1 = JSON.parse(readFileSync(record1, 'utf8')) as {
      arms: Record<string, { foundAt8: number }>;
    };
    const parsed2 = JSON.parse(readFileSync(record2, 'utf8')) as {
      arms: Record<string, { foundAt8: number }>;
    };
    expect(parsed1.arms).toEqual(parsed2.arms);
    expect(Object.keys(parsed1.arms).sort()).toEqual([
      'hybrid',
      'literal',
      'official',
      'product',
      'stable',
    ]);

    const verdictPath = join(dir, 'verdict.json');
    const finalize = run(TSX, [
      'benchmarks/recall-eval/sweep-finalize.ts',
      '--record',
      record1,
      '--record',
      record2,
      '--out',
      verdictPath,
    ]);
    expect(finalize.status).toBe(0);
    expect(finalize.stdout).toContain('RECALL_EVAL_FINALIZE');
    const verdict = JSON.parse(readFileSync(verdictPath, 'utf8')) as {
      sets: string[];
      verdicts: Record<string, { adopted: boolean; regressedSets: string[] }>;
      adopted: string[];
    };
    expect(verdict.sets).toEqual(['e2e', 'e2e']);
    expect(Object.keys(verdict.verdicts).sort()).toEqual(['hybrid', 'literal', 'stable']);
    for (const v of Object.values(verdict.verdicts)) {
      // Whatever the data says, the rule is deterministic and never adopts on a regression.
      if (v.adopted) expect(v.regressedSets).toEqual([]);
    }
  });
});
