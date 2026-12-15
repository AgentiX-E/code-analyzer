// @code-analyzer — acceptance for the recall-eval official-baseline comparison harness.
//
// Two claims are measured here, both offline and with no model. First, `baseline_local.py` reuses the vendored
// official `baseline.Retriever` and `score.py` verbatim, so its index and BM25 hits equal the official algorithm's
// on the same prepared trace. Second, the production `armMetrics` computes exactly the numbers the official
// `score.py` prints, so the shipped comparator and the authority agree. The Hub data is resolved by the workflow,
// never here; this test holds only a local fixture.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  armMetrics,
  type HitLine,
  type Question,
} from '../../../packages/infra/src/memory/recall-comparison.js';

const ROOT = join(__dirname, '..', '..', '..');

const TRACES = [
  {
    session_id: 's1',
    messages: ['please parse the auth token in src auth py', 'the answer is about parse token', ''],
  },
  { session_id: 's2', messages: ['deploy yaml config is here', 'unrelated note'] },
  { session_id: 's3', messages: ['tokenizer bigram of chinese characters', '中文分词答案在这里'] },
];
const QUESTIONS: Question[] = [
  { id: 'q1', gold: [{ session_id: 's1', message: 1 }] },
  { id: 'q2', gold: [{ session_id: 's2', message: 0 }] },
  { id: 'q3', gold: [{ session_id: 's3', message: 1 }] },
];
const PROMPTS = [
  'where is the auth token parsed',
  'which deploy config exists',
  '中文分词 bigram',
] as const;

// Reads the fixture files written by the test, runs the official algorithm via baseline_local, and reports both
// the equivalence check and the official scorer's numbers plus the raw hits for the production comparator.
const SCRIPT = `
import json, os, sys, types
root = os.getcwd()
# baseline.py imports pyarrow and huggingface_hub at module scope for its Parquet path, which this
# FTS5-only test does not use. Stub them so the vendored official Retriever/tokens load with the stdlib alone.
sys.modules.setdefault('pyarrow', types.ModuleType('pyarrow'))
parquet = types.ModuleType('pyarrow.parquet'); parquet.read_table = lambda *a, **k: None
sys.modules.setdefault('pyarrow.parquet', parquet)
hub = types.ModuleType('huggingface_hub'); hub.hf_hub_download = lambda *a, **k: None
sys.modules.setdefault('huggingface_hub', hub)
sys.path.insert(0, os.path.join(root, 'benchmarks', 'recall-eval', 'official'))
sys.path.insert(0, os.path.join(root, 'benchmarks', 'recall-eval'))
import baseline, score, baseline_local
d = ${JSON.stringify('__DIR__')}

traces = [json.loads(x) for x in open(os.path.join(d, 'traces.jsonl'), encoding='utf-8') if x.strip()]
questions = [json.loads(x) for x in open(os.path.join(d, 'questions.jsonl'), encoding='utf-8') if x.strip()]

official_db = baseline.Retriever(os.path.join(d, 'official.sqlite'))
for t in traces:
    official_db.add(t['session_id'], [{'content': text} for text in t['messages']])
official = {}
for q in questions:
    official[q['id']] = [list(row) for row in official_db.search(q['question'], score.K)]

local_db, indexed = baseline_local.index_traces(os.path.join(d, 'traces.jsonl'), os.path.join(d, 'local.sqlite'))
locale = baseline_local.bm25_hits(local_db, questions)
equivalent = {k: [list(x) for x in v] for k, v in locale.items()} == official

hits_path = os.path.join(d, 'hits.jsonl')
baseline_local.write_hits(hits_path, questions, locale)
loaded = score.load_questions(os.path.join(d, 'questions.jsonl'))
lines = score.load_hits(hits_path, loaded)
ranks = {q['id']: score.rank(lines[q['id']]['hits'], q['gold']) for q in loaded}
found = [r for r in ranks.values() if r is not None]
print(json.dumps({
    'equivalent': equivalent,
    'indexed': indexed,
    'questions': len(loaded),
    'hitAt1': sum(r < 1 for r in found),
    'hitAt5': sum(r < 5 for r in found),
    'foundAt8': len(found),
    'mrr': sum(1 / (r + 1) for r in found) / len(ranks),
    'lines': [{'id': q['id'], 'hits': lines[q['id']]['hits'], 'chars': lines[q['id']]['chars']} for q in loaded],
}, ensure_ascii=False))
`;

describe('recall-eval official baseline comparison harness', () => {
  it('reuses the official algorithm verbatim and agrees with the production comparator', () => {
    const dir = mkdtempSync(join(tmpdir(), 'r275-baseline-'));
    writeFileSync(
      join(dir, 'traces.jsonl'),
      `${TRACES.map((t) => JSON.stringify(t)).join('\n')}\n`,
    );
    const questionFile = QUESTIONS.map((q, i) => ({
      ...q,
      question: PROMPTS[i],
    }));
    writeFileSync(
      join(dir, 'questions.jsonl'),
      `${questionFile.map((q) => JSON.stringify(q)).join('\n')}\n`,
    );

    const result = spawnSync('python3', ['-c', SCRIPT.replace('__DIR__', dir)], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    if (result.status !== 0) throw new Error(`python failed: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim().split('\n').pop() as string) as {
      equivalent: boolean;
      indexed: number;
      questions: number;
      hitAt1: number;
      hitAt5: number;
      foundAt8: number;
      mrr: number;
      lines: HitLine[];
    };

    expect(out.equivalent).toBe(true);
    expect(out.indexed).toBe(6); // two empty messages skipped by the official add()
    expect(out.questions).toBe(3);

    const ours = armMetrics(QUESTIONS, out.lines);
    expect(ours.hitAt1).toBe(out.hitAt1);
    expect(ours.hitAt5).toBe(out.hitAt5);
    expect(ours.foundAt8).toBe(out.foundAt8);
    expect(ours.mrr).toBeCloseTo(out.mrr, 6);
  });
});
