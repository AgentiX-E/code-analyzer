// @code-analyzer/intelligence — ReviewBench protocol
//
// ReviewBench (review-bench/ReviewBench, MIT) publishes 219 pull requests with golden findings and
// scores a reviewer offline through a strict findings contract. This module is the pure part of that
// contract: fail-closed parsers for the corpus and golden files, submission validation matching the
// published field rules, and deterministic corpus summaries. No network and no model call lives here.

/** The contract version these helpers implement. */
export const REVIEWBENCH_PROTOCOL_VERSION = '1.0';

/** Raised when corpus input or a submission breaks the published ReviewBench contract. */
export class ReviewBenchProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReviewBenchProtocolError';
  }
}

/** One benchmark task, read from `corpus/test/test.json` or `corpus/manifest.json`. */
export interface ReviewBenchTask {
  readonly repo: string;
  readonly pr_number: number;
  readonly base: string;
  readonly head: string;
  readonly nwo: string;
  readonly title: string;
  readonly body?: string;
  readonly language?: string;
  readonly pr_url?: string;
  readonly files_changed?: number;
  readonly lines_added?: number;
  readonly lines_removed?: number;
  readonly repo_size_kb?: number;
}

/** The PR identity a submission must repeat exactly. */
export interface ReviewBenchPrIdentity {
  readonly repo: string;
  readonly pr_number: number;
  readonly base: string;
  readonly head: string;
}

/** One finding in the agent contract's normalized output. */
export interface ReviewBenchFinding {
  readonly file: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly message: string;
  readonly producer: string;
}

/** Optional usage block accepted by the judging input format. */
export interface ReviewBenchUsage {
  readonly prompt_tokens?: number;
  readonly completion_tokens?: number;
  readonly total_tokens?: number;
  readonly cached_tokens?: number;
  readonly time_in_ms?: number;
  readonly cost_usd?: number;
}

/** The normalized reviewer output a submission file must carry. */
export interface ReviewBenchSubmission {
  readonly pr: ReviewBenchPrIdentity;
  readonly agent: string;
  readonly findings: readonly ReviewBenchFinding[];
  readonly usage?: ReviewBenchUsage;
}

/** One golden finding from `golden/*.json`. */
export interface ReviewBenchGoldenFinding {
  readonly file: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly message: string;
  readonly verdict?: 'tp' | 'fp';
  readonly severity?: string;
  readonly category?: string;
  readonly producer: string;
}

/** One golden file from `golden/*.json`. */
export interface ReviewBenchGoldenFile {
  readonly pr_key: string;
  readonly pr: ReviewBenchPrIdentity;
  readonly findings: readonly ReviewBenchGoldenFinding[];
}

/** A finding input mapped from a product comment before contract naming is applied. */
export interface ReviewBenchFindingInput {
  readonly file: string;
  readonly line: number;
  readonly endLine?: number;
  readonly message: string;
  readonly producer?: string;
}

/** Deterministic summary of a task list. */
export interface ReviewBenchTaskSummary {
  readonly prs: number;
  readonly repos: number;
  readonly languages: Readonly<Record<string, number>>;
  readonly filesChanged: number;
  readonly linesAdded: number;
  readonly linesRemoved: number;
}

/** Deterministic summary of a golden set. */
export interface ReviewBenchGoldenSummary {
  readonly files: number;
  readonly findings: number;
  readonly byVerdict: Readonly<Record<string, number>>;
  readonly bySeverity: Readonly<Record<string, number>>;
  readonly byCategory: Readonly<Record<string, number>>;
  readonly byProducer: Readonly<Record<string, number>>;
  readonly findingsPerFile: { readonly min: number; readonly median: number; readonly max: number };
}

/** One file section of a unified diff. */
export interface ReviewBenchDiffSection {
  readonly path: string;
  readonly diffText: string;
}

const REPO_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;
const NWO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA40 = /^[0-9a-f]{40}$/;

const USAGE_FIELDS = new Set([
  'prompt_tokens',
  'completion_tokens',
  'total_tokens',
  'cached_tokens',
  'time_in_ms',
  'cost_usd',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function nonNegativeInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function parsePrIdentity(value: unknown, context: string): ReviewBenchPrIdentity {
  if (!isRecord(value)) throw new ReviewBenchProtocolError(`${context}.pr must be an object`);
  const { repo, pr_number: prNumber, base, head } = value;
  if (typeof repo !== 'string' || !REPO_URL.test(repo))
    throw new ReviewBenchProtocolError(`${context}.pr.repo must be a GitHub repository URL`);
  if (!nonNegativeInteger(prNumber) || prNumber === 0)
    throw new ReviewBenchProtocolError(`${context}.pr.pr_number must be a positive integer`);
  if (typeof base !== 'string' || !SHA40.test(base))
    throw new ReviewBenchProtocolError(`${context}.pr.base must be a 40-character lowercase SHA`);
  if (typeof head !== 'string' || !SHA40.test(head))
    throw new ReviewBenchProtocolError(`${context}.pr.head must be a 40-character lowercase SHA`);
  return { repo, pr_number: prNumber as number, base, head };
}

function parseTask(value: unknown, index: number): ReviewBenchTask {
  const context = `tasks[${index}]`;
  if (!isRecord(value)) throw new ReviewBenchProtocolError(`${context} must be an object`);
  const { repo, pr_number: prNumber, base, head, nwo, title } = value;
  if (typeof repo !== 'string' || !REPO_URL.test(repo))
    throw new ReviewBenchProtocolError(`${context}.repo must be a GitHub repository URL`);
  if (!nonNegativeInteger(prNumber) || prNumber === 0)
    throw new ReviewBenchProtocolError(`${context}.pr_number must be a positive integer`);
  if (typeof base !== 'string' || !SHA40.test(base))
    throw new ReviewBenchProtocolError(`${context}.base must be a 40-character lowercase SHA`);
  if (typeof head !== 'string' || !SHA40.test(head))
    throw new ReviewBenchProtocolError(`${context}.head must be a 40-character lowercase SHA`);
  if (typeof nwo !== 'string' || !NWO.test(nwo) || repo !== `https://github.com/${nwo}`)
    throw new ReviewBenchProtocolError(`${context}.nwo must name the repository URL's owner/name`);
  if (!isNonEmptyString(title))
    throw new ReviewBenchProtocolError(`${context}.title must be a non-empty string`);
  if (value['body'] !== undefined && typeof value['body'] !== 'string')
    throw new ReviewBenchProtocolError(`${context}.body must be a string`);
  if (value['language'] !== undefined && typeof value['language'] !== 'string')
    throw new ReviewBenchProtocolError(`${context}.language must be a string`);
  if (value['pr_url'] !== undefined && typeof value['pr_url'] !== 'string')
    throw new ReviewBenchProtocolError(`${context}.pr_url must be a string`);
  for (const field of ['files_changed', 'lines_added', 'lines_removed', 'repo_size_kb'] as const) {
    if (value[field] !== undefined && !nonNegativeInteger(value[field]))
      throw new ReviewBenchProtocolError(`${context}.${field} must be a non-negative integer`);
  }
  return value as unknown as ReviewBenchTask;
}

/** Parse a task list (test set or full manifest), refusing malformed or duplicate identities. */
export function parseReviewBenchTasks(value: unknown): ReviewBenchTask[] {
  if (!Array.isArray(value))
    throw new ReviewBenchProtocolError('ReviewBench tasks must be a JSON array');
  const tasks: ReviewBenchTask[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const task = parseTask(value[index], index);
    const key = `${task.nwo}#${String(task.pr_number)}`;
    if (seen.has(key)) throw new ReviewBenchProtocolError(`duplicate ReviewBench task ${key}`);
    seen.add(key);
    tasks.push(task);
  }
  if (tasks.length === 0) throw new ReviewBenchProtocolError('ReviewBench tasks must not be empty');
  return tasks;
}

/** Parse task JSON text, refusing unreadable JSON with the same error type. */
export function parseReviewBenchTasksJson(text: string): ReviewBenchTask[] {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    throw new ReviewBenchProtocolError(
      `ReviewBench tasks are not valid JSON: ${(error as Error).message}`,
    );
  }
  return parseReviewBenchTasks(value);
}

/**
 * Parse an optional positive-integer harness setting (a file cap or a per-PR timeout in ms).
 * Absent or blank means "no bound"; a malformed value is refused with the variable named, never
 * coerced, because a typo that silently turns a bound off is a run that spends without a ceiling.
 */
export function parseReviewBenchOptionalPositiveInt(
  name: string,
  raw: string | undefined,
): number | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed) || Number(trimmed) < 1) {
    throw new ReviewBenchProtocolError(
      `${name} must be a positive integer, received ${JSON.stringify(raw)}`,
    );
  }
  return Number(trimmed);
}

/**
 * The key ReviewBench uses for a task in `findings/` and `golden/`:
 * `<owner>_<repo>_<pr_number>-<first eight head characters>`.
 */
export function reviewBenchPrKey(
  task: Pick<ReviewBenchTask, 'nwo' | 'pr_number' | 'head'>,
): string {
  return `${task.nwo.replace('/', '_')}_${String(task.pr_number)}-${task.head.slice(0, 8)}`;
}

/** Path-rule errors for a repository-relative finding path, as the contract states them. */
export function reviewBenchPathErrors(path: unknown, label: string): string[] {
  if (typeof path !== 'string' || path.length === 0)
    return [`${label} must be a non-empty repository-relative path`];
  const errors: string[] = [];
  if (path !== path.trim()) errors.push(`${label} must not carry surrounding whitespace`);
  if (path.startsWith('/')) errors.push(`${label} must be relative, not absolute`);
  if (path.includes('\\')) errors.push(`${label} must use forward slashes`);
  if (path.startsWith('./')) errors.push(`${label} must not start with ./`);
  const segments = path.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..'))
    errors.push(`${label} must not contain empty, . or .. segments`);
  return errors;
}

/** All contract violations for one finding, with field-qualified messages. */
export function reviewBenchFindingErrors(finding: unknown, index: number): string[] {
  const context = `findings[${index}]`;
  if (!isRecord(finding)) return [`${context} must be an object`];
  const errors = reviewBenchPathErrors(finding['file'], `${context}.file`);
  const startValid =
    typeof finding['start_line'] === 'number' &&
    Number.isInteger(finding['start_line']) &&
    finding['start_line'] >= 1;
  const endValid =
    typeof finding['end_line'] === 'number' &&
    Number.isInteger(finding['end_line']) &&
    finding['end_line'] >= 1;
  if (!startValid) errors.push(`${context}.start_line must be a positive integer`);
  if (!endValid) errors.push(`${context}.end_line must be a positive integer`);
  if (startValid && endValid && (finding['end_line'] as number) < (finding['start_line'] as number))
    errors.push(`${context}.end_line must be greater than or equal to start_line`);
  if (!isNonEmptyString(finding['message']))
    errors.push(`${context}.message must be a non-empty string`);
  if (!isNonEmptyString(finding['producer']))
    errors.push(`${context}.producer must be a non-empty string`);
  return errors;
}

function usageErrors(usage: unknown): string[] {
  if (usage === undefined) return [];
  if (!isRecord(usage)) return ['submission.usage must be an object when present'];
  const errors: string[] = [];
  for (const [key, value] of Object.entries(usage)) {
    if (!USAGE_FIELDS.has(key)) {
      errors.push(`submission.usage.${key} is not a supported usage field`);
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      errors.push(`submission.usage.${key} must be a non-negative number`);
  }
  return errors;
}

/** Every contract violation for a submission against the task it claims to answer. */
export function reviewBenchSubmissionErrors(submission: unknown, task: ReviewBenchTask): string[] {
  if (!isRecord(submission)) return ['submission must be an object'];
  const errors: string[] = [];
  const pr = submission['pr'];
  if (!isRecord(pr)) {
    errors.push('submission.pr must be an object');
  } else {
    if (pr['repo'] !== task.repo)
      errors.push('submission.pr.repo must equal the task repository URL');
    if (pr['pr_number'] !== task.pr_number)
      errors.push('submission.pr.pr_number must equal the task PR number');
    if (pr['base'] !== task.base) errors.push('submission.pr.base must equal the task base SHA');
    if (pr['head'] !== task.head) errors.push('submission.pr.head must equal the task head SHA');
  }
  if (!isNonEmptyString(submission['agent']))
    errors.push('submission.agent must be a non-empty string');
  if (!Array.isArray(submission['findings'])) {
    errors.push('submission.findings must be an array');
  } else {
    submission['findings'].forEach((finding, index) => {
      errors.push(...reviewBenchFindingErrors(finding, index));
    });
  }
  errors.push(...usageErrors(submission['usage']));
  return errors;
}

/** Refuse a submission unless it satisfies the contract for the given task. */
export function assertReviewBenchSubmission(
  submission: unknown,
  task: ReviewBenchTask,
): asserts submission is ReviewBenchSubmission {
  const errors = reviewBenchSubmissionErrors(submission, task);
  if (errors.length > 0) {
    throw new ReviewBenchProtocolError(
      `ReviewBench submission rejected (${String(errors.length)} issue${errors.length === 1 ? '' : 's'}): ${errors.join('; ')}`,
    );
  }
}

/** Map product findings into a validated submission, preserving order and defaulting end_line to line. */
export function reviewBenchSubmissionFromFindings(input: {
  task: ReviewBenchTask;
  agent: string;
  findings: readonly ReviewBenchFindingInput[];
  usage?: ReviewBenchUsage;
}): ReviewBenchSubmission {
  const submission: ReviewBenchSubmission = {
    pr: {
      repo: input.task.repo,
      pr_number: input.task.pr_number,
      base: input.task.base,
      head: input.task.head,
    },
    agent: input.agent,
    findings: input.findings.map((finding) => ({
      file: finding.file,
      start_line: finding.line,
      end_line: finding.endLine ?? finding.line,
      message: finding.message,
      producer: finding.producer ?? input.agent,
    })),
    ...(input.usage === undefined ? {} : { usage: input.usage }),
  };
  assertReviewBenchSubmission(submission, input.task);
  return submission;
}

/**
 * Compose one finding message without repeating a title that the description already starts with.
 *
 * The product's reading reviewer writes `description` as the full comment text and `title` as its first line, so
 * joining the two unconditionally would duplicate the opening sentence in every message the judge reads.
 */
export function composeReviewBenchMessage(title: string, description: string): string {
  const heading = title.trim();
  const body = description.trim();
  if (body.length === 0) return heading;
  if (heading.length === 0 || body.startsWith(heading)) return body;
  return `${heading}\n\n${body}`;
}

/** Parse one golden file from `golden/*.json`, refusing malformed shapes. */
export function parseReviewBenchGolden(value: unknown): ReviewBenchGoldenFile {
  if (!isRecord(value))
    throw new ReviewBenchProtocolError('ReviewBench golden file must be an object');
  if (!isNonEmptyString(value['pr_key']))
    throw new ReviewBenchProtocolError('ReviewBench golden pr_key must be a non-empty string');
  const prKey = value['pr_key'];
  const pr = parsePrIdentity(value['pr'], prKey);
  if (!Array.isArray(value['findings']))
    throw new ReviewBenchProtocolError(`${prKey}.findings must be an array`);
  const findings: ReviewBenchGoldenFinding[] = [];
  value['findings'].forEach((finding, index) => {
    const context = `${prKey}.findings[${index}]`;
    const errors = reviewBenchFindingErrors(finding, index);
    if (errors.length > 0) throw new ReviewBenchProtocolError(`${prKey}: ${errors.join('; ')}`);
    const record = finding as Record<string, unknown>;
    if (record['tp_fp'] !== undefined && record['tp_fp'] !== 'tp' && record['tp_fp'] !== 'fp')
      throw new ReviewBenchProtocolError(`${context}.tp_fp must be "tp" or "fp"`);
    for (const field of ['severity', 'category', 'producer'] as const) {
      if (record[field] !== undefined && typeof record[field] !== 'string')
        throw new ReviewBenchProtocolError(`${context}.${field} must be a string`);
    }
    findings.push({
      file: record['file'] as string,
      start_line: record['start_line'] as number,
      end_line: record['end_line'] as number,
      message: record['message'] as string,
      ...(record['tp_fp'] === undefined ? {} : { verdict: record['tp_fp'] }),
      ...(record['severity'] === undefined ? {} : { severity: record['severity'] as string }),
      ...(record['category'] === undefined ? {} : { category: record['category'] as string }),
      producer: record['producer'] as string,
    });
  });
  return { pr_key: prKey, pr, findings };
}

/**
 * The destination path of a `diff --git a/<old> b/<new>` header, or null for any other line.
 *
 * **No regular expression**, because the patch is untrusted input: the previous `/^diff --git a\/(.+?) b\/(.+)$/`
 * was flagged by CodeQL (`js/polynomial-redos`) as ambiguous on lines that repeat ` b/`. A linear scan over the line
 * splits at the first ` b/` after the `a/` prefix, which is the same boundary the non-greedy group matched and cannot
 * backtrack.
 */
function diffHeaderPath(line: string): string | null {
  const PREFIX = 'diff --git a/';
  if (!line.startsWith(PREFIX)) return null;
  const separator = line.indexOf(' b/', PREFIX.length);
  if (separator === -1) return null;
  const oldPath = line.slice(PREFIX.length, separator);
  const newPath = line.slice(separator + ' b/'.length);
  if (oldPath.length === 0 || newPath.length === 0) return null;
  return newPath;
}

/** Split a unified diff into per-file sections, the same grouping the product review receives. */
export function splitUnifiedDiffByFile(unified: string): ReviewBenchDiffSection[] {
  const sections: Array<{ path: string; lines: string[] }> = [];
  let current: { path: string; lines: string[] } | null = null;
  for (const line of unified.split('\n')) {
    const path = diffHeaderPath(line);
    if (path !== null) {
      if (current !== null) sections.push(current);
      current = { path, lines: [line] };
      continue;
    }
    if (current !== null) current.lines.push(line);
  }
  if (current !== null) sections.push(current);
  return sections
    .filter((section) => section.lines.length > 1)
    .map((section) => ({ path: section.path, diffText: section.lines.join('\n') }));
}

function sortedCounts(counts: Map<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of [...counts.keys()].sort()) out[key] = counts.get(key) as number;
  return out;
}

function bump(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** Deterministic summary of a task list: counts by language and total change size. */
export function summarizeReviewBenchTasks(
  tasks: readonly ReviewBenchTask[],
): ReviewBenchTaskSummary {
  const languages = new Map<string, number>();
  const repos = new Set<string>();
  let filesChanged = 0;
  let linesAdded = 0;
  let linesRemoved = 0;
  for (const task of tasks) {
    repos.add(task.nwo);
    bump(languages, task.language ?? 'unknown');
    filesChanged += task.files_changed ?? 0;
    linesAdded += task.lines_added ?? 0;
    linesRemoved += task.lines_removed ?? 0;
  }
  return {
    prs: tasks.length,
    repos: repos.size,
    languages: sortedCounts(languages),
    filesChanged,
    linesAdded,
    linesRemoved,
  };
}

/** Deterministic summary of golden files: verdicts, severities, categories, producers and size. */
export function summarizeReviewBenchGoldens(
  goldens: readonly ReviewBenchGoldenFile[],
): ReviewBenchGoldenSummary {
  const byVerdict = new Map<string, number>();
  const bySeverity = new Map<string, number>();
  const byCategory = new Map<string, number>();
  const byProducer = new Map<string, number>();
  const sizes = goldens.map((golden) => golden.findings.length).sort((a, b) => a - b);
  let findings = 0;
  for (const golden of goldens) {
    for (const finding of golden.findings) {
      findings += 1;
      bump(byVerdict, finding.verdict ?? 'unlabelled');
      bump(bySeverity, finding.severity ?? 'unlabelled');
      bump(byCategory, finding.category ?? 'unlabelled');
      bump(byProducer, finding.producer);
    }
  }
  const median = sizes.length === 0 ? 0 : (sizes[Math.floor((sizes.length - 1) / 2)] as number);
  return {
    files: goldens.length,
    findings,
    byVerdict: sortedCounts(byVerdict),
    bySeverity: sortedCounts(bySeverity),
    byCategory: sortedCounts(byCategory),
    byProducer: sortedCounts(byProducer),
    findingsPerFile: {
      min: sizes.length === 0 ? 0 : (sizes[0] as number),
      median,
      max: sizes.length === 0 ? 0 : (sizes[sizes.length - 1] as number),
    },
  };
}

/**
 * Parse the optional `REVIEWBENCH_TEMPERATURE`: absent or blank means "the product default", a malformed or out-of-range
 * value is refused with the variable named. A temperature is never clamped, because a typo that turned 3 into 2 would
 * be a run whose report claimed a setting it did not use. (R-291)
 */
export function parseReviewBenchTemperature(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < 0 || value > 2) {
    throw new ReviewBenchProtocolError(
      `REVIEWBENCH_TEMPERATURE must be a number between 0 and 2, received ${JSON.stringify(raw)}`,
    );
  }
  return value;
}

/** One precision/recall/F1 triple of a judge score. `precision` is null when there were no candidates to score. */
export interface ReviewBenchScoreTriple {
  precision: number | null;
  recall: number;
  f1: number | null;
}

/** The grounded and augmented triples of one aggregation (macro or micro). */
export interface ReviewBenchScoreSet {
  grounded: ReviewBenchScoreTriple;
  augmented: ReviewBenchScoreTriple;
}

/** One repeat's extracted metrics, numbered from 1. */
export interface ReviewBenchRepeatMetrics {
  repeat: number;
  macro: ReviewBenchScoreSet;
  micro: ReviewBenchScoreSet;
  candidates: number;
  goldenTp: number;
  matchedTp: number;
  matchedFp: number;
  novelTp: number;
  novelFp: number;
  costUsd: number;
  timeMs: number;
}

/** The dispersion of one metric over the repeats. `n` counts the defined values; null entries are kept in `values`. */
export interface ReviewBenchRepeatStatistic {
  values: Array<number | null>;
  n: number;
  mean: number | null;
  min: number | null;
  max: number | null;
  range: number | null;
  sd: number | null;
}

/** Mean, range and sample standard deviation of every reported field. */
export interface ReviewBenchRepeatAggregate {
  macro: {
    grounded: {
      precision: ReviewBenchRepeatStatistic;
      recall: ReviewBenchRepeatStatistic;
      f1: ReviewBenchRepeatStatistic;
    };
    augmented: {
      precision: ReviewBenchRepeatStatistic;
      recall: ReviewBenchRepeatStatistic;
      f1: ReviewBenchRepeatStatistic;
    };
  };
  micro: {
    grounded: {
      precision: ReviewBenchRepeatStatistic;
      recall: ReviewBenchRepeatStatistic;
      f1: ReviewBenchRepeatStatistic;
    };
    augmented: {
      precision: ReviewBenchRepeatStatistic;
      recall: ReviewBenchRepeatStatistic;
      f1: ReviewBenchRepeatStatistic;
    };
  };
  candidates: ReviewBenchRepeatStatistic;
  goldenTp: ReviewBenchRepeatStatistic;
  matchedTp: ReviewBenchRepeatStatistic;
  matchedFp: ReviewBenchRepeatStatistic;
  novelTp: ReviewBenchRepeatStatistic;
  novelFp: ReviewBenchRepeatStatistic;
  costUsd: ReviewBenchRepeatStatistic;
  timeMs: ReviewBenchRepeatStatistic;
}

/** The judge identity every repeat must share, read out of `eval_config`. */
export interface ReviewBenchRepeatJudge {
  matcherModel: string;
  classifierModel: string;
  hashes: {
    goldenHash: string;
    classifierPromptHash: string;
    matcherPromptHash: string;
    evaluatedPrsHash: string;
  };
}

/** The repeated-run summary: every sample, the aggregate, and the one judge configuration that scored them. */
export interface ReviewBenchRepeatSummary {
  repeats: number;
  judge: ReviewBenchRepeatJudge;
  perRepeat: ReviewBenchRepeatMetrics[];
  aggregate: ReviewBenchRepeatAggregate;
}

/** One finding whose classification or golden attribution moved between two judges of the same frozen finding list. */
export interface ReviewBenchRejudgeChange {
  prKey: string;
  index: number;
  file: string;
  startLine: number;
  first: string;
  second: string;
}

/** What a re-judge of one repeat's frozen findings changed, finding by finding. */
export interface ReviewBenchRejudgeComparison {
  prs: number;
  findings: number;
  identical: number;
  changed: number;
  changes: ReviewBenchRejudgeChange[];
}

function recordOf(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ReviewBenchProtocolError(`${context} must be an object`);
  }
  return value as Record<string, unknown>;
}

function numericOf(value: unknown, context: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ReviewBenchProtocolError(`${context} must be a finite number`);
  }
  return value;
}

function nullableNumericOf(value: unknown, context: string): number | null {
  if (value === null) return null;
  return numericOf(value, context);
}

function countOf(value: unknown, context: string): number {
  const count = numericOf(value, context);
  if (!Number.isInteger(count) || count < 0) {
    throw new ReviewBenchProtocolError(`${context} must be a non-negative integer`);
  }
  return count;
}

function stringOf(value: unknown, context: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ReviewBenchProtocolError(`${context} must be a non-empty string`);
  }
  return value;
}

function f1Of(precision: number | null, recall: number): number | null {
  if (precision === null) return null;
  if (precision + recall === 0) return 0;
  return (2 * precision * recall) / (precision + recall);
}

function tripleOf(
  overall: Record<string, unknown>,
  prefix: 'grounded' | 'augmented',
  context: string,
): ReviewBenchScoreTriple {
  const precision = nullableNumericOf(
    overall[`${prefix}_precision`],
    `${context}.${prefix}_precision`,
  );
  const recall = numericOf(overall[`${prefix}_recall`], `${context}.${prefix}_recall`);
  return { precision, recall, f1: f1Of(precision, recall) };
}

function scoreSetOf(overall: Record<string, unknown>, context: string): ReviewBenchScoreSet {
  return {
    grounded: tripleOf(overall, 'grounded', context),
    augmented: tripleOf(overall, 'augmented', context),
  };
}

function statisticOf(values: ReadonlyArray<number | null>): ReviewBenchRepeatStatistic {
  const defined = values.filter((value): value is number => value !== null);
  if (defined.length === 0) {
    return { values: [...values], n: 0, mean: null, min: null, max: null, range: null, sd: null };
  }
  const mean = defined.reduce((sum, value) => sum + value, 0) / defined.length;
  const min = Math.min(...defined);
  const max = Math.max(...defined);
  const sd =
    defined.length < 2
      ? null
      : Math.sqrt(
          defined.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (defined.length - 1),
        );
  return { values: [...values], n: defined.length, mean, min, max, range: max - min, sd };
}

function extractRepeat(
  raw: unknown,
  repeat: number,
): { metrics: ReviewBenchRepeatMetrics; judge: ReviewBenchRepeatJudge } {
  const context = `repeat ${String(repeat)}`;
  const root = recordOf(raw, context);
  const macroOverall = recordOf(
    recordOf(root['macro'], `${context}.macro`)['overall'],
    `${context}.macro.overall`,
  );
  const microOverall = recordOf(
    recordOf(root['micro'], `${context}.micro`)['overall'],
    `${context}.micro.overall`,
  );

  const matchedCount = countOf(
    macroOverall['matched_count'],
    `${context}.macro.overall.matched_count`,
  );
  const matchedTp = countOf(
    macroOverall['matched_tp_count'],
    `${context}.macro.overall.matched_tp_count`,
  );
  if (matchedTp > matchedCount) {
    throw new ReviewBenchProtocolError(
      `${context}: matched_tp_count (${String(matchedTp)}) exceeds matched_count (${String(matchedCount)})`,
    );
  }

  const usage = recordOf(root['candidate_usage'], `${context}.candidate_usage`);
  const total = recordOf(usage['total'], `${context}.candidate_usage.total`);
  const costUsd = numericOf(total['cost_usd'], `${context}.candidate_usage.total.cost_usd`);
  const timeMs = numericOf(total['time_in_ms'], `${context}.candidate_usage.total.time_in_ms`);
  if (costUsd < 0 || timeMs < 0) {
    throw new ReviewBenchProtocolError(`${context}: cost and time must be non-negative`);
  }

  const config = recordOf(root['eval_config'], `${context}.eval_config`);
  const judge: ReviewBenchRepeatJudge = {
    matcherModel: stringOf(config['matcher_model'], `${context}.eval_config.matcher_model`),
    classifierModel: stringOf(
      config['classifier_model'],
      `${context}.eval_config.classifier_model`,
    ),
    hashes: {
      goldenHash: stringOf(config['golden_hash'], `${context}.eval_config.golden_hash`),
      classifierPromptHash: stringOf(
        config['classifier_prompt_hash'],
        `${context}.eval_config.classifier_prompt_hash`,
      ),
      matcherPromptHash: stringOf(
        config['matcher_prompt_hash'],
        `${context}.eval_config.matcher_prompt_hash`,
      ),
      evaluatedPrsHash: stringOf(
        config['evaluated_prs_hash'],
        `${context}.eval_config.evaluated_prs_hash`,
      ),
    },
  };

  return {
    metrics: {
      repeat,
      macro: scoreSetOf(macroOverall, `${context}.macro.overall`),
      micro: scoreSetOf(microOverall, `${context}.micro.overall`),
      candidates: countOf(
        macroOverall['candidate_count'],
        `${context}.macro.overall.candidate_count`,
      ),
      goldenTp: countOf(
        macroOverall['golden_tp_count'],
        `${context}.macro.overall.golden_tp_count`,
      ),
      matchedTp,
      matchedFp: matchedCount - matchedTp,
      novelTp: countOf(
        macroOverall['unmatched_tp_count'],
        `${context}.macro.overall.unmatched_tp_count`,
      ),
      novelFp: countOf(
        macroOverall['unmatched_fp_count'],
        `${context}.macro.overall.unmatched_fp_count`,
      ),
      costUsd,
      timeMs,
    },
    judge,
  };
}

function sameJudge(a: ReviewBenchRepeatJudge, b: ReviewBenchRepeatJudge): string[] {
  const differences: string[] = [];
  if (a.matcherModel !== b.matcherModel) differences.push('matcher_model');
  if (a.classifierModel !== b.classifierModel) differences.push('classifier_model');
  for (const key of [
    'goldenHash',
    'classifierPromptHash',
    'matcherPromptHash',
    'evaluatedPrsHash',
  ] as const) {
    if (a.hashes[key] !== b.hashes[key]) differences.push(key);
  }
  return differences;
}

/**
 * Summarise N ReviewBench judge results of the same slice and judge configuration.
 *
 * **Every sample is kept** in `values`, so a mean is always readable beside the range it was taken over. Repeats scored
 * by different judge hashes are refused rather than averaged: a mean over two judge configurations is a number with no
 * experiment behind it. (R-291)
 */
export function summarizeReviewBenchRepeats(results: readonly unknown[]): ReviewBenchRepeatSummary {
  if (!Array.isArray(results) || results.length === 0) {
    throw new ReviewBenchProtocolError('a repeat summary needs at least one judge result');
  }
  const extracted = results.map((result, index) => extractRepeat(result, index + 1));
  const judge = extracted[0]!.judge;
  for (const entry of extracted.slice(1)) {
    const differences = sameJudge(judge, entry.judge);
    if (differences.length > 0) {
      throw new ReviewBenchProtocolError(
        `every repeat must be scored by one judge configuration; repeat ${String(entry.metrics.repeat)} differs in ${differences.join(', ')}`,
      );
    }
  }

  const perRepeat = extracted.map((entry) => entry.metrics);
  const metric = (
    pick: (repeat: ReviewBenchRepeatMetrics) => number | null,
  ): ReviewBenchRepeatStatistic => statisticOf(perRepeat.map(pick));

  const aggregate: ReviewBenchRepeatAggregate = {
    macro: {
      grounded: {
        precision: metric((r) => r.macro.grounded.precision),
        recall: metric((r) => r.macro.grounded.recall),
        f1: metric((r) => r.macro.grounded.f1),
      },
      augmented: {
        precision: metric((r) => r.macro.augmented.precision),
        recall: metric((r) => r.macro.augmented.recall),
        f1: metric((r) => r.macro.augmented.f1),
      },
    },
    micro: {
      grounded: {
        precision: metric((r) => r.micro.grounded.precision),
        recall: metric((r) => r.micro.grounded.recall),
        f1: metric((r) => r.micro.grounded.f1),
      },
      augmented: {
        precision: metric((r) => r.micro.augmented.precision),
        recall: metric((r) => r.micro.augmented.recall),
        f1: metric((r) => r.micro.augmented.f1),
      },
    },
    candidates: metric((r) => r.candidates),
    goldenTp: metric((r) => r.goldenTp),
    matchedTp: metric((r) => r.matchedTp),
    matchedFp: metric((r) => r.matchedFp),
    novelTp: metric((r) => r.novelTp),
    novelFp: metric((r) => r.novelFp),
    costUsd: metric((r) => r.costUsd),
    timeMs: metric((r) => r.timeMs),
  };

  return { repeats: perRepeat.length, judge, perRepeat, aggregate };
}

interface FrozenFinding {
  file: string;
  startLine: number;
  message: string;
  signature: string;
}

function parseFrozenDetails(value: unknown, label: string): Map<string, FrozenFinding[]> {
  if (!Array.isArray(value)) throw new ReviewBenchProtocolError(`${label} must be an array`);
  const byPr = new Map<string, FrozenFinding[]>();
  for (const [prIndex, prRaw] of value.entries()) {
    const pr = recordOf(prRaw, `${label}[${String(prIndex)}]`);
    const prKey = stringOf(pr['pr_key'], `${label}[${String(prIndex)}].pr_key`);
    if (byPr.has(prKey)) throw new ReviewBenchProtocolError(`${label} repeats pr_key ${prKey}`);
    const findingsRaw = pr['candidate_findings'];
    if (!Array.isArray(findingsRaw)) {
      throw new ReviewBenchProtocolError(
        `${label}[${String(prIndex)}].candidate_findings must be an array`,
      );
    }
    const findings = findingsRaw.map((findingRaw, index): FrozenFinding => {
      const context = `${label}[${String(prIndex)}].candidate_findings[${String(index)}]`;
      const finding = recordOf(findingRaw, context);
      const status = stringOf(finding['status'], `${context}.status`);
      const golden = finding['matched_golden_index'];
      const signature =
        golden === undefined || golden === null
          ? status
          : `${status}@${String(numericOf(golden, `${context}.matched_golden_index`))}`;
      return {
        file: stringOf(finding['file'], `${context}.file`),
        startLine: numericOf(finding['start_line'], `${context}.start_line`),
        message: stringOf(finding['message'], `${context}.message`),
        signature,
      };
    });
    byPr.set(prKey, findings);
  }
  return byPr;
}

/**
 * Compare two judge detail sidecars over the same frozen findings and list every classification that moved. (R-291)
 */
export function compareReviewBenchRejudge(
  first: unknown,
  second: unknown,
): ReviewBenchRejudgeComparison {
  const left = parseFrozenDetails(first, 'first judge details');
  const right = parseFrozenDetails(second, 'second judge details');
  if (left.size !== right.size) {
    throw new ReviewBenchProtocolError(
      `the two judges did not score the same pull requests (${String(left.size)} vs ${String(right.size)})`,
    );
  }
  let findings = 0;
  let identical = 0;
  const changes: ReviewBenchRejudgeChange[] = [];
  for (const [prKey, leftFindings] of left) {
    const rightFindings = right.get(prKey);
    if (rightFindings === undefined) {
      throw new ReviewBenchProtocolError(`second judge details are missing pull request ${prKey}`);
    }
    if (leftFindings.length !== rightFindings.length) {
      throw new ReviewBenchProtocolError(
        `the two judges did not score the same frozen findings for ${prKey} (${String(leftFindings.length)} vs ${String(rightFindings.length)})`,
      );
    }
    for (const [index, leftFinding] of leftFindings.entries()) {
      const rightFinding = rightFindings[index]!;
      if (
        leftFinding.file !== rightFinding.file ||
        leftFinding.startLine !== rightFinding.startLine ||
        leftFinding.message !== rightFinding.message
      ) {
        throw new ReviewBenchProtocolError(
          `the two judges did not score the same frozen findings for ${prKey} at index ${String(index)}`,
        );
      }
      findings += 1;
      if (leftFinding.signature === rightFinding.signature) {
        identical += 1;
        continue;
      }
      changes.push({
        prKey,
        index,
        file: leftFinding.file,
        startLine: leftFinding.startLine,
        first: leftFinding.signature,
        second: rightFinding.signature,
      });
    }
  }
  return { prs: left.size, findings, identical, changed: changes.length, changes };
}
