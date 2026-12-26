#!/usr/bin/env node
// @code-analyzer — The Martian board as one record, derived from the run rather than typed beside it
//
//     node scripts/martian-field.mjs --from <unpacked artifact dir> --out benchmarks/martian-field.json
//     node scripts/martian-field.mjs --check benchmarks/martian-field.json
//
// **Why a derivation and not a table in a document.** The board is the first comparison this project has where *both*
// arms were scored by the field's own judge, on the field's own fifty pull requests, with one model behind the reviewer
// and the judge. **That is exactly the kind of figure a hand-typed table gets wrong six weeks later** - §278.4 found
// three such defects in a single table (two prompts, an unscorable tool, a slice that was never passed), and each of them
// looked like a bad reviewer rather than a bad table.
//
// So this script reads the three files the job uploads - `field-comparison.json` (the verdicts), `martian-harness.json`
// (which engine produced our arm) and `candidates-deepseek-chat.json` (how many candidates each tool emitted) - and
// **refuses to write a record whose arithmetic does not reconcile**:
//
//   1. both arms are scored on **the same denominator**, because `tp + fn` is the golden count and two arms on two
//      corpora is the comparison this file exists to prevent;
//   2. every row's `precision`, `recall` and `f1` are **recomputed from its own counts** and must agree with the
//      recorded value to four decimals, so a row cannot carry a stale metric beside fresh counts;
//   3. the candidate count in each row equals **the length of that tool's array** in the candidates file, so a row
//      cannot describe fifty PRs while the file holds six;
//   4. the run recorded **which side of the remark switch** its engine was on, because the two sides are two products.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = 'agentix-e';

/** The four metrics one row carries, computed from its own counts. Pure, so the tests do not need an artifact. */
export function metricsOf(tp, fp, fn) {
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const fBeta = (beta) => {
    const b2 = beta * beta;
    return precision + recall === 0
      ? 0
      : ((1 + b2) * precision * recall) / (b2 * precision + recall);
  };
  return { precision, recall, f1, f05: fBeta(0.5), f2: fBeta(2) };
}

/**
 * **What the record says, from what the job wrote.**
 *
 * `goldensPerArm` is the check that matters: `tp + fn` is the number of golden comments the arm was judged against, so
 * two arms whose sums differ were scored on two corpora. Their own `step3` reads one `benchmark_data.json`, so a
 * difference here is a defect in how the file was assembled rather than a property of the reviewers - which is why it
 * refuses instead of printing both numbers under one heading.
 */
/**
 * **Which engine produced our row, and where that answer comes from.**
 *
 * A run recorded after the switch existed carries `configuration.remarks` and the answer is that field. **The run that
 * produced this board was dispatched before the switch existed**, so its record has no such field - and the honest options
 * are to refuse the row or to read the answer off the script that produced it. The second is evidence rather than an
 * assumption: `new LLMReviewEngine(provider)` with no second argument applies the engine's documented defaults, one of
 * which is `remarks: false`, so the commit's own source decides the side of the switch. **`source` is on the record
 * because a reader has to be able to tell the two routes apart** - a field a run wrote, and a field a later round read
 * back from the code that ran.
 */
/**
 * **Which entry point a harness script called**, read from the script rather than assumed.
 *
 * The two scopes are two products - `reviewPullRequest` shows a pull request its own 48 000-character budget with a real
 * path on every finding, `reviewDiff` shows one file 8 000 - and a record that does not say which one produced it is a
 * record a reader will attribute to the product. **The runs bought before R-257 did not record it**, so it is derived from
 * the source that bought them, under the same rule as `remarks`: said when it can be read, refused when it cannot, and
 * never defaulted.
 *
 * **A script that calls both is refused rather than guessed at**, because the harness now has two arms in one file and a
 * reader who pointed this at the current script would get whichever branch happened to be checked first.
 */
export function entryPointOf(source) {
  if (typeof source !== 'string') throw new Error('no script to read the entry point from');
  const pullRequest = /\breviewPullRequest\s*\(/u.test(source);
  const file = /\breviewDiff\s*\(/u.test(source);
  if (pullRequest && file)
    throw new Error(
      'the script calls both entry points, so which one produced this arm is not readable from it',
    );
  if (pullRequest) return 'pull-request';
  if (file) return 'file';
  throw new Error('the script calls neither entry point, so this arm cannot be attributed to one');
}

export function engineOf(harness, constructorLine, scriptSource = null) {
  const recorded = harness?.configuration?.remarks;
  // **The second switch travels with the first**, because `configuration` is the key a paired comparison matches on: a
  // row that said `remarks: off` and nothing about the slots would be indistinguishable from the arm that shipped them
  // shared, and §58.1 is the round that paid for that confusion. Absent on the older records, which were bought before
  // the switch existed - so it is added when the run wrote it and never defaulted.
  const breadth = harness?.configuration?.breadth;
  const slots = breadth === 'lane' || breadth === 'shared' ? { breadth } : {};
  // **The entry point and what it showed**, because `remarks` alone does not identify a review: the same engine produced
  // 8 000-character prompts through `reviewDiff` and 48 000-character ones through `reviewPullRequest`, and every figure
  // this board published before R-257 was the first while being read as the second.
  // **The questions asked**, recorded by R-265's harness and absent on every run before it. A wide row that named its
  // switches but not its lane set would be indistinguishable from the shipped arm in a configuration-keyed comparison.
  const laneSet = harness?.configuration?.laneSet;
  const lanes = typeof laneSet === 'string' && laneSet !== '' ? { laneSet } : {};
  // **The prompt device that keeps the five lanes**, recorded by R-266's harness and absent on every run before it.
  // A row that named its lane set but not the defect-shape sweep would compare two prompts as one product.
  const defectShapes = harness?.configuration?.defectShapes;
  const shapes = defectShapes === 'on' || defectShapes === 'off' ? { defectShapes } : {};
  // **The context-economy projection switch**, recorded by R-268's harness and absent on every earlier record. A row
  // that named its prompt devices but not its context projection would compare a projected reviewer with the shipped
  // one as if they were one product.
  const contextProjection = harness?.configuration?.contextProjection;
  const projection =
    contextProjection === 'on' || contextProjection === 'off' ? { contextProjection } : {};
  // **The cache-aligned contract switch**, recorded by R-269's harness and absent on every earlier record. A row that
  // named its projection and prompt devices but not its contract layout would compare a cache-aligned arm with the
  // shipped one as if they were one product.
  const cachePrefix = harness?.configuration?.cachePrefix;
  const aligned = cachePrefix === 'on' || cachePrefix === 'off' ? { cachePrefix } : {};
  // **The emission profile the arm posted**, recorded by R-310's harness and absent on every earlier record. A row
  // that named its prompt devices but not its emission profile would compare a defects-only reviewer with the shipped
  // one as if they were one product; `shipped` is written by the harness too, so a defects row is never the default.
  const emission = harness?.configuration?.emission;
  // **The budget override that travelled with the profile**, recorded by R-311's harness and absent on earlier
  // records and on runs that kept the profile's own budget. A defects-at-four row is a different emitted list from a
  // defects-at-twelve one, so the reader carries the number rather than comparing the two as one arm.
  const emissionBudget = harness?.configuration?.emissionBudget;
  const profile = {
    ...(emission === 'shipped' || emission === 'defects' || emission === 'corroborated'
      ? { emission }
      : {}),
    ...(Number.isInteger(emissionBudget) && emissionBudget >= 1 && emissionBudget <= 64
      ? { emissionBudget }
      : {}),
  };
  const scope = harness?.configuration?.scope;
  const entryPoint =
    scope === 'pull-request' || scope === 'file'
      ? { scope }
      : // **Derived from the script when the run predates the field**, and only then: a run that wrote the key is
        // believed over the source, because the source may have been edited since.
        scriptSource === null
        ? {}
        : { scope: entryPointOf(scriptSource) };
  const shown = harness?.configuration?.shown;
  const view =
    typeof shown?.chars === 'number' && typeof shown?.of === 'number'
      ? { shown: { chars: shown.chars, of: shown.of } }
      : {};
  // **The ranking policy the arm ranked by**, recorded by R-261's harness and absent on every run before it. A row that
  // named its remarks and scope but not its ordering could not say which of two orderings produced its figures, so the
  // field travels beside the others and is never defaulted.
  // **The reviewer arm**, recorded by R-320's harness and absent on every earlier record. A row that names its prompt
  // devices but not the arm would compare the reading agent with the five-lane reviewer as if they were one product.
  const arm = harness?.configuration?.agent;
  const reviewerArm = arm === 'on' || arm === 'off' ? { agent: arm } : {};
  // **Whether the reading agent folded a file's findings into one comment** (R-328), recorded by the fold arm's
  // harness and absent on every earlier record. A row that named its arm but not its comment boundaries could not
  // say whether its 171 comments or its 247 produced the figure.
  const fold = harness?.configuration?.agentFold;
  const agentFold = fold === 'off' || fold === 'file' ? { agentFold: fold } : {};
  // **How many independent reading passes the review merged before its gates** (R-343), recorded by the two-pass
  // arm's harness and absent on every earlier record. Optional on read, so every committed record rebuilds byte for
  // byte; carried so a two-pass row says its pass count in the field record and not only in the artifact.
  const passCount = harness?.configuration?.agentPasses;
  const agentPasses =
    typeof passCount === 'number' && Number.isInteger(passCount) && passCount >= 1 && passCount <= 4
      ? { agentPasses: passCount }
      : {};
  // **Whether a multi-pass review ordered corroborated comments first** (R-345, §406), recorded by the two-pass
  // harness and absent on every earlier record. Optional on read, so every committed record rebuilds byte for byte.
  const corroboratedFirst = harness?.configuration?.agentCorroboratedFirst;
  const agentCorroboratedFirst =
    corroboratedFirst === 'on' || corroboratedFirst === 'off'
      ? { agentCorroboratedFirst: corroboratedFirst }
      : {};
  // **Whether the reading prompt showed the pull request's title** (R-355, §421), recorded by the title-arm harness and
  // absent on every earlier record. Optional on read, so every committed record rebuilds byte for byte; carried so a
  // title-armed row says it in the field record and not only in the artifact.
  const titleShown = harness?.configuration?.agentTitle;
  const agentTitle = titleShown === 'on' || titleShown === 'off' ? { agentTitle: titleShown } : {};
  const ranking =
    typeof harness?.configuration?.ranking === 'string' && harness.configuration.ranking !== ''
      ? { ranking: harness.configuration.ranking }
      : {};
  if (recorded === 'on' || recorded === 'off')
    return {
      remarks: recorded,
      source: 'recorded',
      ...slots,
      ...lanes,
      ...shapes,
      ...projection,
      ...aligned,
      ...profile,
      ...entryPoint,
      ...view,
      ...view,
      ...reviewerArm,
      ...agentFold,
      ...agentPasses,
      ...agentCorroboratedFirst,
      ...agentTitle,
      ...ranking,
    };
  if (typeof constructorLine === 'string') {
    // **Only the no-options form answers `off`.** A line passing options is a line whose switches this cannot see, so it
    // refuses rather than reading a default into an expression that overrode it.
    if (/new LLMReviewEngine\([^,)]*\)\s*;?\s*$/m.test(constructorLine.trim()))
      return {
        remarks: 'off',
        source: 'script-default',
        ...slots,
        ...lanes,
        ...shapes,
        ...projection,
        ...aligned,
        ...profile,
        ...entryPoint,
        ...view,
        ...reviewerArm,
        ...agentFold,
        ...agentTitle,
        ...ranking,
      };
  }
  throw new Error('the run did not record which side of the remark switch its engine was on');
}

/**
 * **Which comparison table holds the published point for this run.**
 *
 * A pre-cap run writes `martian-pool-comparison.json` (the emitted subset of the judged pool) and leaves the committed
 * `field-comparison.json` in `benchmarks/` untouched - and the artifact uploads the whole directory, so that stale file
 * is packaged beside the fresh one. Reading it by name would turn a pre-cap run into the previous round's table; the
 * harness's own `preCap` record decides which file is the published point, and a pre-cap run without the pool table
 * refuses rather than falling back to the stale one.
 */
export function comparisonNameOf(harness, hasPoolComparison, precapJudged = undefined) {
  // **Whether the run judged the pre-cap pool, not merely whether one existed.** The harness writes
  // `configuration.preCap` whenever it produced candidate rows before the cap, which is every run; so that block is
  // not evidence of which table `field-comparison.mjs` published. R-268 read an artifact where a non-pre-cap run
  // carried both a fresh `field-comparison.json` and the stale committed `martian-pool-comparison.json`.
  // The explicit override (from the dispatch's own `precap` input) and the harness's `preCapJudged` record decide
  // when present; the pre-cap block remains only the fallback for records written before that field existed.
  const explicit =
    precapJudged === 'on' || precapJudged === 'off'
      ? precapJudged
      : harness?.configuration?.preCapJudged === 'on' ||
          harness?.configuration?.preCapJudged === 'off'
        ? harness.configuration.preCapJudged
        : null;
  if (explicit === 'off') return 'field-comparison.json';
  if (explicit === 'on') {
    if (!hasPoolComparison)
      throw new Error(
        'the run judged the pre-cap pool but no martian-pool-comparison.json was packaged beside it',
      );
    return 'martian-pool-comparison.json';
  }
  const preCap =
    harness?.configuration?.preCap !== undefined && harness?.configuration?.preCap !== null;
  if (!preCap) return 'field-comparison.json';
  if (!hasPoolComparison)
    throw new Error(
      'the run recorded a pre-cap pool but no martian-pool-comparison.json was packaged beside it',
    );
  return 'martian-pool-comparison.json';
}

export function recordOf({ comparison, candidates, commit, run, configuration }) {
  const rows = comparison.rows.map((row) => {
    const candidatesForTool = Object.values(candidates).reduce(
      (sum, block) => sum + ((block ?? {})[row.tool] ?? []).length,
      0,
    );
    const counts = { tp: row.tp, fp: row.fp, fn: row.fn };
    const recomputed = metricsOf(counts.tp, counts.fp, counts.fn);
    for (const metric of ['precision', 'recall', 'f1', 'f05', 'f2']) {
      if (Math.abs(recomputed[metric] - row[metric]) > 1e-4)
        throw new Error(
          `${row.tool}: recorded ${metric} ${String(row[metric])} disagrees with its own counts (${recomputed[metric].toFixed(6)})`,
        );
    }
    return {
      tool: row.tool,
      isOurs: row.isOurs === true,
      candidates: candidatesForTool,
      ...counts,
      goldens: counts.tp + counts.fn,
      precision: row.precision,
      recall: row.recall,
      f1: row.f1,
      f05: row.f05,
      f2: row.f2,
    };
  });

  const denominators = new Set(rows.map((row) => row.goldens));
  if (denominators.size !== 1)
    throw new Error(
      `the arms were scored on different corpora: goldens ${[...denominators].map(String).join(' / ')}`,
    );

  const ours = rows.find((row) => row.tool === TOOL);
  if (ours === undefined) throw new Error(`no row for ${TOOL}`);
  const competitor = rows.find((row) => !row.isOurs);

  return {
    comment: [
      "Two reviewers, one corpus, one judge, one model: the field's own fifty pull requests, scored by the field's own",
      'prompt. Regenerate with `node scripts/martian-field.mjs --from <artifact dir> --out benchmarks/martian-field.json`;',
      'CI re-derives it in `tests/unit/scripts/the-martian-board-is-derived-from-the-run.test.ts`.',
    ],
    measuredAt: comparison.measuredAt,
    run,
    corpus: {
      repository: 'withmartian/code-review-benchmark',
      pullRequests: comparison.prsScored,
      goldens: rows[0].goldens,
      commit: commit ?? null,
    },
    judge: {
      model: comparison.judge.model,
      endpoint: comparison.judge.endpoint,
      prompt: comparison.judgePrompt,
      unanswered: comparison.judgeUnanswered,
    },
    route: comparison.route,
    caveat: comparison.caveat,
    /**
     * **Which protocol turned the pair verdicts into "how many goldens are covered".**
     *
     * The arms measured before R-258 used a first-match walk, which is order-dependent and under-counts; the runs after
     * it use a maximum matching. **Both are honest figures and they are not comparable**, so the protocol travels with
     * the record instead of with a changelog - and `null` is what a record written before the field existed says.
     */
    protocol: comparison.matchProtocol ?? null,
    /** **The engine that produced our row**, because `remarks: on` and `remarks: off` are two products. */
    configuration,
    rows,
    lead:
      competitor === undefined
        ? null
        : {
            f1: ours.f1 - competitor.f1,
            precision: ours.precision - competitor.precision,
            recall: ours.recall - competitor.recall,
            volumeRatio:
              competitor.candidates === 0 ? null : ours.candidates / competitor.candidates,
          },
  };
}

function main() {
  const argv = process.argv.slice(2);
  const value = (flag) => {
    const at = argv.indexOf(flag);
    return at === -1 ? undefined : argv[at + 1];
  };

  if (argv.includes('--check')) {
    const target = value('--check') ?? join(ROOT, 'benchmarks', 'martian-field.json');
    const record = JSON.parse(readFileSync(target, 'utf8'));
    // **The check is the same arithmetic on the file that ships**, so a hand edit to a committed row is caught by the
    // same three refusals the writer applies - and a reader can tell a derived record from an edited one.
    const recomputed = recordOf({
      comparison: {
        measuredAt: record.measuredAt,
        prsScored: record.corpus.pullRequests,
        judge: record.judge,
        judgePrompt: record.judge.prompt,
        judgeUnanswered: record.judge.unanswered,
        route: record.route,
        caveat: record.caveat,
        rows: record.rows.map((row) => ({ ...row })),
      },
      harness: { configuration: record.configuration },
      // **The candidates file's shape, rebuilt from the counts it recorded**: one pseudo pull request holding one array
      // per tool, because the check is that each row's comment count equals the length of that tool's list.
      candidates: {
        __record__: Object.fromEntries(
          record.rows.map((row) => [row.tool, Array.from({ length: row.candidates }, () => '.')]),
        ),
      },
      commit: record.corpus.commit,
      run: record.run,
      configuration: record.configuration,
    });
    // **And the engine field is checked rather than copied.** A record whose `source` is neither a run's own write nor a
    // script read off a commit is a record claiming an provenance it does not have.
    const engine = record.configuration ?? {};
    if (
      (engine.remarks !== 'on' && engine.remarks !== 'off') ||
      (engine.source !== 'recorded' && engine.source !== 'script-default') ||
      (engine.ranking !== undefined &&
        (typeof engine.ranking !== 'string' || engine.ranking === '')) ||
      (engine.defectShapes !== undefined &&
        engine.defectShapes !== 'on' &&
        engine.defectShapes !== 'off') ||
      (engine.contextProjection !== undefined &&
        engine.contextProjection !== 'on' &&
        engine.contextProjection !== 'off') ||
      (engine.cachePrefix !== undefined &&
        engine.cachePrefix !== 'on' &&
        engine.cachePrefix !== 'off') ||
      (engine.agent !== undefined && engine.agent !== 'on' && engine.agent !== 'off') ||
      (engine.agentFold !== undefined &&
        engine.agentFold !== 'off' &&
        engine.agentFold !== 'file') ||
      (engine.agentPasses !== undefined &&
        (typeof engine.agentPasses !== 'number' ||
          !Number.isInteger(engine.agentPasses) ||
          engine.agentPasses < 1 ||
          engine.agentPasses > 4)) ||
      (engine.agentCorroboratedFirst !== undefined &&
        engine.agentCorroboratedFirst !== 'on' &&
        engine.agentCorroboratedFirst !== 'off') ||
      (engine.agentTitle !== undefined && engine.agentTitle !== 'on' && engine.agentTitle !== 'off')
    )
      throw new Error(`the record does not name its engine: ${JSON.stringify(engine)}`);
    const before = JSON.stringify(record.rows);
    const after = JSON.stringify(recomputed.rows);
    if (before !== after)
      throw new Error('the committed record does not rebuild from its own numbers');
    console.log(
      `MARTIAN-FIELD ok: ${String(record.rows.length)} rows, ${String(record.corpus.goldens)} goldens`,
    );
    return;
  }

  const from = value('--from');
  if (from === undefined) throw new Error('--from <artifact dir> or --check <record> is required');
  const precapJudged = value('--precap');
  if (precapJudged !== undefined && precapJudged !== 'on' && precapJudged !== 'off')
    throw new Error(`--precap must be 'on' or 'off', not ${JSON.stringify(precapJudged)}`);
  const read = (name) => JSON.parse(readFileSync(join(from, name), 'utf8'));
  const commit = (() => {
    try {
      return readFileSync(join(from, 'martian-harness-commit.txt'), 'utf8').trim();
    } catch {
      return null;
    }
  })();
  const harness = read('martian-harness.json');
  const comparisonFile = comparisonNameOf(
    harness,
    existsSync(join(from, 'martian-pool-comparison.json')),
    precapJudged,
  );
  const comparison = read(comparisonFile);
  // **The constructor line, from the commit that ran**, because a board produced before the switch existed has no field to
  // read and the answer is in the source that ran rather than in a default this round assumes.
  // **The whole script, because two facts are read from it now**: the constructor line (which switches the engine was
  // built with) and the entry point it called. **Two ways to reach the same text**, because the run this board was built
  // from is a pushed commit and a checkout is not obliged to hold it: `--engine-script` names a copy, `--commit` asks git.
  const scriptSource = (() => {
    const script = value('--engine-script');
    if (script !== undefined) return readFileSync(script, 'utf8');
    const sha = value('--commit');
    if (sha === undefined) return null;
    try {
      return execFileSync('git', ['show', `${sha}:.github/scripts/run-martian-harness.mjs`], {
        cwd: ROOT,
        encoding: 'utf8',
      });
    } catch {
      return null;
    }
  })();
  const constructorLine =
    scriptSource === null
      ? null
      : scriptSource
          .split('\n')
          .filter((line) => line.includes('new LLMReviewEngine'))
          .join('\n');
  const record = recordOf({
    comparison,
    candidates: read('candidates-deepseek-chat.json'),
    commit,
    run: { id: value('--run') ?? null, artifact: value('--artifact') ?? null },
    configuration: engineOf(harness, constructorLine, scriptSource),
  });
  const out = value('--out') ?? join(ROOT, 'benchmarks', 'martian-field.json');
  writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  const ours = record.rows.find((row) => row.isOurs);
  const theirs = record.rows.find((row) => !row.isOurs);
  console.log(
    `MARTIAN-FIELD wrote ${out}: ours F1 ${String(ours?.f1)} (P ${String(ours?.precision)} R ${String(
      ours?.recall,
    )}, ${String(ours?.candidates)} comments) against ${String(theirs?.tool)} F1 ${String(
      theirs?.f1,
    )} (P ${String(theirs?.precision)} R ${String(theirs?.recall)}, ${String(theirs?.candidates)} comments)`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
