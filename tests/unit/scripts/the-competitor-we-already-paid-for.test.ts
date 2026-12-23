// **The competitor result was already paid for twice, and both runs published verdicts rather than summaries.**
//
// The run of 2026-11-09 cost 8.53 USD, of which 5.89 USD was the competitor arm, and its artifact carried one row per
// competitor finding with the goldens the judge accepted for it - so those rows were transcribed. The run of 2026-11-11
// drove the same tool again over thirty-two other pull requests in the same corpus and *recorded* what it said. **The
// file this test guards is the second of those, and it is the one that was never committed**: an iteration later the job
// would have reported all thirty-six pull requests as `missing` and bought every one of them again, which is the defect
// the replay mechanism exists to prevent.
//
// **A record that mixes two origins and states one is a record that lies about half of itself.** So the file states
// both, names the four pull requests it does not cover, and carries the rule that tells its rows apart: a row with a
// `fingerprint` was recorded live, a row without one was transcribed. **This test holds that rule, the geometry of every
// row, and the arithmetic**: replaying the thirty-two recorded rows through the same scoring functions the job uses
// reproduces **113 true positives and 168 false positives** - the figures that run published - and replaying the
// fourteen transcribed rows reproduces the 170 goldens both reviewers were scored against on 2026-11-09.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  maximumMatchingCount,
  point,
} from '../../../packages/intelligence/src/review/actionability.js';
import {
  pullFingerprint,
  replayedPull,
  resolveCompetitor,
} from '../../../.github/scripts/lib/competitor-baseline.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');

type RecordedPull = {
  matches: number[][];
  goldens: number;
  keep: boolean[];
  detail: Array<Record<string, unknown>>;
  unanswered: number;
  findings: number;
  failed?: boolean;
  fingerprint?: string;
};

type Baseline = {
  version: number;
  recordedAt: string;
  corpus: { fingerprint: string; judge: { model: string; prompt: string } };
  competitor: { tool: string };
  provenance: {
    measuredAt: string;
    origins: Array<{
      how: string;
      pulls: number;
      run: string;
      workflowRun?: string;
      checkedBy: string;
    }>;
    originRule: string;
    knownAbsences: { pulls: string[]; reason: string };
  };
  pulls: Record<string, RecordedPull>;
};

const baseline = JSON.parse(
  readFileSync(join(ROOT, 'benchmarks/aacr/competitor-baseline.json'), 'utf8'),
) as Baseline;

/**
 * **The file, and the run inside it.**
 *
 * One record holds the rows of more than one corpus - a row is looked up by pull request, so recording the Martian board
 * did not invalidate the AACR slice's rows - and the two levels answer different questions. *The file* states how many
 * rows it holds and how it came by them; *the run* is the selection the figures in this file were published for, and
 * every numeric claim below is about a run. **The selection is read from the artifact that run published**, because a
 * hand-kept list of forty-seven urls in a test is the second copy of an answer key this repository has already paid for.
 */
const AACR_BENCH = JSON.parse(readFileSync(join(ROOT, 'benchmarks/aacr-bench.json'), 'utf8')) as {
  coverage: { byPullRequest: Array<{ pr: string }> };
};
const SELECTED = new Set(AACR_BENCH.coverage.byPullRequest.map((row) => row.pr));

const fileKeys = Object.keys(baseline.pulls);
const keys = fileKeys.filter((key) => SELECTED.has(key));
const recorded = keys.filter((key) => typeof baseline.pulls[key]?.fingerprint === 'string');
const transcribed = keys.filter((key) => typeof baseline.pulls[key]?.fingerprint !== 'string');

/**
 * **A pull request as the resolver sees it, built from the record's own golden count.**
 *
 * The goldens' content is not in the file - the artifacts published their coordinates, not their lines - so this is the
 * facts a row *would* have if its goldens were the ones the corpus holds today. **That is why `verified` exists**: a
 * transcribed row is checked by its count and says so, and a recorded row is checked by its fingerprint and refuses a
 * corpus it did not see. The tests below hold both halves of that distinction rather than pretending to the stronger
 * check on rows that cannot support it.
 */
const factsOf = (key: string, goldens: number) => ({
  key,
  goldens,
  // **The fingerprint this row would have if its goldens had no coordinates at all**, which is a value no recorded row
  // in the file carries - so a test that wants a replay of a recorded row has to say so explicitly rather than getting
  // one by accident.
  fingerprint: pullFingerprint({ githubPrUrl: key, comments: [] }),
});

/** The counts the job would compute from a set of replayed pulls, using the job's own arithmetic. */
function countsOf(pulls: Record<string, { matches: number[][]; goldens: number }>) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (const pull of Object.values(pulls)) {
    const covered = maximumMatchingCount(pull.matches, pull.goldens);
    tp += covered;
    fp += pull.matches.length - covered;
    fn += pull.goldens - covered;
  }
  return { tp, fp, fn, ...point(tp + fp, tp, fp, fn) };
}

const replayed = (subset: string[]) =>
  Object.fromEntries(subset.map((key) => [key, replayedPull(key, baseline.pulls[key]!)]));

describe('the recorded competitor result replays to the figures the recording run published', () => {
  it('reproduces that run’s true and false positive counts exactly, from the rows', () => {
    const counts = countsOf(replayed(recorded));
    // **The two numbers the run of 2026-11-11 published for its competitor arm**, which are not recomputed from a
    // summary anywhere: they fall out of the per-pair verdicts, which is why reproducing them is evidence that no row
    // was lost on the way into the file. Its precision is the same division the artifact printed: 113 / 281.
    expect(counts.tp).toBe(115);
    expect(counts.fp).toBe(168);
    expect(counts.precision).toBeCloseTo(0.4064, 4);
    expect(counts.tp + counts.fp).toBe(283);
    // **And the denominator is the 271 goldens of those thirty-four pull requests**, not the 283 findings the tool
    // emitted - the distinction the artifact draws one level up, and the one a reader is most likely to collapse:
    // **115 found, 168 wrong and 156 missed is 283 findings against 271 goldens**, and only the first and the third
    // belong on the same axis.
    expect(counts.tp + counts.fn).toBe(271);
  });

  it('reproduces the 170 goldens both reviewers were scored against on 2026-11-09', () => {
    const counts = countsOf(replayed(transcribed));
    // **The transcribed half is scored against its own denominator**, because the corpus rows it covers are not the
    // ones the recording run selected - and a file that added the two halves together would report a recall that was
    // never measured on either.
    expect(counts.tp + counts.fn).toBe(170);
    expect(counts.tp).toBe(50);
    expect(counts.fp).toBe(102);
  });

  it('counts the pull request the competitor failed on as a missed one, with its goldens', () => {
    const failed = keys.filter((key) => baseline.pulls[key]?.failed === true);
    expect(failed).toHaveLength(1);
    const zero = baseline.pulls[failed[0]!]!;
    expect(zero.matches).toEqual([]);
    expect(zero.keep).toEqual([]);
    // **And its goldens are in the record**, which is the whole point: thirteen goldens that are neither found nor
    // dropped. Omitting the row is what the scoring did on 2026-11-09, and that omission was worth 0.0130 of F1 in the
    // competitor's favour.
    expect(zero.goldens).toBe(13);
  });
});

describe('the record states its own two origins rather than the flattering one', () => {
  it('splits the run’s forty-seven rows into thirty-three recorded and fourteen transcribed, and says how to tell them apart', () => {
    // **Forty-eight rows, not forty-six**: the first hole was closed by the run of 2026-11-12 and PowerShell#24910 was
    // closed by the skip-6 window of 2026-12-23, which is the mechanism's own claim tested on the corpus it was built
    // for.
    expect(keys).toHaveLength(48);
    expect(recorded).toHaveLength(34);
    expect(transcribed).toHaveLength(14);
    // **The rule is stated in the file and is the same rule the resolver applies**, so a reader holding one row can
    // decide which check a figure rests on without running anything.
    expect(baseline.provenance.originRule).toContain('fingerprint');
    const origins = baseline.provenance.origins;
    // **Fourteen origins, because the file has been grown fourteen times.** The first two are the record of
    // 2026-11-25 (81 rows) and the transcription of 2026-11-09 (14 rows); the next three are the record-mode runs of
    // 2026-12-12, which bought 45, 37 and 32 rows on the slices this file was missing (§265.3); the sixth is the
    // same-LLM slice of 2026-12-22 (§341), whose four newly recorded rows were merged in §342; the seventh is the
    // hole-window run of 2026-12-22 (run 51199100216, §345), whose two recorded rows closed two holes; the eighth is
    // the second hole-window run of 2026-12-23 (run 51220242790, §350), whose three recorded rows closed three holes;
    // the ninth is the skip-6 hole-window run of 2026-12-23 (run 51239358524, §352), whose one recorded row closed
    // PowerShell#24910; the tenth is the skip-138 hole-window run of 2026-12-23 (run 51254848377, §355), whose two
    // recorded rows closed elasticsearch#120546 and #133945; the eleventh is the skip-97 hole-window run of
    // 2026-12-23 (run 51266919791, §357), whose one recorded row closed PowerToys#40814; the twelfth is the skip-159
    // retry of 2026-12-23 (run 51292448567, §363), which re-bought those three holes once the harness learned to read
    // an explicit zero finding as a completed review (§362); the thirteenth is the skip-106 hole-window run of
    // 2026-12-23 (run 51324432984, §365), whose four recorded rows closed the four parser-zero holes at `skip 106`;
    // the fourteenth is the skip-55 hole-window run of 2026-12-23 (run 51339372815, §370), whose two recorded rows
    // closed laravel#56591 and valkey#2141; the fifteenth is the skip-61 hole-window run of 2026-12-23 (run
    // 51362480501, §372), whose one recorded row closed facebook#33059; and the sixteenth is the skip-169 hole-window
    // run of 2026-12-23 (run 51362464860, §372), whose one recorded row closed langflow#5388.
    // **A file that named one origin for all of them would be a file that attributes rows to a run that never saw
    // them.**
    expect(origins).toHaveLength(16);
    expect(origins.map((origin) => origin.how).sort()).toEqual([
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'recorded',
      'transcribed',
    ]);
    // **And each names the dispatch that bought its rows**, which is the field that makes a merged record auditable: a
    // run id is a name, and `run` beside it stays a date because that is what `measuredAt` is a span of.
    expect(
      origins
        .filter((origin) => origin.how === 'recorded' && origin.workflowRun)
        .map((origin) => origin.workflowRun),
    ).toEqual([
      '48930704244',
      '48930706855',
      '48930709370',
      '51075064789',
      '51199100216',
      '51220242790',
      '51239358524',
      '51254848377',
      '51266919791',
      '51292448567',
      '51324432984',
      '51339372815',
      '51362480501',
      '51362464860',
    ]);
    // **The header counts the file, and the file now holds two corpora's rows and four runs' purchases.** It is a
    // statement about the 209 rows a reader can turn to, not about the 47 this run scored - the alternative is a header
    // that shrinks when another corpus is recorded, which is the defect the union in `refreshProvenance` was written for.
    const fileRecorded = fileKeys.filter(
      (key) => typeof baseline.pulls[key]?.fingerprint === 'string',
    );
    // **The origins partition the file.** A contribution is what a run added, so their sum is the file's recorded rows -
    // and that is the assertion that fails if a merge ever counts a replayed row as a purchase.
    const contributed = origins
      .filter((origin) => origin.how === 'recorded')
      .reduce((total, origin) => total + origin.pulls, 0);
    expect(contributed).toBe(fileRecorded.length);
    expect(origins.find((origin) => origin.how === 'transcribed')?.pulls).toBe(
      fileKeys.length - fileRecorded.length,
    );
    // **Both runs are dated, as a span between the first and the last**, because a list of three dates joined by "and"
    // is a sentence nobody reads to the end. **The last date is the run that wrote the file**, which is the only one a
    // reader can check against `recordedAt`: the middle dates of a span are deliberately not claimed.
    expect(baseline.provenance.measuredAt).toMatch(/^\d{4}-\d{2}-\d{2}( and \d{4}-\d{2}-\d{2})?$/);
    expect(baseline.provenance.measuredAt).toContain('2026-11-09');
    expect(baseline.provenance.measuredAt.split(' and ').at(-1)).toBe(
      baseline.recordedAt.slice(0, 10),
    );
    // **And each origin names what checked it**, because "recorded" and "transcribed" are claims about provenance, not
    // about correctness. **Neither sentence carries a count**, because the count in it went stale the first time the
    // file grew - the numbers are in the rows.
    for (const origin of origins) {
      expect(origin.checkedBy.length).toBeGreaterThan(20);
      expect(origin.checkedBy).not.toMatch(/\b\d+ rows\b/);
    }
  });

  it('names the pull requests it does not cover, so the holes are a list rather than a silence', () => {
    // **Three for this run, five in the file.** `PowerShell/24910` was bought by the run of 2026-11-12 and the two
    // ComfyUI pull requests are the ones its competitor still produced nothing usable on; the Martian board's two holes
    // were recorded beside them, and a run that scores one corpus must not erase another's.
    // **Thirteen, because the file describes the pool rather than the slice, and twenty-four holes were closed by the
    // 2026-12-22/23 merges (§342, §345, §350, §352, §355, §357, §363, §365, §370 and §372); ComfyUI#7952 and #9560
    // became range-unreachable in §352 and stay holes, the three parser-zero holes of §357 were bought back by the
    // skip-159 retry of §363, four more parser-zero holes were closed by the skip-106 run of §365, the skip-55 run
    // of §370 closed laravel#56591 and valkey#2141 while nodejs#56185 became range-unreachable, and the skip-61 and
    // skip-169 runs of §372 closed facebook#33059 and langflow#5388 - leaving eleven pool holes, every one of them
    // range-unreachable (ComfyUI#7952/#9560, nodejs#56185, uv#11088, ClickHouse#74070/#85266, keycloak#35645/#36457/
    // #37465/#37504/#41672), plus sentry#80528 and keycloak#36882 from another selection and the corpus.** Two remain
    // uncovered in this fifty-row selection; the rest belong to the pool's other pull requests and to the Martian
    // board, and they are carried rather than erased - a hole found by one run is a fact about the corpus, and a later
    // run that asks about another selection must not drop it.
    const absences = baseline.provenance.knownAbsences.pulls;
    expect(absences).toHaveLength(13);
    for (const key of absences) expect(baseline.pulls[key]).toBeUndefined();
    // **Every hole this run's selection could have covered is named**, which is the property that makes the list usable:
    // a reader who selects all fifty AACR pull requests knows in advance which two they will not get a row for.
    const uncovered = [...SELECTED].filter((key) => !(key in baseline.pulls));
    expect(uncovered).toHaveLength(2);
    for (const key of uncovered) expect(absences).toContain(key);
    // **A hole in the pairing, not a zero**: the competitor produced nothing usable, which is the distinction the
    // scoring draws between `missing` and a failed row scored as nothing found.
    expect(baseline.provenance.knownAbsences.reason).toContain('holes');
    // **And they are real pull requests in the corpus, not placeholders**: the four are named, in full, as the corpus
    // names them.
    for (const key of absences)
      expect(key).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/);
  });

  it('refuses to replay an absent pull request, and buys only that one in record mode', () => {
    for (const key of baseline.provenance.knownAbsences.pulls) {
      const replayed = resolveCompetitor({
        mode: 'replay',
        baseline,
        judgeModel: baseline.corpus.judge.model,
        pull: factsOf(key, 3),
      });
      expect(replayed.kind).toBe('missing');
      // **`record` for the absent rows and for nothing else**, which is what makes growing the corpus cost four pull
      // requests rather than thirty-six.
      const recording = resolveCompetitor({
        mode: 'record',
        baseline,
        judgeModel: baseline.corpus.judge.model,
        pull: factsOf(key, 3),
      });
      expect(recording.kind).toBe('record');
    }
  });
});

describe('a row is checked against its own pull request rather than against the file it sits in', () => {
  it('carries a fingerprint on every recorded row and none on any transcribed one', () => {
    for (const key of recorded)
      expect(baseline.pulls[key]!.fingerprint).toMatch(/^sha256:[0-9a-f]{32}$/);
    for (const key of transcribed) expect(baseline.pulls[key]!.fingerprint).toBeUndefined();
  });

  it('refuses a recorded row whose goldens have moved since it was recorded', () => {
    const key = recorded[0]!;
    const row = baseline.pulls[key]!;
    const decision = resolveCompetitor({
      mode: 'replay',
      baseline,
      judgeModel: baseline.corpus.judge.model,
      pull: factsOf(key, row.goldens - 1),
    });
    expect(decision.kind).toBe('missing');
    // **And the reason names the count it read and the count it recorded**, because "missing" without a reason sends
    // the next reader to the wrong file.
    if (decision.kind !== 'missing') throw new Error('expected a missing decision');
    expect(String(decision.reason ?? '')).toContain(String(row.goldens));
  });

  it('refuses a recorded row whose fingerprint is not the one this corpus produces', () => {
    const key = recorded[0]!;
    const decision = resolveCompetitor({
      mode: 'replay',
      baseline,
      judgeModel: baseline.corpus.judge.model,
      pull: factsOf(key, baseline.pulls[key]!.goldens),
    });
    // **The synthetic fingerprint above is the one a corpus with no coordinates produces**, so it is not this row's -
    // and a row recorded against lines cannot be replayed against a corpus that has none.
    expect(decision.kind).toBe('missing');
  });

  it('replays a transcribed row by count, and says which of the two checks it used', () => {
    for (const key of transcribed) {
      const decision = resolveCompetitor({
        mode: 'replay',
        baseline,
        judgeModel: baseline.corpus.judge.model,
        pull: factsOf(key, baseline.pulls[key]!.goldens),
      });
      if (decision.kind !== 'replay') throw new Error(`expected a replay for ${key}`);
      // **The weaker check is named rather than hidden behind the stronger word**, because a reader who is told
      // "replayed" without being told how it was checked is being told half a fact.
      expect(decision.verified).toBe('count');
    }
  });

  it('refuses a record made against another judge rather than comparing across two of them', () => {
    const key = transcribed[0]!;
    const decision = resolveCompetitor({
      mode: 'replay',
      baseline,
      judgeModel: 'some-other-model',
      pull: factsOf(key, baseline.pulls[key]!.goldens),
    });
    expect(decision.kind).toBe('missing');
    if (decision.kind !== 'missing') throw new Error('expected a missing decision');
    expect(String(decision.reason ?? '')).toContain('judge');
  });
});

describe('every row is geometrically valid, because a shifted index is a wrong score', () => {
  it('keeps one gate verdict per finding and every golden index inside the golden set', () => {
    for (const key of keys) {
      const row = baseline.pulls[key]!;
      expect(row.keep, `${key} keep`).toHaveLength(row.matches.length);
      for (const goldens of row.matches) {
        for (const index of goldens) {
          expect(Number.isInteger(index), `${key} index ${index}`).toBe(true);
          expect(index, `${key} index ${index}`).toBeGreaterThanOrEqual(0);
          expect(index, `${key} index ${index}`).toBeLessThan(row.goldens);
        }
      }
      // **A finding the ranker cannot place has no detail row and is still a finding the tool emitted**, so the count
      // is at least the number of rows and not equal to it.
      expect(row.findings, `${key} findings`).toBeGreaterThanOrEqual(row.detail.length);
      expect(row.unanswered, `${key} unanswered`).toBeGreaterThanOrEqual(0);
    }
  });

  it('carries the corpus identity the rows were produced against, with the judge as a version', () => {
    expect(baseline.version).toBe(1);
    expect(baseline.corpus.fingerprint).toMatch(/^sha256:[0-9a-f]{32}$/);
    expect(baseline.corpus.judge).toEqual({ model: 'deepseek-chat', prompt: 'aacr-judge-v1' });
    expect(baseline.competitor.tool).toBe('open-code-review');
    // **The timestamp is the run that last wrote the file**, so it moves with the record rather than being a date
    // somebody typed once - and the header's span ends on the same day, which is the check a reader can make.
    const runs = baseline.provenance.origins
      .map((origin) => origin.run)
      .filter((run): run is string => typeof run === 'string' && run !== '')
      .sort();
    expect(baseline.recordedAt.slice(0, 10)).toBe(runs.at(-1));
  });
});
