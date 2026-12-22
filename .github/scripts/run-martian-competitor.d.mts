// @code-analyzer — the Martian competitor arm's entry point, declared for the tests that call it with injected reads

/** The two arms this script can run, or the reason a name is neither. */
export interface CompetitorChoice {
  readonly ok: boolean;
  readonly name?: 'open-code-review' | 'pr-agent';
  readonly reason?: string;
}

/** Reads `MARTIAN_COMPETITOR`; unset means the first competitor, and an unknown name is refused. */
export function parseCompetitor(value: string | null | undefined): CompetitorChoice;

/** What one run of the competitor arm writes to `benchmarks/martian-competitor*.json`. */
export interface CompetitorArtifact {
  readonly tool: string;
  readonly competitor: string;
  readonly version: string;
  readonly model: string;
  readonly endpoint: string;
  readonly route: string;
  readonly judge: string;
  readonly prsInGolden: number;
  readonly prsAttempted: number;
  readonly prsScored: number;
  readonly findings: number;
  readonly dropped: number;
  readonly declaredCount: number;
  readonly declaredCountAgrees: boolean | null;
  readonly tokensUsed: number;
  readonly usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  } | null;
  readonly failures: ReadonlyArray<{ readonly url: string; readonly reason: string }>;
  readonly firstFailure: { readonly url: string; readonly reason: string } | null;
  readonly checkouts: {
    readonly clones: number;
    readonly reuses: number;
    readonly cached: number;
  } | null;
  readonly merge?: { merged: number; prs: number; toolsBefore: number; toolsAfter: number };
  readonly candidates?: { rows: number; tools: number };
  readonly skipped: { readonly reason: string } | null;
  readonly [key: string]: unknown;
}

/**
 * Runs the competitor arm over the field's golden corpus, merging the reviews into `benchmark_data.json` and the
 * candidates into `candidates.json` under a tool name of its own. Every fallible row is recorded rather than thrown.
 */
export function runMartianCompetitor(options?: {
  env?: Record<string, string | undefined>;
  cwd?: string;
  fetchDiffImpl?: (url: string, token?: string) => Promise<string | null>;
  pullCommitsImpl?: (
    url: string,
    token?: string,
  ) => Promise<{ source: string; target: string } | null>;
  bin?: string;
  run?: (file: string, args: readonly string[], options: Record<string, unknown>) => string;
  log?: (line: string) => void;
}): Promise<CompetitorArtifact>;
