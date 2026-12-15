// @code-analyzer — the recall-eval adapter is exercised on a fixture with the shape the official set has.
//
// **The official dataset is fetched by its workflow**, not committed; this test holds the adapter's contract:
// messages keep their index (including an empty one), every question produces one hits line containing only
// `{session_id, message}` references, the reply carries a measured character count, and the prepared offsets are
// the ones `gold` names. A Python check reads the same `text_of` the official baseline indexes.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..', '..');
const SCRATCH = mkdtempSync(join(tmpdir(), 'recall-eval-adapter-'));

afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));

function writeFixture(): void {
  const traces = [
    {
      session_id: 's1',
      messages: [
        'please check parse token in auth',
        'read\nsrc/auth.py',
        'the answer is about parse token in auth',
        '',
      ],
    },
    {
      session_id: 's2',
      messages: [
        'please check deploy yaml config',
        'read\nsrc/auth.py',
        'the answer is about deploy yaml config',
        '',
      ],
    },
  ];
  writeFileSync(
    join(SCRATCH, 'traces.jsonl'),
    `${traces.map((trace) => JSON.stringify(trace)).join('\n')}\n`,
    'utf8',
  );
  writeFileSync(
    join(SCRATCH, 'questions.jsonl'),
    `${[
      {
        id: 'q1',
        kind: 'investigation',
        question: 'where is token parsed',
        gold: [{ session_id: 's1', message: 2 }],
      },
      {
        id: 'q2',
        kind: 'decision',
        question: 'which deploy config exists',
        gold: [{ session_id: 's2', message: 0 }],
      },
    ]
      .map((question) => JSON.stringify(question))
      .join('\n')}\n`,
    'utf8',
  );
}

describe('the recall-eval adapter measures the product memory', () => {
  it('keeps message indices, emits official hit lines and reports measured counts', () => {
    writeFixture();
    const hitsPath = join(SCRATCH, 'hits.jsonl');
    const run = spawnSync(
      'npx',
      [
        'tsx',
        'benchmarks/recall-eval/run.ts',
        '--dir',
        SCRATCH,
        '--hits',
        hitsPath,
        '--db',
        join(SCRATCH, 'memory.sqlite'),
      ],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('RECALL_EVAL ran sessions=2 messages=8 questions=2');

    const lines = readFileSync(hitsPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: string; hits: unknown[][]; chars: number });
    expect(lines).toHaveLength(2);
    const first = lines.find((line) => line.id === 'q1');
    expect(first?.hits[0]).toEqual([{ session_id: 's1', message: 2 }]);
    expect(first?.chars).toBeGreaterThan(0);
    for (const line of lines) {
      for (const hit of line.hits) {
        expect(hit).toHaveLength(1);
        expect(hit[0]).toEqual({
          session_id: expect.any(String),
          message: expect.any(Number),
        });
      }
    }
    // The empty fourth message is never returned as a hit, and no hit points past the message list.
    const referenced = lines.flatMap((line) =>
      line.hits.map((hit) => hit[0] as { message: number }),
    );
    expect(referenced.some((hit) => hit.message === 3)).toBe(false);
    expect(referenced.every((hit) => hit.message >= 0 && hit.message <= 3)).toBe(true);
  }, 30_000);

  it('prepares the same message text the official baseline indexes', () => {
    const script = [
      'import json, sys',
      `sys.path.insert(0, ${JSON.stringify(join(ROOT, 'benchmarks', 'recall-eval'))})`,
      'import prepare',
      'message = {',
      '  "reasoning_content": "why",',
      '  "content": "answer",',
      '  "tool_calls": [{"function": {"name": "read", "arguments": json.dumps({"path": "a.py"})}}],',
      '}',
      'print(json.dumps({"text": prepare.text_of(message), "sets": sorted(prepare.SETS)}))',
    ].join('\n');
    const result = spawnSync('python3', ['-c', script], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout.trim()) as { text: string; sets: string[] };
    expect(parsed.text).toContain('why');
    expect(parsed.text).toContain('answer');
    expect(parsed.text).toContain('read');
    expect(parsed.text).toContain('a.py');
    expect(parsed.sets).toEqual([
      'funes-memory',
      'sharegpt-en',
      'sharegpt-zh',
      'swe-chat-pt',
      'swe-chat-zh',
      'thomasmustier-pi-sessions',
    ]);
  });
});
