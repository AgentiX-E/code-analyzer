// @code-analyzer — the recall-eval adapter that runs the product's own SessionMemory.
//
// **What is measured is the class the MCP tool uses**, not a second retriever written for the benchmark:
// every transcript message becomes one turn in a code session (its ordinal is the message index `gold`
// uses), each question is asked once verbatim, and the first eight recalled turns are mapped back to
// `{session_id, message}` lines the official `score.py` reads. No model is called.
//
// usage: npx tsx benchmarks/recall-eval/run.ts --dir <prepared set> --hits <hits.jsonl> [--db <path>]

import { createReadStream, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import {
  SessionMemory,
  type RecallPolicy,
  type RecallTieBreak,
  type RecallTokenization,
} from '../../packages/infra/src/memory/session-memory.js';

interface TraceLine {
  readonly session_id: string;
  readonly messages: readonly string[];
}

interface QuestionLine {
  readonly id: string;
  readonly question: string;
}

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

async function main(): Promise<void> {
  const dir = argument('--dir');
  const hitsPath = argument('--hits');
  const db = process.argv.includes('--db') ? argument('--db') : join(dir, 'memory.sqlite');
  // Step C arms are two isolated query-side knobs. Absent flags reproduce the R-275 product floor exactly, so
  // existing callers and the official-baseline comparison are byte-identical; only an explicit sweep sets them.
  const tokenization = process.argv.includes('--tokenization')
    ? (argument('--tokenization') as RecallTokenization)
    : 'identifier';
  const tieBreak = process.argv.includes('--tie-break')
    ? (argument('--tie-break') as RecallTieBreak)
    : 'recency';
  const policy: RecallPolicy = { tokenization, tieBreak };
  if (existsSync(db)) rmSync(db);
  const tracesPath = join(dir, 'traces.jsonl');
  const questionsPath = join(dir, 'questions.jsonl');
  const memory = await SessionMemory.open({ path: db, cortexRoot: null, policy });

  const ingestStarted = Date.now();
  let sessions = 0;
  let messages = 0;
  const lines = createInterface({
    input: createReadStream(tracesPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (line.trim() === '') continue;
    const trace = JSON.parse(line) as TraceLine;
    await memory.remember('code', trace.session_id, trace.messages);
    sessions += 1;
    messages += trace.messages.length;
    if (sessions % 100 === 0) {
      console.error(`ingested ${String(sessions)} sessions / ${String(messages)} messages`);
    }
  }
  const ingestMs = Date.now() - ingestStarted;

  const questions = readJsonl<QuestionLine>(questionsPath);
  const queryStarted = Date.now();
  const out: string[] = [];
  for (const question of questions) {
    const recalled = await memory.recall(question.question, { kind: 'code', limit: 8 });
    const hits = recalled.map((turn) => [{ session_id: turn.sessionId, message: turn.ordinal }]);
    const chars = recalled.reduce((total, turn) => total + turn.text.length, 0);
    out.push(JSON.stringify({ id: question.id, hits, chars }));
  }
  const queryMs = Date.now() - queryStarted;
  writeFileSync(hitsPath, `${out.join('\n')}\n`, 'utf8');
  await memory.close();
  console.log(
    `RECALL_EVAL ran sessions=${String(sessions)} messages=${String(messages)} ` +
      `questions=${String(questions.length)} ingest_ms=${String(ingestMs)} query_ms=${queryMs} ` +
      `policy=${tokenization}/${tieBreak}`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
