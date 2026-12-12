// @code-analyzer — The cut axis is admissible or it is not, and the rule that decides is already in the repository
//
// **The repository has a written rule for this question and has only ever asked it of a dispatch.**
// `packages/intelligence/config/promotion-rule.json` says what a challenger must clear before it replaces the shipped
// reviewer configuration: `pullRequestArm.f1` by at least `0.0281`, with precision and recall floors, on at least thirty
// pull requests and three hundred goldens. That rule is quotable in every promotion record and changeable only by
// review, and it has been applied to arms that cost a run each.
//
// **§266 then published something the rule had never seen: eighty cuts of one run's verdicts.** The pool prefers
// `drop:test+drop-path:test+budget:20` over the shipped `budget:12` by **0.74 F1 points**, and the sweep is sorted by
// the figure it publishes - so the best cut sits at the top of a table and **a reader's eye does the promoting**. That is
// the trade the resolution exists to refuse, and refusing it is arithmetic rather than judgement: `0.0074 < 0.0281`.
//
// **So this file applies the promotion rule to the sweep, and it publishes the refusal as a consequence of the numbers
// rather than as an opinion about them.** No cut in the eighty clears the bar. `budget:20` is the closest and it is short
// by 0.0207, which the last column states in the units the next device is measured in: **twenty-six more credited
// reference comments at `budget:20`'s own comment count**, because `2·TP/(C+G)` is the shortest form of F1 and
// `TP` is the only term a device can move.
//
// **What that closes.** The queue has carried "flip `budget:12` to `budget:20`, +0.53 out of sample, $0" since §266, and
// it is the kind of item that gets executed because it is free and looks like progress. It is not admissible, it will not
// be executed, and the reason is written down where the next person will look for it. **An axis with a measured ceiling
// is worth more than an axis with a cheap move left on it**, because the cheap move consumes the attention the ceiling
// should be redirecting.
//
// **What it cannot do.** It prices *selection*: which of the comments a run already emitted reach a reader. A device that
// changes emission is outside it - the 645 absent goldens of §267 are outside it - and a cut that clears the bar here
// would still have to clear `requireApplied`, which is about a run rather than about a table.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The artifact this reading is about. **Named once**, because the CLI, the tests and the prose all quote it. */
export const OPERATING_POINT_PATH = 'benchmarks/aacr-pool-operating-point.json';

/** The rule this reading applies, and the only place the bar is written down. */
export const RULE_PATH = 'packages/intelligence/config/promotion-rule.json';

export const READING_VERSION = 'aacr-cut-admissibility-v1';

/**
 * **Four decimals, because the bar itself is quoted at four.**
 *
 * `minimumDelta` is `0.0281`. A delta decided on a figure with more digits than the threshold would be a comparison
 * between a measurement and a number that was never written at that precision - and the boundary case (a delta of
 * `0.0280999` against a bar of `0.0281`) would turn on a digit the instrument cannot resolve. **The comparison happens at
 * the resolution of the bar**, which is the only one either side of it has.
 */
const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The rule, flattened to the four things this file reads, so a verdict cannot cite a field the rule does not have. */
function barFrom(rule) {
  const minimumDelta = Number(rule?.minimumDelta);
  const guards = rule?.guards ?? {};
  const sample = rule?.minimumSample ?? {};
  if (!Number.isFinite(minimumDelta) || minimumDelta < 0)
    throw new Error(
      'the promotion rule has no minimumDelta, so no cut can clear a bar that is not there',
    );
  for (const key of ['precision', 'recall']) {
    if (!Number.isFinite(Number(guards[key])))
      throw new Error(`the promotion rule has no ${key} floor`);
  }
  for (const key of ['pullRequests', 'goldens']) {
    if (!Number.isInteger(sample[key]) || sample[key] < 1)
      throw new Error(`the promotion rule has no minimum sample of ${key}`);
  }
  return {
    version: Number(rule?.version ?? 0),
    metric: String(rule?.metric ?? ''),
    primary: String(rule?.primary ?? ''),
    minimumDelta,
    guards: { precision: Number(guards.precision), recall: Number(guards.recall) },
    minimumSample: { pullRequests: Number(sample.pullRequests), goldens: Number(sample.goldens) },
  };
}

/**
 * **The promotion rule applied to every cut the policy can move, and the arithmetic of the refusal.**
 *
 * The incumbent is the cut that ships, read from the operating point's own `shipped` block rather than recomputed: **two
 * implementations of one figure is two figures**, and the one the sweep was scored against is the one in the file.
 *
 * `goldensShortOfBar` is the distance in the units a device moves. For a cut with `C` comments and `TP` credited goldens
 * against a corpus of `G`, F1 is `2·TP/(C+G)`, so clearing a bar of `f` needs `TP' = ceil(f·(C+G)/2)` - and the
 * difference is how many reference comments the cut would have had to be credited for at the comment count it already
 * emits. **It is a distance and not a plan**: the verdicts are fixed, so nothing in this file can close it.
 */
export function admissibility({ operatingPoint, rule }) {
  const bar = barFrom(rule);
  const shipped = operatingPoint?.shipped;
  const sweep = Array.isArray(operatingPoint?.sweep) ? operatingPoint.sweep : [];
  const rowSet = operatingPoint?.rowSet ?? {};
  if (shipped === undefined || typeof shipped?.cut !== 'string')
    throw new Error('the operating point has no shipped cut, so there is no incumbent to defend');
  if (sweep.length === 0)
    throw new Error('the operating point has no sweep, so there is nothing to judge');

  const goldens = Number(rowSet.goldens ?? 0);
  const incumbent = {
    cut: shipped.cut,
    emitted: Number(shipped.emitted ?? 0),
    tp: Number(shipped.tp ?? 0),
    precision: rate(Number(shipped.precision ?? 0)),
    recall: rate(Number(shipped.recall ?? 0)),
    f1: rate(Number(shipped.f1 ?? 0)),
  };

  const sampleSufficient =
    Number(rowSet.pullRequests ?? 0) >= bar.minimumSample.pullRequests &&
    goldens >= bar.minimumSample.goldens;

  const target = rate(incumbent.f1 + bar.minimumDelta);

  const verdicts = sweep
    // **The incumbent is not a challenger to itself.** It is in the sweep because the sweep prices every cut; a table that
    // offered it as a candidate would publish a zero delta as a result and invite the reader to promote nothing.
    .filter((point) => String(point?.cut ?? '') !== incumbent.cut)
    .map((point) => {
      const f1 = rate(Number(point?.f1 ?? 0));
      const emitted = Number(point?.emitted ?? 0);
      const tp = Number(point?.tp ?? 0);
      const delta = rate(f1 - incumbent.f1);
      const precision = rate(Number(point?.precision ?? 0));
      const recall = rate(Number(point?.recall ?? 0));
      const passesResolution = delta >= bar.minimumDelta;
      const passesGuards = precision >= bar.guards.precision && recall >= bar.guards.recall;
      const needed = Math.ceil((target * (emitted + goldens)) / 2) - tp;
      return {
        cut: String(point.cut),
        emitted,
        tp,
        precision,
        recall,
        f1,
        delta,
        shortfall: rate(Math.max(0, bar.minimumDelta - delta)),
        passesResolution,
        passesGuards,
        passesSample: sampleSufficient,
        admissible: passesResolution && passesGuards && sampleSufficient,
        goldensShortOfBar: Math.max(0, needed),
      };
    })
    .sort((left, right) => right.f1 - left.f1 || left.cut.localeCompare(right.cut));

  if (verdicts.length === 0)
    throw new Error(
      'the sweep holds nothing but the shipped cut, so the question has no challengers',
    );

  const admissible = verdicts.filter((verdict) => verdict.admissible).map((verdict) => verdict.cut);
  const best = verdicts[0];
  const honestFigure = operatingPoint?.choice?.honest;
  const honest =
    honestFigure === undefined
      ? null
      : {
          cut: String(operatingPoint?.choice?.majorityCut ?? ''),
          folds: Number(operatingPoint?.choice?.folds ?? 0),
          majorityFolds: Number(operatingPoint?.choice?.majorityFolds ?? 0),
          f1: rate(Number(honestFigure?.f1 ?? 0)),
          delta: rate(Number(honestFigure?.f1 ?? 0) - incumbent.f1),
        };

  /**
   * **The refusal, generated from the numbers rather than typed beside them.**
   *
   * A paragraph that quoted `0.0074` and a table that computed `0.0075` would be two claims about one fact, and the one a
   * reader remembers is the paragraph. The sentences below are templates over the fields, so a re-run that moves a figure
   * moves the sentence that quotes it.
   */
  const whyClosed = [
    `the promotion rule asks for ${bar.minimumDelta.toFixed(4)} of ${bar.metric}, and the best cut in the sweep is ` +
      `${best.cut} at +${best.delta.toFixed(4)} - short by ${best.shortfall.toFixed(4)}`,
    `that is ${best.goldensShortOfBar} more credited reference comments at ${String(best.emitted)} comments, which is a ` +
      'producer question and not a cut',
    `${String(verdicts.length)} cuts were judged; ${String(admissible.length)} are admissible`,
    ...(honest === null
      ? []
      : [
          `the leave-one-pull-request-out procedure chose ${honest.cut} in ` +
            `${String(honest.majorityFolds)} of ${String(honest.folds)} folds and scored ${honest.f1.toFixed(4)} ` +
            `held out, +${honest.delta.toFixed(4)} against the shipped cut - also inside the resolution`,
        ]),
  ];

  return {
    version: READING_VERSION,
    comment: [
      '**Which cuts may replace the one that ships, decided by the rule the repository already wrote down.**',
      '',
      "The input is `benchmarks/aacr-pool-operating-point.json` (eighty cuts of one run's verdicts) and",
      '`packages/intelligence/config/promotion-rule.json` (the acceptance criteria every promotion is held to). No model',
      'is called: this is the rule applied to a table, and the table was already paid for.',
      '',
      `**The answer is that none of the ${String(verdicts.length)} cuts is admissible**, because the best of them is`,
      `+${best.delta.toFixed(4)} against a bar of ${bar.minimumDelta.toFixed(4)}. The pool's preference is real and it is`,
      'smaller than the instrument can resolve - which is the difference between a reading and a promotion.',
      '',
      '`goldensShortOfBar` states the gap in the units a device moves: the reference comments a cut would have had to be',
      'credited for, at the comment count it already emits, to clear the bar. **It is a distance, not a plan** - the',
      'verdicts are fixed, and nothing in this file can close it.',
    ],
    rule: bar,
    rowSet: {
      pullRequests: Number(rowSet.pullRequests ?? 0),
      goldens,
      findings: Number(rowSet.findings ?? 0),
      sampleSufficient,
    },
    incumbent,
    resolution: bar.minimumDelta,
    target,
    verdicts,
    admissible,
    best: {
      cut: best.cut,
      f1: best.f1,
      delta: best.delta,
      shortfall: best.shortfall,
      goldensShortOfBar: best.goldensShortOfBar,
    },
    honest,
    exhausted: admissible.length === 0,
    whyClosed,
    /**
     * **The one field of the operating point that is not judged here, and why.**
     *
     * `unionCredit` re-reads the same verdicts with one comment per credited reference comment. It is an upper bound -
     * §252.3 labelled the assumption, §253 measured 146 goldens against a bound of 188, §260.4 measured 37.26 against
     * 40.39 - and **a bound is not a cut**: it does not name an emission policy, so there is nothing a run could apply.
     * Judging it would publish an admissibility verdict on a configuration nobody can build.
     */
    excluded: [
      {
        field: 'unionCredit',
        why: 'an upper bound on a re-attribution, not a cut an emission policy can apply',
      },
    ],
  };
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * Two of them are about the published numbers rather than about the arithmetic that produced them, and they are the ones
 * a hand edit would survive: `target` is the bar added to the incumbent's F1, and `goldensShortOfBar` is the distance from
 * a row's own credited count to that target. **A file that quotes a distance it did not compute is a plan pretending to be
 * a measurement**, which is why the last check reads the generated prose for the figures it claims.
 */
export function assertAdmissibility(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this instrument's version`,
    );

  const { rule, rowSet, incumbent, verdicts, admissible, best, resolution, target } = reading;
  if (resolution !== rule.minimumDelta)
    throw new Error(
      'the resolution the file publishes and the bar it applies are two different numbers',
    );
  if (target !== rate(incumbent.f1 + rule.minimumDelta))
    throw new Error(
      'the target the file publishes is not the bar added to the incumbent it defends',
    );
  if (verdicts.length === 0) throw new Error('the reading judged no cut, so it answers nothing');

  const goldens = Number(rowSet?.goldens ?? 0);
  for (const verdict of verdicts) {
    // **The impossible count first**, because it is the one a rounding tolerance must not be able to excuse.
    if (verdict.tp > verdict.emitted)
      throw new Error(`${verdict.cut} credits more goldens than comments`);
    const f1 = (2 * verdict.tp) / Math.max(verdict.emitted + goldens, 1);
    if (Math.abs(f1 - verdict.f1) > 0.000_05)
      throw new Error(`${verdict.cut} publishes an F1 its own counts deny`);
    if (Math.abs(verdict.delta - (verdict.f1 - incumbent.f1)) > 0.000_05)
      throw new Error(`${verdict.cut} publishes a delta its own F1 and the incumbent's deny`);
    if (Math.abs(verdict.shortfall - Math.max(0, resolution - verdict.delta)) > 0.000_05)
      throw new Error(
        `${verdict.cut} publishes a shortfall that is not the bar minus its own delta`,
      );
    const needed = Math.ceil((target * (verdict.emitted + goldens)) / 2) - verdict.tp;
    if (verdict.goldensShortOfBar !== Math.max(0, needed))
      throw new Error(
        `${verdict.cut} publishes a distance of ${String(verdict.goldensShortOfBar)} goldens that its own counts and ` +
          'the target do not produce',
      );
    if (
      verdict.admissible !==
      (verdict.passesResolution && verdict.passesGuards && verdict.passesSample)
    )
      throw new Error(`${verdict.cut} is marked on a rule it does not satisfy`);
    if (verdict.passesResolution !== verdict.delta >= resolution)
      throw new Error(
        `${verdict.cut} clears or misses the resolution by a comparison it contradicts`,
      );
  }

  for (const cut of admissible) {
    const verdict = verdicts.find((entry) => entry.cut === cut);
    if (verdict === undefined)
      throw new Error(`the admissible list names ${cut}, which is not a row`);
    if (!verdict.admissible)
      throw new Error(`the admissible list names ${cut}, which its own row refuses`);
  }
  const marked = verdicts.filter((entry) => entry.admissible).map((entry) => entry.cut);
  if (marked.length !== admissible.length || marked.some((cut) => !admissible.includes(cut)))
    throw new Error('the admissible list and the rows marked admissible are two different sets');

  if (best.cut !== verdicts[0].cut || best.f1 !== verdicts[0].f1)
    throw new Error(
      'the best cut is not the first row of a table sorted by the figure it publishes',
    );
  for (const verdict of verdicts) {
    if (verdict.f1 > best.f1 + 0.000_05)
      throw new Error(`the table calls ${best.cut} the best and ${verdict.cut} scores higher`);
  }
  if (best.shortfall !== Math.max(0, resolution - best.delta))
    throw new Error('the headline shortfall is not the bar minus the best delta');
  if (best.goldensShortOfBar !== verdicts[0].goldensShortOfBar)
    throw new Error('the headline distance is not the distance of the row it is the headline for');

  if (reading.exhausted !== (admissible.length === 0))
    throw new Error('the exhaustion flag is not the emptiness of the admissible list');

  /**
   * **The prose is generated from the numbers, and this is what keeps it so.**
   *
   * `whyClosed` is the paragraph a reader remembers, and a typed paragraph quoting a figure the table no longer holds is
   * the drift this repository has already paid for twice. The first line has to name the best cut, its delta and the bar,
   * spelled the way `toFixed(4)` spells them - which is the same spelling the headline uses.
   */
  const opening = String(reading.whyClosed?.[0] ?? '');
  for (const figure of [best.cut, best.delta.toFixed(4), resolution.toFixed(4)]) {
    if (!opening.includes(figure))
      throw new Error(
        `the refusal does not quote ${figure}, so the paragraph and the table are two claims about one fact`,
      );
  }

  return (
    `cut admissibility green: ${String(verdicts.length)} cuts judged, ${String(admissible.length)} admissible; ` +
    `best ${best.cut} +${best.delta.toFixed(4)} against a bar of ${resolution.toFixed(4)}, short by ` +
    `${best.shortfall.toFixed(4)} and ${String(best.goldensShortOfBar)} goldens; row set ` +
    `${String(rowSet.pullRequests)} pull requests / ${String(goldens)} goldens` +
    `${rowSet.sampleSufficient ? '' : " (below the rule's minimum sample, so nothing could be promoted on it)"}`
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = { operatingPoint: '', rule: '', out: '', check: '', assert: '' };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--operating-point') options.operatingPoint = value;
    else if (flag === '--rule') options.rule = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    at += 1;
  }
  return options;
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.operatingPoint === '' || options.rule === '') {
    process.stderr.write(
      'usage: node scripts/aacr-cut-admissibility.mjs --operating-point <point.json> --rule <rule.json> ' +
        '[--out <file.json>] [--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }

  const reading = admissibility({
    operatingPoint: JSON.parse(readFileSync(options.operatingPoint, 'utf8')),
    rule: JSON.parse(readFileSync(options.rule, 'utf8')),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;

  if (options.out !== '') {
    writeFileSync(options.out, rendered);
    process.stdout.write(`AACR-CUT-ADMISSIBILITY ${options.out} written\n`);
  }

  if (options.check !== '') {
    const committed = readFileSync(options.check, 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed verdicts and the rule applied to this sweep differ, ` +
          'so one of them moved without the others\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }

  if (options.assert !== '') {
    // **Two different questions**: `--check` says the committed bytes are this run's, `--assert` says the bytes are true
    // of each other. A job that ran only the first would pass a file that says "exhausted" over an admissible row.
    try {
      process.stdout.write(
        `${assertAdmissibility(JSON.parse(readFileSync(options.assert, 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }

  process.stdout.write(
    `AACR-CUT-ADMISSIBILITY ${String(reading.verdicts.length)} cuts judged, ` +
      `${String(reading.admissible.length)} admissible; best ${reading.best.cut} ` +
      `+${reading.best.delta.toFixed(4)} against a bar of ${reading.resolution.toFixed(4)}, short by ` +
      `${reading.best.shortfall.toFixed(4)} (${String(reading.best.goldensShortOfBar)} goldens)\n`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
