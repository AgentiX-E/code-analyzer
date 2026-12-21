// @code-analyzer/cli — R-204: `formal verify`, the first CLI surface over the R-203 delivery bundle.
//
// **Why this exists.** R-198 signed the decision, R-200 grounded it against source, R-201 delivered SARIF,
// R-202 rendered the report/chart/replay and R-203 composed all four into one source-consistent bundle. But that
// bundle was only reachable from a library call and a test harness — a finding nobody runs is a finding nobody acts
// on. `minicheck check spec.json` (a competitive model checker) ships exactly the surface that was missing: a spec
// file in, a PROVED/REFUTED verdict, a shortest trace and a CI-friendly exit code out. This command brings that
// surface to the bundle without re-deriving any finding: it calls `deliverFormalVerdict` and formats what the gate
// already decided.
//
// **Output is a contract.** `--format text` is the minicheck-style terminal verdict; `json` is the complete
// self-consistent delivery plus the exit code a workflow branches on; `sarif` is SARIF 2.1.0 ready for code
// scanning, mirroring conftest/cargo-deny's `--format sarif`. Every format refuses to speak a finding the gate
// refused: a held, drifted or budget-exceeded verdict is PROVED with exit 0 and zero SARIF results.
//
// **Incremental cache and wall-clock ceiling (R-304).** `--cache <path>` reads and writes a
// `code-analyzer/verify-cache/1` file keyed by `cacheKey(obligationDigest, sourceDigest,
// backendDigest)`: a warm run over unchanged obligation, source bytes and backend identity reuses
// the stored delivery instead of recomputing it, and a change to any of the three is a miss. Only a
// no-defect delivery is ever stored — a confirmed finding is re-derived and re-grounded on every run
// — and a cache hit prints the exact stored delivery, so a hit and a fresh run are byte-identical in
// JSON and SARIF. `--budget-ms <ms>` puts a wall-clock ceiling on one run: exceeding it is recorded
// as a timeout (exit 1, no verdict, nothing stored), never a proof. A malformed cache file or a
// stored entry that is not a no-defect delivery is refused rather than silently overwritten.
//
// **Honest boundary.** This is a surface over the one F2 extraction class (switch-on-string-state), not new
// analysis and not a new MCP tool (which would break the agentic benchmark's 51-tool answer key). No LLM, no
// network, no provider dependency, no leaderboard F1 claimed.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { deliverFormalVerdict } from '@code-analyzer/intelligence';
import {
  cacheKey,
  EMPTY_VERIFY_CACHE,
  formatVerifyCache,
  lookupCached,
  parseVerifyCache,
  storeCached,
  withinBudget,
  type VerifyCache,
} from '@code-analyzer/verify';
import { Command } from 'commander';

import type {
  FormalDelivery,
  FormalDeliveryInput,
  FormalLanguage,
} from '@code-analyzer/intelligence';

/** The only spec version this command accepts; a foreign shape is refused, not guessed at. */
export const FORMAL_SPEC_SCHEMA = 'code-analyzer/formal-spec/1';
/** The JSON shape this command writes. */
export const FORMAL_RESULT_SCHEMA = 'code-analyzer/formal-result/1';

/** minicheck-style exit codes: 0 = proved/no defect, 2 = refuted/grounded finding, 1 = the command could not run. */
export const FORMAL_EXIT_OK = 0;
export const FORMAL_EXIT_CONFIRMED = 2;
export const FORMAL_EXIT_ERROR = 1;

/** The spec a maintainer writes, mirroring `minicheck check spec.json`. Paths are read by the caller's reader. */
export interface FormalSpec {
  readonly schema: string;
  readonly machine: string;
  /** The label stamped on the finding and on the SARIF physical location. */
  readonly file: string;
  /** Path to the source bytes the machine is extracted from. */
  readonly sourcePath: string;
  /** Optional path to the bytes read at verification time (drift detection); defaults to sourcePath. */
  readonly replaySourcePath?: string;
  /** Extraction class; defaults to `typescript`. R-206..212 add `java`/`python`/`groovy`/`kotlin`/`swift`/`javascript`/`arkts`. */
  readonly language?: FormalLanguage;
  /** Optional test file read by `formal discover` to propose invariant candidates (R-302). */
  readonly testPath?: string;
  readonly initial: string;
  readonly invariants: readonly { readonly id: string; readonly forbidden: readonly string[] }[];
  readonly invariantSentences: Readonly<Record<string, string>>;
  readonly toolName: string;
  readonly toolVersion: string;
  readonly informationUri?: string;
  readonly cap?: number;
}

/** One command run: either a usable delivery (with its exit code) or an actionable error. */
export interface FormalVerifyResult {
  readonly ok: boolean;
  readonly delivery?: FormalDelivery;
  readonly hasDefect: boolean;
  readonly exitCode: number;
  /** The reader sentences from the spec, carried so the text surface need not re-parse the report. */
  readonly invariantSentences: Readonly<Record<string, string>>;
  readonly error?: string;
}

export type FormalFormat = 'text' | 'json' | 'sarif';

/**
 * Read a spec's source bytes and run the gate once through the R-203 bundle.
 *
 * `readFile` is injected so the pure core is testable without a fixture on disk; the CLI passes a reader
 * backed by `readFileSync`. Nothing is derived here that the gate did not decide.
 */
/** The spec-shape guard shared by the uncached and cached paths: the first reason a spec is invalid, if any. */
function formalSpecError(spec: FormalSpec): string | undefined {
  if (spec.schema !== FORMAL_SPEC_SCHEMA) {
    return `unsupported spec schema '${spec.schema}' (expected '${FORMAL_SPEC_SCHEMA}')`;
  }
  if (spec.invariants.length === 0) {
    return 'spec declares no invariants; there is nothing to verify';
  }
  if (!spec.machine || !spec.file || !spec.sourcePath || !spec.initial) {
    return 'spec is missing machine, file, sourcePath or initial';
  }
  return undefined;
}

export function runFormalVerify(
  spec: FormalSpec,
  readFile: (path: string) => string,
): FormalVerifyResult {
  const invalid = formalSpecError(spec);
  if (invalid !== undefined) return fail(invalid);

  let source: string;
  let replaySource: string | undefined;
  try {
    source = readFile(spec.sourcePath);
    replaySource =
      spec.replaySourcePath === undefined ? undefined : readFile(spec.replaySourcePath);
  } catch (error) {
    return fail(`cannot read source: ${error instanceof Error ? error.message : String(error)}`);
  }

  const input: FormalDeliveryInput = {
    machine: spec.machine,
    file: spec.file,
    source,
    ...(replaySource === undefined ? {} : { replaySource }),
    ...(spec.language === undefined ? {} : { language: spec.language }),
    initial: spec.initial,
    invariants: spec.invariants,
    ...(spec.cap === undefined ? {} : { cap: spec.cap }),
    toolName: spec.toolName,
    toolVersion: spec.toolVersion,
    ...(spec.informationUri === undefined ? {} : { informationUri: spec.informationUri }),
    invariantSentences: spec.invariantSentences,
  };

  const delivery = deliverFormalVerdict(input);
  return {
    ok: true,
    delivery,
    hasDefect: delivery.hasDefect,
    exitCode: delivery.hasDefect ? FORMAL_EXIT_CONFIRMED : FORMAL_EXIT_OK,
    invariantSentences: spec.invariantSentences,
  };
}

function fail(error: string): FormalVerifyResult {
  return {
    ok: false,
    hasDefect: false,
    exitCode: FORMAL_EXIT_ERROR,
    invariantSentences: {},
    error,
  };
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** A thrown value as a message: an Error contributes its message, anything else its string form. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * R-304 — the cache key of one formal run: `cacheKey(obligationDigest, sourceDigest, backendDigest)`.
 *
 * The obligation digest covers every spec field that shapes the delivery (machine, file, language,
 * initial, the invariant set, the sentences, tool identity, information URI and cap), with
 * invariants and sentences canonicalised by id so declaration order cannot split one run into two.
 * The source digest covers the source bytes and, when replay detection is declared, the replay
 * bytes. The backend digest covers the extraction class and the declared tool identity. A change to
 * any of the three yields a different key, so a stored result is never reused across it.
 */
export function formalCacheKey(spec: FormalSpec, source: string, replaySource?: string): string {
  const language = spec.language ?? 'typescript';
  const obligations = {
    machine: spec.machine,
    file: spec.file,
    language,
    initial: spec.initial,
    invariants: spec.invariants
      .map((invariant) => ({
        id: invariant.id,
        forbidden: [...invariant.forbidden].sort(),
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    invariantSentences: Object.fromEntries(
      Object.entries(spec.invariantSentences).sort(([left], [right]) => left.localeCompare(right)),
    ),
    toolName: spec.toolName,
    toolVersion: spec.toolVersion,
    ...(spec.informationUri === undefined ? {} : { informationUri: spec.informationUri }),
    ...(spec.cap === undefined ? {} : { cap: spec.cap }),
  };
  const obligationDigest = sha256(JSON.stringify(obligations));
  const sourceDigest = sha256(
    replaySource === undefined ? source : `${source}\u0000${replaySource}`,
  );
  const backendDigest = sha256(`in-repo-formal|${language}|${spec.toolName}|${spec.toolVersion}`);
  return cacheKey(obligationDigest, sourceDigest, backendDigest);
}

/** Parse a `--budget-ms` value: absent is no ceiling, a non-negative integer is a ceiling in ms. */
function parseBudget(value: string | undefined): { ok: true; ceiling?: number } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (!/^\d+$/.test(value)) return { ok: false };
  return { ok: true, ceiling: Number(value) };
}

/**
 * A stored result is a delivery only when it has the shape a delivery has and records no defect:
 * the cache never stores a confirmed finding, so an entry that claims one is refused.
 */
function cachedDeliveryOf(identity: string, value: unknown): FormalDelivery {
  // `parseVerifyCache` already guarantees `value` is a non-array object.
  const record = value as Record<string, unknown>;
  const verdict = record['verdict'];
  const sarif = record['sarif'];
  const wellFormed =
    typeof record['report'] === 'string' &&
    typeof record['sourceSha'] === 'string' &&
    record['hasDefect'] === false &&
    typeof verdict === 'object' &&
    verdict !== null &&
    typeof (verdict as Record<string, unknown>)['kind'] === 'string' &&
    typeof sarif === 'object' &&
    sarif !== null;
  if (!wellFormed) {
    throw new Error(`cached result for '${identity}' is not a no-defect delivery`);
  }
  return value as FormalDelivery;
}

/**
 * Format one run for the surface a consumer actually reads. All three formats describe the SAME verdict;
 * a failed run carries its actionable error in every format rather than an empty success.
 */
export function formatFormalResult(
  result: FormalVerifyResult,
  format: FormalFormat,
  cache?: FormalCacheReport,
): string {
  if (!result.ok || result.delivery === undefined) {
    // `fail()` always sets `error`; a failed run with no message cannot be produced by this module.
    const error = result.error as string;
    if (format === 'json') {
      return JSON.stringify(
        {
          schema: FORMAL_RESULT_SCHEMA,
          ok: false,
          exitCode: FORMAL_EXIT_ERROR,
          ...(cache === undefined ? {} : { cache }),
          error,
        },
        null,
        2,
      );
    }
    if (format === 'sarif') {
      // A run that could not execute is not a clean result set; a SARIF result with an error-level
      // configuration message keeps a scanner from reading "no results" as "proved".
      return JSON.stringify(
        {
          version: '2.1.0',
          $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
          runs: [
            {
              tool: { driver: { name: 'code-analyzer', rules: [] } },
              results: [
                {
                  ruleId: 'FormalVerificationError',
                  level: 'error',
                  message: { text: error },
                },
              ],
            },
          ],
        },
        null,
        2,
      );
    }
    return `ERROR: ${error}`;
  }

  const delivery = result.delivery;
  if (format === 'json') {
    return JSON.stringify(
      {
        schema: FORMAL_RESULT_SCHEMA,
        ok: true,
        hasDefect: result.hasDefect,
        exitCode: result.exitCode,
        ...(cache === undefined ? {} : { cache }),
        delivery,
      },
      null,
      2,
    );
  }
  if (format === 'sarif') {
    return JSON.stringify(delivery.sarif, null, 2);
  }
  return formatText(delivery, result.invariantSentences, cache);
}

/** The minicheck-style terminal verdict: REFUTED with the shortest trace, or PROVED with no jargon. */
function formatText(
  delivery: FormalDelivery,
  invariantSentences: Readonly<Record<string, string>>,
  cache?: FormalCacheReport,
): string {
  const lines: string[] = [];
  if (delivery.verdict.kind !== 'confirmed-finding') {
    lines.push('PROVED');
    // The report renderer always emits a `# machine` heading as its first line.
    lines.push(`machine: ${delivery.report.split('\n')[0]!.replace(/^#\s*/, '')}`);
    lines.push(
      `no grounded defect was confirmed (source sha256 ${delivery.sourceSha.slice(0, 12)}…)`,
    );
    return withCacheLine(lines, cache);
  }

  lines.push('REFUTED');
  for (const violation of delivery.verdict.violations) {
    const sentence = invariantSentences[violation.invariantId];
    lines.push(
      `[REFUTED] ${violation.invariantId}${sentence === undefined ? '' : ` — ${sentence}`}`,
    );
    const trace = violation.counterexample.join(' → ');
    lines.push(`  ${violation.counterexample.length - 1} step(s): ${trace}`);
    violation.groundedHops.forEach((hop, index) => {
      lines.push(
        `  ${String(index).padStart(2, '0')} ${hop.from} → ${hop.to}  [${hop.anchor.file}:${hop.anchor.line}]`,
      );
    });
  }
  lines.push(`fingerprint: ${delivery.fingerprints.join(', ')}`);
  return withCacheLine(lines, cache);
}

/** Append the one-line cache report to a verdict; absent when no cache was requested. */
function withCacheLine(lines: string[], cache: FormalCacheReport | undefined): string {
  if (cache !== undefined) {
    lines.push(
      cache.hit
        ? 'cache: hit (unchanged obligation, source and backend)'
        : cache.stored
          ? 'cache: miss (result stored)'
          : 'cache: miss (finding, not stored)',
    );
  }
  return lines.join('\n');
}

/** Parse and validate a spec file's bytes. Exported so the gate can pin the contract independently. */
export function parseFormalSpec(bytes: string): FormalSpec {
  const parsed: unknown = JSON.parse(bytes);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('formal spec must be a JSON object');
  }
  const candidate = parsed as Record<string, unknown>;
  if (typeof candidate['schema'] !== 'string') {
    throw new Error("formal spec is missing the 'schema' field");
  }
  return candidate as unknown as FormalSpec;
}

/** R-304: what a `--cache` run did — reused a stored delivery, stored a fresh one, or neither. */
export interface FormalCacheReport {
  readonly hit: boolean;
  readonly stored: boolean;
}

/** The seams a real process supplies and a test captures — no mock framework, just injected IO. */
export interface FormalCommandIo {
  readonly exists: (path: string) => boolean;
  readonly readFile: (path: string) => string;
  readonly writeFile: (path: string, bytes: string) => void;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly exit: (code: number) => void;
  /** Optional clock seam for the `--budget-ms` ceiling; defaults to `Date.now`. */
  readonly now?: () => number;
}

/** Options the `verify` subcommand accepts. */
export interface FormalVerifyOptions {
  readonly format?: string;
  readonly output?: string;
  /** R-304: path of the incremental cache file; absent means no cache is read or written. */
  readonly cache?: string;
  /** R-304: wall-clock ceiling in milliseconds; exceeding it is a recorded timeout (exit 1). */
  readonly budgetMs?: string;
}

/**
 * The whole `formal verify` action as one injectable function. Every branch — missing spec, malformed
 * spec, bad format, output-to-file, stdout, confirmed and proved — is reachable without spawning a
 * process, so the E2E user story exercises the real command path end to end with captured IO.
 */
export function executeFormalVerify(
  specPath: string,
  opts: FormalVerifyOptions,
  io: FormalCommandIo,
): void {
  let spec: FormalSpec;
  try {
    if (!io.exists(specPath)) throw new Error(`spec file not found: ${specPath}`);
    spec = parseFormalSpec(io.readFile(specPath));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.stderr(`[code-analyzer] ${message}\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return;
  }

  const format = opts.format ?? 'text';
  if (format !== 'text' && format !== 'json' && format !== 'sarif') {
    io.stderr(`[code-analyzer] unsupported format '${format}'\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return;
  }

  const budget = parseBudget(opts.budgetMs);
  if (!budget.ok) {
    io.stderr('[code-analyzer] --budget-ms must be a non-negative integer\n');
    io.exit(FORMAL_EXIT_ERROR);
    return;
  }

  const startedAt = (io.now ?? Date.now)();
  if (opts.cache === undefined) {
    // Uncached path: byte-for-byte the R-204 surface, with the ceiling applied when requested.
    const result = runFormalVerify(spec, io.readFile);
    const over = budgetFailure(budget.ceiling, startedAt, io);
    emitResult(over === undefined ? result : fail(over), format, undefined, opts.output, io);
    return;
  }

  executeCachedVerify(spec, opts.cache, format, budget.ceiling, startedAt, io, opts.output);
}

/** Report a verdict, appending the cache line when one was requested. */
function emitResult(
  result: FormalVerifyResult,
  format: FormalFormat,
  cache: FormalCacheReport | undefined,
  output: string | undefined,
  io: FormalCommandIo,
): void {
  const text = formatFormalResult(result, format, cache);
  if (output === undefined) io.stdout(`${text}\n`);
  else io.writeFile(output, `${text}\n`);
  io.exit(result.exitCode);
}

/** A ceiling exceeded is a recorded timeout message; absent ceiling and a run within it are undefined. */
function budgetFailure(
  ceiling: number | undefined,
  startedAt: number,
  io: FormalCommandIo,
): string | undefined {
  if (ceiling === undefined) return undefined;
  const elapsed = (io.now ?? Date.now)() - startedAt;
  return withinBudget(elapsed, ceiling) === 'timeout'
    ? `verification exceeded budget: ${elapsed}ms > ${ceiling}ms ceiling`
    : undefined;
}

/**
 * The cached path: compute the key from the spec, source and backend bytes, reuse a stored delivery
 * only on an exact key match, store only a no-defect delivery and never store on failure or timeout.
 */
function executeCachedVerify(
  spec: FormalSpec,
  cachePath: string,
  format: FormalFormat,
  ceiling: number | undefined,
  startedAt: number,
  io: FormalCommandIo,
  output: string | undefined,
): void {
  const invalid = formalSpecError(spec);
  if (invalid !== undefined) {
    emitResult(fail(invalid), format, { hit: false, stored: false }, output, io);
    return;
  }

  let cache: VerifyCache = EMPTY_VERIFY_CACHE;
  if (io.exists(cachePath)) {
    try {
      cache = parseVerifyCache(io.readFile(cachePath));
    } catch (error) {
      io.stderr(`[code-analyzer] invalid cache: ${messageOf(error)}\n`);
      io.exit(FORMAL_EXIT_ERROR);
      return;
    }
  }

  let source: string;
  let replaySource: string | undefined;
  try {
    source = io.readFile(spec.sourcePath);
    replaySource =
      spec.replaySourcePath === undefined ? undefined : io.readFile(spec.replaySourcePath);
  } catch (error) {
    emitResult(
      fail(`cannot read source: ${messageOf(error)}`),
      format,
      { hit: false, stored: false },
      output,
      io,
    );
    return;
  }

  const key = formalCacheKey(spec, source, replaySource);
  const cached = lookupCached(cache, spec.machine, key);
  let hit = false;
  let result: FormalVerifyResult;
  if (cached !== undefined) {
    let delivery: FormalDelivery;
    try {
      delivery = cachedDeliveryOf(spec.machine, cached);
    } catch (error) {
      io.stderr(`[code-analyzer] invalid cache: ${messageOf(error)}\n`);
      io.exit(FORMAL_EXIT_ERROR);
      return;
    }
    hit = true;
    result = {
      ok: true,
      delivery,
      hasDefect: false,
      exitCode: FORMAL_EXIT_OK,
      invariantSentences: spec.invariantSentences,
    };
  } else {
    result = runFormalVerify(spec, io.readFile);
  }

  const over = budgetFailure(ceiling, startedAt, io);
  if (over !== undefined) {
    emitResult(fail(over), format, { hit, stored: false }, output, io);
    return;
  }

  let stored = false;
  const delivery = result.delivery;
  if (!hit && delivery !== undefined && !delivery.hasDefect) {
    io.writeFile(cachePath, formatVerifyCache(storeCached(cache, spec.machine, key, delivery)));
    stored = true;
  }

  emitResult(result, format, { hit, stored }, output, io);
}

/**
 * The standard IO seams backed by the real filesystem and process. Exported and overridable so a test
 * can exercise the real wiring (including the reader default) without actually exiting the process.
 */
export function processIo(overrides: Partial<FormalCommandIo> = {}): FormalCommandIo {
  return {
    exists: existsSync,
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, bytes) => writeFileSync(path, bytes, 'utf8'),
    // Bound references, not fresh closures: the process seams stay the real ones and v8 does not
    // count a wrapper function that a test can never call without exiting the runner.
    stdout: process.stdout.write.bind(process.stdout),
    stderr: process.stderr.write.bind(process.stderr),
    exit: process.exit.bind(process),
    ...overrides,
  };
}

/**
 * The `formal` command group. `verify <spec>` is the only subcommand: one spec in, one verdict out.
 * The command is a thin commander wrapper over `executeFormalVerify`, whose IO seams make it testable
 * end to end; `index.ts` wires the real filesystem reader.
 */
export function createFormalCommand(io: FormalCommandIo = processIo()): Command {
  const formal = new Command('formal').description(
    'Grounded finite-state verification of real source (R-204)',
  );

  formal
    .command('verify')
    .description('Verify a formal spec and emit text, json or sarif')
    .argument('<spec>', 'path to a code-analyzer/formal-spec/1 JSON file')
    .option('-f, --format <format>', 'Output format: text, json or sarif', 'text')
    .option('-o, --output <path>', 'Write the report to a file instead of stdout')
    .option('--cache <path>', 'Read and write an incremental verification cache file')
    .option(
      '--budget-ms <ms>',
      'Wall-clock ceiling for one run; exceeding it is a recorded timeout',
    )
    .action(
      (
        specPath: string,
        opts: { format?: string; output?: string; cache?: string; budgetMs?: string },
      ) => {
        executeFormalVerify(specPath, opts, io);
      },
    );

  return formal;
}
