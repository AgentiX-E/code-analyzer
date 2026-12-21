// @code-analyzer/cli — `hitl`: standalone terminal client for the HITL review task model (R-308)
//
// **Why this exists.** R-306 put the review-task loop (`open` → annotate → read the deterministic
// regeneration request) behind three MCP tools, which only an agent with an MCP client can call. A
// script, a CI step or a terminal-only agent has no MCP transport — and review-skill distillation is
// a plain client loop over the same server routes. This command is that client: it speaks the one
// `HitlBridge` the MCP tools also use, holds no second task model, and prints the regeneration text
// byte-for-byte when asked.
//
// **Output is a contract.** `hitl feedback <taskId> --format regeneration` writes exactly the `text`
// field of `GET /hitl/tasks/{id}/regeneration` with no envelope and no added newline, so a pipeline
// can pipe it straight into the next revision step and a golden fixture can compare the bytes.
// `--format json` prints the server's full `{ task, review, regeneration }`; `--format text` is the
// terminal summary.
//
// **Exit codes.** 0 = success; 1 = the server or network refused the request (the protocol code and
// message are printed to stderr); 2 = usage or configuration (bad snapshot, bad flag, unsupported
// format, missing `CODE_ANALYZER_SERVER_URL`).

import { readFileSync } from 'node:fs';

import { HitlBridge, HitlBridgeError, resolveHitlBridgeFromEnv } from '@code-analyzer/shared';
import { Command } from 'commander';

/** The snapshot-file schema `hitl open` accepts; a foreign shape is refused, not guessed at. */
export const HITL_SNAPSHOT_SCHEMA = 'code-analyzer/hitl-snapshot/1';
export const HITL_EXIT_OK = 0;
export const HITL_EXIT_ERROR = 1;
export const HITL_EXIT_USAGE = 2;
export const HITL_FEEDBACK_FORMATS = ['text', 'json', 'regeneration'] as const;

export type HitlOutputFormat = 'text' | 'json';
export type HitlFeedbackFormat = (typeof HITL_FEEDBACK_FORMATS)[number];

export interface HitlCommandIo {
  readonly env: Record<string, string | undefined>;
  readonly readFile: (path: string) => string;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly exit: (code: number) => void;
}

/** The process-backed IO the shipped command uses; tests pass an injected record instead. */
export function hitlProcessIo(
  env: Record<string, string | undefined> = process.env,
): HitlCommandIo {
  return {
    env,
    readFile: (path) => readFileSync(path, 'utf8'),
    // Bound references, not fresh closures: the process seams stay the real ones and v8 does not
    // count a wrapper function that a test can never call without exiting the runner.
    stdout: process.stdout.write.bind(process.stdout),
    stderr: process.stderr.write.bind(process.stderr),
    exit: process.exit.bind(process),
  };
}

export interface HitlOpenOptions {
  readonly format?: string;
}

export interface HitlAnnotateOptions {
  readonly path?: string;
  readonly startLine?: string;
  readonly endLine?: string;
  readonly quote?: string;
  readonly body?: string;
  readonly suggestion?: string;
  readonly source?: string;
  readonly format?: string;
}

export interface HitlFeedbackOptions {
  readonly format?: string;
}

const SNAPSHOT_OPTIONAL_FIELDS = [
  'id',
  'kind',
  'revision',
  'changeSetId',
  'previousRevision',
  'subjectDigest',
  'binding',
  'prompt',
  'assignment',
  'decisionSchema',
] as const;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Parse a `code-analyzer/hitl-snapshot/1` file into the `POST /hitl/tasks` body.
 *
 * The CLI checks only what a reviewer would expect a snapshot to carry — the schema, a non-empty
 * title and a non-empty files array — and forwards the optional revision-chain fields it names.
 * Field-level validation of files, assignment and decision schema stays where it already lives:
 * the route that refuses a malformed body with a named field rather than letting a second copy of
 * the rules drift from the first.
 */
export function parseHitlSnapshot(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('snapshot is not valid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('snapshot must be a JSON object');
  }
  const object = parsed as Record<string, unknown>;
  if (object['schema'] !== HITL_SNAPSHOT_SCHEMA) {
    throw new Error(
      `unsupported snapshot schema '${String(object['schema'])}' (expected '${HITL_SNAPSHOT_SCHEMA}')`,
    );
  }
  const title = object['title'];
  if (typeof title !== 'string' || title.trim().length === 0) {
    throw new Error('snapshot.title must be a non-empty string');
  }
  const files = object['files'];
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('snapshot.files must be a non-empty array');
  }
  const snapshot: Record<string, unknown> = { title, files };
  for (const field of SNAPSHOT_OPTIONAL_FIELDS) {
    if (object[field] !== undefined) snapshot[field] = object[field];
  }
  return snapshot;
}

function parseLine(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${flag} must be a positive integer`);
  }
  return parsed;
}

/** `hitl open` text: the task identity, its revision and the snapshot it reviews. */
export function formatHitlOpenResult(
  response: Record<string, unknown>,
  format: HitlOutputFormat,
): string {
  if (format === 'json') return JSON.stringify(response, null, 2);
  const task = recordOf(response['task']);
  const review = recordOf(response['review']);
  const changeSet = recordOf(response['changeSet']);
  const taskId = textOf(task['id']) ?? '(unknown)';
  const revision = numberOf(task['revision']) ?? 0;
  const reviewId = textOf(review['reviewId']) ?? taskId;
  const files = Array.isArray(review['files']) ? review['files'].length : 0;
  return [
    `Opened review task ${taskId} at revision ${revision}`,
    `  review: ${reviewId} (${files} files)`,
    `  changeSet: ${textOf(changeSet['id']) ?? '(none)'}`,
  ].join('\n');
}

/** `hitl annotate` text: which annotation landed on which quoted range. */
export function formatHitlAnnotateResult(
  response: Record<string, unknown>,
  format: HitlOutputFormat,
): string {
  if (format === 'json') return JSON.stringify(response, null, 2);
  const annotation = recordOf(response['annotation']);
  const id = textOf(annotation['id']) ?? '(unknown)';
  const path = textOf(annotation['path']) ?? '(unknown)';
  const startLine = numberOf(annotation['startLine']) ?? 0;
  const endLine = numberOf(annotation['endLine']) ?? startLine;
  const author = textOf(annotation['author']) ?? '(unknown)';
  return `Attached annotation ${id} at ${path}:${startLine}-${endLine} (author: ${author})`;
}

/**
 * `hitl feedback` in three contracts: a terminal summary, the full JSON, or the regeneration text
 * alone — the last one byte-identical to `regeneration.text`, which is what a distillation step
 * feeds to the next revision.
 */
export function formatHitlFeedbackResult(
  feedback: Record<string, unknown>,
  format: HitlFeedbackFormat,
): string {
  if (format === 'json') return JSON.stringify(feedback, null, 2);
  const task = recordOf(feedback['task']);
  const review = recordOf(feedback['review']);
  const regeneration = recordOf(feedback['regeneration']);
  const text = textOf(regeneration['text']) ?? '';
  if (format === 'regeneration') return text;
  const taskId = textOf(task['id']) ?? '(unknown)';
  const status = textOf(task['status']) ?? 'unknown';
  const revision = numberOf(task['revision']) ?? 0;
  const reviewId = textOf(review['reviewId']) ?? taskId;
  const annotations = Array.isArray(review['annotations']) ? review['annotations'] : [];
  const open = annotations.filter((entry) => recordOf(entry)['status'] === 'open').length;
  const answer =
    task['answer'] === null || task['answer'] === undefined ? null : recordOf(task['answer']);
  const decision =
    answer === null
      ? 'pending'
      : `${textOf(answer['verdict']) ?? 'unknown'} by ${textOf(answer['by']) ?? 'unknown'}`;
  return [
    `task: ${taskId} (${status}, revision ${revision})`,
    `review: ${reviewId} — ${open} open / ${annotations.length} total annotations`,
    `decision: ${decision}`,
    '--- regeneration ---',
    text,
  ].join('\n');
}

function requireBridge(io: HitlCommandIo): HitlBridge | null {
  const bridge = resolveHitlBridgeFromEnv(io.env);
  if (bridge === null) {
    io.stderr(
      '[code-analyzer] HITL server is not configured. Set CODE_ANALYZER_SERVER_URL (and CODE_ANALYZER_API_KEY when auth is enabled).\n',
    );
    io.exit(HITL_EXIT_USAGE);
    return null;
  }
  return bridge;
}

function reportBridgeFailure(error: unknown, io: HitlCommandIo): void {
  if (error instanceof HitlBridgeError) {
    const code = error.code === null ? '' : ` ${error.code}`;
    io.stderr(`[code-analyzer] HITL ${error.status}${code}: ${error.message}\n`);
  } else {
    io.stderr(`[code-analyzer] HITL request failed: ${messageOf(error)}\n`);
  }
  io.exit(HITL_EXIT_ERROR);
}

/** The whole `hitl open <snapshot>` action with injected IO seams. */
export async function executeHitlOpen(
  snapshotPath: string,
  opts: HitlOpenOptions,
  io: HitlCommandIo,
): Promise<void> {
  const format = opts.format ?? 'text';
  if (format !== 'text' && format !== 'json') {
    io.stderr(`[code-analyzer] unsupported format '${format}' (expected text or json)\n`);
    io.exit(HITL_EXIT_USAGE);
    return;
  }
  let snapshot: Record<string, unknown>;
  try {
    snapshot = parseHitlSnapshot(io.readFile(snapshotPath));
  } catch (error) {
    io.stderr(`[code-analyzer] ${messageOf(error)}\n`);
    io.exit(HITL_EXIT_USAGE);
    return;
  }
  const bridge = requireBridge(io);
  if (bridge === null) return;
  try {
    const response = await bridge.openTask(snapshot);
    io.stdout(`${formatHitlOpenResult(response, format)}\n`);
    io.exit(HITL_EXIT_OK);
  } catch (error) {
    reportBridgeFailure(error, io);
  }
}

/** The whole `hitl annotate <taskId>` action with injected IO seams. */
export async function executeHitlAnnotate(
  taskId: string,
  opts: HitlAnnotateOptions,
  io: HitlCommandIo,
): Promise<void> {
  const format = opts.format ?? 'text';
  if (format !== 'text' && format !== 'json') {
    io.stderr(`[code-analyzer] unsupported format '${format}' (expected text or json)\n`);
    io.exit(HITL_EXIT_USAGE);
    return;
  }
  let payload: Record<string, unknown>;
  try {
    const path = opts.path?.trim() ?? '';
    if (path.length === 0) throw new Error('--path is required');
    const quote = opts.quote ?? '';
    if (quote.trim().length === 0) throw new Error('--quote is required');
    const body = opts.body ?? '';
    if (body.trim().length === 0) throw new Error('--body is required');
    const startLine = parseLine(opts.startLine, '--start-line');
    const endLine = parseLine(opts.endLine, '--end-line');
    if (startLine !== undefined && endLine !== undefined && endLine < startLine) {
      throw new Error('--end-line must be greater than or equal to --start-line');
    }
    payload = { path, quote, body };
    if (startLine !== undefined) payload['startLine'] = startLine;
    if (endLine !== undefined) payload['endLine'] = endLine;
    if (opts.suggestion !== undefined) payload['suggestion'] = opts.suggestion;
    if (opts.source !== undefined) payload['source'] = opts.source;
  } catch (error) {
    io.stderr(`[code-analyzer] ${messageOf(error)}\n`);
    io.exit(HITL_EXIT_USAGE);
    return;
  }
  const bridge = requireBridge(io);
  if (bridge === null) return;
  try {
    const response = await bridge.annotate(taskId, payload);
    io.stdout(`${formatHitlAnnotateResult(response, format)}\n`);
    io.exit(HITL_EXIT_OK);
  } catch (error) {
    reportBridgeFailure(error, io);
  }
}

/** The whole `hitl feedback <taskId>` action with injected IO seams. */
export async function executeHitlFeedback(
  taskId: string,
  opts: HitlFeedbackOptions,
  io: HitlCommandIo,
): Promise<void> {
  const format = (opts.format ?? 'text') as HitlFeedbackFormat;
  if (!HITL_FEEDBACK_FORMATS.includes(format)) {
    io.stderr(
      `[code-analyzer] unsupported format '${String(opts.format)}' (expected text, json or regeneration)\n`,
    );
    io.exit(HITL_EXIT_USAGE);
    return;
  }
  const bridge = requireBridge(io);
  if (bridge === null) return;
  try {
    const feedback = await bridge.feedback(taskId);
    const output = formatHitlFeedbackResult(feedback, format);
    // The regeneration format is the exact `regeneration.text` bytes: no envelope and no added newline.
    io.stdout(format === 'regeneration' ? output : `${output}\n`);
    io.exit(HITL_EXIT_OK);
  } catch (error) {
    reportBridgeFailure(error, io);
  }
}

// ---------------------------------------------------------------------------
// Command wiring
// ---------------------------------------------------------------------------

/** Build the `hitl` command tree. The default IO is the real process; tests pass a record. */
export function createHitlCommand(io: HitlCommandIo = hitlProcessIo()): Command {
  const hitl = new Command('hitl').description(
    'Standalone HITL review client: open, annotate and read the deterministic regeneration request',
  );

  hitl.addCommand(
    new Command('open')
      .description('Open a review task from a code-analyzer/hitl-snapshot/1 JSON file')
      .argument('<snapshot>', 'path to a review snapshot JSON file')
      .option('-f, --format <format>', 'Output format: text or json', 'text')
      .action(async (snapshot: string, opts: HitlOpenOptions) => {
        await executeHitlOpen(snapshot, opts, io);
      }),
  );

  hitl.addCommand(
    new Command('annotate')
      .description('Attach an external annotation to an open review task')
      .argument('<taskId>', 'HITL task id')
      .option('--path <path>', 'File path in the revision snapshot')
      .option('--start-line <number>', 'First line of the quoted range')
      .option('--end-line <number>', 'Last line of the quoted range')
      .option('--quote <text>', 'Exact text the annotation anchors to')
      .option('--body <text>', 'Annotation comment')
      .option('--suggestion <text>', 'Optional replacement suggestion')
      .option('--source <tag>', 'Annotation source tag (defaults to external)')
      .option('-f, --format <format>', 'Output format: text or json', 'text')
      .action(async (taskId: string, opts: HitlAnnotateOptions) => {
        await executeHitlAnnotate(taskId, opts, io);
      }),
  );

  hitl.addCommand(
    new Command('feedback')
      .description('Read the task, the review and the deterministic regeneration request')
      .argument('<taskId>', 'HITL task id')
      .option(
        '-f, --format <format>',
        'Output format: text, json, or regeneration (the exact regeneration.text bytes)',
        'text',
      )
      .action(async (taskId: string, opts: HitlFeedbackOptions) => {
        await executeHitlFeedback(taskId, opts, io);
      }),
  );

  return hitl;
}
