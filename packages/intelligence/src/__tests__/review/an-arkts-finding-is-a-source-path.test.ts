// #16 / priority-language consistency: an ArkTS finding stands on a source path.
//
// R-182 made `.ets` a first-class language in four places: the shared language union, the extension map, the provider
// loader, and the LLM language rules. It missed a fifth: `reviewPathClass`, the path classifier that the shipped
// emission policy applies on the scored path and that the package exports as a public capability. Its `source`
// regex named java/kt/kts/groovy/swift but not `ets`, so every ArkTS finding fell through to `other` - a class the
// `drop-path-class` step prices differently, and a wrong bucket in the artifact's `droppedByPathClass` report.
//
// This is a red-first regression over the real, provenance-pinned ArkTS application paths, driving the two public
// entries (`reviewPathClass` and `applyEmissionPolicy`) that a reader and the harness actually call. Before the fix
// these cases fail: the paths classify as `other`, and a source-only policy drops them.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { applyEmissionPolicy, REVIEW_PATH_CLASSES, reviewPathClass } from '../../index.js';

const corpusDir = resolve(process.cwd(), 'tests', 'fixtures', 'corpus', 'arkts');
const sources = (
  JSON.parse(readFileSync(join(corpusDir, 'SOURCES.json'), 'utf8')) as {
    sources: ReadonlyArray<{ file: string; path: string; commit: string; license: string }>;
  }
).sources;

/** The real upstream paths, not invented ones - a classifier tested on imagined paths prices a shape nobody ships. */
const arktsPaths = sources.map((source) => source.path);

describe('an ArkTS finding is classified as source, not other', () => {
  it('classifies every real pinned ArkUI page path as source', () => {
    expect(arktsPaths.length).toBeGreaterThanOrEqual(5);
    for (const source of sources) {
      expect(source.license).toBe('Apache-2.0');
      expect(source.commit).toMatch(/^[0-9a-f]{40}$/);
    }
    for (const path of arktsPaths) {
      expect([path, reviewPathClass(path)]).toEqual([path, 'source']);
    }
  });

  it('reads an upper-case .ETS extension case-insensitively, as the classifier does for every other language', () => {
    expect(reviewPathClass('entry/src/main/ets/pages/Home.ETS')).toBe('source');
  });

  it('answers one of the declared classes for an ArkTS path, so the six-class contract cannot drift', () => {
    for (const path of arktsPaths) expect(REVIEW_PATH_CLASSES).toContain(reviewPathClass(path));
  });

  it('keeps an ArkTS finding under a source-only emission policy, and drops a test finding', () => {
    // The public policy shape `drop-path-class` names classes, not categories. A reader asking for "source only"
    // names the other five classes; before the fix the ArkTS finding is in `other` and is silently dropped.
    const steps = [
      {
        kind: 'drop-path-class' as const,
        classes: ['test', 'fixture', 'vendored', 'docs', 'other'],
      },
    ];
    const items = [
      { id: 'arkts', path: arktsPaths[0]!, category: 'bug' },
      { id: 'ts', path: 'src/main/index.ts', category: 'bug' },
      { id: 'test', path: 'tests/unit/x.test.ts', category: 'bug' },
    ];

    const kept = applyEmissionPolicy(items, steps).kept.map((item) => item.id);

    expect(kept).toContain('arkts');
    expect(kept).toContain('ts');
    expect(kept).not.toContain('test');
  });

  it('does not pull a non-source config file that merely sits under an ets directory into the source class', () => {
    // The classifier reads the extension, not the directory name: a README under an `ets/` folder is still docs.
    expect(reviewPathClass('entry/src/main/ets/README.md')).toBe('docs');
  });
});
