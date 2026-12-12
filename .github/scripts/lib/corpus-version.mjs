// @code-analyzer/scripts — which answer key a run is scored against, named rather than walked into
//
// **The harness used to find the corpus by walking the clone and taking the first file it met:**
//
//     walk(BENCH, 0);
//     return hits[0] ?? null;
//
// `alibaba/aacr-bench` carries `dataset/v1`, `dataset/v2` and `dataset/v2.1`, each with its own `positive_samples.json` -
// **196, 151 and 148 rows**. The file a run was scored against was therefore decided by `readdirSync` order: the run that
// recorded `datasetRows: 196` read `v1` because `v1` came back first, and a runner whose directory iteration differed
// would have scored 148 rows against a label that says `Alibaba-Aone/aacr-bench` and nothing else.
//
// **Two defects, and they are the same one.** A choice made by iteration order is a choice nobody made; and an artifact
// that cannot say which version it read is a figure whose corpus is a guess - the §128 family, one level up, in the
// field that decides what every other field means.
//
// **The repair is a name, not a preference.** `v1` is what every figure in this tree was measured on, so it is the
// default; a run that wants another version says so, and **a run whose named version is absent refuses rather than
// falling back** - because a fallback is exactly the silent substitution this file exists to stop.

import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** The version every published figure was measured on. Changing it is a re-baseline, not a default. */
export const DEFAULT_CORPUS_VERSION = 'v1';

/**
 * **The corpus file a run is scored against, or the refusal that says the choice was not made.**
 *
 * `version` is a single path segment and is checked as one: a version that could climb (`../`) is a version that could
 * read a file outside the clone, and the check costs one regex.
 *
 * `required: false` is for the negative samples, which a corpus may ship without: **an optional file that is absent is
 * `null` and an optional file that is present is read** - while a required one that is absent is a refusal.
 */
export function resolveCorpusFile({
  dir,
  name,
  version = DEFAULT_CORPUS_VERSION,
  required = true,
}) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(version)) || version === '.' || version === '..')
    throw new Error(
      `"${String(version)}" is not a corpus version: it has to be one path segment, so a version cannot name a file ` +
        'outside the clone',
    );

  const file = join(dir, 'dataset', version, name);
  if (existsSync(file)) return { file, version, required };

  if (required === false) return { file: null, version, required };
  throw new Error(
    `the corpus at ${dir} has no dataset/${version}/${name}. A version is a choice, so this refuses rather than ` +
      'scoring whatever the clone happens to contain first - set AACR_CORPUS_VERSION to the version this run is ' +
      `against, or clone the version it names (this tree's figures are all measured on ${DEFAULT_CORPUS_VERSION})`,
  );
}

/**
 * **Resolve the answer key for the board the dispatch named.**
 *
 * AACR-Bench is versioned under `dataset/<version>`; Martian's committed conversion is a single
 * `positive_samples.json` at the root of `benchmarks/martian`. **Applying AACR's version resolver to Martian looked for
 * `benchmarks/martian/dataset/v1/positive_samples.json`, which does not exist**, so the run wrote a skip marker and the
 * downstream steps read the previous tracked figure. That is the §58.1 defect one layer below the run: a skip must never
 * leave a stale figure able to present itself as this run's output.
 *
 * The board therefore chooses the layout, and the version is `null` on Martian because that corpus has no versions to
 * name. A missing Martian file is still a refusal; only the path is different.
 */
export function resolveBoardCorpus({ board, dir, version = DEFAULT_CORPUS_VERSION }) {
  if (board === 'martian') {
    const file = join(dir, 'positive_samples.json');
    if (!existsSync(file))
      throw new Error(`the Martian corpus at ${dir} has no positive_samples.json`);
    return { file, version: null, corpusFile: 'positive_samples.json' };
  }
  const resolved = resolveCorpusFile({ dir, name: 'positive_samples.json', version });
  return { ...resolved, corpusFile: `dataset/${version}/positive_samples.json` };
}
