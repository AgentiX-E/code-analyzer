// The user story the `focused` preset exists for, proved on the corpus that priced it:
//
// A team adopting the reviewer says "I do not want design remarks, and I do not want more than eight comments on a pull
// request". Before this preset there was no name for that request: the profile switch could drop categories and the
// budget was a number in a policy list in a script, and the two had never been combined in anything a caller could ask
// for. §248's sweep priced the combination - 36.51 F1 on AACR against 32.14, 27.57 on Martian against 29.36 - and the
// product could not be told to run it.
//
// **This is an end-to-end case rather than a unit restatement**: it reads the published artifacts' own 504 and 943 judged
// findings, maps them through the public `EmissionSubject` shape, and drives them through the same
// `applyEmissionPolicy` entry the harness and the CLI call. Every number asserted here is a number the sweep prints, so a
// preset that drifted from its own measurement fails this file rather than a document.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { FOCUSED_EMISSION_STEPS, applyEmissionPolicy } from '@code-analyzer/intelligence';

import { maximumMatching } from '../../.github/scripts/aacr-policy-sweep.mjs';

interface Ranked {
  readonly pr: string;
  readonly path: string;
  readonly category: string;
  readonly severity: string;
  readonly score: number;
  readonly startLine: number;
  readonly matchedGoldens: readonly number[];
}

function load(path: string): Ranked[] {
  const artifact = JSON.parse(readFileSync(path, 'utf8')) as { rankedFindings: Ranked[] };
  return artifact.rankedFindings;
}

/** What the preset posts, pull request by pull request, and what those comments were judged to describe. */
function posted(findings: readonly Ranked[]) {
  const byPull = new Map<string, Ranked[]>();
  for (const finding of findings) {
    const list = byPull.get(finding.pr) ?? [];
    list.push(finding);
    byPull.set(finding.pr, list);
  }
  let emitted = 0;
  let credited = 0;
  for (const list of byPull.values()) {
    // **The order is the order the run ranked them in**, which is the order a reader would have been shown; the cut is
    // "the first eight", not "the eight with the highest score".
    const cut = applyEmissionPolicy(list, FOCUSED_EMISSION_STEPS).kept;
    emitted += cut.length;
    credited += maximumMatching(cut.map((finding) => finding.matchedGoldens));
  }
  return { emitted, credited };
}

describe('a team that asks for defects only gets the policy the corpus priced', () => {
  it('posts 189 comments on AACR and keeps 103 of them right, against 271 and 132 for the shipped policy', () => {
    // The two shipped figures are §248's: 271 comments carrying 132 credited goldens on this corpus's 452. The preset
    // trades 82 comments and 29 credited goldens for precision - 54.5 % against 48.7 % - which is the whole claim it
    // makes, and the reason it is not a default.
    const result = posted(load('benchmarks/aacr-run-47967866401-contract-shared.json'));
    expect(result).toEqual({ emitted: 189, credited: 103 });
    expect(103 / 189).toBeGreaterThan(132 / 271);
  });

  it('posts 263 comments on Martian and keeps 64 of them right, against 429 and 83', () => {
    // **Here the preset gains rather than trades**: F1 27.57 → 29.36, on both halves of the split. The two corpora
    // disagreeing about the same policy is the reason it is a named preset and not a default.
    const result = posted(load('benchmarks/martian-bench.json'));
    expect(result).toEqual({ emitted: 263, credited: 64 });
  });

  it('never posts a design remark, which is the request the caller actually made', () => {
    const kept = applyEmissionPolicy(
      load('benchmarks/aacr-run-47967866401-contract-shared.json'),
      FOCUSED_EMISSION_STEPS,
    ).kept;
    const remarks = kept.filter((finding) =>
      ['architecture', 'performance', 'style', 'test'].includes(finding.category),
    );
    expect(remarks).toEqual([]);
    // And it did not empty the review: the categories above the prior's floor are all still there.
    expect(new Set(kept.map((finding) => finding.category))).toEqual(
      new Set(['bug', 'security', 'maintainability', 'documentation']),
    );
  });
});
