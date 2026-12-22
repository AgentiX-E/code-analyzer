// The competitor's reviewer, with our model, on the field's own fifty pull requests - the row no leaderboard can show.
//
// **Why this file exists.** Both boards this repository publishes compare it with reviewers whose published figures were
// produced with **their own vendor's model**. `docs/EVAL-CONTRACT.md` §6 registers the objection and has never been able
// to answer it: *"the competitor used this repository's own model"* was true of exactly one run, on one board, over five
// pull requests (§62). **On Martian the comparison has been ours-against-their-published-figure, and a published figure
// carries its vendor's model, its vendor's prompt and its vendor's route.**
//
// **What removes the confound, for two reviewers now.** `open-code-review` - the reviewer behind the corpus AACR-Bench
// publishes - accepts an OpenAI/Anthropic-compatible endpoint through `OCR_LLM_URL`/`OCR_LLM_TOKEN`/`OCR_LLM_MODEL`.
// **PR-Agent (Qodo) accepts one through LiteLLM**: `DEEPSEEK_API_KEY`, `DEEPSEEK_API_BASE` and the Dynaconf overrides
// `CONFIG__MODEL` / `CONFIG__FALLBACK_MODELS`. Each can review the same fifty diffs on the same DeepSeek endpoint the
// judge uses, and **both arms are scored by one judge in one job**. **A difference between the two rows is then a
// difference between two review systems given one model** - which is the only comparison this repository has been
// unable to make on this board.
//
// **And the boundary is exact, because it is stated per route and recorded in the artifact.** Their `step0_fork_prs`
// installs a bot account and lets each tool review at the time of the pull request. **This job has no bot account**:
//
// - `open-code-review` reviews a checkout of the pull request's two commits with its own `review --from --to` interface;
// - `pr-agent` reviews the pull request's unified diff through its documented plain-diff mode (`--diff-file`,
//   `--json-output`) in a fresh directory with no working tree.
//
// **Both read the diff our engine also reads - the competitor's route differs, and every row records which one ran.**
//
// **And nothing here judges anything.** The comments are written into their schema under a tool name of their own, and
// their `step2_5` / `step3` and `field-comparison.mjs` score them beside ours, with one prompt and one model.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  fetchDiff,
  mergeCandidates,
  mergeReviews,
  pullCommits,
  readGolden,
} from '../../scripts/lib/martian-harness.mjs';
import {
  cloneStats,
  parseProseReport,
  releaseClones,
  reviewRange,
} from '../../scripts/lib/ocr-arm.mjs';
import { reviewDiff, selfCheckPrAgent } from '../../scripts/lib/pr-agent-arm.mjs';

/**
 * **The two arms this script can run, named explicitly.** An unset variable means the first competitor - the behaviour
 * every earlier run had - and a value that names neither is refused rather than defaulted: a typo that silently bought
 * the wrong reviewer would publish a competitor row for a product nobody chose.
 */
export function parseCompetitor(value) {
  const text = String(value ?? '').trim();
  if (text === '' || text === 'open-code-review') return { ok: true, name: 'open-code-review' };
  if (text === 'pr-agent') return { ok: true, name: 'pr-agent' };
  return {
    ok: false,
    reason: `"${text}" is not a competitor arm this script can run (open-code-review, pr-agent)`,
  };
}

/**
 * **The arithmetic and the merge, proved before the money.**
 *
 * A competitor arm costs a reviewer pass over fifty diffs and a judging pass over its comments against every golden; the
 * one thing that must not be discovered afterwards is that the merge dropped the field's rows or that the report parser
 * recovered fewer findings than the tool declared. Both arms' parsers are checkable with no network and no model, so
 * they are checked with none - the same rule `aacr-bench.mjs --dry-run` follows.
 */
function selfCheck() {
  // **The separator is three U+2500 box-drawing characters and not three hyphens** - the first draft of this fixture
  // wrote `---`, the parser recovered nothing, and the self-check failed on the fixture rather than on the parser.
  // Which is the point of a self-check that writes its own sample: **a fixture that agrees with a guess would have
  // licensed a parser that cannot read the tool.**
  const rule = '\u2500\u2500\u2500';
  const report = [
    'Review complete: 2 finding(s) across 3 selected item(s).',
    '',
    `${rule} src/a.ts:10-12 ${rule}`,
    '[bug · high] `value` is read before the guard that defines it.',
    '- const value = cache[key];',
    '+ const value = cache[key] ?? next();',
    '',
    `${rule} src/b.ts:4-4 ${rule}`,
    '[security · medium] The token is logged in full.',
  ].join(String.fromCharCode(10));
  const prose = parseProseReport(report);
  const problems = [];
  if (prose.declaredCount !== 2)
    problems.push(`declared count ${String(prose.declaredCount)} is not 2`);
  if (prose.findings.length !== 2)
    problems.push(`${String(prose.findings.length)} findings parsed, not 2`);
  if (prose.findings[0]?.path !== 'src/a.ts' || prose.findings[0]?.startLine !== 10)
    problems.push('the first finding lost its path or its range');
  if (prose.findings[0]?.category !== 'bug' || prose.findings[0]?.severity !== 'high')
    problems.push('the first finding lost its tag');
  if (!String(prose.findings[0]?.body ?? '').includes('+ const value'))
    problems.push('the first finding lost the suggested diff that follows it');

  // **The second competitor's structured report**, checked on a fixture shaped like the JSON document its plain-diff
  // mode writes.
  problems.push(...selfCheckPrAgent());

  // **The merge, on a file shaped like theirs**: two shipped tools and one row of ours.
  const selfTool = 'self-check-tool';
  const existing = {
    'https://github.com/o/r/pull/1': {
      pr_title: 'a',
      golden_comments: [{ comment: 'g' }],
      reviews: [
        { tool: 'greptile', review_comments: [] },
        { tool: 'cubic', review_comments: [] },
      ],
    },
  };
  const rows = {
    'https://github.com/o/r/pull/1': {
      reviews: [{ tool: selfTool, review_comments: [{ path: 'a.ts', line: 1, body: 'x' }] }],
    },
  };
  const first = mergeReviews(structuredClone(existing), rows, selfTool);
  const second = mergeReviews(structuredClone(existing), rows, selfTool);
  if (first.toolsAfter !== 3)
    problems.push(`the merge produced ${String(first.toolsAfter)} tools, not 3`);
  if (second.toolsAfter !== 3) problems.push('the merge is not idempotent: a rerun added a tool');
  const kept = structuredClone(existing);
  mergeReviews(kept, rows, selfTool);
  const tools = (kept['https://github.com/o/r/pull/1']?.reviews ?? []).map((r) => r.tool);
  for (const tool of ['greptile', 'cubic'])
    if (!tools.includes(tool)) problems.push(`the merge dropped the shipped tool ${tool}`);
  if (kept['https://github.com/o/r/pull/1']?.golden_comments === undefined)
    problems.push('the merge dropped the golden comments');

  const candidatesPath = join(
    process.cwd(),
    'benchmarks',
    `.self-check-candidates-${String(process.pid)}.json`,
  );
  try {
    mkdirSync(join(process.cwd(), 'benchmarks'), { recursive: true });
    writeFileSync(
      candidatesPath,
      JSON.stringify({ 'https://github.com/o/r/pull/1': { cubic: [] } }),
    );
    mergeCandidates(candidatesPath, { 'https://github.com/o/r/pull/1': [{ text: 't' }] }, selfTool);
    mergeCandidates(candidatesPath, { 'https://github.com/o/r/pull/1': [{ text: 't' }] }, selfTool);
    const merged = JSON.parse(readFileSync(candidatesPath, 'utf8'));
    const tools2 = Object.keys(merged['https://github.com/o/r/pull/1'] ?? {});
    if (tools2.length !== 2) problems.push(`candidates hold ${String(tools2.length)} tools, not 2`);
    if (tools2.includes(selfTool) && merged['https://github.com/o/r/pull/1'][selfTool].length !== 1)
      problems.push('the candidate merge is not idempotent');
  } finally {
    if (existsSync(candidatesPath)) writeFileSync(candidatesPath, '');
    execFileSync('rm', ['-f', candidatesPath]);
  }

  if (problems.length > 0) {
    console.error(`MARTIAN-COMPETITOR self-check failed: ${problems.join('; ')}`);
    process.exit(1);
  }
  console.log(
    'MARTIAN-COMPETITOR self-check: both parsers, the merge and the candidate merge all hold',
  );
}

/** **The tokens the OCR tool says it used**, read from its own summary line, because this arm is not in our ledger. */
function tokensOf(text) {
  let total = 0;
  for (const line of String(text).split(String.fromCharCode(10))) {
    const match = /~(\d+)\s+token/i.exec(line);
    if (match) total += Number(match[1]);
  }
  return total;
}

/**
 * **The whole arm, as one callable function**, so a test can run the loop the runner runs with the GitHub reads
 * injected and a real child process standing in for the reviewer. The CLI below is a thin wrapper over this.
 */
export async function runMartianCompetitor({
  env = process.env,
  cwd = process.cwd(),
  fetchDiffImpl = fetchDiff,
  pullCommitsImpl = pullCommits,
  bin = env['PR_AGENT_BIN'] ?? 'pr-agent',
  run = execFileSync,
  log = console.log,
} = {}) {
  const chosen = parseCompetitor(env['MARTIAN_COMPETITOR']);
  if (chosen.ok === false) throw new Error(chosen.reason);
  const name = chosen.name;
  const isPrAgent = name === 'pr-agent';
  /**
   * **Where the field's harness was cloned, and it has to be said rather than guessed.** A default of `/tmp/martian` is
   * a fixed name in a directory every process can write to, so a local run would write into a checkout it did not make.
   */
  const martianDir = env['MARTIAN_DIR'];
  if (!martianDir) {
    throw new Error(
      'MARTIAN-COMPETITOR needs MARTIAN_DIR: it writes into the field harness’s own checkout',
    );
  }
  const golden = join(martianDir, 'offline', 'golden_comments');
  const offline = join(martianDir, 'offline');
  /** **A tool name of its own**, so their shipped row for the same reviewer - produced with its vendor's model -
   * survives beside it and neither can be mistaken for the other in a table. */
  const tool =
    env['MARTIAN_TOOL'] ?? (isPrAgent ? 'pr-agent-deepseek' : 'open-code-review-deepseek');
  const token = env['GITHUB_TOKEN'] ?? '';
  const endpoint = isPrAgent
    ? (env['PR_AGENT_API_BASE'] ?? env['MARTIAN_BASE_URL'] ?? 'https://api.deepseek.com/v1')
    : (env['OCR_LLM_URL'] ?? 'https://api.deepseek.com/anthropic');
  const key = isPrAgent
    ? (env['PR_AGENT_API_KEY'] ?? env['DEEPSEEK_API_KEY'] ?? '')
    : (env['OCR_LLM_TOKEN'] ?? env['DEEPSEEK_API_KEY'] ?? '');
  const model = isPrAgent
    ? (env['MARTIAN_MODEL'] ?? 'deepseek-chat')
    : (env['OCR_LLM_MODEL'] ?? env['MARTIAN_MODEL'] ?? 'deepseek-chat');
  const version = isPrAgent
    ? (env['PR_AGENT_VERSION'] ?? 'unknown')
    : (env['OCR_VERSION'] ?? 'unknown');
  const maxPrs = Number(env['MAX_PRS'] ?? '12');
  const judgeModel = env['MARTIAN_MODEL'] ?? 'deepseek-chat';

  const prs = readGolden(golden);
  const base = {
    comment: isPrAgent
      ? [
          'A competitor’s reviewer, run by this repository, with this repository’s model, on the field’s own corpus.',
          '',
          '**The confound this removes**: every published row on this board was produced with its vendor’s model. This row',
          'was produced with the same `deepseek-chat` endpoint the judge uses, so a difference between it and ours is a',
          'difference between two review systems given one model.',
          '',
          '**The route, stated rather than implied**: their `step0_fork_prs` installs a bot account; this job has none,',
          'so PR-Agent reviews each pull request’s unified diff through its documented plain-diff mode (`--diff-file`,',
          '`--json-output`) in a fresh directory with no working tree, at the release’s shipped defaults with only the',
          'model overridden to `deepseek-chat` through LiteLLM’s `CONFIG__MODEL`/`CONFIG__FALLBACK_MODELS`.',
        ]
      : [
          'A competitor’s reviewer, run by this repository, with this repository’s model, on the field’s own corpus.',
          '',
          '**The confound this removes**: every published row on this board was produced with its vendor’s model. This row',
          'was produced with the same `deepseek-chat` endpoint the judge uses, so a difference between it and ours is a',
          'difference between two review systems given one model.',
          '',
          '**The route, stated rather than implied**: their `step0_fork_prs` installs a bot account; this job has none,',
          'so the competitor reviews a checkout of each pull request’s two commits through its own `review --from --to`.',
        ],
    measuredAt: new Date().toISOString().slice(0, 10),
    tool,
    competitor: name,
    version,
    model,
    endpoint,
    route: isPrAgent
      ? 'competitor-cli-plain-diff-mode (--diff-file, patch-only, fresh directory with no working tree; no bot account installed)'
      : 'competitor-cli-reads-a-two-commit-checkout (no bot account installed)',
    judge: judgeModel,
    prsInGolden: prs.length,
    prsAttempted: 0,
    prsScored: 0,
    findings: 0,
    dropped: 0,
    declaredCount: 0,
    declaredCountAgrees: null,
    tokensUsed: 0,
    // **PR-Agent reports its own token usage in the JSON document**, which makes this arm the first competitor whose
    // cost is a reported count rather than a parsed summary line; the OCR arm keeps its styled `tokensUsed` alone.
    usage: isPrAgent ? { promptTokens: 0, completionTokens: 0, totalTokens: 0 } : null,
    failures: [],
    firstFailure: null,
  };

  if (prs.length === 0) {
    const artifact = {
      ...base,
      skipped: { reason: 'the golden comments were not found' },
    };
    write(cwd, tool, artifact);
    log('MARTIAN-COMPETITOR skipped: no golden comments');
    return artifact;
  }
  if (key === '') {
    const artifact = {
      ...base,
      skipped: {
        reason: isPrAgent
          ? 'no competitor credential is configured (PR_AGENT_API_KEY or DEEPSEEK_API_KEY)'
          : 'no competitor credential is configured (OCR_LLM_TOKEN or DEEPSEEK_API_KEY)',
      },
    };
    write(cwd, tool, artifact);
    log('MARTIAN-COMPETITOR skipped: no credential');
    return artifact;
  }

  const rows = {};
  const candidates = {};
  for (const pr of prs.slice(0, maxPrs)) {
    // **One row's transport failure is one row's.** The run of 2026-12-12 died on the second of fifty rows with a single
    // `fetch failed`, and because the loop had nowhere to put the error it lost the first row too - a transient fault
    // priced as a board with no competitor on it. The rows already bought are merged at the end of the run either way.
    try {
      let outcome;
      if (isPrAgent) {
        const diff = await fetchDiffImpl(pr.url, token);
        if (diff === null) {
          base.failures.push({
            url: pr.url,
            reason: 'the pull request’s diff could not be read',
          });
          continue;
        }
        base.prsAttempted += 1;
        outcome = reviewDiff({
          diff,
          endpoint,
          key,
          model,
          outputDir: resolve(cwd, 'benchmarks', 'pr-agent-outputs'),
          bin,
          run,
        });
      } else {
        const commits = await pullCommitsImpl(pr.url, token);
        if (commits === null) {
          base.failures.push({
            url: pr.url,
            reason: 'the pull request’s two commits could not be read',
          });
          continue;
        }
        base.prsAttempted += 1;
        outcome = reviewRange({
          url: pr.url,
          source: commits.source,
          target: commits.target,
          endpoint,
          key,
          model,
          outputDir: resolve(cwd, 'benchmarks', 'runnable-competitors-outputs'),
          run,
        });
      }
      if (!outcome.ok) {
        // **A failure carries a sentence, and the first one is kept apart from the rest**, because a run that fails for
        // fifty different reasons and a run that fails for one reason are different facts and a count cannot tell them
        // apart.
        const failure = { url: pr.url, reason: String(outcome.reason ?? '').trim() };
        base.failures.push(failure);
        if (base.firstFailure === null) base.firstFailure = failure;
        log(`MARTIAN-COMPETITOR ${pr.url} failed: ${failure.reason.slice(0, 200)}`);
        continue;
      }
      const findings = outcome.findings ?? [];
      if (isPrAgent) {
        const usage = outcome.usage ?? null;
        if (usage !== null) {
          base.usage.promptTokens += usage.promptTokens;
          base.usage.completionTokens += usage.completionTokens;
          base.usage.totalTokens += usage.totalTokens;
          base.tokensUsed += usage.totalTokens;
        }
        base.dropped += Number(outcome.dropped ?? 0);
      } else {
        base.tokensUsed += tokensOf(outcome.stdout ?? '');
      }
      base.declaredCount += Number(outcome.declaredCount ?? 0);
      base.findings += findings.length;
      rows[pr.url] = {
        pr_title: pr.prTitle,
        original_url: pr.url,
        source_repo: pr.repo,
        golden_comments: pr.comments,
        reviews: [
          {
            tool,
            pr_url: pr.url,
            review_comments: findings.map((f) => ({
              path: f.path,
              line: f.startLine,
              body: f.body.slice(0, 2000),
              category: f.category,
              severity: f.severity,
              created_at: new Date().toISOString(),
            })),
            candidates: findings.map((f) =>
              String(f.body.split(String.fromCharCode(10))[0] ?? '').slice(0, 300),
            ),
          },
        ],
      };
      candidates[pr.url] = findings
        .map((f) => ({
          text: String(f.body.split(String.fromCharCode(10))[0] ?? '').slice(0, 300),
          path: f.path,
          line: f.startLine,
          source: 'extracted',
        }))
        .filter((c) => c.text !== '');
      base.prsScored += 1;
      log(
        `MARTIAN-COMPETITOR ${pr.repo} ${pr.url} findings=${String(findings.length)} declared=${String(outcome.declaredCount)}`,
      );
    } catch (error) {
      const reason = String(error?.message ?? error).trim();
      base.failures.push({ url: pr.url, reason });
      if (base.firstFailure === null) base.firstFailure = base.failures.at(-1);
      log(`MARTIAN-COMPETITOR ${pr.url} failed: ${reason.slice(0, 200)}`);
    }
  }
  // **Their file, merged rather than replaced** - the same rule both arms follow, because a write to a directory
  // somebody else owns is a merge or it is a deletion.
  const shippedPath = join(offline, 'results', 'benchmark_data.json');
  let existing = {};
  if (existsSync(shippedPath)) {
    try {
      existing = JSON.parse(readFileSync(shippedPath, 'utf8'));
    } catch {
      log(
        'MARTIAN-COMPETITOR warning: the shipped benchmark_data.json did not parse; only our rows are written',
      );
    }
  }
  const merge = mergeReviews(existing, rows, tool);
  mkdirSync(join(offline, 'results'), { recursive: true });
  writeFileSync(shippedPath, `${JSON.stringify(existing, null, 2)}\n`);

  const sanitized = judgeModel.trim().replace(/\//g, '_');
  const modelDir = join(offline, 'results', sanitized);
  mkdirSync(modelDir, { recursive: true });
  const candidateMerge = mergeCandidates(join(modelDir, 'candidates.json'), candidates, tool);

  // **What the checkouts cost, on the row that spent it.** The corpus is fifty pull requests over seven repositories,
  // and a per-repository clone cache is the difference between seven history downloads and fifty - a number a reader
  // can check against the corpus rather than take on trust. PR-Agent's plain-diff route never clones, and says so
  // with `null` rather than a zero that would read like a measurement of zero clones.
  let checkouts = null;
  if (!isPrAgent) {
    checkouts = cloneStats();
    releaseClones();
  }
  const artifact = {
    ...base,
    declaredCountAgrees:
      base.prsScored === 0 ? null : base.findings === base.declaredCount ? true : false,
    checkouts,
    merge,
    candidates: candidateMerge,
    skipped: null,
  };
  write(cwd, tool, artifact);
  log(
    `MARTIAN-COMPETITOR ${name} scored ${String(base.prsScored)} of ${String(base.prsAttempted)} attempted PRs · ` +
      `${String(base.findings)} comments · declared ${String(base.declaredCount)} · ` +
      `tools ${String(merge.toolsBefore)} -> ${String(merge.toolsAfter)} · ~${String(base.tokensUsed)} tokens` +
      (isPrAgent
        ? ''
        : ` · clones ${String(checkouts.clones)} (reused ${String(checkouts.reuses)})`),
  );
  return artifact;
}

/** One balanced sentence in the artifact and one name of its own per arm, so a dispatch of either is readable. */
function write(cwd, tool, payload) {
  const dir = join(cwd, 'benchmarks');
  mkdirSync(dir, { recursive: true });
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  writeFileSync(join(dir, 'martian-competitor.json'), text);
  writeFileSync(join(dir, `martian-competitor-${tool}.json`), text);
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  if (process.argv.includes('--self-check')) {
    selfCheck();
  } else {
    runMartianCompetitor().catch((error) => {
      console.error('MARTIAN-COMPETITOR failed:', error && error.message);
      process.exit(1);
    });
  }
}
