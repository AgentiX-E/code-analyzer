// The user story #16 promises and the emission classifier broke:
//
// A HarmonyOS engineer points the analyser at an ArkUI application and asks for a review. The pages are `.ets` files.
// R-182 made them index (story #16, E2E `an-arkui-page-is-indexed-not-skipped`), and the review lanes then write findings
// on those pages. Those findings pass through the shipped emission policy, whose `drop-path-class` step classifies a
// finding's path before the per-pull-request budget. Because `reviewPathClass` did not list `ets` among source
// extensions, every such finding was filed as `other` - priced in a different bucket and dropped by any policy that
// keeps only source, while the capability register claimed ArkTS was first-class.
//
// This is an end-to-end case, not a unit restatement: it indexes the real provenance-pinned ArkUI pages through the
// public `analyze_repository` registry, reads the actual `filePath` of the captured ArkTS nodes, and drives those
// real paths through the public `reviewPathClass` and `applyEmissionPolicy` entries the harness and reader call.

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  applyEmissionPolicy,
  reviewPathClass,
  SHIPPED_EMISSION_STEPS,
} from '@code-analyzer/intelligence';
import { createToolRegistry, ToolContextImpl, type ToolRegistry } from '@code-analyzer/mcp';

interface Source {
  readonly file: string;
  readonly commit: string;
  readonly license: string;
}

const corpusDir = resolve(process.cwd(), 'tests', 'fixtures', 'corpus', 'arkts');
const sources = (
  JSON.parse(readFileSync(join(corpusDir, 'SOURCES.json'), 'utf8')) as { sources: Source[] }
).sources;

let checkout: string;
/** The real file paths the pipeline recorded, not paths invented in the test. */
let arktsFilePaths: string[] = [];

beforeAll(async () => {
  checkout = mkdtempSync(join(tmpdir(), 'arkts-emission-e2e-'));
  mkdirSync(join(checkout, 'pages'), { recursive: true });
  for (const source of sources) {
    if (source.file === 'camera-index.ets') continue;
    copyFileSync(join(corpusDir, source.file), join(checkout, 'pages', source.file));
  }

  const registry: ToolRegistry = createToolRegistry();
  const store = new InMemoryGraphStore();
  const context = new ToolContextImpl(store, { llm: null });
  const result = await registry.execute(
    'analyze_repository',
    { path: checkout, projectId: 'arkui-emission' },
    context,
  );
  expect(result.isError).not.toBe(true);

  arktsFilePaths = [
    ...new Set(
      store
        .getAllNodes()
        .filter((node) => node.language === 'arkts' && typeof node.filePath === 'string')
        .map((node) => node.filePath as string),
    ),
  ].filter((path) => path.length > 0);
});

afterAll(() => {
  rmSync(checkout, { recursive: true, force: true });
});

describe('#16 user story: an ArkTS finding is a source finding all the way through emission', () => {
  it('indexed real ArkUI pages so the paths under test are ones the product actually produced', () => {
    expect(arktsFilePaths.length).toBeGreaterThan(0);
    expect(arktsFilePaths.every((path) => path.endsWith('.ets'))).toBe(true);
  });

  it('classifies every real indexed .ets path as source through the public entry', () => {
    for (const path of arktsFilePaths) {
      expect([path, reviewPathClass(path)]).toEqual([path, 'source']);
    }
  });

  it('keeps a finding on a real indexed .ets page under the shipped emission policy', () => {
    // The shipped steps drop the `test` path class, then budget per pull request. A finding on a real ArkUI page must
    // survive both: it stands on source, not test.
    const items = arktsFilePaths.map((path, index) => ({
      id: `arkts-${index}`,
      filePath: path,
      category: 'bug',
      score: 1,
      pr: 'p1',
    }));
    const outcome = applyEmissionPolicy(items, SHIPPED_EMISSION_STEPS);
    expect(outcome.kept.map((item) => item.id)).toEqual(items.map((item) => item.id));
    expect(outcome.droppedByPathClass).toEqual([]);
  });

  it('keeps a real .ets finding under a source-only policy that drops every other class', () => {
    // This is the case the missing `ets` entry silently failed: a reader who keeps only source lost every ArkUI
    // finding, because they were bucketed as `other`.
    const steps = [
      {
        kind: 'drop-path-class' as const,
        classes: ['test', 'fixture', 'vendored', 'docs', 'other'],
      },
    ];
    const items = arktsFilePaths.map((path, index) => ({
      id: `arkts-${index}`,
      filePath: path,
      category: 'bug',
    }));
    const kept = applyEmissionPolicy(items, steps).kept;
    expect(kept.map((item) => item.id)).toEqual(items.map((item) => item.id));
  });
});
