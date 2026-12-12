// The answer key a run is scored against was decided by directory order
//
// **`findSamples` walked the clone and returned `hits[0]`.** `alibaba/aacr-bench` ships `dataset/v1` (196 rows),
// `dataset/v2` (151) and `dataset/v2.1` (148), each with a `positive_samples.json`, so which corpus a run was scored
// against depended on which directory `readdirSync` returned first. The artifact recorded the corpus as
// `Alibaba-Aone/aacr-bench (Apache-2.0, public on Hugging Face)` and **could not say which of the three it read**.
//
// **So the version is named, the named version is the one that must exist, and an absent one refuses rather than falling
// back to whatever is there** - because a fallback is a silent substitution of the answer key, which is the one
// substitution no comparison survives.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CORPUS_VERSION,
  resolveBoardCorpus,
  resolveCorpusFile,
} from '../../../.github/scripts/lib/corpus-version.mjs';

/** A clone with the versions a run might meet, and the row count each one carries. */
function corpusWith(versions: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'aacr-corpus-'));
  for (const version of versions) {
    mkdirSync(join(dir, 'dataset', version), { recursive: true });
    writeFileSync(join(dir, 'dataset', version, 'positive_samples.json'), '[]');
  }
  return dir;
}

describe('resolveCorpusFile — a version is a choice, not an iteration order', () => {
  it('defaults to v1, because every figure in this tree was measured on it', () => {
    expect(DEFAULT_CORPUS_VERSION).toBe('v1');
  });

  it('resolves the named version even when a later one is present', () => {
    const dir = corpusWith(['v1', 'v2', 'v2.1']);
    expect(resolveCorpusFile({ dir, name: 'positive_samples.json' }).file).toBe(
      join(dir, 'dataset/v1/positive_samples.json'),
    );
  });

  it('resolves a version a run names, rather than the first one in the tree', () => {
    const dir = corpusWith(['v1', 'v2.1']);
    const resolved = resolveCorpusFile({ dir, name: 'positive_samples.json', version: 'v2.1' });
    expect(resolved.version).toBe('v2.1');
    expect(resolved.file).toBe(join(dir, 'dataset/v2.1/positive_samples.json'));
  });

  it('refuses when the named version is absent, instead of scoring whatever is there', () => {
    const dir = corpusWith(['v2', 'v2.1']);
    expect(() => resolveCorpusFile({ dir, name: 'positive_samples.json' })).toThrow(/v1/);
  });

  it('reads an optional file that is absent as absent, and not as an empty corpus', () => {
    const dir = corpusWith(['v1']);
    expect(
      resolveCorpusFile({ dir, name: 'negative_samples.json', required: false }).file,
    ).toBeNull();
  });

  it('refuses a version that is not one path segment', () => {
    const dir = corpusWith(['v1']);
    expect(() =>
      resolveCorpusFile({ dir, name: 'positive_samples.json', version: '../v1' }),
    ).toThrow(/one path segment/);
  });
});

describe('the board chooses the corpus layout', () => {
  it('reads Martian at the root of its committed conversion, with no AACR version', () => {
    const dir = mkdtempSync(join(tmpdir(), 'martian-corpus-'));
    writeFileSync(join(dir, 'positive_samples.json'), '[]');
    expect(resolveBoardCorpus({ board: 'martian', dir })).toEqual({
      file: join(dir, 'positive_samples.json'),
      version: null,
      corpusFile: 'positive_samples.json',
    });
  });

  it('refuses a missing Martian file instead of falling back to an AACR layout', () => {
    const dir = mkdtempSync(join(tmpdir(), 'martian-corpus-'));
    expect(() => resolveBoardCorpus({ board: 'martian', dir })).toThrow(
      /no positive_samples.json/u,
    );
  });

  it('keeps AACR on the named version', () => {
    const dir = corpusWith(['v1', 'v2']);
    expect(resolveBoardCorpus({ board: 'aacr', dir, version: 'v2' })).toEqual({
      file: join(dir, 'dataset/v2/positive_samples.json'),
      version: 'v2',
      required: true,
      corpusFile: 'dataset/v2/positive_samples.json',
    });
  });
});

describe('the harness reads the version it names, and says so in the artifact', () => {
  const source = readFileSync(
    join(import.meta.dirname, '..', '..', '..', '.github', 'scripts', 'aacr-bench.mjs'),
    'utf8',
  );

  it('resolves the corpus through the version, not by walking the clone', () => {
    expect(source).toContain("from './lib/corpus-version.mjs'");
    expect(source).toContain(
      'resolveBoardCorpus({ board: BOARD, dir: BENCH, version: CORPUS_VERSION })',
    );
    // **The walk that chose by directory order is gone**, and its absence is the repair: a `hits[0]` that survives is a
    // second way to pick the answer key.
    expect(source).not.toMatch(/hits\[0\]/);
  });

  it('records the version and the file in the artifact that outlives the run', () => {
    expect(source).toContain("corpusVersion: BOARD === 'martian' ? null : CORPUS_VERSION");
    expect(source.replace(/\s+/gu, ' ')).toContain(
      "corpusFile: BOARD === 'martian' ? 'positive_samples.json' : `dataset/${CORPUS_VERSION}/positive_samples.json`",
    );
  });
});
