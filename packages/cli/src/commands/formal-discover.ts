// @code-analyzer/cli — R-302/R-303: `formal discover`, the review surface over R-301 spec discovery.
//
// **Why this exists.** R-301 let a library caller turn explicit test assertions into anchored
// invariant candidates and resolve them with an explicit decision table. A reviewer still could not do
// that from the terminal: nothing listed the candidates, nothing checked that a decision file named
// real candidate ids, and nothing carried accepted rules into the gated verdict. `formal discover`
// closes that gap without widening acceptance: the spec names the test file (`testPath`), the optional
// `--decisions` file maps candidate ids to `accepted` or `rejected`, and only accepted candidates join
// the spec's declared invariants before the single `runFormalVerify` gate runs. An undecided or
// rejected candidate contributes zero invariants; an unknown id or bad decision fails the command.
//
// **Review template (R-303).** `--emit-template <path>` writes a decisions file whose every entry is
// `undecided` until a reviewer edits it, so the candidate ids are not copied by hand and an emitted
// template can be fed back to `--decisions` without accepting anything. An explicit `undecided`
// value is a recorded refusal to decide, not an omission.
//
// **Honest boundary.** Discovery never invents a rule and never upgrades a capability card. With no
// accepted candidates and no declared invariants the command lists candidates and exits 0 without a
// verdict. No LLM, no network, no new MCP tool.

import { discoverInvariantCandidates, resolveCandidates } from '@code-analyzer/verify';
import { Command } from 'commander';

import { FORMAL_EXIT_ERROR, FORMAL_EXIT_OK, parseFormalSpec, runFormalVerify } from './formal.js';

import type { FormalCommandIo, FormalSpec } from './formal.js';
import type { FormalDelivery, FsmInvariant } from '@code-analyzer/intelligence';
import type { CandidateDecision, InvariantCandidate } from '@code-analyzer/verify';

/** The JSON shape `formal discover --format json` writes. */
export const FORMAL_DISCOVER_SCHEMA = 'code-analyzer/formal-discover/1';

/** The schema of a decisions file / emitted review template; accepted by `--decisions` and resolveCandidates. */
export const FORMAL_DECISIONS_SCHEMA = 'code-analyzer/formal-decisions/1';

export interface FormalDiscoverOptions {
  readonly decisions?: string;
  readonly emitTemplate?: string;
  readonly format?: string;
  readonly output?: string;
}

/** One candidate as the terminal and JSON surfaces show it. */
export interface DiscoveredCandidate {
  readonly id: string;
  readonly sourceFile: string;
  readonly testFile: string;
  readonly line: number;
  readonly anchor: string;
  readonly forbidden: readonly string[];
}

export interface FormalDiscoverResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly error?: string;
  readonly candidates?: readonly DiscoveredCandidate[];
  readonly accepted?: readonly string[];
  readonly rejected?: readonly string[];
  readonly undecided?: readonly string[];
  readonly verdictKind?: string;
  readonly verdict?: FormalDelivery['verdict'];
}

function messageOf(error: unknown): string {
  return (error as Error).message;
}

function failDiscover(error: string): FormalDiscoverResult {
  return { ok: false, exitCode: FORMAL_EXIT_ERROR, error };
}

function parseDecisions(bytes: string): Readonly<Record<string, CandidateDecision>> {
  const parsed: unknown = JSON.parse(bytes);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('decisions file must be a JSON object');
  }
  const record = parsed as Record<string, unknown>;
  const schema = record['schema'];
  if (schema !== undefined && schema !== FORMAL_DECISIONS_SCHEMA) {
    throw new Error(`unsupported decisions schema ${JSON.stringify(schema)}`);
  }
  const nested = record['decisions'];
  const table = (
    typeof nested === 'object' && nested !== null && !Array.isArray(nested) ? nested : record
  ) as Record<string, unknown>;
  const decisions: Record<string, CandidateDecision> = {};
  for (const [id, value] of Object.entries(table)) {
    if (typeof value !== 'string') {
      throw new Error(`decision for candidate '${id}' must be 'accepted' or 'rejected'`);
    }
    decisions[id] = value as CandidateDecision;
  }
  return decisions;
}

function displayOf(candidate: InvariantCandidate): DiscoveredCandidate {
  return {
    id: candidate.id,
    sourceFile: candidate.sourceFile,
    testFile: candidate.testFile,
    line: candidate.line,
    anchor: candidate.anchor,
    forbidden: candidate.invariant.forbidden,
  };
}

/**
 * Discover candidates for a spec's test file, apply the explicit decision table (if any) and verify
 * the spec with exactly the accepted rules added. The verdict comes from the same `runFormalVerify`
 * gate as `formal verify`; nothing is decided here.
 */
export function runFormalDiscover(
  spec: FormalSpec,
  readFile: (path: string) => string,
  opts: FormalDiscoverOptions = {},
): FormalDiscoverResult {
  if (spec.testPath === undefined || spec.testPath === '') {
    return failDiscover('spec is missing testPath; discovery reads an explicit test file');
  }
  let source: string;
  let testSource: string;
  try {
    source = readFile(spec.sourcePath);
  } catch (error) {
    return failDiscover(`cannot read source: ${messageOf(error)}`);
  }
  try {
    testSource = readFile(spec.testPath);
  } catch (error) {
    return failDiscover(`cannot read test: ${messageOf(error)}`);
  }

  const lang = spec.language ?? 'typescript';
  const candidates = discoverInvariantCandidates({
    lang,
    sourceFile: spec.file,
    source,
    testFile: spec.testPath,
    testSource,
  });

  let decisions: Readonly<Record<string, CandidateDecision>> = {};
  if (opts.decisions !== undefined) {
    try {
      decisions = parseDecisions(readFile(opts.decisions));
    } catch (error) {
      return failDiscover(`decisions: ${messageOf(error)}`);
    }
  }
  let resolved;
  try {
    resolved = resolveCandidates(candidates, decisions);
  } catch (error) {
    return failDiscover(`decisions: ${messageOf(error)}`);
  }

  const shown = candidates.map(displayOf);
  const acceptedIds = resolved.accepted.map((candidate) => candidate.id);
  const rejectedIds = resolved.rejected.map((candidate) => candidate.id);
  const undecidedIds = resolved.undecided.map((candidate) => candidate.id);

  const acceptedInvariants: readonly FsmInvariant[] = resolved.invariants;
  const sentences: Record<string, string> = {};
  for (const invariant of acceptedInvariants) {
    sentences[invariant.id] = `State ${invariant.forbidden.join(', ')} is unreachable.`;
  }
  const combined = [...spec.invariants, ...acceptedInvariants];
  if (combined.length === 0) {
    return {
      ok: true,
      exitCode: FORMAL_EXIT_OK,
      candidates: shown,
      accepted: acceptedIds,
      rejected: rejectedIds,
      undecided: undecidedIds,
    };
  }

  const verified = runFormalVerify(
    {
      ...spec,
      invariants: combined,
      invariantSentences: { ...spec.invariantSentences, ...sentences },
    },
    readFile,
  );
  if (!verified.ok) return failDiscover(verified.error as string);
  const delivery = verified.delivery as FormalDelivery;
  return {
    ok: true,
    exitCode: verified.exitCode,
    candidates: shown,
    accepted: acceptedIds,
    rejected: rejectedIds,
    undecided: undecidedIds,
    verdictKind: delivery.verdict.kind,
    verdict: delivery.verdict,
  };
}

/** Render the review template a reviewer edits: every candidate id present, undecided by default. */
export function formatDecisionTemplate(result: FormalDiscoverResult): string {
  const candidates = result.candidates as readonly DiscoveredCandidate[];
  const accepted = new Set(result.accepted as readonly string[]);
  const rejected = new Set(result.rejected as readonly string[]);
  const decisions: Record<string, CandidateDecision> = {};
  for (const candidate of candidates) {
    decisions[candidate.id] = accepted.has(candidate.id)
      ? 'accepted'
      : rejected.has(candidate.id)
        ? 'rejected'
        : 'undecided';
  }
  return `${JSON.stringify(
    {
      schema: FORMAL_DECISIONS_SCHEMA,
      decisions,
      candidates,
    },
    null,
    2,
  )}\n`;
}

export function formatFormalDiscoverResult(
  result: FormalDiscoverResult,
  format: 'text' | 'json',
): string {
  if (format === 'json') {
    if (!result.ok) {
      return JSON.stringify(
        {
          schema: FORMAL_DISCOVER_SCHEMA,
          ok: false,
          exitCode: result.exitCode,
          error: result.error,
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        schema: FORMAL_DISCOVER_SCHEMA,
        ok: true,
        exitCode: result.exitCode,
        verdictKind: result.verdictKind,
        verdict: result.verdict,
        candidates: result.candidates,
        accepted: result.accepted,
        rejected: result.rejected,
        undecided: result.undecided,
      },
      null,
      2,
    );
  }
  if (!result.ok) return `ERROR: ${result.error as string}`;
  const candidates = result.candidates as readonly DiscoveredCandidate[];
  const accepted = new Set(result.accepted as readonly string[]);
  const rejected = new Set(result.rejected as readonly string[]);
  const lines = [
    `DISCOVER: ${candidates.length} candidates, accepted ${accepted.size}, rejected ${rejected.size}, undecided ${(result.undecided as readonly string[]).length}`,
  ];
  for (const candidate of candidates) {
    const state = accepted.has(candidate.id)
      ? 'accepted'
      : rejected.has(candidate.id)
        ? 'rejected'
        : 'undecided';
    lines.push(
      `  ${candidate.id} ${candidate.testFile}:${candidate.line} [${state}] ${candidate.anchor}`,
    );
  }
  lines.push(
    result.verdictKind === undefined
      ? 'VERDICT: none (no declared or accepted invariants)'
      : `VERDICT: ${result.verdictKind}`,
  );
  return lines.join('\n');
}

function readSpec(specPath: string, io: FormalCommandIo): FormalSpec | undefined {
  try {
    if (!io.exists(specPath)) throw new Error(`spec file not found: ${specPath}`);
    return parseFormalSpec(io.readFile(specPath));
  } catch (error) {
    io.stderr(`[code-analyzer] ${messageOf(error)}\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return undefined;
  }
}

/** The whole `formal discover` action with injected IO seams. */
export function executeFormalDiscover(
  specPath: string,
  opts: FormalDiscoverOptions,
  io: FormalCommandIo,
): void {
  const spec = readSpec(specPath, io);
  if (spec === undefined) return;
  const format = opts.format ?? 'text';
  if (format !== 'text' && format !== 'json') {
    io.stderr(`[code-analyzer] unsupported format '${format}'\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return;
  }
  const result = runFormalDiscover(spec, io.readFile, opts);
  if (opts.emitTemplate !== undefined && result.ok) {
    io.writeFile(opts.emitTemplate, formatDecisionTemplate(result));
  }
  const output = formatFormalDiscoverResult(result, format);
  if (opts.output === undefined) io.stdout(`${output}\n`);
  else io.writeFile(opts.output, `${output}\n`);
  io.exit(result.exitCode);
}

export function createFormalDiscoverCommand(io: FormalCommandIo): Command {
  return new Command('discover')
    .description(
      'List test-assertion invariant candidates, emit a review template and verify accepted ones only (R-303)',
    )
    .argument('<spec>', 'path to a code-analyzer/formal-spec/1 JSON file with a testPath')
    .option(
      '--decisions <path>',
      'JSON object mapping candidate ids to accepted, rejected or undecided',
    )
    .option('--emit-template <path>', 'Write a decisions template with every candidate id')
    .option('-f, --format <format>', 'Output format: text or json', 'text')
    .option('-o, --output <path>', 'Write the result to a file instead of stdout')
    .action((specPath: string, opts: FormalDiscoverOptions) => {
      executeFormalDiscover(specPath, opts, io);
    });
}
