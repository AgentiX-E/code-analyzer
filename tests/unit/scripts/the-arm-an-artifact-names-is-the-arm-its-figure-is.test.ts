// **The artifact names the arm its figure is, and the name is a reading rather than a guess about the configuration.**
//
// Run `47836668369` published P 36.84 % · R 17.95 % · F1 24.14 % and declared `scoring.publishedArm = "everything"`,
// and its own rows replayed to P 36.62 % · R 22.22 % · F1 27.66 %. **The published triple was the arm's filing rule's
// point to four decimals** - the headline is `emissionRules.shipped.point` for every configuration, because
// `precision`/`recall`/`f1` are taken from `gated` - and the declared arm was the *list before that rule*.
//
// **Why the wrong name survived.** The field was a three-branch ternary over `AGENT` / `ENSEMBLE` / `PROFILE`, and the
// branch it chose for the reading arm rested on a sentence rather than a measurement: *"the single-pass reader's own
// filing check keeps everything it can locate"*. The probe is ten pull requests of evidence that it does not: 57 of the
// 71 findings the arm emitted survived the check, so `everything` and `shipped` are two different points on the same
// rows and the checker was asked to reproduce one from the other.
//
// **The property this file holds.** For an artifact whose headline is the emission policy's point, the arm it names is
// the arm that reproduces it - and the arm it must *not* name is the full emission, whenever the policy dropped a row.
// Both halves are asserted, because a test that only checked "the named arm reproduces the figure" would pass on the
// old artifact too if the two arms happened to agree.

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { compareReplayToArtifact, replayHeadToHead } from '../../../scripts/lib/paired-replay.mjs';

const REPO = resolve(import.meta.dirname, '../../..');

/**
 * **An artifact in the shape a paid run writes, with the one property the probe measured**: the filing rule keeps three
 * of five findings, so the full emission covers a golden the posted list does not.
 *
 * Four goldens, five findings: the kept list covers 0 and 1, the full emission also covers 3. The published triple is
 * therefore the shipped point (2 of 4 goldens, 1 wrong of 3 posted), and `everything` is a *different* point (3 of 4, 2
 * wrong of 5) - which is what makes the two arms distinguishable at all.
 */
function artifact({ publishedArm }: { publishedArm?: string } = {}) {
  const goldens = 4;
  const findings = [
    { pr: 'a', matchedGoldens: [0], actionable: true, category: 'bug' },
    { pr: 'a', matchedGoldens: [1], actionable: true, category: 'bug' },
    { pr: 'a', matchedGoldens: [], actionable: true, category: 'bug' },
    // **The two rows the filing rule refuses**: one would have covered a golden, so the arm that keeps it scores higher
    // recall and lower precision - the direction the probe saw (17.95 % → 22.22 %).
    { pr: 'a', matchedGoldens: [3], actionable: true, category: 'bug' },
    { pr: 'a', matchedGoldens: [], actionable: true, category: 'bug' },
  ];
  const shipped = { precision: 0.6667, recall: 0.5, f1: 0.5714 };
  return {
    measuredAt: '2026-12-07T00:00:00.000Z',
    ...shipped,
    configuration: { agent: true, ensemble: false, emissionProfile: 'advisory' },
    coverage: {
      byPullRequest: [
        {
          pr: 'a',
          goldens,
          covered: [0, 1],
          emitted: findings.length,
          // **Present, and that is the fact the derivation reads.** Rows written before this field existed cannot be
          // replayed under the policy at all, which is why its absence is a different answer rather than a zero.
          shippedEmitted: 3,
        },
      ],
    },
    rankedFindings: findings,
    ...(publishedArm === undefined ? {} : { scoring: { publishedArm } }),
  };
}

describe('the arm an artifact names is the arm its figure is', () => {
  it('names the emission policy, because the headline is the policy point', () => {
    const bench = artifact({ publishedArm: 'shipped' });
    const verdict = compareReplayToArtifact(
      replayHeadToHead({ bench, baseline: { pulls: {} } }),
      bench,
    );

    expect(verdict.arm).toBe('shipped');
    expect(verdict.mismatches).toEqual([]);
    expect(verdict.ok).toBe(true);
  });

  it('refuses the full emission, because the policy dropped two of the five rows', () => {
    // **The probe's defect, in four lines.** `everything` is a real arm over the same rows and it does not reproduce the
    // published triple - so naming it is not a harmless mislabel, it is a figure the artifact cannot produce.
    const bench = artifact({ publishedArm: 'everything' });
    const replay = replayHeadToHead({ bench, baseline: { pulls: {} } });
    const verdict = compareReplayToArtifact(replay, bench);

    expect(replay.whole.everything.f1).not.toBe(bench.f1);
    expect(replay.whole['shipped']?.f1).toBe(bench.f1);
    expect(verdict.ok).toBe(false);
    expect(verdict.mismatches.length).toBeGreaterThan(0);
  });

  it('derives the policy when the field is absent and the rows carry what the policy posted', () => {
    // **The repair for artifacts already on disk.** An artifact written before `publishedArm` existed still says what it
    // posted per pull request, and that is the one witness the headline has - so the derivation reads it rather than
    // the configuration, which describes the arm that was *asked for*.
    const bench = artifact();
    const verdict = compareReplayToArtifact(
      replayHeadToHead({ bench, baseline: { pulls: {} } }),
      bench,
    );

    expect(verdict.arm).toBe('shipped');
    expect(verdict.ok).toBe(true);
  });

  it('keeps the recorded name when the artifact states one, because a reader may not overrule a record', () => {
    const bench = artifact({ publishedArm: 'everything' });
    expect(
      compareReplayToArtifact(replayHeadToHead({ bench, baseline: { pulls: {} } }), bench).arm,
    ).toBe('everything');
  });

  it('falls back to the gate for an artifact that carries no posted counts at all', () => {
    // `benchmarks/aacr-bench.json` is this shape: it predates `shippedEmitted`, so the only rule its rows can support is
    // the one the gate recomputes. **The fallback is bounded by what the rows can carry** rather than by a date.
    const legacy = JSON.parse(
      readFileSync(resolve(REPO, 'benchmarks/aacr-bench.json'), 'utf8'),
    ) as Record<string, unknown>;
    for (const row of (legacy['coverage'] as { byPullRequest: Array<Record<string, unknown>> })
      .byPullRequest) {
      delete row['shippedEmitted'];
    }
    const verdict = compareReplayToArtifact(
      replayHeadToHead({
        bench: legacy,
        baseline: JSON.parse(
          readFileSync(resolve(REPO, 'benchmarks/aacr/competitor-baseline.json'), 'utf8'),
        ),
      }),
      legacy,
    );

    expect(verdict.arm).toBe('gate');
    expect(verdict.ok).toBe(true);
  });
});

describe('every artifact the repository commits replays to the figure it publishes', () => {
  // **A round that only tested the artifact it had in hand would have caught this defect and not the next one.** The
  // repository commits thirteen benchmark artifacts; eight of them publish a triple and a coverage table, and each one
  // is a claim that its rows produce its number. The list is walked rather than named, so an artifact added next round is
  // checked without anyone remembering to add it.
  const dir = resolve(REPO, 'benchmarks');
  const committed = readdirSync(dir)
    .filter((name) => name.startsWith('aacr-') && name.endsWith('.json'))
    .map((name) => resolve(dir, name))
    .map((path) => {
      try {
        return { path, bench: JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> };
      } catch {
        return null;
      }
    })
    .filter(
      (entry): entry is { path: string; bench: Record<string, unknown> } =>
        entry !== null &&
        typeof entry.bench['precision'] === 'number' &&
        Array.isArray((entry.bench['coverage'] as { byPullRequest?: unknown })?.byPullRequest),
    );

  it('finds the artifacts that publish a figure', () => {
    // A silent skip is the failure mode of a test that walks a directory: if the filter stopped matching, every case
    // below would pass vacuously.
    expect(committed.length).toBeGreaterThanOrEqual(8);
  });

  for (const { path, bench } of committed) {
    it(`replays ${path.split('/').pop() ?? path}`, () => {
      const verdict = compareReplayToArtifact(
        replayHeadToHead({
          bench,
          baseline: JSON.parse(
            readFileSync(resolve(REPO, 'benchmarks/aacr/competitor-baseline.json'), 'utf8'),
          ),
        }),
        bench,
      );
      expect(verdict.mismatches).toEqual([]);
      expect(verdict.ok).toBe(true);
    });
  }
});
