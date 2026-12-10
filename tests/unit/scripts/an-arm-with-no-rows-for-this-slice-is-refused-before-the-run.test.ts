// @code-analyzer/scripts — the arm that has no rows for this slice is refused before the run buys anything
//
// Run 48602671595 is the case. Two arms over AACR rows 50-100, both sound, both paid for, and the job ended in
// `likeForLike`'s refusal - correctly, because the competitor's recorded result covers the corpus's first fifty pull
// requests and the slice started at fifty. §255.2 said the Martian arm had to be bought because the shipped artifact
// carried no coverage; **the same was true of the AACR confirmation's competitor arm and nobody priced it**, because the
// record answers for a prefix and the round asked for a later window.
//
// These cases hold the arithmetic of the window rather than the error message: what the record covers, what the slice
// asks for, and which of the four decisions the two produce.

import { describe, expect, it } from 'vitest';

import {
  assertCompetitorCoversSlice,
  competitorCoverageOfSlice,
  resolveCompetitorMode,
} from '../../../.github/scripts/lib/competitor-coverage.mjs';
import { parseCompetitorMode } from '../../../.github/scripts/lib/competitor-baseline.mjs';

const row = (n: number) => ({ githubPrUrl: `https://github.com/o/r/pull/${String(n)}` });
const rowsOf = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => row(from + index));

/** A record that covers the first fifty pull requests, which is what `benchmarks/aacr/competitor-baseline.json` is. */
const baseline = {
  pulls: Object.fromEntries(
    Array.from({ length: 50 }, (_, index) => [
      `https://github.com/o/r/pull/${String(index + 1)}`,
      {},
    ]),
  ),
};

describe('the competitor arm answers for a window, and the window is knowable before the run', () => {
  it('refuses a replay over rows the record does not cover, and names both ways forward', () => {
    const decision = competitorCoverageOfSlice({
      mode: 'replay',
      rows: rowsOf(51, 101),
      baseline,
      slice: { skip: 50, requested: 50 },
    });

    expect(decision.decision).toBe('unanswered');
    expect(decision.replayable).toBe(0);
    expect(decision.reason).toContain('rows 50-100');
    expect(decision.reason).toContain('competitor: off');
    expect(decision.reason).toContain('record');
    // **The throw is the point**: a decision a caller can ignore is a warning, and a warning after fifty pull requests
    // have been reviewed is a warning that arrives with a bill.
    expect(() =>
      assertCompetitorCoversSlice({
        mode: 'replay',
        rows: rowsOf(51, 101),
        baseline,
        slice: { skip: 50, requested: 50 },
      }),
    ).toThrow(/rows 50-100/u);
  });

  it('accepts a replay over a slice the record covers', () => {
    const decision = assertCompetitorCoversSlice({
      mode: 'replay',
      rows: rowsOf(1, 51),
      baseline,
      slice: { skip: 0, requested: 50 },
    });

    expect(decision.decision).toBe('replay');
    expect(decision.replayable).toBe(50);
  });

  it('accepts a partial overlap, because a hole is reported rather than a window refused', () => {
    // **The record is allowed to be a prefix of the slice**, and §255.2's Martian defect is the reason: an arm with
    // thirty of fifty rows is a figure with a stated hole, which is a different thing from no figure at all.
    const decision = competitorCoverageOfSlice({
      mode: 'replay',
      rows: rowsOf(26, 76),
      baseline,
      slice: { skip: 25, requested: 50 },
    });

    expect(decision.decision).toBe('replay');
    expect(decision.replayable).toBe(25);
  });

  it('does not ask a dropped or recording arm to prove coverage', () => {
    const off = competitorCoverageOfSlice({ mode: 'off', rows: rowsOf(51, 101), baseline });
    const record = competitorCoverageOfSlice({ mode: 'record', rows: rowsOf(51, 101), baseline });

    expect(off.decision).toBe('off');
    expect(record.decision).toBe('record');
    // A record over rows nobody has bought is the expected input, not a defect: refusing it would refuse every first
    // purchase of a window.
    expect(() =>
      assertCompetitorCoversSlice({ mode: 'record', rows: rowsOf(51, 101), baseline }),
    ).not.toThrow();
  });

  it('reads the committed baseline the way the harness reads it', async () => {
    const { readFileSync } = await import('node:fs');
    const load = (name: string): Record<string, unknown> =>
      JSON.parse(
        readFileSync(new URL(`../../../benchmarks/${name}`, import.meta.url), 'utf8'),
      ) as Record<string, unknown>;

    const recorded = load('aacr/competitor-baseline.json') as { pulls: Record<string, unknown> };
    // **The committed artifact is the corpus's first fifty rows**, which makes it the honest stand-in for the slice the
    // record was bought on: 47 of its 50 pull requests are in the record and three are not, so the default replay is a
    // figure with a stated hole rather than a figure with no rows.
    const artifact = load('aacr-run-47967866401-contract-shared.json') as {
      pullRequestArm: { perPullRequest: { pr: string }[] };
    };
    const firstFifty = artifact.pullRequestArm.perPullRequest.map((r) => ({ githubPrUrl: r.pr }));

    const first = competitorCoverageOfSlice({
      mode: 'replay',
      rows: firstFifty,
      baseline: recorded,
      slice: { skip: 0, requested: 50 },
    });
    expect(first.decision).toBe('replay');
    expect(first.replayable).toBe(47);

    // **And the slice that failed is refused by the same function**: the confirmation's window starts where the record
    // stops, so the geometry is a fact about this corpus rather than a mistake in the dispatch.
    const second = competitorCoverageOfSlice({
      mode: 'replay',
      rows: rowsOf(51, 101),
      baseline: recorded,
      slice: { skip: 50, requested: 50 },
    });
    expect(second.decision).toBe('unanswered');
    expect(second.reason).toContain(String(Object.keys(recorded.pulls).length));
    expect(second.reason).toContain('rows 50-100');
  });
});

describe('the board decides the default, and the harness asks before it spends', () => {
  it('turns a replayed competitor arm off on the Martian board and says why', () => {
    const off = resolveCompetitorMode({
      board: 'martian',
      raw: undefined,
      parse: parseCompetitorMode,
    });

    expect(off.mode).toBe('off');
    // **The reason travels**, because an arm that is off without a sentence is an arm a reader cannot price.
    expect(off.reason).toContain('published figures');

    // AACR keeps the default: the record is a record of its own pull requests.
    expect(
      resolveCompetitorMode({ board: 'aacr', raw: undefined, parse: parseCompetitorMode }).mode,
    ).toBe('replay');
    // **And an explicit purchase is not overridden**, on either board: a person who asked to record has asked for
    // something a record of that board would make possible, and a module that silently overrode it would be the
    // spending defect this family of files exists to prevent.
    expect(
      resolveCompetitorMode({ board: 'martian', raw: 'record', parse: parseCompetitorMode }).mode,
    ).toBe('record');
    expect(
      resolveCompetitorMode({ board: 'martian', raw: 'off', parse: parseCompetitorMode }).mode,
    ).toBe('off');
  });

  it('asks the coverage question after reading the record and before the first model call', async () => {
    const { readFileSync } = await import('node:fs');
    const harness = readFileSync(
      new URL('../../../.github/scripts/aacr-bench.mjs', import.meta.url),
      'utf8',
    );

    const asked = harness.indexOf('assertCompetitorCoversSlice({');
    const record = harness.indexOf('readBaseline(COMPETITOR_BASELINE_PATH)');
    const slice = harness.indexOf('const rows = allRows.slice(');
    // **The loop that reviews a pull request is the first thing in this script that spends money**, so the refusal has
    // to be above it: `for (const pr of rows)` is the line every arm passes through.
    const firstReview = harness.indexOf('for (const pr of rows) {');

    expect(record).toBeGreaterThan(-1);
    expect(slice).toBeGreaterThan(-1);
    expect(firstReview).toBeGreaterThan(-1);
    expect(asked).toBeGreaterThan(record);
    expect(asked).toBeGreaterThan(slice);
    expect(asked).toBeLessThan(firstReview);
    // **And the arm is resolved from the board rather than read twice**: two reads of one variable are two chances to
    // disagree about what was bought.
    expect(harness).toContain('resolveCompetitorMode({');
  });
});
