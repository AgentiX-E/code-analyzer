// @code-analyzer — the architecture model is pinned by a committed corpus, and the pin is checked by breaking it
//
// **Why a corpus and not another fixture in the unit file.** `architecture-view.test.ts` builds its nodes inline, so a
// change to the projector and a change to the fixture can arrive in one commit and no test notices: the assertion moves
// with the behaviour. The corpus in `conformance/architecture/` is an *input on disk* and `expected.v1.json` is an
// *output on disk*; a change to either the projector or the corpus that moves the model fails here, which is the only
// way a projection this structural can be said to be stable.
//
// **And the second half matters as much: a checker that always passes is not a check.** One case perturbs a field of the
// expectation and asserts the checker names it, so the green above is a fact about the model rather than about the
// checker's willingness to agree.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  checkConformance,
  differences,
  expectFor,
  materialise,
  type ArchitectureCorpus,
  type ArchitectureExpectation,
} from '../../../scripts/architecture-conformance.js';

const ROOT = resolve(__dirname, '../../..');
const CORPUS = JSON.parse(
  readFileSync(resolve(ROOT, 'conformance/architecture/corpus.json'), 'utf8'),
) as ArchitectureCorpus;
const EXPECTED = JSON.parse(
  readFileSync(resolve(ROOT, 'conformance/architecture/expected.v1.json'), 'utf8'),
) as ArchitectureExpectation;

describe('the committed architecture corpus', () => {
  it('reproduces the committed expectation exactly', () => {
    expect(checkConformance(CORPUS, EXPECTED)).toEqual([]);
  });

  it('declares the version it was written for, so a shape change cannot be read as the old shape', () => {
    expect(EXPECTED.version).toBe(CORPUS.version);
    expect(EXPECTED.model.rootPath).toBe(CORPUS.rootPath);
  });

  it('covers the four shapes the projector is defined over', () => {
    /**
     * A corpus that exercises one shape proves one rule. These four are the ones §229 argues for and each of them is a
     * different branch of the projector:
     *
     *   1. two packages, so a cross-package edge has somewhere to go;
     *   2. two symbols in one file, so the file is one element rather than two;
     *   3. a same-package edge, which must be dropped;
     *   4. a `Folder` node, which must not become a file.
     */
    const packages = EXPECTED.model.elements.filter((element) => element.kind === 'package');
    const files = EXPECTED.model.elements.filter((element) => element.kind === 'file');
    expect(packages.map((element) => element.fqn).sort()).toEqual([
      'packages.analyzer',
      'packages.mcp',
    ]);
    // **One file element for two symbols**, which is the roll-up.
    expect(files.map((element) => element.fqn).sort()).toEqual([
      'packages.analyzer.src.a.ts',
      'packages.mcp.src.b.ts',
    ]);
    // **Two relationships and not three**: the `CALLS` edge inside `packages.analyzer` is dropped by construction, and
    // the two `IMPORTS` edges point opposite ways so both survive as distinct package pairs.
    expect(EXPECTED.model.relationships).toHaveLength(2);
    expect(EXPECTED.model.relationships.map((relationship) => relationship.kind)).toEqual([
      'IMPORTS',
      'IMPORTS',
    ]);
    // **The folder never became a file**, which is the container-label rule.
    expect(files.some((element) => element.fqn.includes('src.ts'))).toBe(false);
  });

  it('carries the line of the change as the relationship evidence, because a diagram without evidence is a guess', () => {
    for (const relationship of EXPECTED.model.relationships) {
      expect(relationship.evidence.length).toBeGreaterThan(0);
      for (const evidence of relationship.evidence) {
        expect(evidence.path.startsWith(CORPUS.rootPath)).toBe(true);
        expect(typeof evidence.line).toBe('number');
      }
    }
  });

  it('produces no validation issue, which is the claim the corpus exists to keep true', () => {
    expect(EXPECTED.issues).toEqual([]);
  });

  it('materialises exactly the nodes the corpus declares, with no extra node invented', () => {
    const { nodes, edges } = materialise(CORPUS);
    expect(nodes.map((node) => node.id)).toEqual(CORPUS.nodes.map((node) => node.id));
    expect(edges.map((edge) => edge.id)).toEqual(CORPUS.edges.map((edge) => edge.id));
  });
});

describe('the checker', () => {
  it('names the first field that moved rather than reporting only inequality', () => {
    const drifted: ArchitectureExpectation = {
      ...EXPECTED,
      model: {
        ...EXPECTED.model,
        elements: EXPECTED.model.elements.map((element, at) =>
          at === 0 ? { ...element, parent: 'somewhere.else' } : element,
        ),
      },
    };
    const problems = checkConformance(CORPUS, drifted);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toContain('elements[0].parent');
  });

  it('names a length change as a length change, because a missing element is not a renamed one', () => {
    const problems = differences([1, 2], [1]);
    expect(problems[0]).toContain('length');
  });

  it('names an absent key in both directions, so a field that appears is a drift too', () => {
    expect(differences({ a: 1 }, {}).join(' ')).toContain('absent');
    expect(differences({}, { a: 1 }).join(' ')).toContain('absent');
  });

  it('refuses to compare an array with an object, which is a shape change and not a value change', () => {
    expect(differences([], {})[0]).toContain('array-ness');
  });

  it('stops after eight problems, because a report longer than the diff is one nobody reads', () => {
    const many = Array.from({ length: 20 }, (_, at) => at);
    const shifted = many.map((value) => value + 1);
    expect(differences(many, shifted).length).toBeLessThanOrEqual(8);
  });

  it('regenerates the same model twice, so the expectation cannot be order-dependent', () => {
    expect(expectFor(CORPUS)).toEqual(expectFor(CORPUS));
  });
});
