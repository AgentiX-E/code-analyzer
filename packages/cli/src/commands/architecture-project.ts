// @code-analyzer/cli — `architecture project`: project the explorer model into LikeC4 or Archify
//
// **One command to hand the same facts to another ecosystem.** The command reads the explorer JSON written by
// `architecture explore --json`, validates it with the explorer's second pass, projects it with the deterministic
// pure function for the requested format, validates the projection with the format's fail-closed structural
// validator, and only then writes files. No network call, no model call, no second analyser.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  projectArchitectureToArchify,
  projectArchitectureToLikeC4,
  validateArchifyArchitecture,
  validateArchitectureExplorer,
  validateLikeC4Projection,
  type ArchitectureExplorer,
  type ArchitectureProjectionIssue,
} from '@code-analyzer/intelligence';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionString(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Parse the explorer JSON and fail closed when it is not a structurally valid explorer model. */
export function parseArchitectureExplorerDocument(text: string): ArchitectureExplorer {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`explorer is not valid JSON: ${String(error)}`);
  }
  if (
    !isRecord(parsed) ||
    !Array.isArray(parsed['nodes']) ||
    !Array.isArray(parsed['relations']) ||
    !isRecord(parsed['specification'])
  ) {
    throw new Error('explorer document is not an architecture explorer model');
  }
  const model = parsed as unknown as ArchitectureExplorer;
  let issues;
  try {
    issues = validateArchitectureExplorer(model);
  } catch {
    throw new Error('architecture explorer failed validation: malformed model shape');
  }
  if (issues.length > 0) {
    throw new Error(
      `architecture explorer failed validation: ${issues
        .map((issue) => `${issue.code}@${issue.location}`)
        .join(', ')}`,
    );
  }
  return model;
}

/** Fail closed before any projection file is written. */
export function assertProjectionValid(
  format: 'likec4' | 'archify',
  issues: readonly ArchitectureProjectionIssue[],
): void {
  if (issues.length > 0) {
    throw new Error(
      `${format} projection failed validation: ${issues
        .map((issue) => `${issue.code}@${issue.location}`)
        .join(', ')}`,
    );
  }
}

export interface ArchitectureProjectCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/**
 * Execute `architecture project --explorer <file> --format <likec4|archify> --output <path>`.
 *
 * For `likec4`, `--output` is a directory that receives `spec.c4`, `model.c4` and `views.c4`; for `archify`,
 * `--output` is the JSON file for the architecture diagram IR.
 */
export function executeArchitectureProjectCommand(
  raw: Record<string, unknown>,
): ArchitectureProjectCommandResult {
  try {
    const explorerFile = optionString(raw, 'explorer');
    if (explorerFile === undefined) throw new Error('--explorer <file> is required');
    const format = optionString(raw, 'format');
    if (format === undefined) throw new Error('--format <likec4|archify> is required');
    if (format !== 'likec4' && format !== 'archify') {
      throw new Error(`--format must be likec4 or archify, received "${format}"`);
    }
    const output = optionString(raw, 'output');
    if (output === undefined) throw new Error('--output <path> is required');

    const model = parseArchitectureExplorerDocument(readFileSync(explorerFile, 'utf8'));
    if (format === 'likec4') {
      const projection = projectArchitectureToLikeC4(model);
      assertProjectionValid('likec4', validateLikeC4Projection(projection));
      mkdirSync(output, { recursive: true });
      const names = ['spec.c4', 'model.c4', 'views.c4'] as const;
      const written: string[] = [];
      for (const name of names) {
        const target = join(output, name);
        writeFileSync(target, projection.files[name], 'utf8');
        written.push(target);
      }
      const stdout = [
        `ARCHITECTURE-PROJECT format=likec4 elements=${String(projection.elementCount)} relationships=${String(
          projection.relationshipCount,
        )} views=${String(projection.views)} issues=0`,
        ...written.map((path) => `Wrote ${path}`),
        '',
      ].join('\n');
      return { stdout, stderr: '', exitCode: 0 };
    }

    const diagram = projectArchitectureToArchify(model);
    assertProjectionValid('archify', validateArchifyArchitecture(diagram));
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, `${JSON.stringify(diagram, null, 2)}\n`, 'utf8');
    const stdout = `ARCHITECTURE-PROJECT format=archify components=${String(
      diagram.components.length,
    )} boundaries=${String(diagram.boundaries.length)} connections=${String(
      diagram.connections.length,
    )} issues=0\nWrote ${output}\n`;
    return { stdout, stderr: '', exitCode: 0 };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { stdout: '', stderr: `[code-analyzer] ${message}\n`, exitCode: 2 };
  }
}
