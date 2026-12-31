// @code-analyzer — the telemetry boundary is structural, not a promise in a design document.
//
// The design puts a provider-neutral `Telemetry` port in `@code-analyzer/core` and a host-side microglia
// adapter outside the repository. That only stays true if nothing adds the dependency or the import, so
// `scripts/telemetry-deps-gate.mjs` refuses both, and this test drives the real gate as CI would: clean
// fixtures pass, a dependency or an import on either side fails with the file named, and lookalike names
// are not flagged.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/telemetry-deps-gate.mjs');

function runGate(repo: string, extraArgs: string[] = []): { ok: boolean; output: string } {
  try {
    const output = execFileSync(process.execPath, [GATE, '--repo', repo, ...extraArgs], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, output };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function makeRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'telemetry-gate-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(resolve(abs, '..'), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

describe('telemetry dependency gate', () => {
  it('passes on the repository itself', () => {
    const result = runGate(ROOT, ['--json']);
    expect(result.ok).toBe(true);
    const parsed = JSON.parse(result.output) as {
      manifests: number;
      files: number;
      violations: string[];
    };
    expect(parsed.violations).toEqual([]);
    expect(parsed.manifests).toBeGreaterThanOrEqual(8);
    expect(parsed.files).toBeGreaterThan(1000);
  });

  it('accepts clean manifests and non-trivial imports', () => {
    const repo = makeRepo({
      'package.json': JSON.stringify({
        name: 'fixture',
        dependencies: { 'microlog-utils': '1.0.0', 'opentelemetry-shim': '1.0.0' },
      }),
      'packages/core/package.json': JSON.stringify({
        name: '@fixture/core',
        dependencies: { '@code-analyzer/shared': 'workspace:*' },
      }),
      'packages/core/src/index.ts': [
        "import { readFileSync } from 'node:fs';",
        "import type { GraphNode } from '@code-analyzer/shared';",
        '// No @opentelemetry/api dependency here, and no microglia either.',
        "export const label = 'microglia-utils is a different package';",
        'export type T = GraphNode;',
        '',
      ].join('\n'),
    });
    try {
      const result = runGate(repo);
      expect(result.ok).toBe(true);
      expect(result.output).toContain('telemetry boundary holds');
      expect(result.output).toContain('2 manifest(s), 1 source file(s)');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('fails on an OpenTelemetry dependency in any manifest section', () => {
    for (const section of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      const repo = makeRepo({
        'package.json': JSON.stringify({ name: 'fixture' }),
        'packages/core/package.json': JSON.stringify({
          name: '@fixture/core',
          [section]: { '@opentelemetry/api': '^1.9.0' },
        }),
      });
      try {
        const result = runGate(repo);
        expect(result.ok).toBe(false);
        expect(result.output).toContain('packages/core/package.json');
        expect(result.output).toContain(section);
        expect(result.output).toContain('@opentelemetry/api');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    }
  });

  it('fails on a microglia dependency and on its sibling packages', () => {
    for (const name of ['microglia', '@agentix-e/microglia', '@agentix-e/microglia-server']) {
      const repo = makeRepo({
        'package.json': JSON.stringify({ name: 'fixture' }),
        'packages/intelligence/package.json': JSON.stringify({
          name: '@fixture/intelligence',
          dependencies: { [name]: '^1.0.0' },
        }),
      });
      try {
        const result = runGate(repo);
        expect(result.ok).toBe(false);
        expect(result.output).toContain(`dependencies names ${name}`);
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    }
  });

  it('fails on every import form of a forbidden package', () => {
    const cases = [
      "import { trace } from '@opentelemetry/api';",
      "import type { Span } from '@opentelemetry/sdk-trace-node';",
      "const { openMicroglia } = require('@agentix-e/microglia');",
      "const { openMicroglia } = require('microglia');",
      "export { openMicroglia } from '@agentix-e/microglia/dist/index.js';",
      "const loaded = await import('@opentelemetry/api');",
    ];
    for (const line of cases) {
      const repo = makeRepo({
        'package.json': JSON.stringify({ name: 'fixture' }),
        'packages/core/src/loader.ts': `${line}\n`,
      });
      try {
        const result = runGate(repo);
        expect(result.ok).toBe(false);
        expect(result.output).toContain('packages/core/src/loader.ts');
        expect(result.output).toContain('imports');
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    }
  });

  it('reports an unreadable manifest as a violation', () => {
    const repo = makeRepo({
      'package.json': '{ not json',
    });
    try {
      const result = runGate(repo);
      expect(result.ok).toBe(false);
      expect(result.output).toContain('package.json: unreadable JSON');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('ignores a missing packages directory and non-source extensions', () => {
    const repo = makeRepo({
      'package.json': JSON.stringify({ name: 'fixture' }),
      'packages/core/README.md': "import '@opentelemetry/api';\n",
      'packages/core/src/note.txt': "import '@opentelemetry/api';\n",
    });
    try {
      const result = runGate(repo);
      expect(result.ok).toBe(true);
      expect(result.output).toContain('1 manifest(s), 0 source file(s)');

      const bare = makeRepo({ 'package.json': JSON.stringify({ name: 'fixture' }) });
      try {
        expect(runGate(bare).ok).toBe(true);
      } finally {
        rmSync(bare, { recursive: true, force: true });
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
