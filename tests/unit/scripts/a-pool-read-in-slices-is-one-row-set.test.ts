// A measurement that had to fit in one job, and the union that no longer does
//
// **The run that meant to answer the campaign's standing question died in the middle of answering it.** `48803762643`
// asked for all two hundred pull requests of AACR-Bench in one job under the shipped arm; the reviewer finished three
// hours and thirty-four minutes of work and then the hosted runner stopped answering
// (*"the hosted runner lost communication with the server"*), which is what a runner does when the arithmetic of a job
// exceeds the machine rather than the script. **Two hundred pull requests at 3.3 minutes each is eleven hours of job
// time and a memory footprint that grows with the pool**, and the job's own `timeout-minutes: 280` was already an
// admission that the shape was wrong.
//
// **The repair is not a bigger runner.** It is that a corpus can be read in slices, one job each, and that the slices
// can be put back together **without re-scoring anything** - because a finding row already carries the goldens it
// matched, and the shipped cut is a pure function of the rows. So a measurement over the corpus is the union of the
// slices' row sets, and the instrument that proves the union is legitimate is a refusal list.
//
// **Three refusals, and each one is a way a union could be a fabrication:**
//
// 1. **Two slices that reviewed the same pull request.** Then a golden in it is counted twice and precision rises for a
//    reason nobody chose. This is the slice equivalent of `aacr-like-for-like.mjs`'s shared-row rule.
// 2. **Two slices read under different arms.** A union of two arms is not an arm; it is a corpus read by two reviewers
//    and reported as one.
// 3. **Two slices scored against different keys or judges.** The reference comments and the arbiter are part of the
//    figure, exactly as §261.3 says the row set is.
//
// **And one acceptance that matters more than the refusals.** R-242 found that `fold` and `shipped` name the same arm -
// the fold, read from the file rather than spelled in a dispatch - and that after promotion no combination of the other
// names described the product. **So the signature is the resolved knobs, never the mode name.** A merge that compared
// names would refuse `fold` against `shipped` and thereby refuse the only cross-round union available, while accepting
// two artifacts that both said `on` and resolved differently. **Compare what the arm does, not what it was called.**

import { describe, expect, it } from 'vitest';

import { armSignature, shippedLevel, unionPools } from '../../../scripts/lib/pool-union.mjs';

const CORPUS = 'Alibaba-Aone/aacr-bench (Apache-2.0, public on Hugging Face)';
const JUDGE = { model: 'deepseek-chat', prompt: 'aacr-judge-v1' };

/** One finding row as an artifact carries it: the pull, the site, and the goldens it already matched. */
const row = (pr: string, startLine: number, matchedGoldens: number[] = []) => ({
  pr,
  path: 'src/a.ts',
  startLine,
  endLine: startLine,
  score: 0.9 - startLine / 1000,
  actionable: true,
  matchedGoldens,
});

const ARTIFACT = (over: Record<string, unknown> = {}) => ({
  provenance: { runId: '1' },
  corpus: CORPUS,
  judge: JUDGE,
  corpusSlice: { skip: 0, requested: 2 },
  prsReviewed: 2,
  configuration: {
    maxPullRequests: 2,
    emissionProfile: 'advisory',
    pullRequestBudget: 12,
    secondConcern: true,
    foldSameSite: true,
    sameSiteConcerns: 3,
  },
  rankedFindings: [row('o/r#1', 10, [1]), row('o/r#2', 20)],
  ...over,
});

describe('unionPools — a pool read in slices is one row set', () => {
  it('concatenates two disjoint slices and reports the union it read', () => {
    const merged = unionPools({
      artifacts: [
        ARTIFACT(),
        ARTIFACT({
          provenance: { runId: '2' },
          corpusSlice: { skip: 2, requested: 2 },
          prsReviewed: 2,
          rankedFindings: [row('o/r#3', 30, [2]), row('o/r#4', 40)],
        }),
      ],
    });

    expect(merged.pullRequests).toBe(4);
    expect(merged.rows).toHaveLength(4);
    expect(merged.slices.map((slice) => slice.runId)).toEqual(['1', '2']);
    // **The count comes from the slices' own `prsReviewed`**, so a slice that reviewed two pull requests and emitted
    // nothing still contributes two to the corpus the figure is over.
    expect(merged.pullRequestsReviewed).toBe(4);
  });

  it('refuses two slices that reviewed the same pull request, and names it', () => {
    const overlapping = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 1, requested: 2 },
      rankedFindings: [row('o/r#2', 21, [1]), row('o/r#3', 30)],
    });

    expect(() => unionPools({ artifacts: [ARTIFACT(), overlapping] })).toThrow(/o\/r#2/);
  });

  it('refuses two slices read under different arms, and names the knob that moved', () => {
    const otherArm = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      configuration: {
        maxPullRequests: 2,
        emissionProfile: 'advisory',
        pullRequestBudget: 12,
        secondConcern: false,
        foldSameSite: false,
        sameSiteConcerns: 1,
      },
      rankedFindings: [row('o/r#3', 30)],
    });

    expect(() => unionPools({ artifacts: [ARTIFACT(), otherArm] })).toThrow(/secondConcern/);
  });

  it('reads `fold` and `shipped` as one arm, because the signature is what the arm resolves to', () => {
    // The two artifacts name the mode differently and resolve to the same triple. **Refusing this pair would refuse the
    // only cross-round union the campaign has**, and accepting two artifacts that both say `on` while resolving
    // differently would be the opposite failure.
    const named = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      configuration: {
        maxPullRequests: 50,
        emissionProfile: 'advisory',
        pullRequestBudget: 12,
        secondConcern: true,
        foldSameSite: true,
        sameSiteConcerns: 3,
        secondConcernMode: 'shipped',
      },
      rankedFindings: [row('o/r#3', 30)],
    });
    const folded = ARTIFACT({
      configuration: {
        maxPullRequests: 100,
        emissionProfile: 'advisory',
        pullRequestBudget: 12,
        secondConcern: true,
        foldSameSite: true,
        sameSiteConcerns: 3,
        secondConcernMode: 'fold',
      },
    });

    const merged = unionPools({ artifacts: [folded, named] });
    expect(merged.rows).toHaveLength(3);
    // **The slice size and the mode's name are the two things a union is allowed to differ in**, and nothing else is.
    expect(Object.keys(armSignature(folded))).not.toContain('maxPullRequests');
    expect(Object.keys(armSignature(folded))).not.toContain('secondConcernMode');
  });

  it('refuses a second judge, because the arbiter is part of the figure', () => {
    const otherJudge = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      judge: { model: 'claude-opus-4-5', prompt: 'aacr-judge-v1' },
      rankedFindings: [row('o/r#3', 30)],
    });

    expect(() => unionPools({ artifacts: [ARTIFACT(), otherJudge] })).toThrow(/judge/);
  });

  it('refuses a second corpus, because the reference comments are part of the figure', () => {
    const otherCorpus = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      corpus: 'withmartian/code-review-benchmark (MIT, 50 PRs, 173 goldens)',
      rankedFindings: [row('o/r#3', 30)],
    });

    expect(() => unionPools({ artifacts: [ARTIFACT(), otherCorpus] })).toThrow(/corpus/);
  });

  it('refuses a slice whose pool was never recorded, rather than reading it as an empty pool', () => {
    const noPool = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      rankedFindings: undefined,
    });

    expect(() => unionPools({ artifacts: [ARTIFACT(), noPool] })).toThrow(/rankedFindings/);
  });

  it('refuses a row that names no pull request, rather than bucketing it under nothing', () => {
    // **The union's unit is the pull request.** A row without one cannot be attributed to the corpus, and counting it
    // under an empty name would put it in a bucket no denominator sees - or, if two slices each held one, report an
    // overlap between two unnamed pulls.
    const nameless = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      rankedFindings: [{ ...row('o/r#3', 30), pr: undefined }],
    });

    expect(() => unionPools({ artifacts: [ARTIFACT(), nameless] })).toThrow(
      /names no pull request/,
    );
  });

  it('keeps a silent slice in the record, because it is where the recall went', () => {
    const silent = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 3 },
      prsReviewed: 3,
      rankedFindings: [],
    });

    const merged = unionPools({ artifacts: [ARTIFACT(), silent] });
    expect(merged.silent).toEqual([{ runId: '2', skip: 2, requested: 3 }]);
    // **Three pull requests the reviewer said nothing about are three pull requests of the corpus.**
    expect(merged.pullRequestsReviewed).toBe(5);
  });

  it('is byte-stable in the order it emits, so a union cannot depend on the order it was read', () => {
    const second = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      rankedFindings: [row('o/r#3', 30), row('o/r#4', 40)],
    });
    const forward = unionPools({ artifacts: [ARTIFACT(), second] });
    const backward = unionPools({ artifacts: [second, ARTIFACT()] });

    // **Rows in corpus order and slices in `skip` order**, both from the slices' own fields rather than from the
    // argument order - a union whose record moved when the arguments were swapped would be a second input to the figure.
    expect(backward.rows).toEqual(forward.rows);
    expect(backward.slices).toEqual(forward.slices);
    expect(forward.slices.map((slice) => slice.skip)).toEqual([0, 2]);
  });

  it('returns one artifact unchanged, because a union of one slice is that slice', () => {
    const merged = unionPools({ artifacts: [ARTIFACT()] });
    expect(merged.rows).toEqual(ARTIFACT().rankedFindings);
    expect(merged.pullRequests).toBe(2);
  });
});

describe('shippedLevel — the union scored by the one scorer that already exists', () => {
  /** A pool of `count` actionable findings at one pull request, each matching a distinct golden. */
  const pool = (pr: string, count: number) =>
    Array.from({ length: count }, (_, at) => ({
      pr,
      path: 'src/a.ts',
      startLine: 10 + at,
      score: 1 - at / 100,
      actionable: true,
      matchedGoldens: [at],
    }));

  it('refuses a union with no coverage rows, rather than dividing by the pulls that matched', () => {
    expect(() =>
      shippedLevel({ rows: [], goldensByPull: new Map(), pullRequestsReviewed: 2 }),
    ).toThrow(/denominator|golden count/);
  });

  it('refuses a denominator that names fewer pull requests than the slices reviewed', () => {
    // **The §261.4 defect, one instrument later**: two pull requests read, one in the coverage, and the level would be
    // over the one that had findings - the flattering direction, because the missing pull is where recall went.
    const goldens = new Map([['o/r#1', 2]]);
    expect(() =>
      shippedLevel({ rows: pool('o/r#1', 1), goldensByPull: goldens, pullRequestsReviewed: 2 }),
    ).toThrow(/1 pull requests against 2 reviewed/);
  });

  it("counts a silent pull request's goldens in the denominator", () => {
    const rows = pool('o/r#1', 2);
    const goldens = new Map([
      ['o/r#1', 2],
      ['o/r#2', 5],
    ]);
    const level = shippedLevel({ rows, goldensByPull: goldens, pullRequestsReviewed: 2 });

    expect(level.goldens).toBe(7);
    expect(level.pullRequests).toBe(2);
    expect(level.pullsWithFindings).toBe(1);
    // **Losses are losses**: the silent pull's five goldens are five false negatives, not five rows that vanished.
    expect(level.protocol.tp).toBe(2);
    expect(level.goldens - level.protocol.tp).toBe(5);
  });

  it('cuts per pull request, because a budget is a per-pull-request ceiling and not a corpus total', () => {
    const rows = [...pool('o/r#1', 13), ...pool('o/r#2', 13)];
    const goldens = new Map([
      ['o/r#1', 13],
      ['o/r#2', 13],
    ]);
    const level = shippedLevel({ rows, goldensByPull: goldens, pullRequestsReviewed: 2 });

    // Thirteen findings at each of two pulls under a budget of twelve is twenty-four comments, not twelve.
    expect(level.emitted).toBe(24);
  });
});

describe('poolArtifact — the union as a file, and the one thing it must not contain', () => {
  it('carries the slices, the silent ones, and the goldens per pull, sorted so it regenerates byte for byte', async () => {
    const { poolArtifact } = await import('../../../scripts/aacr-pool-union.mjs');
    const merged = unionPools({
      artifacts: [
        ARTIFACT(),
        ARTIFACT({
          provenance: { runId: '2' },
          corpusSlice: { skip: 2, requested: 2 },
          rankedFindings: [row('o/r#3', 30), row('o/r#4', 40)],
        }),
      ],
    });
    // **A coverage row set, because a level needs a denominator and this is where it comes from.**
    merged.goldensByPull = new Map([
      ['o/r#3', 4],
      ['o/r#1', 3],
    ]);

    const artifact = poolArtifact(merged);
    expect(artifact.slices.map((slice: { runId: string }) => slice.runId)).toEqual(['1', '2']);
    expect(Object.keys(artifact.goldensByPull)).toEqual(['o/r#1', 'o/r#3']);
    expect(artifact.rankedFindings).toHaveLength(4);
    // **No timestamp**, because a union that changes when it is regenerated is a union no gate can diff.
    expect(JSON.stringify(artifact)).not.toMatch(/mergedAt|generatedAt/);
  });
});

describe('unionPools — two versions of an answer key are two corpora', () => {
  it('refuses slices whose corpus row counts disagree, whatever their labels say', () => {
    const a = ARTIFACT({ datasetRows: 196 });
    const b = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      datasetRows: 148,
      rankedFindings: [row('o/r#3', 30)],
    });
    expect(() => unionPools({ artifacts: [a, b] })).toThrow(/196 rows against 196|rows against/);
  });

  it('refuses slices that name different versions', () => {
    const a = ARTIFACT({ datasetRows: 196, corpusVersion: 'v1' });
    const b = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      datasetRows: 196,
      corpusVersion: 'v2',
      rankedFindings: [row('o/r#3', 30)],
    });
    expect(() => unionPools({ artifacts: [a, b] })).toThrow(/v1 against v2|corpus v2 against v1/);
  });

  it('reads a slice that predates the version field as one version short of a name, not as `v1`', () => {
    const a = ARTIFACT({ datasetRows: 196 });
    const b = ARTIFACT({
      provenance: { runId: '2' },
      corpusSlice: { skip: 2, requested: 2 },
      datasetRows: 196,
      corpusVersion: 'v1',
      rankedFindings: [row('o/r#3', 30)],
    });
    const merged = unionPools({ artifacts: [a, b] });
    // **The union does not claim a version it was not told**, and it does claim the row count both slices prove.
    expect(merged.corpusVersion).toBeNull();
    expect(merged.corpusRows).toBe(196);
  });
});
