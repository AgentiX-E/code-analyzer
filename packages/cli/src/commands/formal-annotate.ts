// @code-analyzer/cli — R-205: `formal annotate`, the pull-request surface over the R-203 bundle.
//
// **Why this exists.** R-204 gave the grounded finding a terminal (`formal verify`); a reviewer who
// decides on a pull request still could not see it on the diff. `formal annotate` reads the same
// `code-analyzer/formal-spec/1` spec, calls the same `runFormalVerify` action (re-deriving no
// finding), and renders the delivery as GitHub PR check-run annotations in two shapes:
//   - `workflow` — GitHub Actions `::error file=,line=,title=::message` commands (reviewdog's
//     `github-pr-annotations` reporter), which a Runner posts to the diff with NO Checks-write token;
//   - `checks` — a JSON result carrying Checks API annotation objects (snake_case) for a caller that
//     POSTs to the Checks API (reviewdog's `github-pr-check`, conftest/cargo-deny `--format sarif`).
//
// **Anti-fabrication survives the surface.** Because the annotations are derived from the R-203
// delivery, a held, drifted, disagreed or budget-exceeded verdict produces ZERO annotations and
// exit 0 in both shapes — a suppressed finding cannot become a red annotation on a PR.
//
// **Honest boundary.** No network and no token: this command only prints; the caller posts. No 52nd
// MCP tool (the 51-tool answer key is unchanged), no PR App, no Web/WASM surface, no second
// extraction class, no liveness. No leaderboard F1 is derived from it.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import {
  toAnnotationWorkflowCommands,
  toCheckRunAnnotations,
  toChecksAnnotationsJson,
} from '@code-analyzer/intelligence';
import { Command } from 'commander';

import {
  FORMAL_EXIT_CONFIRMED,
  FORMAL_EXIT_ERROR,
  FORMAL_EXIT_OK,
  parseFormalSpec,
  runFormalVerify,
} from './formal.js';

import type { FormalSpec } from './formal.js';
import type { AnnotationMeta, CheckRunAnnotation } from '@code-analyzer/intelligence';

/** The JSON shape this command writes for `--format checks`. */
export const ANNOTATION_RESULT_SCHEMA = 'code-analyzer/annotation-result/1';

export type AnnotationFormat = 'workflow' | 'checks';

/** One annotation command run. */
export interface FormalAnnotationResult {
  readonly ok: boolean;
  readonly hasDefect: boolean;
  readonly exitCode: number;
  readonly annotations: readonly CheckRunAnnotation[];
  readonly error?: string;
}

/** The seams a real process supplies and a test captures — no mock framework, just injected IO. */
export interface FormalAnnotationIo {
  readonly exists: (path: string) => boolean;
  readonly readFile: (path: string) => string;
  readonly writeFile: (path: string, bytes: string) => void;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly exit: (code: number) => void;
}

export interface FormalAnnotationOptions {
  readonly format?: string;
  readonly output?: string;
}

/** Re-exported so callers and tests use the one spec parser the verify command already holds. */
export { parseFormalSpec };

/**
 * Read a spec's source bytes, run the already-gated verify action once, and render its annotations.
 * `readFile` is injected; nothing is derived here that the R-200 gate did not decide.
 */
export function annotateSpec(
  spec: FormalSpec,
  readFile: (path: string) => string,
): FormalAnnotationResult {
  const result = runFormalVerify(spec, readFile);
  if (!result.ok || result.delivery === undefined) {
    return {
      ok: false,
      hasDefect: false,
      exitCode: FORMAL_EXIT_ERROR,
      annotations: [],
      error: result.error,
    };
  }
  const meta: AnnotationMeta = { sentences: result.invariantSentences };
  return {
    ok: true,
    hasDefect: result.hasDefect,
    exitCode: result.exitCode,
    annotations: toCheckRunAnnotations(result.delivery, meta),
  };
}

/**
 * Format one annotation run. `checks` is the self-describing JSON result; `workflow` is the raw
 * GitHub Actions command string (or empty for a suppressed finding). A failed run is actionable in
 * both shapes.
 */
export function formatAnnotationResult(
  result: FormalAnnotationResult,
  format: AnnotationFormat,
): string {
  if (!result.ok) {
    if (format === 'checks') {
      return JSON.stringify(
        {
          schema: ANNOTATION_RESULT_SCHEMA,
          ok: false,
          exitCode: FORMAL_EXIT_ERROR,
          // `fail`-shaped results always carry an error; a failed run with no message cannot be
          // produced by this module, so no fabricated fallback is needed.
          error: result.error as string,
        },
        null,
        2,
      );
    }
    return `ERROR: ${result.error as string}`;
  }
  if (format === 'workflow') {
    return toAnnotationWorkflowCommands(result.annotations);
  }
  const checks = JSON.parse(toChecksAnnotationsJson(result.annotations)) as unknown[];
  return JSON.stringify(
    {
      schema: ANNOTATION_RESULT_SCHEMA,
      ok: true,
      hasDefect: result.hasDefect,
      exitCode: result.exitCode,
      annotations: checks,
    },
    null,
    2,
  );
}

/**
 * The whole `formal annotate` action as one injectable function. Every branch — missing spec,
 * malformed spec, bad format, output-to-file, stdout, grounded and suppressed — is reachable
 * without spawning a process.
 */
export function executeFormalAnnotate(
  specPath: string,
  opts: FormalAnnotationOptions,
  io: FormalAnnotationIo,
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

  const format = opts.format ?? 'workflow';
  if (format !== 'workflow' && format !== 'checks') {
    io.stderr(`[code-analyzer] unsupported format '${format}'\n`);
    io.exit(FORMAL_EXIT_ERROR);
    return;
  }

  const result = annotateSpec(spec, io.readFile);
  const output = formatAnnotationResult(result, format);
  if (opts.output === undefined) io.stdout(`${output}\n`);
  else io.writeFile(opts.output, `${output}\n`);
  io.exit(result.exitCode === FORMAL_EXIT_CONFIRMED ? FORMAL_EXIT_CONFIRMED : FORMAL_EXIT_OK);
}

/**
 * The standard IO seams backed by the real filesystem and process. Overridable so a test can drive
 * the real wiring without exiting. Bound references keep v8 from counting unreachable wrappers.
 */
export function processIo(overrides: Partial<FormalAnnotationIo> = {}): FormalAnnotationIo {
  return {
    exists: existsSync,
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, bytes) => writeFileSync(path, bytes, 'utf8'),
    stdout: process.stdout.write.bind(process.stdout),
    stderr: process.stderr.write.bind(process.stderr),
    exit: process.exit.bind(process),
    ...overrides,
  };
}

/**
 * The `annotate` subcommand. It is added to the `formal` group by `index.ts` rather than by
 * `formal.ts`, so the two command modules never import each other — the only shared code is the
 * spec parser and verify action that `formal.ts` already exports.
 */
export function createFormalAnnotateCommand(io: FormalAnnotationIo = processIo()): Command {
  const annotate = new Command('annotate').description(
    'Render a grounded formal finding as PR check-run annotations (R-205)',
  );
  annotate
    .argument('<spec>', 'path to a code-analyzer/formal-spec/1 JSON file')
    .option('-f, --format <format>', 'Output format: workflow or checks', 'workflow')
    .option('-o, --output <path>', 'Write the annotations to a file instead of stdout')
    .action((specPath: string, opts: { format?: string; output?: string }) => {
      executeFormalAnnotate(specPath, opts, io);
    });
  return annotate;
}
