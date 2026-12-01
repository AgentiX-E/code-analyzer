// @code-analyzer/analyzer — R-199: the OWASP Benchmark is scored on two independently labelled trees, not one.
//
// Row 31 stayed `PART` because only the released v1.2 tree was gated. The v1.2beta tag is a second tree with its own
// answer file, its own `benchmark.properties` and 2 740 different testcases. A number measured on one tree and floored
// on one tree is a demonstration; the same number reproduced on a second tree is a measurement. The registry below is
// the single source of truth both the scorer and the gate read, so a tree cannot be scored under one identity and
// floored under another. This test is written before the module exists (RED): it asserts the two trees are distinct,
// pinned, and that the registry refuses to answer for a tree it does not know. No mock — the real module and the real
// committed artifacts are read.

import { describe, expect, it } from 'vitest';

import {
  OWASP_TREES,
  treeByExpectedFile,
  treeByName,
  treeFromArtifact,
  type OWaspTreeName,
} from '../../../scripts/lib/owasp-trees.mjs';

const NAMES: readonly OWaspTreeName[] = ['released', 'beta'];

describe('a second OWASP tree is a measurement, not a relabel', () => {
  it('knows exactly two trees, each pinned to its own commit, label file and label SHA', () => {
    expect(NAMES).toEqual(['released', 'beta']);
    for (const name of NAMES) {
      const tree = treeByName(name);
      expect(tree.name).toBe(name);
      expect(tree.ref).toMatch(/^[0-9a-f]{40}$/);
      expect(tree.expectedFile).toMatch(/^expectedresults-1\.2(beta)?\.csv$/);
      expect(tree.expectedResultsSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(tree.artifact).toBe(
        name === 'released'
          ? 'benchmarks/owasp-benchmark.json'
          : 'benchmarks/owasp-benchmark-beta.json',
      );
    }
    // The two trees are genuinely distinct: different commit, different answer file, different SHA.
    expect(treeByName('released').ref).not.toBe(treeByName('beta').ref);
    expect(treeByName('released').expectedFile).not.toBe(treeByName('beta').expectedFile);
    expect(treeByName('released').expectedResultsSha256).not.toBe(
      treeByName('beta').expectedResultsSha256,
    );
  });

  it('tells the trees apart by the answer-file name, which is where the old scorer guessed wrong', () => {
    expect(treeByExpectedFile('expectedresults-1.2.csv').name).toBe('released');
    expect(treeByExpectedFile('expectedresults-1.2beta.csv').name).toBe('beta');
  });

  it('refuses to answer for an answer file or a tree it does not know', () => {
    expect(() => treeByExpectedFile('expectedresults.csv')).toThrow(
      /unknown|expectedresults-1\.2/i,
    );
    expect(() => treeByExpectedFile('')).toThrow();
    expect(() => treeByName('gamma' as OWaspTreeName)).toThrow(/unknown/i);
  });

  it('identifies a tree from its artifact and rejects one that carries a foreign or missing label SHA', () => {
    const beta = treeByName('beta');
    const record = {
      corpus: {
        expectedFile: beta.expectedFile,
        expectedResultsSha256: beta.expectedResultsSha256,
        cases: 2740,
        vulnerable: 1415,
      },
    };
    expect(treeFromArtifact(record).name).toBe('beta');

    expect(() =>
      treeFromArtifact({
        corpus: {
          ...record.corpus,
          expectedResultsSha256: treeByName('released').expectedResultsSha256,
        },
      }),
    ).toThrow(/sha/i);
    expect(() =>
      treeFromArtifact({ corpus: { ...record.corpus, expectedResultsSha256: undefined } }),
    ).toThrow(/sha/i);
    expect(() => treeFromArtifact({ corpus: {} })).toThrow();
  });

  it('exposes all pinned refs through one frozen map, so the scorer and the gate cannot drift', () => {
    expect(Object.isFrozen(OWASP_TREES)).toBe(true);
    expect(Object.keys(OWASP_TREES).sort()).toEqual(['beta', 'released']);
  });
});
