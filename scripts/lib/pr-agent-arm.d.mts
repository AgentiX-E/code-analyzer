// @code-analyzer — PR-Agent's structured report and plain-diff runner, declared for the callers that typecheck them

/** The OpenAI-compatible DeepSeek endpoint PR-Agent's LiteLLM handler reads. */
export const DEFAULT_PR_AGENT_ENDPOINT: string;

/** The LiteLLM model id for a model name: `deepseek/<name>` when no provider is present. */
export function modelIdFor(model: string | null | undefined): string;

/** One finding as the structured review states it, with the header as the body's first line. */
export interface PrAgentFinding {
  readonly path: string;
  readonly startLine: number | null;
  readonly endLine: number | null;
  readonly category: null;
  readonly severity: null;
  readonly body: string;
}

/** The token usage one review reports. */
export interface PrAgentUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

/** How many files the tool says it did not review or reviewed in part. */
export interface PrAgentCoverage {
  readonly filesNotReviewed: number;
  readonly filesPartiallyReviewed: number;
}

/** The parsed review, with its own count beside what was recovered. */
export interface PrAgentParseOk {
  readonly ok: true;
  readonly declaredCount: number | null;
  readonly dropped: number;
  readonly findings: PrAgentFinding[];
  readonly usage: PrAgentUsage | null;
  readonly coverage: PrAgentCoverage | null;
}

/** The refusal: a document that carries no review object is not an empty review. */
export interface PrAgentParseFail {
  readonly ok: false;
  readonly reason: string;
}

/** The parsed review, or the reason the document carries no review object. */
export type PrAgentParse = PrAgentParseOk | PrAgentParseFail;

/** Parses one `--json-output` document into the finding shape both competitor arms share. */
export function parsePrAgentReview(payload: unknown): PrAgentParse;

/** The command runner, shaped like `execFileSync` so a test can count calls without a model. */
export type PrAgentRunner = (
  file: string,
  args: readonly string[],
  options: Record<string, unknown>,
) => string;

/** What one diff review produced: the parsed findings and usage. */
export interface PrAgentReviewOk {
  readonly ok: true;
  readonly stdout: string;
  readonly outputFile: string | null;
  readonly declaredCount: number | null;
  readonly dropped: number;
  readonly findings: PrAgentFinding[];
  readonly usage: PrAgentUsage | null;
  readonly coverage: PrAgentCoverage | null;
}

/** What a failed diff review produced: the reason, and what the process reported. */
export interface PrAgentReviewFail {
  readonly ok: false;
  readonly reason: string;
  readonly status?: number | null;
  readonly signal?: string | null;
}

/** Reviews one pull request's unified diff with PR-Agent in its patch-only plain-diff mode. */
export function reviewDiff(options: {
  diff: string;
  endpoint?: string;
  key?: string;
  model?: string;
  outputDir?: string | null;
  timeoutMs?: number;
  bin?: string;
  run?: PrAgentRunner;
}): PrAgentReviewOk | PrAgentReviewFail;

/** Proves the parser's arithmetic with no network and no model; returns the problems found, if any. */
export function selfCheckPrAgent(): string[];
