// The two OWASP Benchmark trees, in one place.
//
// **Row 31 stayed `PART` because one tree is a demonstration and two is a measurement.** The released v1.2 tree and the
// v1.2beta tag are separate checkouts: different commit, different answer file, different `benchmark.properties`, and
// 2 740 different servlet testcases. The released tree holds FPR 0 in every category; the beta tree holds TPR 1 in
// every category but flags 76 `crypto` cases that its answer file calls safe — because the beta testcode hardcodes
// `DESEDE/ECB` in those cases, which is a genuinely weak cipher. The engine reports the code and not the label, so the
// beta number is lower and honest. A single scorer that guessed its answer file (`find(startsWith('expectedresults'))`)
// once measured the beta tree while claiming v1.2; this registry makes the tree an explicit input read by both the
// scorer and the gate, so a tree cannot be scored under one identity and floored under another.
//
// Every value here is pinned: the refs are commits, not branches; the SHAs are of the exact answer files the figures
// were computed against. Changing one is a deliberate act that has to be reflected in the artifact and the gate.

const TREES = Object.freeze({
  released: Object.freeze({
    name: 'released',
    ref: 'f40c618c5a709afce350ef06ed2899c85cf586e9',
    expectedFile: 'expectedresults-1.2.csv',
    expectedResultsSha256: '1809f6a690c6cf7dd6685df6ebe2eef8fe3ca93d19a7ca0ce45987ca4f5d78e1',
    artifact: 'benchmarks/owasp-benchmark.json',
    cases: 2740,
    vulnerable: 1415,
  }),
  beta: Object.freeze({
    name: 'beta',
    ref: '2734ae486356765ea4e45393a28e20bcb5047f8c',
    expectedFile: 'expectedresults-1.2beta.csv',
    expectedResultsSha256: 'ae8e9386b13ec0164500f1a6fa3d0fa981495911a0f29e88a611e9a9df1b4567',
    artifact: 'benchmarks/owasp-benchmark-beta.json',
    cases: 2740,
    vulnerable: 1415,
  }),
});

/** The registry itself, frozen so a reader cannot widen it at run time. */
export const OWASP_TREES = TREES;

/** One tree by name; an unknown name is refused rather than defaulted to the released tree. */
export function treeByName(name) {
  const tree = TREES[name];
  if (!tree)
    throw new Error(
      `unknown OWASP tree '${String(name)}'; known trees: ${Object.keys(TREES).join(', ')}`,
    );
  return tree;
}

/** The tree an answer-file name belongs to. The name is the only safe discriminator between the two checkouts. */
export function treeByExpectedFile(expectedFile) {
  const found = Object.values(TREES).find((tree) => tree.expectedFile === expectedFile);
  if (!found) {
    throw new Error(
      `unknown OWASP answer file '${String(expectedFile)}'; expected ${Object.values(TREES)
        .map((t) => t.expectedFile)
        .join(' or ')}`,
    );
  }
  return found;
}

/**
 * Identify the tree an artifact was scored on, from the answer file name and its SHA.
 *
 * **Both are required.** A name alone can be relabelled; a SHA alone can be copied from the other tree. Together they
 * say which exact answer file produced the figures, and a mismatch is refused rather than scored under a guess.
 */
export function treeFromArtifact(record) {
  const corpus = record?.corpus;
  if (!corpus || typeof corpus !== 'object') throw new Error('artifact has no corpus identity');
  const tree = treeByExpectedFile(corpus.expectedFile);
  if (corpus.expectedResultsSha256 !== tree.expectedResultsSha256) {
    throw new Error(
      `${tree.name} artifact carries answer-file SHA '${String(corpus.expectedResultsSha256)}', expected '${tree.expectedResultsSha256}'`,
    );
  }
  return tree;
}
