// @code-analyzer — ReviewBench agent adapter
//
// Runs the product's own LLM review path (`runPrReview` in `--agent` mode) on a checked-out pull request and writes
// the normalized findings file the ReviewBench agent contract specifies. The contract's environment variables are
// read here; the model key stays in the provider it belongs to (`DEEPSEEK_API_KEY`), and no key is logged or written.
//
// Usage (inside or beside a checkout at RB_HEAD with RB_BASE reachable in its git history):
//
//     RB_NWO=owner/repo RB_PR_NUMBER=135 RB_BASE=<sha> RB_HEAD=<sha> RB_AGENT=code-analyzer \
//     RB_OUT=/tmp/out/findings.json node --import tsx scripts/reviewbench-adapter.ts
//
// Optional: REVIEWBENCH_MODEL selects the model id, REVIEWBENCH_MAX_USD bounds the provider's spend per pull
// request, REVIEWBENCH_MAX_FILES caps the number of changed files a single review covers (the product reports the
// truncation), REVIEWBENCH_TEMPERATURE pins the reading loop's sampling temperature (0-2; absent keeps 0.1),
// RB_MODEL_BASE_URL overrides the provider endpoint, LLM_PROVIDER selects the registered provider.

import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { CostLedger } from '../packages/intelligence/src/review/llm/cost.js';
import { createLLMProvider } from '../packages/intelligence/src/review/llm/provider-factory.js';
import {
  composeReviewBenchMessage,
  parseReviewBenchOptionalPositiveInt,
  parseReviewBenchTemperature,
  reviewBenchSubmissionFromFindings,
} from '../packages/intelligence/src/review/reviewbench.js';
import type { ReviewBenchTask } from '../packages/intelligence/src/review/reviewbench.js';

const SHA40 = /^[0-9a-f]{40}$/;
const NWO = /^[^/\s]+\/[^/\s]+$/;

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim().length === 0) {
    throw new Error(`${name} is required by the ReviewBench agent contract`);
  }
  return value.trim();
}

function parsePrNumber(raw: string): number {
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    throw new Error(`RB_PR_NUMBER must be a positive integer, received ${JSON.stringify(raw)}`);
  }
  return Number(raw);
}

function parseCeiling(raw: string | undefined): number {
  if (raw === undefined || raw.trim().length === 0) return 1;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `REVIEWBENCH_MAX_USD must be a positive number, received ${JSON.stringify(raw)}`,
    );
  }
  return value;
}

async function main(): Promise<void> {
  const started = Date.now();
  const nwo = requiredEnv('RB_NWO');
  if (!NWO.test(nwo)) throw new Error(`RB_NWO must be owner/repo, received ${JSON.stringify(nwo)}`);
  const base = requiredEnv('RB_BASE');
  const head = requiredEnv('RB_HEAD');
  if (!SHA40.test(base)) throw new Error(`RB_BASE must be a 40-character lowercase SHA`);
  if (!SHA40.test(head)) throw new Error(`RB_HEAD must be a 40-character lowercase SHA`);
  const agent = requiredEnv('RB_AGENT');
  const out = resolve(requiredEnv('RB_OUT'));
  const prNumber = parsePrNumber(requiredEnv('RB_PR_NUMBER'));

  const task: ReviewBenchTask = {
    repo: `https://github.com/${nwo}`,
    pr_number: prNumber,
    base,
    head,
    nwo,
    title: `ReviewBench ${nwo}#${String(prNumber)}`,
  };

  const ledger = new CostLedger();
  const ceilingUsd = parseCeiling(process.env.REVIEWBENCH_MAX_USD);
  const maxFiles = parseReviewBenchOptionalPositiveInt(
    'REVIEWBENCH_MAX_FILES',
    process.env.REVIEWBENCH_MAX_FILES,
  );
  const temperature = parseReviewBenchTemperature(process.env.REVIEWBENCH_TEMPERATURE);
  const model = process.env.REVIEWBENCH_MODEL;
  const baseUrl = process.env.RB_MODEL_BASE_URL;
  const provider = createLLMProvider(process.env.LLM_PROVIDER ?? 'deepseek', undefined, {
    ledger,
    ceilingUsd,
    ...(model === undefined || model.trim().length === 0 ? {} : { model: model.trim() }),
    ...(baseUrl === undefined || baseUrl.trim().length === 0 ? {} : { baseUrl: baseUrl.trim() }),
  });
  if (provider === null) {
    throw new Error(
      'no LLM provider could be built: set DEEPSEEK_API_KEY (or LLM_PROVIDER=zhipu with ZHIPU_API_KEY)',
    );
  }

  const { runPrReview } = (await import('../packages/cli/src/commands/pr-review.js')) as {
    runPrReview: (options: Record<string, unknown>) => Promise<
      | {
          ok: true;
          report: {
            findings: readonly {
              file: string;
              line: number;
              endLine: number;
              title: string;
              description: string;
              suggestion?: string;
            }[];
            summary?: {
              truncatedFileCount?: number;
              analyzedFileCount?: number;
              changedFileCount?: number;
              evidenceRejected?: number;
              adversarialRejected?: number;
              iouDeduped?: number;
              truncatedFindings?: number;
              emissionPolicy?: {
                droppedByCategory?: Record<string, number>;
                droppedByPathClass?: Record<string, number>;
                droppedUngrounded?: number;
                truncatedByBudget?: number;
              };
            };
            agent?: {
              modelCalls?: number;
              toolCalls?: number;
              readChars?: number;
              draftsFiled?: number;
              accounts?: Record<string, number>;
            };
          };
        }
      | { ok: false; error: string }
    >;
  };

  const run = await runPrReview({
    checkout: process.cwd(),
    targetBranch: base,
    sourceBranch: head,
    agent: true,
    provider,
    ...(maxFiles === undefined ? {} : { maxFiles }),
    ...(temperature === undefined ? {} : { temperature }),
  });
  if (!run.ok) throw new Error(`product review failed: ${run.error}`);

  const findings = run.report.findings.map((finding) => ({
    file: finding.file,
    line: finding.line,
    endLine: finding.endLine,
    message: composeReviewBenchMessage(finding.title, finding.description),
  }));

  const submission = reviewBenchSubmissionFromFindings({
    task,
    agent,
    findings,
    usage: {
      time_in_ms: Date.now() - started,
      cost_usd: Number(ledger.spentUsd.toFixed(6)),
    },
  });

  mkdirSync(dirname(out), { recursive: true });
  const temporary = `${out}.tmp-${String(process.pid)}`;
  writeFileSync(temporary, `${JSON.stringify(submission, null, 2)}\n`);
  renameSync(temporary, out);

  const truncatedFiles = run.report.summary?.truncatedFileCount ?? 0;
  const summary = run.report.summary;
  const agentReport = run.report.agent as
    | (NonNullable<typeof run.report.agent> & {
        evidenceFiles?: number;
        evidenceChars?: number;
        evidence?: Array<{ path: string; chars: number; comments: number[] }>;
        filter?: {
          status: string;
          proposed: number;
          rejected: number;
          rejectedQuotes: string[];
          removed: number;
          replyChars: number;
          removedCitations: string[];
        } | null;
      })
    | undefined;
  const diagnostics = {
    modeled: agentReport?.modelCalls ?? 0,
    toolCalls: agentReport?.toolCalls ?? 0,
    readChars: agentReport?.readChars ?? 0,
    draftsFiled: agentReport?.draftsFiled ?? 0,
    accounts: agentReport?.accounts ?? {},
    evidenceFiles: agentReport?.evidenceFiles ?? 0,
    evidenceChars: agentReport?.evidenceChars ?? 0,
    evidence: agentReport?.evidence ?? [],
    filter: agentReport?.filter ?? null,
    evidenceRejected: summary?.evidenceRejected ?? 0,
    adversarialRejected: summary?.adversarialRejected ?? 0,
    iouDeduped: summary?.iouDeduped ?? 0,
    truncatedFindings: summary?.truncatedFindings ?? 0,
    emissionPolicy: summary?.emissionPolicy ?? null,
  };
  console.log(
    `reviewbench agent=${agent} provider=${provider.name} model=${provider.model} ` +
      `pr=${nwo}#${String(prNumber)} findings=${String(submission.findings.length)} ` +
      `max_files=${maxFiles === undefined ? 'all' : String(maxFiles)} ` +
      `temperature=${temperature === undefined ? 'default' : String(temperature)} ` +
      `truncated_files=${String(truncatedFiles)} ` +
      `cost_usd=${ledger.spentUsd.toFixed(6)} max_usd=${String(ceilingUsd)} duration_ms=${String(Date.now() - started)}`,
  );
  console.log(`reviewbench diagnostics ${JSON.stringify(diagnostics)}`);
}

main().catch((error: unknown) => {
  console.error(
    `reviewbench adapter failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
