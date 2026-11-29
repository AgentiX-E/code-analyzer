// The user story #16 names, and the gap that was silent:
//
// A HarmonyOS engineer points the analyser at an ArkUI application. Its pages are `.ets` files — real ArkTS with
// `@Entry struct Home { build() { … } }`. The `ArkTSProvider` could parse those pages in a unit test, but the product
// never reached it: `.ets` was absent from the extension map, so the scan phase's `if (!language) continue` dropped
// every page before a provider was asked. The index came back green and empty for the whole application.
//
// This is an end-to-end scenario, not a unit restatement: it copies real application sources (pinned by commit and
// SHA-256 in the corpus manifest), indexes them through the same `analyze_repository` registry the server exposes,
// and reads the graph the pipeline actually produced. Before the wiring fix this found zero arkts nodes — a silent
// skip that no provider-level test could see, because the provider was never called.

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl, type ToolRegistry } from '@code-analyzer/mcp';

interface Source {
  readonly file: string;
  readonly repo: string;
  readonly commit: string;
  readonly sha256: string;
  readonly license: string;
}

const corpusDir = resolve(process.cwd(), 'tests', 'fixtures', 'corpus', 'arkts');
const sources = (
  JSON.parse(readFileSync(join(corpusDir, 'SOURCES.json'), 'utf8')) as { sources: Source[] }
).sources;

let checkout: string;
let registry: ToolRegistry;
let indexedFiles: string[] = [];
let languages: string[] = [];
let names: string[] = [];
let nodeCount = 0;

beforeAll(async () => {
  checkout = mkdtempSync(join(tmpdir(), 'arkui-is-indexed-'));
  mkdirSync(join(checkout, 'pages'), { recursive: true });
  indexedFiles = [];
  for (const source of sources) {
    // The one ArkTS 1.2 page the grammar deliberately cannot fully read is left out here: this story is about the
    // pages the product claims to support, and a partial-read tripwire already has its own unit test.
    if (source.file === 'camera-index.ets') continue;
    copyFileSync(join(corpusDir, source.file), join(checkout, 'pages', source.file));
    indexedFiles.push(source.file);
  }

  registry = createToolRegistry();
  const store = new InMemoryGraphStore();
  const context = new ToolContextImpl(store, { llm: null });
  const result = await registry.execute(
    'analyze_repository',
    { path: checkout, projectId: 'arkui-app' },
    context,
  );
  expect(result.isError).not.toBe(true);

  const nodes = store.getAllNodes();
  nodeCount = nodes.length;
  languages = nodes.map((n) => n.language ?? '');
  names = nodes.map((n) => n.name);
});

afterAll(() => {
  rmSync(checkout, { recursive: true, force: true });
});

describe('#16 user story: an ArkUI application is indexed, not silently skipped', () => {
  it('uses real, provenance-pinned application pages', () => {
    expect(indexedFiles.length).toBeGreaterThanOrEqual(5);
    for (const source of sources) {
      expect(source.license).toBe('Apache-2.0');
      expect(source.commit).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it('indexes the .ets pages into the graph instead of dropping them', () => {
    // Before the wiring fix `getLanguageFromFilename('.ets')` was null, the scan skipped every file, and this was 0.
    expect(nodeCount).toBeGreaterThan(0);
    expect(languages.filter((l) => l === 'arkts').length).toBeGreaterThan(0);
  });

  it('captures the struct a component is declared with', () => {
    // `v1-home.ets` declares `struct Home`; its name was unreachable in a graph that never read the file.
    expect(names).toContain('Home');
  });

  it('captures the build lifecycle method inside the struct', () => {
    expect(names).toContain('build');
  });

  it('does not mislabel an ArkTS page as TypeScript', () => {
    // A `.ets` page read by the TypeScript provider would lose struct and ArkUI components; the language of the
    // captured nodes must name the dialect the provider actually used.
    expect(languages).toContain('arkts');
    expect(languages.filter((l) => l === 'typescript')).toHaveLength(0);
  });
});
