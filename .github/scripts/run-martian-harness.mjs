// Our reviews, written into the field's schema so the field's judge can score them.
//
// **What this is for.** The audits page once said Martian's judge "can only run inside their pipeline". **That was
// false**: the benchmark is MIT, it open-sources *the PRs, the golden comments, the judge prompts and the evaluation
// pipeline*, and its README ends its "Adding a new tool" section with *"the harness is public and you're welcome to
// run it and publish your own results."* **This script is the half of that job that belongs to us**: it produces our
// reviews in the `benchmark_data.json` shape the pipeline documents, and **the pipeline scores them.**
//
// **And the boundary is exact.** Their `step0_fork_prs` installs a bot account on GitHub and installs the tool on 50
// forked PRs - **which is how the other tools were run, and this job has no bot account to install.** **So our
// reviews come from the engine reading each PR's diff**, which is **the same input every other tool saw** (a reviewer
// sees a diff), and **the artifact says which route ours came by.** **A figure with its route attached can be
// questioned; a figure without one cannot.**
//
// **And nothing here judges anything.** The judge is theirs and runs in their code, in the next workflow step, with
// their prompts and their models. **This file only fills in the input**, which is **the one part of their pipeline
// that is about us rather than about them.**

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  fetchDiff,
  mergeCandidates,
  replayCandidates,
  mergeReviews,
  readGolden,
} from '../../scripts/lib/martian-harness.mjs';

/**
 * **Where the field's harness was cloned, and it has to be said rather than guessed.**
 *
 * This used to default to `/tmp/martian` - **a fixed name in a directory every process on the machine can write to**, so
 * a local run of this script would write its review into a checkout it did not make, or into a directory another user
 * had already taken. In a job runner the two are the same process and the risk is nil; **the reason to remove the
 * default anyway is that a script whose answer depends on the machine is a script whose local result cannot be trusted**,
 * and both workflows that call this already pass `MARTIAN_DIR` explicitly.
 */
const MARTIAN = process.env['MARTIAN_DIR'];
if (!MARTIAN) {
  console.error(
    "MARTIAN-HARNESS needs MARTIAN_DIR: this script writes into the field harness's own checkout, and a default of " +
      '/tmp/martian is a name in a shared directory that another process may already own.',
  );
  process.exit(1);
}
const GOLDEN = join(MARTIAN, 'offline', 'golden_comments');
const OFFLINE = join(MARTIAN, 'offline');
const TOOL = process.env['MARTIAN_TOOL'] ?? 'agentix-e';
const HAS_KEY = Boolean(process.env['DEEPSEEK_API_KEY']);
// **The verifier is a purchase and not a default**: a run that was not asked to buy it does not, and an unset variable is
// off rather than on - the rule every optional arm in this repository follows.
const CROSSCHECK = String(process.env['SYMBOL_CROSSCHECK'] ?? 'off').toLowerCase() === 'on';
const TOKEN = process.env['GITHUB_TOKEN'] ?? '';
const MAX_PRS = Number(process.env['MAX_PRS'] ?? '6');
/**
 * **The model the judge will read, and it is not a default.**
 *
 * Their `LLMJudge` reads `results/{MARTIAN_MODEL}/candidates.json`, so a candidate file written under a model the judge is
 * not using is an arm that scored zero for a reason no artifact records. **On 2026-12-12 this file defaulted to
 * `openai/gpt-4o-mini`, the judge read `deepseek-chat`, and the head-to-head published `precision 0` for us beside a
 * competitor's `0.2586`** - a defect that looks exactly like a bad reviewer, which is the most expensive kind.
 *
 * **So it is read here, before a single model call**, and a run that does not say which model it is being judged by stops:
 * a red job is cheaper than a green row of zeros.
 */
const JUDGED_MODEL = process.env['MARTIAN_MODEL'];
if (JUDGED_MODEL === undefined || JUDGED_MODEL === '')
  throw new Error(
    'MARTIAN_MODEL is not set, so these candidates would be filed under a model no judge reads',
  );

/**
 * **Which side of the remark switch this arm is on**, because the two sides are two products and the board compares
 * products.
 *
 * `remarks` is the engine's sixth call - the one whose contract is *the remarks a senior reviewer leaves and a compiler
 * cannot check* - and it is off by default because every figure this repository had published was measured without it
 * (§53: `+8` goldens for `+91` comments on AACR, a marginal precision of `0.088`). **Martian's goldens are those
 * remarks**: its corpus is fifty pull requests and the review comments humans left on them, so the switch that failed on
 * a labelled-issue board is being asked the question it was built for on a remark board. **A run that flipped it without
 * recording the fact would publish a number for a product nobody can identify**, which is the defect §278.1 found in this
 * very script's model name.
 */
const REMARKS = String(process.env['MARTIAN_REMARKS'] ?? 'off').toLowerCase() === 'on';
/**
 * **Whether each lane is given its own three slots instead of a share of one pull-request budget**, which is §281.3's
 * only remaining paid direction on this board: *breadth per lane at the same precision*.
 *
 * **Why the device is in the product and the switch is here.** The contract it changes is `prompts.ts`'s
 * `perLaneRules`, the cap it moves is `PER_LANE_SLOTS * lanes`, and both are reachable only from the engine's options -
 * so this file reads one variable and passes it through, exactly as it does for `remarks`. **A run that flipped it
 * without recording the fact would publish a number for a product nobody can identify**, which is the defect §278.1
 * found in this script's model name.
 *
 * **Off unless asked, and the falsifier is written before the dispatch**: `F1 at or below 0.2755` - the competitor's own
 * F1 under this judge and this model - means the volume hypothesis was wrong too.
 */
const BREADTH = String(process.env['MARTIAN_BREADTH'] ?? 'off').toLowerCase() === 'on';

// **The corpus and the two files are read and written by the shared module** (`scripts/lib/martian-harness.mjs`),
// because this harness is now one of two arms writing the same file - and a second copy of the merge would be a second
// definition of what "our row" means. `readGolden` and `fetchDiff` moved there with it.
async function main() {
  const prs = readGolden(GOLDEN);
  const base = {
    comment: [
      "Our review engine's output, in the schema Martian's pipeline documents, for their judge to score.",
      '',
      '**The route matters and is recorded**: their `step0_fork_prs` installs a bot account and a tool on 50 forked',
      "PRs. **This job has no bot account**, so **our reviews come from the engine reading each PR's diff** - the same",
      'input every other tool saw. **The profile and judge model are theirs and are recorded by their pipeline**, not',
      'by this file.',
    ],
    measuredAt: new Date().toISOString().slice(0, 10),
    tool: TOOL,
    martianDir: MARTIAN,
    route: 'engine-reads-diff (no bot account installed)',
    /**
     * **The engine this row was produced by**, so a figure can be attributed to a product rather than to a date.
     *
     * `remarks: off` is what every shipped figure was measured with; `on` is the ablation §279.4 registers. **A board that
     * showed two numbers without this field would be comparing two products and calling it two reviewers.**
     *
     * **`breadth` is the second switch, and it is one key rather than folded into `remarks`** because the two are
     * different devices on different axes - a sixth producer against five producers each with their own slots - and a
     * run that had both on could not be attributed to either.
     */
    configuration: { remarks: REMARKS ? 'on' : 'off', breadth: BREADTH ? 'lane' : 'shared' },
    prsInGolden: prs.length,
    prsScored: 0,
  };

  if (prs.length === 0) {
    write({ ...base, skipped: { reason: 'the golden comments were not found' } });
    console.log('MARTIAN-HARNESS skipped: no golden comments');
    return;
  }
  if (!HAS_KEY) {
    write({ ...base, skipped: { reason: 'DEEPSEEK_API_KEY is not configured' } });
    console.log(`MARTIAN-HARNESS skipped: no DEEPSEEK_API_KEY, ${prs.length} PRs not reviewed`);
    return;
  }

  const { LLMReviewEngine } =
    await import('../../packages/intelligence/dist/review/llm/llm-review-engine.js');
  const { DeepSeekProvider } =
    await import('../../packages/intelligence/dist/review/llm/provider.js');
  const { createDiff } =
    await import('../../packages/intelligence/dist/benchmark/benchmark-runner.js');
  // **The ceiling this script did not have, and the reason it now does.** On 2026-11-10 a single benchmark run cost
  // 8.53 USD and this repository could not say which job spent what - **four of the five scripts that construct a
  // provider had no ceiling at all**, so the only job that could not run away was the one somebody had already
  // priced. A ledger records a bill after it is paid; `ceilingUsd` stops one being incurred: **the provider refuses
  // the next call once the run has spent what it was allowed**, and the refusal is an error rather than a silent
  // truncation, because a reviewer that stops mid-corpus and reports a lower recall is a figure that looks like a
  // measurement.
  const { CostLedger } = await import('../../packages/intelligence/dist/review/llm/cost.js');
  const ledger = new CostLedger();
  const CEILING_USD = Number(process.env['LLM_MAX_USD'] ?? 6);
  // **The provider is kept beside the engine rather than inside it**, because the two-sided verifier is a second caller
  // of the same model and the same ledger - and a second provider would be a second bill that the ceiling did not see.
  // **It is constructed before either caller, which is load-bearing and was not.** The verifier block used to sit above
  // this line, so with `SYMBOL_CROSSCHECK=on` the constructor read a `const` in its temporal dead zone and threw before
  // the first call: a pass that is off by default, and that only the standalone script had ever exercised, carried a
  // `ReferenceError` on the one path that turns it on. CodeQL found it (`js/use-before-declaration`); the ordering below
  // is the fix, and it is ordered by dependency rather than alphabetically so that a reader can see it.
  const provider = new DeepSeekProvider({ ledger, ceilingUsd: CEILING_USD });
  // **Loaded only when it is asked for**, because a run that does not buy the verifier should not pay for its import path
  // either - and because the pass's own budget is a separate decision from the review's.
  const CORRECTION = CROSSCHECK
    ? await import('../../packages/intelligence/dist/review/symbol-crosscheck.js')
    : null;
  const DIFFS = CROSSCHECK ? await import('../../scripts/lib/diff-side-lines.mjs') : null;
  const crosschecker =
    CORRECTION === null
      ? null
      : new CORRECTION.SymbolCrosscheck(provider, {
          // **The pair question is the one this ships with**, because §167's single-name question was measured to move
          // nothing: 3 of 27 rewritten and 0 credited. `two-sides-v1` stays reachable as the ablation.
          contract: String(process.env['SYMBOL_CROSSCHECK_CONTRACT'] ?? 'two-related-names-v1'),
          maxCalls: Number(process.env['SYMBOL_CROSSCHECK_MAX_CALLS'] ?? '250'),
          maxPerPullRequest: Number(process.env['SYMBOL_CROSSCHECK_PER_PR'] ?? '5'),
        });
  const crosscheckReports = [];
  const engine = new LLMReviewEngine(provider, { remarks: REMARKS, breadthContract: BREADTH });
  console.log(
    'MARTIAN-HARNESS ceiling ' +
      String(CEILING_USD) +
      ' USD, remarks ' +
      (REMARKS ? 'on' : 'off') +
      ', breadth ' +
      (BREADTH ? 'per lane' : 'shared'),
  );
  // **And what it spent, printed on the way out.** The ledger is registered rather than summarised at the end because
  // these scripts have several exits - a corpus that fails to clone, an account out of credit, a thrown error - and a
  // figure printed only on the happy path is a figure missing from exactly the runs worth reading. `process.on('exit')`
  // runs on all of them; the write is synchronous because an async callback does not run at exit.
  process.on('exit', () => {
    const totals = ledger.toJSON().totals;
    console.log(
      'MARTIAN-HARNESS spend ' +
        String(totals.costUsd) +
        ' USD over ' +
        String(totals.calls) +
        ' calls (' +
        String(totals.cacheHitTokens) +
        ' cached prompt tokens, ' +
        String(totals.unpricedCalls) +
        ' unpriced)',
    );
  });

  /**
   * **The two-sided verifier, applied to the comments this diff already produced.**
   *
   * It may rewrite a sentence and may not add or drop one, so the array it returns is the one it was given - and the
   * evidence is the change itself, windowed around each anchor. **A finding kept is the same object**, so a finding that was
   * not corrected still reaches the reader exactly as the lanes wrote it.
   */
  async function correctByTwoSides(findings, diff) {
    const sides = DIFFS.sideLinesByPath(diff);
    const prepared = findings.map((finding) => ({
      pr: null,
      path: String(finding.path ?? ''),
      startLine: Number(finding.startLine ?? 1),
      title: String(finding.title ?? ''),
      description: String(finding.description ?? ''),
    }));
    const { findings: verified, report } = await crosschecker.run(prepared, (finding) =>
      DIFFS.evidenceWindow(sides.get(finding.path)?.lines ?? [], finding.startLine ?? 0),
    );
    crosscheckReports.push(report);
    return findings.map((finding, at) =>
      verified[at]?.description === prepared[at].description
        ? finding
        : { ...finding, description: verified[at]?.description ?? finding.description },
    );
  }

  // **Their schema, filled in.** One entry per golden PR, with one review by this tool.
  const benchmark = {};
  let scored = 0;
  let noDiff = 0;

  for (const pr of prs.slice(0, MAX_PRS)) {
    const diff = await fetchDiff(pr.url, TOKEN);
    if (diff === null) {
      noDiff += 1;
      continue;
    }
    // **A candidate is an issue description**, which is what their step2 would have extracted from comments -
    // **and ours is the finding's own title**, because that is what our engine says about a diff.
    const lanes = await engine.reviewDiff(createDiff('PR.diff', 'added', diff), diff);
    const reviewed = lanes.filter((l) => l.success).flatMap((l) => l.findings);
    const findings = CROSSCHECK ? await correctByTwoSides(reviewed, diff) : reviewed;
    benchmark[pr.url] = {
      pr_title: pr.prTitle,
      original_url: pr.url,
      source_repo: pr.repo,
      golden_comments: pr.comments.map((c) => ({
        comment: c.comment,
        severity: c.severity,
        category: c.category,
      })),
      reviews: [
        {
          tool: TOOL,
          pr_url: pr.url,
          review_comments: findings.map((f) => ({
            path: 'unknown',
            line: f.startLine ?? 1,
            body: `${f.title ?? ''} :: ${f.description ?? ''}`.slice(0, 2000),
            created_at: new Date().toISOString(),
          })),
          candidates: findings.map((f) => String(f.title ?? '').slice(0, 300)).filter(Boolean),
        },
      ],
    };
    scored += 1;
    console.log(`MARTIAN-HARNESS ${pr.repo} ${pr.url} findings=${findings.length}`);
  }

  // **Their pipeline reads this path, and it already has content.**
  //
  // **The first version of this file wrote it whole, and that destroyed the field.** `results/benchmark_data.json`
  // ships with **every other tool's reviews for all 50 PRs**, and **replacing it with a file holding only ours** meant
  // the comparison job downstream saw **one tool** and reported a table with one row - **a job that looked like it ran
  // and measured nothing.** **A write to a directory somebody else owns is a merge or it is a deletion.**
  const resultsDir = join(OFFLINE, 'results');
  mkdirSync(resultsDir, { recursive: true });
  const shippedPath = join(resultsDir, 'benchmark_data.json');
  let existing = {};
  if (existsSync(shippedPath)) {
    try {
      existing = JSON.parse(readFileSync(shippedPath, 'utf8'));
    } catch {
      // **A file that will not parse is reported rather than silently replaced**, because **the difference between
      // "there was nothing here" and "there was something here and it was unreadable" is the difference between a
      // fresh start and a loss.**
      console.log(
        'MARTIAN-HARNESS warning: the shipped benchmark_data.json did not parse, so only our reviews will be written',
      );
      existing = {};
    }
  }
  // **Their file, and the merge is the shared module's** - one definition of "our row" for both arms, so a run of ours
  // and a run of the competitor's cannot disagree about what replacing a row means.
  const merge = mergeReviews(existing, benchmark, TOOL);
  writeFileSync(shippedPath, `${JSON.stringify(existing, null, 2)}\n`);
  console.log(
    `MARTIAN-HARNESS merged our reviews into ${String(merge.prs)} PRs · tools before ${String(merge.toolsBefore)} · ` +
      `after ${String(merge.toolsAfter)} · merged rows ${String(merge.merged)}`,
  );

  // **And `step3` reads a second file that `step2` would have written**, which is why running our own review instead
  // of theirs needs this too. **`step2_extract_comments` calls a model to turn a comment body into issue
  // statements** - and **our script already produced exactly that**, because a candidate is a finding's title.
  //
  // **So this is their schema filled in without a second model call**, and **the shape is theirs**:
  // `{ "<golden_url>": { "<tool>": [ { text, path, line, source } ] } }` at
  // `results/{sanitized_model}/candidates.json`, where **the model component is `MARTIAN_MODEL` with its slash
  // replaced**, which their `sanitize_model_name` does and this mirrors rather than guesses. **The write merges per
  // tool**, so the competitor arm's candidates for the same pull requests survive a run of ours.
  // **The model the judge reads, checked at the top of the file** (`JUDGED_MODEL`), because a default here was a defect
  // with a long fuse: it filed our candidates where no judge would look.
  const sanitized = JUDGED_MODEL.trim().replace(/\//g, '_');
  const modelDir = join(OFFLINE, 'results', sanitized);
  mkdirSync(modelDir, { recursive: true });
  const perUrl = {};
  for (const [url, entry] of Object.entries(benchmark)) {
    perUrl[url] = (entry.reviews?.[0]?.candidates ?? []).map((text) => ({
      text,
      path: null,
      line: null,
      source: 'extracted',
    }));
  }
  // **A recorded arm is replayed, not re-bought.** The competitor's fifty rows cost a real purchase, and a re-run of this
  // job to fix our own arm would buy them again - which is the same waste AACR's `competitor: replay` exists to avoid. So
  // a recorded `candidates.json` can be merged in beside ours, **per tool and per pull request**, and the artifact says
  // which file it came from: a replay is a route, and a route is recorded.
  const replayPath = process.env['MARTIAN_REPLAY'];
  let replayed = null;
  if (replayPath !== undefined && replayPath !== '') {
    const recorded = JSON.parse(readFileSync(resolve(replayPath), 'utf8'));
    const out = replayCandidates(join(modelDir, 'candidates.json'), recorded);
    replayed = { path: replayPath, tools: out.tools, rows: out.rows };
    console.log(
      `MARTIAN-HARNESS replayed ${String(replayed.rows)} candidate sets for ${String(replayed.tools)} tool(s) from ${replayPath}`,
    );
  }
  const candidates = mergeCandidates(join(modelDir, 'candidates.json'), perUrl, TOOL);
  console.log(
    `MARTIAN-HARNESS wrote ${String(candidates.rows)} candidate sets (${String(candidates.tools)} tools) to ${modelDir}/candidates.json`,
  );

  write({
    ...base,
    prsScored: scored,
    prsWithoutDiff: noDiff,
    /** **Where a replayed arm came from**, or `null` when this job bought every arm it scored. */
    replayedFrom: replayed,
    symbolCrosscheck:
      crosscheckReports.length === 0
        ? null
        : {
            contract: crosscheckReports[0]?.contract ?? null,
            considered: crosscheckReports.reduce((sum, report) => sum + report.considered, 0),
            called: crosscheckReports.reduce((sum, report) => sum + report.called, 0),
            rewritten: crosscheckReports.reduce((sum, report) => sum + report.rewritten, 0),
            failed: crosscheckReports.reduce((sum, report) => sum + report.failed, 0),
            spendUsd: Number(
              crosscheckReports.reduce((sum, report) => sum + report.spendUsd, 0).toFixed(6),
            ),
          },
    totalFindings: Object.values(benchmark).reduce(
      (n, p) => n + (p.reviews?.[0]?.candidates?.length ?? 0),
      0,
    ),
    skipped: null,
  });
  console.log(
    `MARTIAN-HARNESS scored ${scored} PRs, ${noDiff} without a diff, written to their results/`,
  );
}

function write(payload) {
  const out = resolve(process.cwd(), 'benchmarks', 'martian-harness.json');
  mkdirSync(join(process.cwd(), 'benchmarks'), { recursive: true });
  writeFileSync(out, JSON.stringify(payload, null, 2) + '\n');
}

main().catch((error) => {
  console.error('MARTIAN-HARNESS failed:', error && error.message);
  process.exit(1);
});
