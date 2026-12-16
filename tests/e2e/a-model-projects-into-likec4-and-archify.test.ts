// The user story: I already compiled the deterministic architecture explorer and now need to hand the same facts to
// the two ecosystems my team uses — LikeC4 for `.c4` sources and Archify for an architecture diagram IR — without
// letting a second analyser invent different edges.
//
// This is end-to-end through the shipped CLI: `architecture explore --json` writes the explorer, then
// `architecture project` emits both formats from that JSON. Both are byte-identical across runs, the emitted
// LikeC4 sources carry every explorer node and relation, and the Archify JSON passes the structural validator.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  validateArchifyArchitecture,
  validateLikeC4Projection,
  projectArchitectureToArchify,
  projectArchitectureToLikeC4,
} from '@code-analyzer/intelligence';
import type { ArchitectureExplorer } from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'cross-repo-coordination-real.json');
const scratch = mkdtempSync(join(tmpdir(), 'architecture-project-e2e-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface RunOutcome {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runCli(args: readonly string[]): RunOutcome {
  const result = spawnSync(TSX, ['packages/cli/src/index.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('architecture project end-to-end', () => {
  const explorerJson = join(scratch, 'explorer.json');

  it('explores the real fixture into an explorer JSON', () => {
    const result = runCli([
      'architecture',
      'explore',
      '--topology',
      FIXTURE,
      '--json',
      explorerJson,
      '--output',
      join(scratch, 'map.html'),
    ]);
    expect(result.status).toBe(0);
    expect(result.stdout.length).toBeGreaterThan(0);
  });

  it('projects the explorer into validated LikeC4 sources deterministically', () => {
    const first = join(scratch, 'likec4-a');
    const second = join(scratch, 'likec4-b');
    const one = runCli([
      'architecture',
      'project',
      '--explorer',
      explorerJson,
      '--format',
      'likec4',
      '--output',
      first,
    ]);
    const two = runCli([
      'architecture',
      'project',
      '--explorer',
      explorerJson,
      '--format',
      'likec4',
      '--output',
      second,
    ]);
    expect(one.status).toBe(0);
    expect(two.status).toBe(0);
    expect(one.stdout).toContain('ARCHITECTURE-PROJECT format=likec4');
    expect(one.stdout).toContain('issues=0');
    const model = JSON.parse(readFileSync(explorerJson, 'utf8')) as ArchitectureExplorer;
    const projection = projectArchitectureToLikeC4(model);
    expect(validateLikeC4Projection(projection)).toEqual([]);
    expect(one.stdout).toContain(`elements=${String(projection.elementCount)}`);
    expect(one.stdout).toContain(`relationships=${String(projection.relationshipCount)}`);
    for (const name of ['spec.c4', 'model.c4', 'views.c4'] as const) {
      const text = readFileSync(join(first, name), 'utf8');
      expect(text).toBe(readFileSync(join(second, name), 'utf8'));
      expect(text).toBe(projection.files[name]);
    }
  });

  it('projects the explorer into a validated Archify diagram deterministically', () => {
    const first = join(scratch, 'archify-a.json');
    const second = join(scratch, 'archify-b.json');
    const one = runCli([
      'architecture',
      'project',
      '--explorer',
      explorerJson,
      '--format',
      'archify',
      '--output',
      first,
    ]);
    const two = runCli([
      'architecture',
      'project',
      '--explorer',
      explorerJson,
      '--format',
      'archify',
      '--output',
      second,
    ]);
    expect(one.status).toBe(0);
    expect(two.status).toBe(0);
    expect(one.stdout).toContain('ARCHITECTURE-PROJECT format=archify');
    const text = readFileSync(first, 'utf8');
    expect(text).toBe(readFileSync(second, 'utf8'));
    const parsed = JSON.parse(text) as unknown;
    expect(validateArchifyArchitecture(parsed)).toEqual([]);
    const model = JSON.parse(readFileSync(explorerJson, 'utf8')) as ArchitectureExplorer;
    const expected = projectArchitectureToArchify(model);
    expect(parsed).toEqual(expected);
    expect(one.stdout).toContain(`components=${String(expected.components.length)}`);
    expect(one.stdout).toContain(`connections=${String(expected.connections.length)}`);
  });

  it('fails closed with exit 2 on malformed invocations', () => {
    const badFormat = runCli([
      'architecture',
      'project',
      '--explorer',
      explorerJson,
      '--format',
      'dot',
      '--output',
      join(scratch, 'bad'),
    ]);
    expect(badFormat.status).toBe(2);
    expect(badFormat.stderr).toContain('--format must be likec4 or archify');

    const missing = runCli([
      'architecture',
      'project',
      '--explorer',
      join(scratch, 'absent.json'),
      '--format',
      'archify',
      '--output',
      join(scratch, 'absent.json.out'),
    ]);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('[code-analyzer]');
  });
});
