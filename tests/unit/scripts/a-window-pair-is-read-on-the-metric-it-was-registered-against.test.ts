// @code-analyzer — the code window is read on the figure it was registered against, and the pair is checked before it is read
//
// **The problem this file pins.** `docs/EVAL-CONTRACT.md` §242.4 registered the code window with three things: a claim
// about **file-semantic F1**, a design (both arms in one dispatch), and a refusal condition (*under the paired test's own
// resolution*). The comparison job reads a pair on the artifact's top-level `f1`, which §240 established is the legacy
// arithmetic - the one that credits cross-file verdicts the product's own scorer refuses. **A verdict about the wrong
// number is not a weak verdict, it is a verdict about a different question**, so the registered reading needs a command
// of its own and that command needs tests.
//
// **And the pairing is where the money is lost.** Two artifacts are a pair only if they read the same rows under
// configurations that differ in one key. §44 refused a run whose arms differed in two; §241 priced a cross-dispatch
// comparison at 1.62 points of spread. Both failures are cheap to check and expensive to discover after a run.

import { describe, expect, it } from 'vitest';

import {
  PAIR_REFUSALS,
  PairRefusal,
  coverageSetOf,
  readPair,
  renderPair,
  resolutionAt,
  variedFields,
} from '../../../.github/scripts/lib/file-semantic-pair.mjs';
import { exactMcNemar } from '../../../.github/scripts/lib/paired-test.mjs';

interface ArmOptions {
  covered: number[];
  f1: number;
  findings?: number;
  codeContext: boolean;
  slice?: { skip: number; requested: number };
  budget?: number;
}

/** One artifact of the shape the harness writes, with only the fields a pairing reads. */
function arm({
  covered,
  f1,
  findings = 30,
  codeContext,
  slice = { skip: 0, requested: 50 },
  budget = 12,
}: ArmOptions) {
  return {
    corpus: 'fixture',
    corpusSlice: slice,
    prsReviewed: 1,
    configuration: { codeContext, budget },
    coverage: {
      protocol: 'fixture',
      byPullRequest: [
        { pr: 'https://github.com/example/repo/pull/1', goldens: 40, covered, emitted: findings },
      ],
    },
    scoring: {
      fileSemantic: {
        our: {
          precision: 0.4,
          recall: covered.length / 40,
          f1,
          findings,
          goldens: 40,
          coveredGoldens: covered.length,
        },
      },
    },
  };
}

/** Twelve goldens both arms reach, ten more only the window reaches, and nothing it loses. */
const base = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const withWindow = [...base, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];

function refusalOf(run: () => unknown): PairRefusal {
  try {
    run();
  } catch (error) {
    if (error instanceof PairRefusal) return error;
    throw error;
  }
  throw new Error('expected a refusal and got a reading');
}

describe('the paired test resolution', () => {
  it('is the smallest significant split rather than the easiest one', () => {
    // Six against one is p = 0.125 and clears nothing; seven against none is p = 0.015625. At seven discordant pairs the
    // only split that resolves is therefore 7-0, and the resolution is that difference over the goldens.
    expect(exactMcNemar(6, 1)).toBe(0.125);
    expect(exactMcNemar(7, 0)).toBe(0.015625);
    expect(resolutionAt(7, 100)).toMatchObject({ difference: 7, resolution: 0.07 });
  });

  it('grows with the discordant count, which is the opposite of the intuition it replaces', () => {
    // **More disagreement is more noise to clear, not more power.** The smallest significant split is seven goldens at
    // seven discordant pairs and twenty-two at a hundred, so a corpus whose two arms disagree more often resolves *less*
    // in absolute terms. That is why "under the test's own resolution" has to be computed at the run's own discordance
    // rather than quoted from a table: the table would be a different experiment's.
    const counts = [7, 10, 23, 50, 100].map((n) => resolutionAt(n, 452).difference);
    expect(counts).toEqual([7, 8, 11, 16, 22]);
    expect(resolutionAt(23, 452).resolution).toBeCloseTo(11 / 452, 12);
  });

  it('has no resolution at all when no split can clear alpha', () => {
    // A single discordant pair is p = 1 at every split; a finite placeholder here would be a bar a verdict could clear.
    expect(resolutionAt(1, 100).resolution).toBe(Infinity);
    expect(resolutionAt(0, 100).resolution).toBe(Infinity);
  });

  it('refuses a negative count rather than treating it as none', () => {
    expect(() => resolutionAt(-1, 100)).toThrow(/non-negative/);
    expect(() => resolutionAt(4, 0)).toThrow(/positive/);
  });
});

describe('reading a two-arm dispatch', () => {
  const without = arm({ covered: base, f1: 0.3, codeContext: false });
  const reading = readPair(arm({ covered: withWindow, f1: 0.34, codeContext: true }), without);

  it('counts the goldens each arm alone reached', () => {
    expect(reading.paired).toMatchObject({
      both: 12,
      withOnly: 10,
      withoutOnly: 0,
      discordant: 10,
    });
    expect(reading.paired.pValue).toBeLessThanOrEqual(0.05);
  });

  it('reads the figure the registration names, not the headline', () => {
    expect(reading.with.f1).toBe(0.34);
    expect(reading.without.f1).toBe(0.3);
    expect(reading.delta.f1).toBeCloseTo(0.04, 12);
  });

  it('confirms only when the direction, the test and the resolution all hold', () => {
    expect(reading.verdict).toBe('confirmed');
    expect(reading.delta.coverage).toBeGreaterThanOrEqual(reading.resolution.coverage);
  });

  it('refuses a gain the instrument cannot see, however large the F1 looks', () => {
    // Three goldens that all favour the window, on forty scored: p = 0.25, so the difference is a draw at this size.
    const thin = readPair(
      arm({ covered: [...base, 12, 13, 14], f1: 0.5, codeContext: true }),
      without,
    );
    expect(thin.paired.pValue).toBeGreaterThan(0.05);
    expect(thin.verdict).toBe('refused-under-resolution');
  });

  it('reverses when the window loses goldens the diff alone found', () => {
    const lost = readPair(
      arm({ covered: base, f1: 0.2, codeContext: true }),
      arm({ covered: withWindow, f1: 0.3, codeContext: false }),
    );
    expect(lost.delta.f1).toBeLessThan(0);
    expect(lost.verdict).toBe('reversed');
  });

  it('renders the verdict and its own resolution, so a report cannot quote one without the other', () => {
    const markdown = renderPair(reading);
    expect(markdown).toContain('Verdict: confirmed');
    expect(markdown).toContain('smallest difference this test resolves');
    expect(markdown).toContain('34.00 %');
  });
});

describe('what is refused before any arithmetic runs', () => {
  const without = arm({ covered: base, f1: 0.3, codeContext: false });

  it('refuses two artifacts that differ in a second key', () => {
    const second = arm({ covered: withWindow, f1: 0.34, codeContext: true, budget: 8 });
    expect(refusalOf(() => readPair(second, without)).code).toBe(PAIR_REFUSALS.EXTRA_VARIED_FIELD);
  });

  it('refuses two artifacts that do not differ at all', () => {
    expect(
      refusalOf(() => readPair(arm({ covered: base, f1: 0.3, codeContext: false }), without)).code,
    ).toBe(PAIR_REFUSALS.NOT_VARIED);
  });

  it('refuses a second slice, which is the comparison §241 priced at 1.62 points', () => {
    const other = arm({
      covered: withWindow,
      f1: 0.34,
      codeContext: true,
      slice: { skip: 50, requested: 50 },
    });
    expect(refusalOf(() => readPair(other, without)).code).toBe(PAIR_REFUSALS.DIFFERENT_SLICE);
  });

  it('refuses a different number of pull requests', () => {
    const other = arm({ covered: withWindow, f1: 0.34, codeContext: true }) as Record<
      string,
      unknown
    >;
    other['prsReviewed'] = 49;
    expect(refusalOf(() => readPair(other, without)).code).toBe(PAIR_REFUSALS.DIFFERENT_ROWS);
  });

  it('refuses a missing coverage table rather than scoring it as nothing reached', () => {
    const other = arm({ covered: withWindow, f1: 0.34, codeContext: true }) as Record<
      string,
      unknown
    >;
    delete other['coverage'];
    expect(refusalOf(() => readPair(other, without)).code).toBe(PAIR_REFUSALS.NO_COVERAGE);
  });

  it('refuses a missing file-semantic reading rather than falling back to the legacy headline', () => {
    const other = arm({ covered: withWindow, f1: 0.34, codeContext: true }) as Record<
      string,
      unknown
    >;
    delete other['scoring'];
    expect(refusalOf(() => readPair(other, without)).code).toBe(PAIR_REFUSALS.NO_SCORE);
  });

  it('refuses a coverage row with no pull request key', () => {
    const broken = { coverage: { byPullRequest: [{ goldens: 3, covered: [0] }] } };
    expect(refusalOf(() => coverageSetOf(broken)).code).toBe(PAIR_REFUSALS.NO_COVERAGE);
  });
});

describe('a device that entails a second key', () => {
  // **`agent: on` carries `codeContext: true` by construction**, so an `agent: pair` dispatch differs in two keys and is
  // still one device. Refusing it would make the next registered arm unreadable by the command built to read it; accepting
  // it silently would make every two-key pair look like a one-key experiment. The declared set is the difference.
  const without = arm({ covered: base, f1: 0.3, codeContext: false });
  const withAgent = arm({ covered: withWindow, f1: 0.34, codeContext: true });
  (withAgent.configuration as Record<string, unknown>)['agent'] = true;

  it('is read when the experiment declares both keys', () => {
    const reading = readPair(withAgent, without, { variedField: ['agent', 'codeContext'] });
    expect(reading.variedField).toBe('agent + codeContext');
    expect(reading.verdict).toBe('confirmed');
  });

  it('is refused when the experiment declares only one of them', () => {
    expect(refusalOf(() => readPair(withAgent, without, { variedField: 'agent' })).code).toBe(
      PAIR_REFUSALS.EXTRA_VARIED_FIELD,
    );
  });

  it('is refused when a declared key does not actually differ', () => {
    expect(
      refusalOf(() =>
        readPair(withAgent, without, { variedField: ['agent', 'codeContext', 'budget'] }),
      ).code,
    ).toBe(PAIR_REFUSALS.EXTRA_VARIED_FIELD);
  });
});

describe('the varied field', () => {
  it('is named by comparison rather than assumed', () => {
    const on = arm({ covered: withWindow, f1: 0.34, codeContext: true });
    const off = arm({ covered: base, f1: 0.3, codeContext: false });
    expect(variedFields(on, off)).toEqual(['codeContext']);
    expect(variedFields(on, on)).toEqual([]);
  });
});
