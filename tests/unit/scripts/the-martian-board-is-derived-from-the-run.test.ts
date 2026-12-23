/**
 * **The board where the field's own judge scored both reviewers is derived from the run, and it refuses three ways.**
 *
 * The figure is the first in this campaign where a competitor and this repository were judged by one prompt and one model
 * on one corpus, and **the two errors it can make are the two that would flatter us**: scoring the arms on different
 * numbers of golden comments, and carrying a metric that no longer matches the counts beside it. So `recordOf` recomputes
 * every row from its own `tp / fp / fn` and refuses a row that does not reconcile, refuses two arms whose `tp + fn`
 * differ, and refuses a record that does not say which engine produced our row **or why it believes so** - because the run
 * that produced this board was dispatched before the remark switch existed, and reading `off` out of the constructor that
 * ran is evidence while assuming it is a guess.
 *
 * The page then draws the record and nothing else: `--check` compares bytes, both arms' counts and metrics are on it, and
 * the sentence that says where the loss comes from is arithmetic over the file rather than prose.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  comparisonNameOf,
  engineOf,
  entryPointOf,
  metricsOf,
  recordOf,
} from '../../../scripts/martian-field.mjs';
import { page } from '../../../scripts/martian-field-page.mjs';

const RECORD = 'benchmarks/martian-field.json';
const record = (): any => JSON.parse(readFileSync(RECORD, 'utf8'));
const html = (): string => readFileSync('docs/martian-field.html', 'utf8');

const row = (tool: string, isOurs: boolean, tp: number, fp: number, fn: number): any => ({
  tool,
  isOurs,
  ...metricsOf(tp, fp, fn),
  tp,
  fp,
  fn,
});

/** One pull request holding one candidate per row, so a row's comment count is the length of its own list. */
const candidatesFor = (rows: readonly { tool: string; tp: number; fp: number }[]): any => ({
  'https://github.com/o/r/pull/1': Object.fromEntries(
    rows.map((entry) => [entry.tool, Array.from({ length: entry.tp + entry.fp }, () => '.')]),
  ),
});

const comparison = (rows: readonly any[]): any => ({
  measuredAt: '2026-12-13',
  prsScored: 50,
  judge: { model: 'deepseek-chat', endpoint: 'https://api.deepseek.com/v1' },
  judgePrompt: 'step3_judge_comments',
  judgeUnanswered: 0,
  route: { field: 'shipped', ours: 'engine' },
  caveat: 'their comments came from a bot; ours from the engine reading the same diff',
  rows,
});

describe('the Martian board record', () => {
  it('recomputes every metric from the counts a row carries', () => {
    // **A known vector**, so the arithmetic is checked against a number rather than against itself: 40 of 163 candidates
    // credited, 40 of 173 goldens addressed.
    const measured = metricsOf(40, 123, 133);
    expect(measured.precision).toBeCloseTo(0.2454, 4);
    expect(measured.recall).toBeCloseTo(0.2312, 4);
    expect(measured.f1).toBeCloseTo(0.2381, 4);
    expect(measured.f05).toBeCloseTo(0.2424, 4);
    expect(measured.f2).toBeCloseTo(0.2339, 4);
    // **And the degenerate row is zero rather than `NaN`**, because an arm that emitted nothing is a fact the record has
    // to be able to hold.
    expect(metricsOf(0, 0, 173).precision).toBe(0);
    expect(metricsOf(0, 0, 173).f1).toBe(0);
  });

  it('refuses a row whose metric no longer matches its own counts', () => {
    const stale = { ...row('agentix-e', true, 40, 123, 133), precision: 0.5 };
    expect(() =>
      recordOf({
        comparison: comparison([stale]),
        candidates: candidatesFor([stale]),
        commit: null,
        run: { id: null, artifact: null },
        configuration: { remarks: 'off', source: 'recorded' },
      }),
    ).toThrow(/precision 0\.5 disagrees/u);
  });

  it('refuses two arms that were scored on different numbers of goldens', () => {
    const ours = row('agentix-e', true, 40, 123, 133);
    const short = row('open-code-review-deepseek', false, 96, 428, 400);
    expect(() =>
      recordOf({
        comparison: comparison([ours, short]),
        candidates: candidatesFor([ours, short]),
        commit: null,
        run: { id: null, artifact: null },
        configuration: { remarks: 'off', source: 'recorded' },
      }),
    ).toThrow(/different corpora/u);
  });

  it('takes the engine from the run when it is recorded, and from the constructor when it is not', () => {
    expect(engineOf({ configuration: { remarks: 'on' } }, null)).toEqual({
      remarks: 'on',
      source: 'recorded',
    });
    // **The reviewer arm travels with the switches it was run under** (R-320, §347): a reading-agent row and a
    // five-lane row are two products, so an artifact that recorded `agent` carries it into the record and a record
    // that carries an unreadable value is refused by the check below.
    expect(engineOf({ configuration: { remarks: 'off', agent: 'on' } }, null)).toEqual({
      remarks: 'off',
      source: 'recorded',
      agent: 'on',
    });
    // **The run that produced this board**: a script with no second argument, so the engine's documented defaults applied.
    expect(engineOf({}, 'const engine = new LLMReviewEngine(provider);')).toEqual({
      remarks: 'off',
      source: 'script-default',
    });
    // **A constructor that passes options is a line whose switches this cannot see**, so it refuses rather than reading a
    // default into an expression that may have overridden it - and no script at all refuses too.
    expect(() =>
      engineOf({}, 'const engine = new LLMReviewEngine(provider, { remarks: true });'),
    ).toThrow(/did not record/u);
    expect(() => engineOf({}, null)).toThrow(/did not record/u);
  });

  it('reads the published point from the pool table when the run bought a pre-cap pool', () => {
    // **A pre-cap artifact packages the committed field-comparison.json beside the fresh pool table**, because the
    // artifact uploads `benchmarks/` whole. Reading the stale file by name turns the run into the previous round's
    // table; the harness's own `preCap` record selects the table and a missing pool table refuses instead of falling back.
    expect(comparisonNameOf({ configuration: { preCap: null } }, false)).toBe(
      'field-comparison.json',
    );
    expect(comparisonNameOf({}, false)).toBe('field-comparison.json');
    expect(
      comparisonNameOf({ configuration: { preCap: { candidates: 616, emitted: 478 } } }, true),
    ).toBe('martian-pool-comparison.json');
    expect(() =>
      comparisonNameOf({ configuration: { preCap: { candidates: 616, emitted: 478 } } }, false),
    ).toThrow(/no martian-pool-comparison\.json/u);
  });

  it('reads the judged pre-cap flag rather than the mere presence of a pre-cap candidate block', () => {
    // **R-268's artifact packaged a fresh non-pre-cap table beside the stale committed pool table.** The harness now
    // records which table the dispatch published, and `--precap` overrides records that predate the key.
    const both = { configuration: { preCap: { candidates: 609, emitted: 486 } } };
    expect(
      comparisonNameOf(
        { ...both, configuration: { ...both.configuration, preCapJudged: 'off' } },
        true,
      ),
    ).toBe('field-comparison.json');
    expect(
      comparisonNameOf(
        { ...both, configuration: { ...both.configuration, preCapJudged: 'on' } },
        true,
      ),
    ).toBe('martian-pool-comparison.json');
    expect(() =>
      comparisonNameOf(
        { configuration: { preCapJudged: 'on', preCap: { candidates: 1, emitted: 1 } } },
        false,
      ),
    ).toThrow(/judged the pre-cap pool/u);
    expect(comparisonNameOf(both, true, 'off')).toBe('field-comparison.json');
    expect(() => comparisonNameOf({}, false, 'on')).toThrow(/judged the pre-cap pool/u);
  });

  it('is what the committed record rebuilds to, and the page is what the record draws', () => {
    // **The two commands CI runs.** A hand edit to a committed row fails the first, a stale page fails the second.
    expect(() =>
      execFileSync('node', ['scripts/martian-field.mjs', '--check', RECORD], { encoding: 'utf8' }),
    ).not.toThrow();
    expect(() =>
      execFileSync(
        'node',
        ['scripts/martian-field-page.mjs', '--check', 'docs/martian-field.html'],
        {
          encoding: 'utf8',
        },
      ),
    ).not.toThrow();
    expect(html()).not.toContain('**');
  });
});

describe('the Martian board page', () => {
  it('draws both arms with their own counts and their own metrics', () => {
    const one = record();
    const drawn = page(one);
    for (const arm of one.rows) {
      expect(drawn).toContain(arm.tool);
      expect(drawn).toContain(`${String(arm.tp)} / ${String(arm.fp)} / ${String(arm.fn)}`);
      expect(drawn).toContain(`${(arm.precision * 100).toFixed(2)}%`);
      expect(drawn).toContain(`${(arm.recall * 100).toFixed(2)}%`);
    }
    // **The single corpus is on the page**, because the whole force of the comparison is that both arms share it.
    expect(drawn).toContain(`${String(one.corpus.goldens)} golden review comments`);
    expect(drawn).toContain(`${String(one.corpus.pullRequests)} pull requests`);
  });

  it('says where the loss comes from in numbers rather than in prose', () => {
    const one = record();
    const drawn = page(one);
    const ours = one.rows.find((arm: any) => arm.isOurs);
    const theirs = one.rows.find((arm: any) => !arm.isOurs);
    // **The volume sentence is computed**, so a reader cannot be told "we write fewer comments" while the file says
    // otherwise: both per-pull-request rates are on the page, from the record's own counts.
    expect(drawn).toContain(`${(ours.candidates / one.corpus.pullRequests).toFixed(2)}`);
    expect(drawn).toContain(`${(theirs.candidates / one.corpus.pullRequests).toFixed(2)}`);
    // **And the missing goldens are named as numbers**, because "recall" is the word and `${fn} unaddressed` is the fact.
    expect(drawn).toContain(`${String(theirs.fn)} goldens are unaddressed`);
    expect(drawn).toContain(`${String(ours.fn)} by theirs`);
  });

  it('refuses a record that does not hold both arms', () => {
    const one = record();
    const oursOnly = { ...one, rows: one.rows.filter((arm: any) => arm.isOurs) };
    expect(() => page(oursOnly)).toThrow(/one row per arm/u);
  });

  it('prices the switch as a third arm, and prints the verdict rather than the intent', () => {
    // **The ablation is drawn from its own record**, so the page cannot report a device by describing it. With it off, the
    // section is the registration; with it on, the section is the two arms and the falsifier that was written down first.
    const off = record();
    const ourRow = off.rows.find((arm: any) => arm.isOurs);
    const withSwitch = {
      ...off,
      configuration: { remarks: 'on', source: 'recorded' },
      rows: off.rows.map((arm: any) =>
        arm.isOurs
          ? {
              ...arm,
              candidates: arm.candidates + 20,
              tp: arm.tp - 1,
              fp: arm.fp + 21,
              f1: arm.f1 - 0.019,
            }
          : arm,
      ),
    };
    expect(page(off)).toContain('What is registered next');
    const drawn = page(off, withSwitch);
    expect(drawn).toContain('The switch, priced');
    // Both sides of the switch, by their own numbers, and the bar.
    expect(drawn).toContain(`${ourRow.candidates.toFixed(0)}`);
    expect(drawn).toContain(`${(ourRow.candidates + 20).toFixed(0)}`);
    // **The verdict word is computed from the falsifier**, not chosen: a device below the competitor's F1 reads `Refused`.
    expect(drawn).toContain('Refused');
    expect(drawn).toContain('−1.90');
    expect(drawn).toContain('+20');
    expect(drawn).toContain('−1</b> credited');
  });

  it('draws the second switch as its own arm, and says nothing about it when it was not bought', () => {
    // **Two devices, two sections, and the second one is not folded into the first**: §282 registers the slots' owner and
    // §279.4 registered a sixth producer, so a page with one section for both would report two experiments as one.
    // **The shipped page is the arm with neither**, and `--check` holds it to its bytes - so the no-ablation call has to
    // keep drawing exactly the registration paragraph it drew before either device was bought.
    const off = record();
    expect(page(off, null, null)).toBe(page(off));

    const breadth = {
      ...off,
      configuration: { remarks: 'off', breadth: 'lane', source: 'recorded' },
      rows: off.rows.map((arm: any) =>
        arm.isOurs
          ? {
              ...arm,
              candidates: arm.candidates * 2,
              tp: arm.tp + 40,
              // **The metrics recomputed rather than adjusted**, because the page reads `f1` and a fixture that moved the
              // counts without the metric would test the verdict against a row `recordOf` would have refused.
              ...metricsOf(arm.tp + 40, arm.fp, arm.fn),
            }
          : arm,
      ),
    };
    const drawn = page(off, null, breadth);
    expect(drawn).toContain('Whose slots they are');
    expect(drawn).toContain('<code>breadth: lane</code>');
    expect(drawn).toContain('<code>breadth: shared</code>');
    // **And the falsifier is the one §282 wrote down**, not a threshold chosen after the fact: the same `0.2755` the
    // remark arm is judged against, because the question on this board is whether we can reach the competitor at all.
    expect(drawn).toContain('our F1 at or below');
    expect(drawn).toContain('Accepted');
  });

  it('reads the second switch through the table in §282.3 rather than through one word', () => {
    // **Four outcomes with four next steps**, and the page has to say which one this run is: a device can fail by being
    // worse, by being wider at an unchanged level, or by not widening at all - and a page that printed only
    // `Refused`/`Accepted` would send the next round to the wrong question for two of the four.
    const off = record();
    const ours = off.rows.find((arm: any) => arm.isOurs);
    const arm = (overrides: Record<string, number>): any => {
      const tp = overrides['tp'] ?? ours.tp;
      const fp = overrides['fp'] ?? ours.fp;
      const fn = overrides['fn'] ?? ours.fn;
      const candidates = overrides['candidates'] ?? ours.candidates;
      return { ...ours, candidates, tp, fp, fn, ...metricsOf(tp, fp, fn) };
    };
    const priced = (lane: any) =>
      page(off, null, {
        ...off,
        configuration: { remarks: 'off', breadth: 'lane', source: 'recorded' },
        rows: off.rows.map((entry: any) => (entry.isOurs ? lane : entry)),
      });

    // Barely wider: the sentence about whose slots they are moved nothing, so the constraint is the call itself.
    expect(priced(arm({ candidates: Math.round(ours.candidates * 1.2) }))).toContain(
      'The contract was not the constraint',
    );
    // Twice as wide and less accurate: the marginal comment is wrong more often than the average one.
    expect(priced(arm({ candidates: 400, tp: 30, fp: 400, fn: 143 }))).toContain('Wider and worse');
    // Twice as wide, better than the shipped arm, and still short of the bar.
    expect(priced(arm({ candidates: 400, tp: 70, fp: 330, fn: 103 }))).toContain(
      'Wider, still behind',
    );
  });

  it('refuses to price the second switch without our arm in both records', () => {
    const off = record();
    const theirsOnly = { ...off, rows: off.rows.filter((arm: any) => !arm.isOurs) };
    expect(() => page(off, null, theirsOnly)).toThrow(/must hold our arm/u);
  });

  it('survives a shipped arm that wrote nothing, rather than dividing by it', () => {
    // **The ratio is a division by our own shipped comment count**, and a record whose row is zero would print `NaN×` in
    // the one sentence a reader is meant to trust. The board cannot hold that row today, and the drawing should not
    // depend on that staying true.
    const off = record();
    const empty = {
      ...off,
      ...(() => {
        const ours = off.rows.find((arm: any) => arm.isOurs);
        const zeroed = { ...ours, candidates: 0, tp: 0, fp: 0, ...metricsOf(0, 0, ours.fn) };
        return { rows: off.rows.map((arm: any) => (arm.isOurs ? zeroed : arm)) };
      })(),
    };
    const drawn = page(empty, null, {
      ...empty,
      configuration: { remarks: 'off', breadth: 'lane', source: 'recorded' },
    });
    expect(drawn).toContain('0.00×');
    expect(drawn).not.toContain('NaN');
  });

  it('prices the entry point against the board, and refuses it when the falsifier holds', () => {
    // **The fourth arm, and the one that was missing from every figure this board published**: the same fifty rows read
    // through `reviewPullRequest` instead of `reviewDiff`. A section that merely described the clip would be a caveat;
    // this one carries both arms' own rows, so the delta is arithmetic rather than narrative.
    const off = record();
    const ours = off.rows.find((arm: any) => arm.isOurs);
    const profile = {
      rows: 50,
      rowsOverClip: 41,
      medianChars: 22395.5,
      maxChars: 252075,
      clippedFraction: 0.759,
    };
    const priced = (overrides: Record<string, number>) => {
      const arm = { ...ours, ...overrides };
      return page(
        off,
        null,
        null,
        { ...off, rows: off.rows.map((row: any) => (row.isOurs ? arm : row)) },
        profile,
      );
    };

    // Forty more comments and twenty more credited, twenty fewer goldens missed: precision falls from `0.2454` to
    // `0.2956` and recall rises from `0.2312` to `0.3468`, so F1 `0.3198` clears the falsifier at `0.2381`.
    const accepted = priced({
      candidates: ours.candidates + 40,
      tp: ours.tp + 20,
      fp: ours.fp + 20,
      fn: ours.fn - 20,
      ...metricsOf(ours.tp + 20, ours.fp + 20, ours.fn - 20),
    });
    expect(accepted).toContain('The view, and what the clip cost');
    expect(accepted).toContain('41 of its 50');
    expect(accepted).toContain('75.9%');
    expect(accepted).toContain('Accepted');
    expect(accepted).toContain('+40');
    expect(accepted).toContain('+20');

    // Five more comments and no new credit: the view was not the constraint, and the sentence has to say so rather than
    // leave a reader to infer it from two F1 figures a tenth of a point apart.
    const refused = priced({ candidates: ours.candidates + 40, tp: ours.tp });
    expect(refused).toContain('Refused');
    expect(refused).toContain('the view was not the constraint either');
  });

  it('refuses a view record that does not hold our arm', () => {
    const off = record();
    const theirsOnly = { ...off, rows: off.rows.filter((arm: any) => !arm.isOurs) };
    expect(() => page(off, null, null, theirsOnly, null)).toThrow(/must hold our arm/u);
  });

  it('reads the entry point out of the script, and refuses a script that names both', () => {
    // **The runs bought before R-257 did not record which scope produced them**, and every figure they published was the
    // single-file one read as the pull-request one. The scope is therefore derived from the source that bought them -
    // and **a script with two arms in it is refused rather than guessed at**, because the current harness calls both.
    expect(entryPointOf('const lanes = await engine.reviewDiff(createDiff(...));')).toBe('file');
    expect(entryPointOf('await engine.reviewPullRequest(sections);')).toBe('pull-request');
    expect(() =>
      entryPointOf('await engine.reviewPullRequest(s);\nawait engine.reviewDiff(d);'),
    ).toThrow(/calls both entry points/u);
    expect(() => entryPointOf('const engine = new LLMReviewEngine(provider);')).toThrow(
      /neither entry point/u,
    );
  });

  it('carries the derived scope into the record, and never over a recorded one', () => {
    const script = 'await engine.reviewDiff(createDiff(path, "added", text), text);';
    expect(engineOf({ configuration: { remarks: 'off' } }, null, script)).toEqual({
      remarks: 'off',
      source: 'recorded',
      scope: 'file',
    });
    // **A recorded key wins over the source**, because the source may have been edited after the run.
    expect(
      engineOf({ configuration: { remarks: 'off', scope: 'pull-request' } }, null, script).scope,
    ).toBe('pull-request');
    // **And no script means no claim**: `undefined` is not `file`.
    expect(engineOf({ configuration: { remarks: 'off' } }, null, null).scope).toBeUndefined();
  });

  it('prices the switch against the reviewer when both rows were measured through the file scope', () => {
    // **A device measured where it is not composed is not a device**, and the page has to say that rather than print a
    // verdict for an arm that could not run. Both records now carry `scope: file`, which is derived from the scripts that
    // bought them; the section reads the two keys and refuses the falsifier comparison on its own.
    const off = record();
    expect(off.configuration.scope).toBe('file');
    const ours = off.rows.find((arm: any) => arm.isOurs);
    const lane = {
      ...off,
      configuration: { remarks: 'off', breadth: 'lane', source: 'recorded', scope: 'file' },
      rows: off.rows.map((row: any) =>
        row.isOurs
          ? {
              ...row,
              candidates: row.candidates + 14,
              tp: row.tp + 1,
              fp: row.fp + 13,
              ...metricsOf(row.tp + 1, row.fp + 13, row.fn - 1),
            }
          : row,
      ),
    };
    expect(ours.candidates).toBe(163);
    const drawn = page(off, null, lane);
    expect(drawn).toContain('The switch could not engage');
    expect(drawn).toContain('Not priced against the falsifier');
    expect(drawn).not.toContain('against the falsifier §282 wrote down');
  });
});
