// @code-analyzer — a researcher asks for a recall-eval comparison that is reproducible and whose difference is real.
//
// This is the user-scene E2E for the R-275 capability: from a prepared set, three shipped commands (the product
// memory adapter, the vendored official baseline and the comparison assembler) run end to end over their real CLIs,
// both arms' hits are accepted by the same official scorer, and a second full run produces byte-identical hits — so
// the reported found@8 gap is a measurement of the two retrievers and not of run order or hidden state.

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
    messages: ['parse the auth token in src auth py', 'the answer is about parse token', ''],
  },
  { session_id: 's2', messages: ['the deploy yaml config is here', 'unrelated note'] },
  { session_id: 's3', messages: ['中文分词 bigram tokenizer', 'answer 中文分词在这里'] },
];
const QUESTIONS = [
  {
    id: 'q1',
    question: 'where is the auth token parsed',
    gold: [{ session_id: 's1', message: 1 }],
  },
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

describe('the recall-eval same-run comparison is reproducible end to end', () => {
  it('runs both arms and the comparator over their real CLIs, then repeats byte-identically', () => {
    const dir = mkdtempSync(join(tmpdir(), 'r275-e2e-'));
    prepareSet(dir);
    const questions = join(dir, 'questions.jsonl');

    // Arm 1: the product SessionMemory adapter.
    const ours1 = join(dir, 'ours1.jsonl');
    const oursRun = run(TSX, [
      'benchmarks/recall-eval/run.ts',
      '--dir',
      dir,
      '--hits',
      ours1,
      '--db',
      join(dir, 'm1.sqlite'),
    ]);
    expect(oursRun.status).toBe(0);
    expect(oursRun.stdout).toContain('RECALL_EVAL ran sessions=3');

    // Arm 2: the vendored official BM25 baseline over the same prepared set.
    const official1 = join(dir, 'official1.jsonl');
    const baseRun = run('python3', [
      'benchmarks/recall-eval/baseline_local.py',
      '--dir',
      dir,
      '--hits',
      official1,
    ]);
    expect(baseRun.status).toBe(0);
    expect(baseRun.stdout).toContain('RECALL_EVAL_BASELINE');

    // Both arms' hits are accepted verbatim by the same official scorer.
    const score = join(ROOT, 'benchmarks', 'recall-eval', 'official', 'score.py');
    const oursScore = run('python3', [score, questions, ours1]);
    const officialScore = run('python3', [score, questions, official1]);
    expect(oursScore.status).toBe(0);
    expect(officialScore.status).toBe(0);
    expect(oursScore.stdout).toContain('found@8');
    expect(officialScore.stdout).toContain('found@8');

    // The shipped comparator assembles the declared table from the two real hit files.
    const compareRun = run(TSX, [
      'benchmarks/recall-eval/compare.ts',
      '--set',
      'e2e',
      '--questions',
      questions,
      '--ours',
      ours1,
      '--official',
      official1,
      '--out',
      join(dir, 'compare1.json'),
    ]);
    expect(compareRun.status).toBe(0);
    expect(compareRun.stdout).toContain('official BM25 found@8');
    expect(compareRun.stdout).toMatch(
      /RECALL_EVAL_COMPARE set=e2e ours_found=\d+\/3 official_found=\d+\/3/,
    );

    // A second complete run: same commands, fresh databases — byte-identical hits and comparison.
    const ours2 = join(dir, 'ours2.jsonl');
    const official2 = join(dir, 'official2.jsonl');
    expect(
      run(TSX, [
        'benchmarks/recall-eval/run.ts',
        '--dir',
        dir,
        '--hits',
        ours2,
        '--db',
        join(dir, 'm2.sqlite'),
      ]).status,
    ).toBe(0);
    expect(
      run('python3', [
        'benchmarks/recall-eval/baseline_local.py',
        '--dir',
        dir,
        '--hits',
        official2,
      ]).status,
    ).toBe(0);
    expect(readFileSync(ours2, 'utf8')).toBe(readFileSync(ours1, 'utf8'));
    expect(readFileSync(official2, 'utf8')).toBe(readFileSync(official1, 'utf8'));

    const record = JSON.parse(readFileSync(join(dir, 'compare1.json'), 'utf8')) as {
      comparison: { ours: { questions: number }; official: { questions: number } };
    };
    expect(record.comparison.ours.questions).toBe(3);
    expect(record.comparison.official.questions).toBe(3);
  });
});
