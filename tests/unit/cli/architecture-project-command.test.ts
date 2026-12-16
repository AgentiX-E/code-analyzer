// @code-analyzer/cli — `architecture project` command (R-282)
//
// These cases pin the CLI shell around the dual projection: flag validation, explorer parsing and fail-closed
// validation, and the exact files written for LikeC4 and Archify.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  assertProjectionValid,
  executeArchitectureProjectCommand,
  parseArchitectureExplorerDocument,
} from '../../../packages/cli/src/commands/architecture-project.js';
import { buildArchitectureExplorer } from '@code-analyzer/intelligence';
import type { ArchitectureExplorer, CrossRepoTopologyLike } from '@code-analyzer/intelligence';

const scratch = mkdtempSync(join(tmpdir(), 'architecture-project-unit-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const topology: CrossRepoTopologyLike = {
  edges: [
    {
      consumerRepo: 'orders',
      providerRepo: 'ledger',
      kind: 'import',
      symbols: ['postEntry'],
      consumerFiles: ['src/orders.ts'],
      providerFiles: ['src/ledger.ts'],
    },
  ],
};

function explorer(): ArchitectureExplorer {
  return buildArchitectureExplorer(topology, { systemName: 'commerce', title: 'Commerce map' });
}

function explorerFile(name: string, model: unknown = explorer()): string {
  const path = join(scratch, name);
  writeFileSync(path, JSON.stringify(model), 'utf8');
  return path;
}

describe('parseArchitectureExplorerDocument', () => {
  it('parses a valid explorer model', () => {
    const parsed = parseArchitectureExplorerDocument(JSON.stringify(explorer()));
    expect(parsed.nodes.length).toBeGreaterThan(0);
  });

  it('refuses malformed JSON, non-models and invalid models', () => {
    expect(() => parseArchitectureExplorerDocument('{')).toThrow(/not valid JSON/);
    expect(() => parseArchitectureExplorerDocument('[]')).toThrow(
      /not an architecture explorer model/,
    );
    expect(() =>
      parseArchitectureExplorerDocument(
        JSON.stringify({ ...explorer(), nodes: [{ bogus: true }], relations: [] }),
      ),
    ).toThrow(/malformed model shape/);
    const wrongId = explorer();
    const first = wrongId.nodes[0] as ArchitectureExplorer['nodes'][number];
    expect(() =>
      parseArchitectureExplorerDocument(
        JSON.stringify({
          ...wrongId,
          nodes: [{ ...first, id: 'n0000000000000000' }, ...wrongId.nodes.slice(1)],
        }),
      ),
    ).toThrow(/id-mismatch/);
  });
});

describe('assertProjectionValid', () => {
  it('accepts an empty issue list and reports every issue otherwise', () => {
    expect(() => assertProjectionValid('likec4', [])).not.toThrow();
    expect(() =>
      assertProjectionValid('archify', [{ code: 'c1', location: '/a', message: 'm' }]),
    ).toThrow('archify projection failed validation: c1@/a');
  });
});

describe('executeArchitectureProjectCommand', () => {
  it('requires --explorer, --format and --output and rejects unknown formats', () => {
    expect(executeArchitectureProjectCommand({ format: 'likec4', output: 'x' })).toMatchObject({
      exitCode: 2,
      stderr: expect.stringContaining('--explorer <file> is required'),
    });
    expect(
      executeArchitectureProjectCommand({ explorer: 'x', format: '', output: 'x' }),
    ).toMatchObject({
      exitCode: 2,
      stderr: expect.stringContaining('--format <likec4|archify> is required'),
    });
    expect(
      executeArchitectureProjectCommand({ explorer: 'x', format: 'likec4', output: '' }),
    ).toMatchObject({
      exitCode: 2,
      stderr: expect.stringContaining('--output <path> is required'),
    });
    expect(
      executeArchitectureProjectCommand({ explorer: 'x', format: 'mermaid', output: 'x' }),
    ).toMatchObject({
      exitCode: 2,
      stderr: expect.stringContaining('--format must be likec4 or archify'),
    });
  });

  it('writes spec.c4, model.c4 and views.c4 for likec4', () => {
    const file = explorerFile('for-likec4.json');
    const output = join(scratch, 'likec4-out');
    const result = executeArchitectureProjectCommand({
      explorer: file,
      format: 'likec4',
      output,
    });
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('ARCHITECTURE-PROJECT format=likec4');
    expect(result.stdout).toContain('issues=0');
    for (const name of ['spec.c4', 'model.c4', 'views.c4']) {
      expect(readFileSync(join(output, name), 'utf8').length).toBeGreaterThan(0);
    }
  });

  it('writes the Archify diagram JSON', () => {
    const file = explorerFile('for-archify.json');
    const output = join(scratch, 'nested', 'archify.json');
    const result = executeArchitectureProjectCommand({
      explorer: file,
      format: 'archify',
      output,
    });
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('ARCHITECTURE-PROJECT format=archify');
    const parsed = JSON.parse(readFileSync(output, 'utf8')) as {
      schema_version: number;
      diagram_type: string;
    };
    expect(parsed.schema_version).toBe(1);
    expect(parsed.diagram_type).toBe('architecture');
  });

  it('returns exit 2 when the explorer file cannot be read', () => {
    const result = executeArchitectureProjectCommand({
      explorer: join(scratch, 'missing.json'),
      format: 'likec4',
      output: join(scratch, 'out'),
    });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('[code-analyzer]');
  });
});
