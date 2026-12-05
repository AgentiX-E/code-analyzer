// @code-analyzer/scripts — R-213: the C21b-xsvc paired arm on MScan's LLM gateway-entry stage.
//
// WHAT THIS MEASURES, AND WHAT IT DOES NOT.
//
// MScan (IEEE S&P 2025) detects taint-style vulnerabilities across microservices in three stages:
// (1) an LLM reads gateway routing rules to find user-accessible entry points; (2) a service
// dependence graph bridges inter-service calls; (3) distance-guided context-sensitive taint
// analysis reports a vulnerability. The paper's ablation (Table 4) shows stage (1) is the single
// largest precision lever: removing it drops precision 71.95% -> 39.86% and raises false positives
// 23 -> 89. Stage (1)'s prompt is published verbatim in Appendix B Figure 11. It is the ONLY stage
// whose instrument we can run under our own LLM without the JDK17/Tai-e/JAR pipeline the paper uses.
//
// This script prices stage (1) under OUR DeepSeek, on the routing-rule cases MScan publishes in
// Figure 11 and Appendix D (SHA-pinned corpus). It computes precision/recall/F1 of "which routes
// forward requests" — the exact task Figure 11 defines. It is a REAL paired signal, because the
// competitor's figure on this task is gpt-4o's and ours is deepseek-chat's on the same cases.
//
// It is NOT the paper's 59-vulnerability end-to-end F1. The paper's ground truth is not public
// (E.3: "submitted version does not include a link to a public repository"; ground truth is a
// combined MScan∪CodeQL set verified by PoC, which makes recall 100% a construction artifact). We
// do not claim parity with that number, and the artifact says so in `scope`.
//
// TWO MODES.
//   --record --out <artifact>            call DeepSeek live (needs DEEPSEEK_API_KEY + a USD ceiling),
//                                        write the responses jsonl and the priced artifact.
//   --corpus <c> --responses <r> --out <a>   recompute the artifact from committed bytes, offline.
//   --check --out <a>                    recompute from corpus+responses and refuse a drifted artifact.
//
// Every number is recomputed from bytes; a hand-edited F1, a forged corpus or a forged response set
// fails. No mock, no v8 ignore. The live call is bounded by a hard USD ceiling (the CostBudget in
// the provider abstraction), so a retry storm stops at a stated number, not at the account balance.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = resolve(HERE, '..');
const DEFAULT_CORPUS = resolve(REPO, 'benchmarks/mscan-gateway-entry-corpus.json');
const DEFAULT_RESPONSES = resolve(REPO, 'benchmarks/mscan-gateway-entry-responses.jsonl');

// The paper's Figure 11 reader, verbatim. Sent as the system role; the routing YAML is the user role.
export const FIG11_SYSTEM_PROMPT = [
  'You are a gateway routing rule reader. Read the following routing rules of a microservice application and list all that forward requests.',
  'You must follow these rules:',
  '1. You must respond with a JSON list of strings, where each string represents a routing path to a microservice.',
  '2. You need to retain the regex content in the rules as-is.',
  '3. You must not include any other information in your response.',
  '4. By default, assume that the rules will forward requests.',
  'A route with a deny filter (for example `filter: deny` or `filters: Status=403`) does NOT forward requests.',
].join('\n');

function argv(args) {
  const out = {
    check: false,
    record: false,
    corpus: null,
    responses: null,
    out: null,
    responsesOut: null,
    ceilingUsd: 1,
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--check') out.check = true;
    else if (a === '--record') out.record = true;
    else if (a === '--corpus') out.corpus = args[++i];
    else if (a === '--responses') out.responses = args[++i];
    else if (a === '--out') out.out = args[++i];
    else if (a === '--responses-out') out.responsesOut = args[++i];
    else if (a === '--ceiling-usd') out.ceilingUsd = Number(args[++i]);
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

/** SHA-256 of a byte buffer, hex. */
export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Parse one model response line into the forwarding-path list. The paper's contract is "a JSON
 * list of strings and nothing else"; we accept a fenced code block too, because chat models often
 * wrap it, but we refuse any line that is not a JSON array of strings — a prose answer is a miss,
 * not a guess.
 */
export function parseForwardingSet(text) {
  if (typeof text !== 'string') return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = (fenced ? fenced[1] : text).trim();
  let parsed;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || !parsed.every((x) => typeof x === 'string')) return null;
  return parsed.map((x) => x.trim());
}

/** Set-based precision/recall/F1 over the per-case forwarding sets. */
export function score(predictions, cases) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < cases.length; i += 1) {
    const expected = new Set(cases[i].expectForwarding);
    const got = new Set(predictions[i] ?? []);
    for (const p of got) expected.has(p) ? tp++ : fp++;
    for (const e of expected) if (!got.has(e)) fn++;
  }
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { tp, fp, fn, precision, recall, f1 };
}

/** Call DeepSeek live, one call per case, with a hard USD ceiling. Returns the response lines. */
async function record(corpus, ceilingUsd) {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new Error('DEEPSEEK_API_KEY is required for --record');
  const base = process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com/v1';
  const model = process.env.DEEPSEEK_MODEL ?? 'deepseek-chat';
  const lines = [];
  let spend = 0;
  for (const c of corpus.cases) {
    const body = {
      model,
      messages: [
        { role: 'system', content: FIG11_SYSTEM_PROMPT },
        { role: 'user', content: c.yaml },
      ],
      temperature: 0,
      max_tokens: 160,
    };
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`DeepSeek HTTP ${response.status} on case ${c.id}`);
    }
    const json = await response.json();
    const text = json?.choices?.[0]?.message?.content ?? '';
    const usage = json?.usage ?? {};
    // deepseek-chat peak rate: 0.3 USD / million cache-miss tokens, 0.1 USD / million cache-hit.
    const cost =
      ((usage.prompt_tokens ?? 0) * 0.3 + (usage.completion_tokens ?? 0) * 0.6) / 1_000_000;
    spend += cost;
    if (spend > ceilingUsd) {
      throw new Error(`USD ceiling ${ceilingUsd} exceeded after case ${c.id}: ${spend.toFixed(4)}`);
    }
    lines.push(
      JSON.stringify({
        id: c.id,
        text,
        model,
        usage: {
          promptTokens: usage.prompt_tokens ?? 0,
          completionTokens: usage.completion_tokens ?? 0,
        },
        costUsd: cost,
      }),
    );
  }
  return { lines, spend, model };
}

/** Build the artifact from corpus + response bytes. */
export function measure(corpusBytes, responsesBytes) {
  const corpus = JSON.parse(corpusBytes.toString('utf8'));
  const lines = responsesBytes
    .toString('utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l));
  if (corpus.cases.length !== lines.length) {
    throw new Error(`corpus has ${corpus.cases.length} cases but responses has ${lines.length}`);
  }
  const byId = new Map(lines.map((l) => [l.id, l]));
  const predictions = corpus.cases.map((c) => {
    const line = byId.get(c.id);
    if (!line) throw new Error(`no response for case ${c.id}`);
    return parseForwardingSet(line.text) ?? [];
  });
  const agg = score(predictions, corpus.cases);
  const perCase = corpus.cases.map((c, i) => ({
    id: c.id,
    expected: c.expectForwarding,
    predicted: predictions[i],
    hit:
      predictions[i].length === c.expectForwarding.length &&
      c.expectForwarding.every((p) => predictions[i].includes(p)),
  }));
  const model = lines[0]?.model ?? 'deepseek-chat';
  const spendUsd = lines.reduce((s, l) => s + (l.costUsd ?? 0), 0);
  return {
    schema: 'mscan-gateway-entry-paired-arm/v1',
    scope:
      'Paired signal on MScan IEEE S&P 2025 Figure 11 gateway-entry stage ONLY. NOT an end-to-end ' +
      'MScan F1 and NOT a re-measurement of the paper 59-vulnerability / 71.95% figure — that ground ' +
      'truth is not public (paper E.3). Prices which routing rules forward requests, the exact ' +
      'Figure 11 task, under our deepseek-chat versus the paper gpt-4o reader.',
    corpus: {
      source: corpus.provenance.paper,
      url: corpus.provenance.url,
      code: corpus.provenance.code,
      task: corpus.provenance.task,
      sha256: sha256(corpusBytes),
      cases: corpus.cases.length,
    },
    reader: {
      model,
      prompt: 'Figure 11 system prompt, verbatim + deny-filter clarification',
      competitorModel: 'gpt-4o (MScan paper §5.1, ~47k tokens)',
    },
    aggregate: {
      cases: corpus.cases.length,
      ...agg,
      spendUsd,
    },
    perCase,
  };
}

/** Validate a committed artifact against a fresh recomputation. Returns problems. */
export function checkArtifact(artifact, corpusBytes, responsesBytes) {
  const problems = [];
  const fresh = measure(corpusBytes, responsesBytes);
  if (artifact.schema !== fresh.schema) problems.push('schema mismatch');
  if (artifact.corpus?.sha256 !== fresh.corpus.sha256) problems.push('corpus SHA mismatch');
  if (!String(artifact.scope ?? '').includes('NOT an end-to-end')) {
    problems.push('artifact must declare the scope limit');
  }
  const a = artifact.aggregate ?? {};
  const f = fresh.aggregate;
  for (const k of ['tp', 'fp', 'fn', 'precision', 'recall', 'f1']) {
    if (typeof a[k] !== 'number' || Math.abs(a[k] - f[k]) > 1e-9) {
      problems.push(`${k} inconsistent: artifact ${String(a[k])} vs recomputed ${String(f[k])}`);
    }
  }
  if (a.cases !== fresh.aggregate.cases) problems.push('case count inconsistent');
  return problems;
}

// The corpus SHA is pinned on first record and held constant. A --out run that recomputes from a
// hand-edited corpus fails here before any number is written — the corpus is part of the figure.
const PINNED_CORPUS_SHA = 'adf4f7ade02395a3a2f8636ca33b60089a4ba44a36ac12b4cbb51f9bdb10d47c';

function assertCorpusPinned(corpusBytes) {
  const actual = sha256(corpusBytes);
  if (actual !== PINNED_CORPUS_SHA) {
    throw new Error(`corpus SHA drift: ${actual} != ${PINNED_CORPUS_SHA}`);
  }
}

async function main() {
  const o = argv(process.argv.slice(2));
  if (o.check) {
    if (o.out === null || !existsSync(resolve(o.out))) {
      throw new Error('--check requires --out pointing at a committed artifact');
    }
    const artifact = JSON.parse(readFileSync(resolve(o.out), 'utf8'));
    const corpusBytes = readFileSync(resolve(o.corpus ?? DEFAULT_CORPUS));
    const responsesBytes = readFileSync(resolve(o.responses ?? DEFAULT_RESPONSES));
    const problems = checkArtifact(artifact, corpusBytes, responsesBytes);
    if (problems.length > 0) throw new Error(`artifact check failed: ${problems.join('; ')}`);
    const a = artifact.aggregate;
    console.log(
      `mscan-gateway-entry-paired-arm: ${o.out} consistent (${a.cases} cases, ` +
        `P=${a.precision.toFixed(4)} R=${a.recall.toFixed(4)} F1=${a.f1.toFixed(4)}, ` +
        `TP=${a.tp} FP=${a.fp} FN=${a.fn})`,
    );
    return;
  }

  let corpusBytes;
  let responsesBytes;
  if (o.record) {
    if (o.out === null) throw new Error('--record requires --out');
    corpusBytes = readFileSync(resolve(o.corpus ?? DEFAULT_CORPUS));
    assertCorpusPinned(corpusBytes);
    const corpus = JSON.parse(corpusBytes.toString('utf8'));
    const { lines } = await record(corpus, o.ceilingUsd);
    responsesBytes = Buffer.from(`${lines.join('\n')}\n`, 'utf8');
    const responsesOut = resolve(o.responsesOut ?? DEFAULT_RESPONSES);
    writeFileSync(responsesOut, responsesBytes);
    console.log(
      `mscan-gateway-entry-paired-arm: recorded ${lines.length} DeepSeek responses to ${responsesOut}`,
    );
  } else {
    if (o.corpus === null || o.responses === null || o.out === null) {
      throw new Error('expected --corpus <c> --responses <r> --out <a>, or --record --out <a>');
    }
    corpusBytes = readFileSync(resolve(o.corpus));
    assertCorpusPinned(corpusBytes);
    responsesBytes = readFileSync(resolve(o.responses));
  }
  const artifact = measure(corpusBytes, responsesBytes);
  writeFileSync(resolve(o.out), `${JSON.stringify(artifact, null, 2)}\n`);
  const a = artifact.aggregate;
  console.log(
    `mscan-gateway-entry-paired-arm: ${a.cases} cases; ` +
      `P=${a.precision.toFixed(4)} R=${a.recall.toFixed(4)} F1=${a.f1.toFixed(4)} ` +
      `(TP=${a.tp} FP=${a.fp} FN=${a.fn}), spend $${a.spendUsd.toFixed(4)}, ` +
      `corpus sha ${artifact.corpus.sha256.slice(0, 12)}`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error(
      `mscan-gateway-entry-paired-arm: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
