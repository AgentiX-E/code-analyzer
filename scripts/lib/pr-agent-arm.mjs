// @code-analyzer — PR-Agent's structured review and its plain-diff runner, the second same-model comparator

/**
 * **The second competitor arm answers the same confound the first one removed.**
 *
 * Every published Martian row was produced with its vendor's model, so comparing against one compares two reviewers and
 * two models at once. `open-code-review` was made to review the same fifty diffs on our DeepSeek endpoint
 * (`scripts/lib/ocr-arm.mjs`); **PR-Agent (Qodo) is the second reviewer that accepts our endpoint** - its model layer is
 * LiteLLM, so the endpoint and model are configuration rather than a fork.
 *
 * **What the tool offers, learned by running 0.50.0 rather than by reading its README**:
 *
 * - `review` accepts `--diff-file <unified-diff>` and `--json-output <path>` and writes a structured review:
 *   `review.key_issues_to_review[]` with `relevant_file`, `issue_header`, `issue_content`, `start_line`, `end_line`,
 *   beside top-level `usage` and `coverage`.
 * - **There is no `--model` flag on the CLI.** `--extra_config_url` with `[config] model` was tried and did not move the
 *   model; the documented Dynaconf override does: `CONFIG__MODEL=deepseek/deepseek-chat` and
 *   `CONFIG__FALLBACK_MODELS='["deepseek/deepseek-chat"]'`. The fallback list is set beside the model so a failed call
 *   cannot silently fall through to the shipped defaults.
 * - **The provider is DeepSeek's OpenAI-compatible endpoint**, read from `DEEPSEEK_API_KEY` and `DEEPSEEK_API_BASE`.
 * - **The diff must be a well-formed unified diff.** `PlainDiffGitProvider` refuses a hunk whose line counts do not
 *   match its body (`UnidiffParseError: Hunk is shorter than expected`), which GitHub's `pulls/{n}` diff and
 *   `git diff base...head` both are.
 * - **In a directory with a `.git`, the plain-diff provider reads the working tree to rebuild base and head; in a fresh
 *   directory with none it is patch-only.** The runner therefore always works in a fresh temporary directory, so the
 *   route is the same on every machine and on the runner.
 *
 * **And the parsing boundary is stated rather than hidden.** The structured list is the tool's own; an entry with no
 * usable file or no text is dropped and counted, a missing list is `null` rather than zero, and a document with no
 * `review` object is a refusal - **a broken response and an empty review read the same if the parser cannot tell them
 * apart**.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The endpoint PR-Agent's LiteLLM handler reads for the `deepseek` provider. */
export const DEFAULT_PR_AGENT_ENDPOINT = 'https://api.deepseek.com/v1';

/**
 * **The LiteLLM model id, derived rather than guessed.** LiteLLM names a model `provider/model`, so the Martian model
 * name `deepseek-chat` is sent as `deepseek/deepseek-chat`; a caller that already carries a provider keeps it.
 */
export function modelIdFor(model) {
  const text = String(model ?? '').trim();
  if (text === '') return 'deepseek/deepseek-chat';
  return text.includes('/') ? text : `deepseek/${text}`;
}

/** A YAML scalar as text, or the empty string - a missing or non-string field is not a finding sentence. */
function toText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** A positive line number from either an integer or a YAML string, and `null` for anything else. */
function toLine(value) {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 1 ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return parsed >= 1 ? parsed : null;
}

function nonNegative(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** The tokens one call reports, with the total derived from its halves when the tool omitted it. */
function usageOf(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  const promptTokens = nonNegative(raw.prompt_tokens);
  const completionTokens = nonNegative(raw.completion_tokens);
  const totalTokens =
    nonNegative(raw.total_tokens) ??
    (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null);
  if (promptTokens === null && completionTokens === null && totalTokens === null) return null;
  return {
    promptTokens: promptTokens ?? 0,
    completionTokens: completionTokens ?? 0,
    totalTokens: totalTokens ?? 0,
  };
}

/** Which files the tool says it did not see, counted rather than listed - the coverage caveat in two numbers. */
function coverageOf(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  return {
    filesNotReviewed: Array.isArray(raw.files_not_reviewed) ? raw.files_not_reviewed.length : 0,
    filesPartiallyReviewed: Array.isArray(raw.files_partially_reviewed)
      ? raw.files_partially_reviewed.length
      : 0,
  };
}

/**
 * **One whole `--json-output` document, read into the finding shape both arms share.**
 *
 * `declaredCount` is the length of the tool's own list; `dropped` is the entries this parser could not use; `findings`
 * is what remains. **The three are returned together because a parse that silently lost an entry would otherwise be
 * indistinguishable from a reviewer that emitted fewer**, which is the same asymmetry `ocr-arm.mjs` returns a declared
 * count for.
 */
export function parsePrAgentReview(payload) {
  const review = payload !== null && typeof payload === 'object' ? payload.review : null;
  if (review === null || typeof review !== 'object' || Array.isArray(review)) {
    return { ok: false, reason: 'the JSON output carries no review object' };
  }
  const rawList = review.key_issues_to_review;
  let declaredCount = null;
  let entries = [];
  if (Array.isArray(rawList)) {
    declaredCount = rawList.length;
    entries = rawList;
  } else if (rawList === null) {
    // **An explicit YAML null is an empty list**, while a key that is absent is a document this parser cannot check:
    // zero and `null` are different claims, and only one of them says "the tool found nothing".
    declaredCount = 0;
  }
  const findings = [];
  let dropped = 0;
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') {
      dropped += 1;
      continue;
    }
    const path = toText(entry.relevant_file).replace(/^\.\//, '');
    const header = toText(entry.issue_header);
    const content = toText(entry.issue_content);
    const body = [header, content].filter((part) => part !== '').join('\n\n');
    if (path === '' || body === '') {
      dropped += 1;
      continue;
    }
    // **The header is the first line of the body**, so the runner's shared candidate extraction - the first line of a
    // finding - gives the judge the issue statement and gives the review comment the full explanation.
    const rawStart = toLine(entry.start_line);
    const rawEnd = toLine(entry.end_line);
    findings.push({
      path,
      startLine: rawStart ?? rawEnd,
      endLine: rawEnd,
      category: null,
      severity: null,
      body,
    });
  }
  return {
    ok: true,
    declaredCount,
    dropped,
    findings,
    usage: usageOf(payload?.usage),
    coverage: coverageOf(payload?.coverage),
  };
}

/**
 * **One pull request's diff, reviewed by PR-Agent with our endpoint and model.**
 *
 * **The working directory is a fresh temp directory with no `.git`**, which is what keeps PR-Agent in its patch-only
 * plain-diff mode: a repository on disk makes its provider read the working tree for base/head reconstruction, and a
 * measurement of the reviewer's diff reading should not depend on which machine it ran on.
 *
 * **Every fallible step returns a `reason` rather than throwing.** The caller's loop records the row's failure and buys
 * the other forty-nine; a thrown error from one malformed output would lose the whole arm instead. The reason reads
 * both streams because a tool that explains itself on stderr is the common case.
 */
export function reviewDiff({
  diff,
  endpoint = DEFAULT_PR_AGENT_ENDPOINT,
  key = '',
  model = 'deepseek-chat',
  outputDir = null,
  timeoutMs = 300_000,
  bin = process.env['PR_AGENT_BIN'] ?? 'pr-agent',
  run = execFileSync,
} = {}) {
  if (typeof diff !== 'string' || diff.trim() === '') {
    return { ok: false, reason: 'the pull request has no diff to review' };
  }
  const work = mkdtempSync(join(tmpdir(), 'pr-agent-review-'));
  try {
    const diffPath = join(work, 'pull.diff');
    const outPath = join(work, 'review.json');
    writeFileSync(diffPath, diff);
    const modelId = modelIdFor(model);
    const env = {
      ...process.env,
      DEEPSEEK_API_KEY: key,
      DEEPSEEK_API_BASE: endpoint,
      CONFIG__MODEL: modelId,
      CONFIG__FALLBACK_MODELS: JSON.stringify([modelId]),
    };
    const stdout = run(bin, ['--diff-file', diffPath, '--json-output', outPath, 'review'], {
      cwd: work,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: timeoutMs,
      env,
    });
    if (!existsSync(outPath)) {
      return { ok: false, reason: 'pr-agent exited without writing the JSON review' };
    }
    const raw = readFileSync(outPath, 'utf8');
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (error) {
      return {
        ok: false,
        reason: `pr-agent wrote a JSON review that does not parse: ${String(error?.message ?? error)}`,
      };
    }
    const parsed = parsePrAgentReview(payload);
    if (parsed.ok === false) return { ok: false, reason: parsed.reason };
    let outputFile = null;
    if (outputDir) {
      mkdirSync(outputDir, { recursive: true });
      const digest = createHash('sha256').update(diff).digest('hex').slice(0, 12);
      outputFile = join(outputDir, `pr-agent-review-${digest}.json`);
      writeFileSync(outputFile, raw);
    }
    return {
      ok: true,
      stdout,
      outputFile,
      declaredCount: parsed.declaredCount,
      dropped: parsed.dropped,
      findings: parsed.findings,
      usage: parsed.usage,
      coverage: parsed.coverage,
    };
  } catch (error) {
    const out = String(error?.stdout ?? '').trim();
    const err = String(error?.stderr ?? '').trim();
    const message = String(error?.message ?? '').trim();
    return {
      ok: false,
      reason: (out || err || message || '').slice(0, 600),
      status: typeof error?.status === 'number' ? error.status : null,
      signal: error?.signal ?? null,
    };
  } finally {
    // **The temp directory does not outlive the review**, so a fifty-row arm leaves no fifty working trees behind.
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * **The arithmetic proved without a model**, the same rule `ocr-arm.mjs`'s self-check follows: a parser that loses an
 * entry looks like a reviewer that found fewer, so the fixture exercises the header line, a string line number, the
 * token sum, a dropped entry, an empty list and a document with no review object - with no network and no charge.
 */
export function selfCheckPrAgent() {
  const problems = [];
  const parsed = parsePrAgentReview({
    review: {
      key_issues_to_review: [
        {
          relevant_file: 'src/a.ts\n',
          issue_header: 'Potential null dereference\n',
          issue_content: 'value is read before its guard.',
          start_line: 10,
          end_line: 12,
        },
        {
          relevant_file: 'src/b.ts',
          issue_header: 'Unbounded interval',
          issue_content: 'The interval is never cleared.',
          start_line: '7',
          end_line: null,
        },
      ],
    },
    usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 },
    coverage: { files_not_reviewed: [], files_partially_reviewed: [] },
  });
  if (parsed.ok !== true) {
    problems.push(`the fixture review did not parse: ${parsed.reason}`);
    return problems;
  }
  if (parsed.findings.length !== 2)
    problems.push(`${String(parsed.findings.length)} findings parsed, not 2`);
  if (parsed.findings[0]?.path !== 'src/a.ts' || parsed.findings[0]?.startLine !== 10)
    problems.push('the first finding lost its path or its line');
  if (parsed.findings[0]?.body.split('\n')[0] !== 'Potential null dereference')
    problems.push('the first finding lost its header line');
  if (parsed.findings[1]?.startLine !== 7) problems.push('a string line number was not read');
  if (parsed.usage?.totalTokens !== 180) problems.push('the token usage was not summed');
  const dropped = parsePrAgentReview({
    review: {
      key_issues_to_review: [{ relevant_file: '', issue_header: 'x', issue_content: 'y' }],
    },
  });
  if (dropped.ok !== true || dropped.dropped !== 1 || dropped.findings.length !== 0)
    problems.push('an unusable issue was kept or its drop was not counted');
  const empty = parsePrAgentReview({ review: { key_issues_to_review: [] } });
  if (empty.ok !== true || empty.declaredCount !== 0)
    problems.push('an empty issue list was not read as zero');
  const malformed = parsePrAgentReview({ usage: {} });
  if (malformed.ok !== false) problems.push('a document without a review object was accepted');
  return problems;
}
