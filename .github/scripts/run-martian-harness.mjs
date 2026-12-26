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

import { sectionsOf } from '../../scripts/lib/diff-sections.mjs';
import { readReviewDefaults } from './lib/review-defaults.mjs';
import { checkoutsToPrune } from './lib/one-index-cache.mjs';
import {
  fetchDiff,
  fetchFileAt,
  mergeCandidates,
  replayCandidates,
  mergeReviews,
  pullCommits,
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
/**
 * **Which questions the arm put to each diff, named as a key of the engine's own `LANE_SETS`.**
 *
 * R-264's generation gap partitioned the corpus's `173` goldens across both pools and found `29` competitor-only and
 * `43` neither goldens concentrated in the corpus's `bug` category - the question the shipped five lanes never ask. **A
 * lane set is a reviewer**: the same corpus, judge and twelve-comment contract produce a different product when
 * `behaviour` joins the five lanes, so a run that changed the set without recording it would publish a figure nobody
 * could attribute. The default is `shipped`, the set every published figure was measured under.
 */
const LANE_SET = String(process.env['MARTIAN_LANE_SET'] ?? 'shipped').toLowerCase();
/**
 * **Whether every lane prompt sweeps the added lines for the concrete defect shapes R-264's gap left uncovered.**
 *
 * R-264 (§292) measured `29` competitor-only and `43` neither goldens, concentrated in the corpus's `bug` category;
 * R-265 (§295) bought a sixth lane (`behaviour`) and was rejected because the shared twelve-comment budget displaced
 * rather than widened. **This is the next device inside the five calls**: one shared `DEFECT-SHAPE SWEEP` paragraph
 * added to every lane's selection contract, recorded as `configuration.defectShapes` so the arm cannot be mistaken for
 * the pre-sweep prompt. **Shipped on since R-267** (R-266's table in `docs/EVAL-CONTRACT.md` §296 accepted the sweep at
 * F1 0.3103 against 0.2754, §297), read from `review-defaults.json` like every other shipped knob so an unset variable
 * measures the product; `off` remains dispatchable as the pre-R-266 control.
 */
const SHIPPED = readReviewDefaults();
const DEFECT_SHAPES =
  String(
    process.env['MARTIAN_DEFECT_SHAPES'] ?? (SHIPPED.knobs.defectShapes ? 'on' : 'off'),
  ).toLowerCase() === 'on';
/**
 * **Whether the unchanged diff context lines are projected before the prompt is assembled.**
 *
 * R-268 wires the context-economy contract (R-267, §299) into the review prompt path behind an off-by-default switch.
 * The paid arm registered in `docs/EVAL-CONTRACT.md` §300 is what decides whether it may become a default; until then
 * `off` is the shipped prompt byte for byte, and the run's `configuration.contextProjection` key keeps the arm from
 * being mistaken for a shipped row. The projection receipts travel in the artifact's `contextProjection` block so the
 * saved bytes and any fallback reason can be priced from the same purchase that bought the score.
 */
const CONTEXT_PROJECTION =
  String(process.env['MARTIAN_CONTEXT_PROJECTION'] ?? 'off').toLowerCase() === 'on';
/**
 * **Whether this dispatch asked the judge to score the pre-cap pool or only the emitted candidates.**
 *
 * Recorded because the artifact uploads the whole `benchmarks/` directory: a non-pre-cap run leaves the committed
 * `martian-pool-comparison.json` beside its fresh `field-comparison.json`, so the presence of a pre-cap candidate
 * block in this file cannot tell a later readback which table this run published. `martian-field.mjs` reads this key
 * when present and still accepts an explicit `--precap` for artifacts written before it existed.
 */
const PRECAP_JUDGED = String(process.env['MARTIAN_PRECAP'] ?? 'off').toLowerCase() === 'on';
/**
 * **Whether the arm moves per-pull-request material out of the lane's instruction block (R-269, §302).**
 *
 * `off` keeps the shipped pull-request contract byte for byte; `on` asks the engine for the cache-aligned contract,
 * in which the file count and the enumerated path list leave rule 2 and are stated by the target block below the
 * contract. Every rule, the budget, the defect-shape sweep and the schema stay identical. Recorded as
 * `configuration.cachePrefix` so a cache-aligned row can never be mistaken for the shipped one.
 */
const CACHE_PREFIX = String(process.env['MARTIAN_CACHE_PREFIX'] ?? 'off').toLowerCase() === 'on';
/**
 * **Whether the reading reviewer replaces the five lanes** (`ReviewAgent`, R-316 / R-320).
 *
 * The lanes read a diff. The agent reads a checkout of the pull request's head commit through bounded read-only tools -
 * `read_file`, `search_code`, and since R-316 `find_callers` / `find_callees` - which is the R2 device the pooled price
 * registered for this board. **Off unless asked and recorded as `configuration.agent`**, because the two are two
 * reviewers and a board comparing an agent row against a lane row without saying so would be comparing two products.
 */
const AGENT = String(process.env['MARTIAN_AGENT'] ?? 'off').toLowerCase() === 'on';
/**
 * **Whether the reading agent folds a file's findings into one comment** (`ReviewAgent`'s `fold` option, R-328).
 *
 * `off` is the arm the R-320 reading was bought on and the default again since R-329: the fold cleared both Martian
 * floors on run 51382718230 (§375) and missed both on its identical repeat 51460296319 (§378), firing Rule B, so its
 * clearance stands as one-run evidence. `file` is the opt-in profile §374 pre-registers - one comment per file
 * carrying every concern it filed, so the fold changes comment boundaries and no claim. It is read only when
 * the agent runs, recorded as `configuration.agentFold` beside `configuration.agent`, and an unknown value is refused
 * rather than defaulted: a run that asked for a fold and silently got the unfolded arm would be priced as the wrong
 * product.
 */
const AGENT_FOLD = (() => {
  const raw = String(process.env['MARTIAN_AGENT_FOLD'] ?? 'off').toLowerCase();
  if (raw === 'off' || raw === 'file') return raw;
  throw new Error(`MARTIAN_AGENT_FOLD must be 'off' or 'file', received ${JSON.stringify(raw)}`);
})();
/**
 * **Which named emission profile decides what reaches the judge** (`shipped` or `defects`), and why it is recorded.
 *
 * `defects` keeps only the three categories a defect key pays for - `bug`, `security`, `performance` - after the
 * engine's twelve-comment cut. On the committed Martian artifact that arm posts 273 comments for 75 credited goldens
 * (F1 33.63) where the shipped policy posts 429 for 83 (F1 27.57); the three-category list comes from the product's
 * own `DEFECT_CATEGORIES` rather than a copy here, so the harness and `--emission defects` cannot disagree about it.
 * `corroborated` keeps only findings at least two independent producers reached (the engine's same-site merge records
 * the count as `agreement`; absent reads as one), the threshold read from `EMISSION_PROFILES.corroborated` rather than
 * restated here (R-313, `docs/EVAL-CONTRACT.md` §336).
 * **Off unless asked and recorded as `configuration.emission`**, because on AACR's remark-shaped key the same gate
 * loses and the board must be able to tell a defects row from a shipped one.
 */
/**
 * **The reading agent's per-group round budget** (R-337, §389). Default `4` is the ceiling every published reading
 * agent figure ran under (`DEFAULT_AGENT_LIMITS.maxRounds`), where the last round cannot read. `6` is the
 * generation-side device: two further reading rounds before the filing round, with the call ceiling scaled the same way
 * (`rounds × 3`, which is the published 12 at the default) so the wider reading budget is not clipped by the old call
 * ceiling. Recorded as `configuration.agentRounds` when the agent runs; a value outside 4..8 is refused rather than
 * clamped, because a run that asked for six rounds and silently got four would be priced as the wrong product.
 */
const AGENT_ROUNDS = (() => {
  const raw = String(process.env['MARTIAN_AGENT_ROUNDS'] ?? '4').trim();
  if (!/^\d+$/u.test(raw) || Number(raw) < 4 || Number(raw) > 8)
    throw new Error(
      `MARTIAN_AGENT_ROUNDS is ${JSON.stringify(raw)}, which is not a round budget: use a whole number from 4 to 8`,
    );
  return Number(raw);
})();
/**
 * **Whether the reading agent asks its one discovery question per pull request** (`ReviewAgent`'s `discovery`
 * option, R-340). `off` is every published reading agent figure; `2` is the cap §397 pre-registers - one further call
 * per pull request, shown the diffs and the comments already filed, at most two new claims - and `1`/`3` leave the
 * cap sweepable without a code change. Read only when the agent runs and recorded as `configuration.agentDiscovery`
 * beside `configuration.agent`, because a row that asked a second question cannot be read as the arm that did not.
 */
const AGENT_DISCOVERY = (() => {
  const raw = String(process.env['MARTIAN_AGENT_DISCOVERY'] ?? 'off')
    .toLowerCase()
    .trim();
  if (raw === 'off') return 0;
  if (raw === 'on') return 2;
  if (!/^\d+$/u.test(raw) || Number(raw) < 1 || Number(raw) > 8)
    throw new Error(
      `MARTIAN_AGENT_DISCOVERY is ${JSON.stringify(raw)}, which is not a discovery cap: use 'off', 'on' ` +
        '(the registered cap of two) or a whole number from 1 to 8',
    );
  return Number(raw);
})();
/**
 * **How many independent reading passes one pull request gets before the gates** (`ReviewAgent`'s `passes`, R-343).
 * `1` is every published reading-agent figure. `2` runs the whole reading loop twice with fresh sampling and its own
 * budget, then applies every gate once to the union in pass order - the `two-pass-open` device §402 priced at $0 from
 * two committed draws. Read only when the agent runs and recorded as `configuration.agentPasses` beside
 * `configuration.agent`, because a two-pass row cannot be read as the one-pass arm. A value outside 1..4 is refused
 * rather than clamped: a run that asked for two passes and silently got one would be priced as the wrong product.
 */
const AGENT_PASSES = (() => {
  const raw = String(process.env['MARTIAN_AGENT_PASSES'] ?? '1').trim();
  if (!/^\d+$/u.test(raw) || Number(raw) < 1 || Number(raw) > 4)
    throw new Error(
      `MARTIAN_AGENT_PASSES is ${JSON.stringify(raw)}, which is not a pass count: use a whole number from 1 to 4`,
    );
  return Number(raw);
})();
/**
 * **Whether a multi-pass reading review spends its per-pull-request budget on corroborated comments first**
 * (`ReviewAgent`'s `corroboratedFirst`, R-345, §406). `off` is every published agent figure; `on` orders the
 * comments both passes reached (`agreement` two or more) before the rest, each group in the arm's own arrival order,
 * so an emission budget spends its slots on corroborated claims first at the same comment counts. Read only when the
 * agent runs and recorded as `configuration.agentCorroboratedFirst` beside `configuration.agentPasses`, because a
 * corroborated-first row cannot be read as the arrival-order arm. Any value other than `off`/`on` is refused.
 */
const AGENT_CORROBORATED_FIRST = (() => {
  const raw = String(process.env['MARTIAN_AGENT_CORROBORATED_FIRST'] ?? 'off')
    .toLowerCase()
    .trim();
  if (raw === 'off') return false;
  if (raw === 'on') return true;
  throw new Error(
    `MARTIAN_AGENT_CORROBORATED_FIRST is ${JSON.stringify(raw)}, which is not an order: use 'off' or 'on'`,
  );
})();
/**
 * **Whether the reading prompt carries the pull request's title** (`ReviewAgent`'s `title` option, R-355, §421).
 *
 * `on` is the default since both pre-registered title draws cleared both Martian floors (§422 0.4128 / 0.4073, §424
 * repeat 0.4058 / 0.4061), matching `SHIPPED_AGENT_OPTIONS.title`; `off` is the arm every earlier published agent
 * figure was measured on and still reproduces that prompt byte for byte. `on` shows a normalised
 * `<pull_request_title>` block above the changed-file list in every group prompt - the one prompt input §420 priced at
 * $0 (`title-open`). Read only when the agent runs and recorded as `configuration.agentTitle` beside
 * `configuration.agent`, because a row that saw the title cannot be read as the arm that did not. Any value other
 * than `off`/`on` is refused rather than defaulted.
 */
const AGENT_TITLE = (() => {
  const raw = String(process.env['MARTIAN_AGENT_TITLE'] ?? 'on')
    .toLowerCase()
    .trim();
  if (raw === 'off') return false;
  if (raw === 'on') return true;
  throw new Error(
    `MARTIAN_AGENT_TITLE is ${JSON.stringify(raw)}, which is not a switch: use 'off' or 'on'`,
  );
})();
const EMISSION = String(process.env['MARTIAN_EMISSION'] ?? 'shipped').toLowerCase();
if (EMISSION !== 'shipped' && EMISSION !== 'defects' && EMISSION !== 'corroborated')
  throw new Error(
    `MARTIAN_EMISSION is ${JSON.stringify(EMISSION)}, which is not a profile: use 'shipped' (the shipped policy), ` +
      "'defects' (bug, security and performance only) or 'corroborated' (at least two reviewers agreed)",
  );
/**
 * **An optional budget within the emission profile**, so a dispatch can ask for the point the decomposition's
 * selection curve priced: `defects` at budget 4 reads P 34.59 / R 36.99 / F1 35.75 on the committed artifact's own
 * verdicts (185 emitted, 64 credited) against 33.63 at the profile's twelve. **Empty means the profile's own budget**;
 * a value outside 1..64 refuses to run rather than being read as the default. Recorded as
 * `configuration.emissionBudget` so a four-comment row is never compared as a twelve-comment one.
 */
const EMISSION_BUDGET = (() => {
  const raw = String(process.env['MARTIAN_EMISSION_BUDGET'] ?? '').trim();
  if (raw === '') return undefined;
  if (!/^\d+$/u.test(raw) || Number(raw) < 1 || Number(raw) > 64)
    throw new Error(
      `MARTIAN_EMISSION_BUDGET is ${JSON.stringify(raw)}, which is not a budget: use a whole number from 1 to 64 ` +
        "or leave it unset for the profile's own budget",
    );
  return Number(raw);
})();
/**
 * **Which entry point the arm is measured through, and why the default is the product rather than the cheaper call.**
 *
 * The engine has two scopes. `reviewPullRequest` reads a list of `{path, diffText}` sections with one twelve-finding
 * budget for the whole pull request; `reviewDiff` reads one file at a time and truncates it at `maxDiffLength`.
 * **Every figure this board published before R-257 was produced by the second one**, called as
 * `reviewDiff(createDiff('PR.diff', 'added', diff), diff)` — a fifty-file pull request handed over as the content of one
 * file named after the document type. The diff was clipped at 8 000 characters (**41 of the corpus's 50 rows are longer,
 * 76% of its diff text never reached the model**), every comment was filed under `path: 'unknown'`, and **the `breadth`
 * switch could not engage at all** because `breadthContract` is read by `pullRequestRules` and `reviewDiff` never sets
 * `scope: 'pull-request'`.
 *
 * **So the arm that run `49132348361` was dispatched as did not exist.** Its `+14` comments and `−0.38` F1 against the
 * previous run are the model's own sampling on an identical input, and §284 records them as such.
 *
 * `pull-request` is the default because it is what the CLI ships for a pull request, and a board that measures anything
 * else is measuring a candidate rather than the product. `file` stays reachable by name, because the call count is the
 * one dimension no prompt has touched and the comparison between the two is only possible if both can be asked for.
 */
const SCOPE = String(process.env['MARTIAN_SCOPE'] ?? 'pull-request').toLowerCase();
if (SCOPE !== 'pull-request' && SCOPE !== 'file')
  throw new Error(
    `MARTIAN_SCOPE is ${JSON.stringify(SCOPE)}, which is not a scope: use 'pull-request' (the shipped entry point) or ` +
      "'file' (five calls per file, aggregated to the pull request)",
  );

// **The corpus and the two files are read and written by the shared module** (`scripts/lib/martian-harness.mjs`),
// because this harness is now one of two arms writing the same file - and a second copy of the merge would be a second
// definition of what "our row" means. `readGolden` and `fetchDiff` moved there with it.
async function main() {
  const { LANE_SETS } = await import('../../packages/intelligence/dist/review/llm/prompts.js');
  // **The one list of categories a defects-only profile keeps and the threshold of the corroborated profile**,
  // imported from the product so the harness arm and `review pr --emission ...` are the same policy rather than two
  // copies that can drift.
  const { DEFECT_CATEGORIES, EMISSION_PROFILES } =
    await import('../../packages/intelligence/dist/review/emission-policy.js');
  const DEFECT_GATE = new Set(EMISSION === 'defects' ? DEFECT_CATEGORIES : []);
  // **The threshold is the profile's own step**, not a second literal: `CORROBORATED_EMISSION_STEPS` names the minimum.
  const AGREEMENT_MIN = EMISSION_PROFILES[EMISSION].find(
    (step) => step.kind === 'require-agreement',
  )?.min;
  // **The budget the profile spends**, read from the product's own steps rather than restated here: the profile
  // decides how many comments a pull request may post, and a harness that sliced at its own twelve would price a
  // budget the command does not apply the day a profile's budget step changes.
  const PROFILE_BUDGET = EMISSION_PROFILES[EMISSION].find((step) => step.kind === 'budget').k;
  /** Whether the emission profile admits this finding. Every finding when the profile is `shipped`. */
  const admittedByProfile = (finding) => {
    if (EMISSION === 'defects' && !DEFECT_GATE.has(String(finding.category ?? ''))) return false;
    if (AGREEMENT_MIN !== undefined) {
      const agreement =
        typeof finding.agreement === 'number' && Number.isFinite(finding.agreement)
          ? finding.agreement
          : 1;
      if (agreement < AGREEMENT_MIN) return false;
    }
    return true;
  };
  if (!Object.hasOwn(LANE_SETS, LANE_SET))
    throw new Error(
      `MARTIAN_LANE_SET is ${JSON.stringify(LANE_SET)}, which is not a lane set: use one of ` +
        Object.keys(LANE_SETS).join(', '),
    );
  const LANES = [...LANE_SETS[LANE_SET]];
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
    configuration: {
      remarks: REMARKS ? 'on' : 'off',
      breadth: BREADTH ? 'lane' : 'shared',
      // **The questions asked, beside the switches that shape how they are asked.** Without this key a wide arm and the
      // shipped arm would carry identical configuration fields and be compared as one product sampled twice.
      laneSet: LANE_SET,
      // **The prompt device that keeps the five lanes**, beside the lane set that names the questions asked.
      defectShapes: DEFECT_SHAPES ? 'on' : 'off',
      // **The context-economy switch**, so a projected arm cannot be compared as if it were the shipped prompt.
      contextProjection: CONTEXT_PROJECTION ? 'on' : 'off',
      // **The cache-aligned contract switch**, so a cache-prefix arm cannot be compared as if it were the shipped one.
      cachePrefix: CACHE_PREFIX ? 'on' : 'off',
      // **The emission profile the arm posted**, so a defects-only row cannot be compared as if it were the shipped one.
      emission: EMISSION,
      // **The order the profile and the engine's budget were applied in**, recorded because it is a property of the
      // arm: from R-314 the gate runs over the ranked pool before the budget, the order `review pr --emission ...`
      // applies; every earlier artifact cut at the engine's twelve first and filtered afterwards, so a reader can tell
      // which order produced a row without reading a changelog.
      emissionOrder: 'gate-before-budget',
      // **The budget override after the profile**, recorded only when the dispatch asked for one, so a budget-4 row
      // cannot be compared as if it ran the profile's twelve-comment cut.
      ...(EMISSION_BUDGET === undefined ? {} : { emissionBudget: EMISSION_BUDGET }),
      // **Which table this run publishes**, so an artifact's stale sibling comparison file cannot be read in its place.
      preCapJudged: PRECAP_JUDGED ? 'on' : 'off',
      // **The third key, and the one that was missing from every row before R-257.** A figure whose entry point is not
      // recorded cannot be attributed to a product: the same engine, the same corpus and the same judge produce two
      // different reviews through `reviewDiff` and `reviewPullRequest`, and only one of them is what a user runs.
      scope: SCOPE,
      // **Which reviewer produced the row**: the five lanes (`off`) or the reading agent (`on`), recorded because a row
      // measured on one cannot be read as a row of the other (R-320).
      agent: AGENT ? 'on' : 'off',
      // **Whether the agent folded a file's findings into one comment** (R-328), present only when the agent ran so a
      // lane row cannot be read as a folded agent row.
      ...(AGENT ? { agentFold: AGENT_FOLD } : {}),
      // **The reading agent's per-group round budget** (R-337), present only when the agent ran so a 4-round row cannot
      // be read as the 6-round generation-side device.
      ...(AGENT ? { agentRounds: AGENT_ROUNDS } : {}),
      // **The discovery question's cap** (R-340), present only when the agent ran so a row that asked a second question
      // cannot be read as the arm that asked none.
      ...(AGENT ? { agentDiscovery: AGENT_DISCOVERY } : {}),
      // **How many independent reading passes the review merged before its gates** (R-343), present only when the
      // agent ran so a one-pass row cannot be read as a two-pass arm.
      ...(AGENT ? { agentPasses: AGENT_PASSES } : {}),
      // **Whether a multi-pass review ordered corroborated comments first** (R-345, §406), present only when the
      // agent ran so an arrival-order row cannot be read as the corroborated-first arm.
      ...(AGENT ? { agentCorroboratedFirst: AGENT_CORROBORATED_FIRST ? 'on' : 'off' } : {}),
      // **Whether the reading prompt showed the pull request's title** (R-355, §421), present only when the agent ran so
      // a title-armed row cannot be read as the shipped prompt that never saw it.
      ...(AGENT ? { agentTitle: AGENT_TITLE ? 'on' : 'off' } : {}),
      // **How much of the corpus's diff text this run actually showed**, filled in after the loop from the engine's own
      // report. A record that named the entry point without the number would say `pull-request` for a run whose prompts
      // held a quarter of each pull request - which is what the previous round's figure did, and why it read as a review.
      shown: { chars: 0, of: 0 },
    },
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
  // **The actionability reading, because a matrix that records only the order cannot be re-ordered.**
  //
  // R-258 recorded `path`, `line`, `lane` and `severity` per candidate, which is enough to test whether *severity* is a
  // ranking lever and not enough to test any other: the ranker's own score is a weighted sum of six observable facts, and
  // the matrix carried none of them, so *"would a different weighting have read better"* was a question only a fresh
  // dispatch could answer. **The four-hundred-dollar mistake in miniature** - a paid answer, a discarded numerator.
  //
  // So the score and its terms are written beside the verdicts, which makes every future weighting a `$0` re-cut of the
  // same purchase. **The function is imported rather than re-implemented**: a second scorer here would be a second answer
  // to what one comment's evidence is worth, which is the defect this file's matrix exists to remove one level down.
  const { RANKING_POLICY, SEVERITY_ORDER, collectDiffFacts, weighFinding } =
    await import('../../packages/intelligence/dist/review/actionability.js');
  // **The ranking policy the arm ranked by**, named so a figure can be attributed to an ordering rather than to a date.
  // **Written after the import rather than in the object literal above**: the literal is evaluated before the dynamic
  // import, so naming the constant there read it in its temporal dead zone and the confirming run failed before its
  // first model call (run `49305780602`). The string comes from the engine's own module, which is the one place the
  // ordering is defined.
  base.configuration.ranking = RANKING_POLICY;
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
  // **The reading agent's arm, loaded only when it is asked for (`MARTIAN_AGENT=on`, R-320).** The options are the
  // published measured arm (`BASELINE_AGENT_OPTIONS`) and the published limits (`DEFAULT_AGENT_LIMITS`), imported
  // rather than restated, so a change to the arm moves this harness and the artifact together. **The agent's tools
  // include `find_callers` and `find_callees` (R-316), which is the R2 device this arm exists to measure.**
  const AGENT_ARM = AGENT
    ? await import('../../packages/intelligence/dist/review/agent/review-agent.js')
    : null;
  const { DEFAULT_AGENT_LIMITS } = AGENT
    ? await import('../../packages/intelligence/dist/review/agent/budget.js')
    : { DEFAULT_AGENT_LIMITS: null };
  // **The reading budget this run buys**: the published limits with the dispatch's round ceiling and the call ceiling
  // that grows with it (rounds x 3 is the published 12 at the default). Spread at both agent construction sites so the
  // arm and the record cannot describe two different budgets.
  const AGENT_LIMITS = AGENT
    ? { ...DEFAULT_AGENT_LIMITS, maxRounds: AGENT_ROUNDS, maxToolCalls: AGENT_ROUNDS * 3 }
    : null;
  const { DirectoryRepository, MappedRepository } = AGENT
    ? await import('../../packages/intelligence/dist/review/agent/repository.js')
    : {};
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  /** **What the agent arm did**, summed from its ledgers; `agentArm` carries it only when the arm ran. */
  const agentCounters = {
    pulls: 0,
    modelCalls: 0,
    toolCalls: 0,
    readChars: 0,
    draftsFiled: 0,
    filtered: 0,
    // **What the falsifier proposed, what it could not prove and how much it wrote (R-350).** `filtered` is the count
    // it removed; these three are the ledger's answer to whether a low yield was a filter that refused good claims or a
    // filter that found nothing wrong, so the product's precision filter is auditable from an artifact alone.
    filterProposed: 0,
    filterRejected: 0,
    filterReplyChars: 0,
    groundingReads: 0,
    disambiguated: 0,
    callLookups: 0,
    callScanFiles: 0,
    callScanChars: 0,
    checkouts: 0,
    checkoutFailures: 0,
    noRepository: 0,
    foldedSites: 0,
    foldedConcerns: 0,
    foldedRemoved: 0,
    discoveryCalls: 0,
    discoveryFiled: 0,
    discoveryCapped: 0,
    // **How many passes each review ran, and the drafts each pass filed (R-344).** A two-pass arm's ledger carries
    // `passes` and `passDrafts`; the harness used to sum only the totals, so a two-pass artifact could not say how
    // many drafts belonged to each pass. `passes` is the count every review of the arm ran (they are identical by
    // construction) and `passDrafts[at]` is the sum of pass `at + 1`'s drafts over the fifty pull requests.
    passes: 0,
    passDrafts: [],
    accounts: {},
    drops: {},
  };
  const checkouts = new Map();
  /**
   * **The repository, at the commit the review is about, on disk.**
   *
   * The agent's `read_file` is synchronous, so the transport is a checkout rather than an HTTP call inside the tool
   * loop. `--filter=blob:none` downloads every commit and no file contents, so the clone is cheap and the checkout
   * fetches only the blobs that commit needs. **A clone that fails returns null rather than throwing**, because the arm
   * must still run and the caller falls back to the changed files the API can still deliver.
   */
  const checkoutAt = (url, sha) => {
    if (checkouts.has(sha)) return checkouts.get(sha);
    const m = /github\.com\/([^/]+)\/([^/]+)\/pull\/\d+/.exec(String(url ?? ''));
    const repo = m === null ? null : `${m[1]}/${m[2]}`;
    if (repo === null || !sha) {
      checkouts.set(sha, null);
      return null;
    }
    const dir = mkdtempSync(`${tmpdir()}/martian-agent-`);
    try {
      execFileSync(
        'git',
        [
          'clone',
          '-q',
          '--filter=blob:none',
          '--no-checkout',
          `https://github.com/${repo}.git`,
          dir,
        ],
        { stdio: 'pipe', timeout: 600_000 },
      );
      execFileSync('git', ['-C', dir, 'checkout', '-q', sha], { stdio: 'pipe', timeout: 600_000 });
      checkouts.set(sha, dir);
      agentCounters.checkouts += 1;
      return dir;
    } catch {
      checkouts.set(sha, null);
      agentCounters.checkoutFailures += 1;
      return null;
    }
  };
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
  /**
   * **What the context-economy projection did across this run**, summed from the engine's own receipts rather than
   * re-compressed here. `null` when the switch was off, so an artifact distinguishes "not asked" from "asked and saved
   * nothing"; the reason histogram names every conservative fallback the projection took.
   */
  const projectionTotals = {
    calls: 0,
    projected: 0,
    fallback: 0,
    originalBytes: 0,
    projectedBytes: 0,
    savedBytes: 0,
    originalTokens: 0,
    projectedTokens: 0,
    savedTokens: 0,
    reasons: {},
  };
  const engine = new LLMReviewEngine(provider, {
    remarks: REMARKS,
    breadthContract: BREADTH,
    lanes: LANES,
    defectShapes: DEFECT_SHAPES,
    contextProjection: CONTEXT_PROJECTION,
    cachePrefix: CACHE_PREFIX,
  });
  console.log(
    'MARTIAN-HARNESS ceiling ' +
      String(CEILING_USD) +
      ' USD, remarks ' +
      (REMARKS ? 'on' : 'off') +
      ', breadth ' +
      (BREADTH ? 'per lane' : 'shared') +
      ', scope ' +
      SCOPE +
      ', lanes ' +
      LANE_SET +
      ', defectShapes ' +
      (DEFECT_SHAPES ? 'on' : 'off') +
      ', contextProjection ' +
      (CONTEXT_PROJECTION ? 'on' : 'off') +
      ', cachePrefix ' +
      (CACHE_PREFIX ? 'on' : 'off') +
      ', emission ' +
      EMISSION +
      (EMISSION_BUDGET === undefined ? '' : ' at budget ' + String(EMISSION_BUDGET)),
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
  let shownChars = 0;
  let offeredChars = 0;
  /** **The candidates of each pull request, in the order the engine spent its budget**, which is the row the matrix needs. */
  const candidateRows = {};
  /**
   * **Every candidate the lanes produced before the cap, in the order the engine ranked them**, so a later ranking
   * change can be priced offline. The emitted list cannot answer that question: the product ranks before the
   * twelve-comment cap, so a new key changes *which* comments enter the list rather than only their order.
   */
  const poolRows = {};
  /** **How many pull requests came back with a ranking**, so an arm that never ranked cannot be read as one that did. */
  let rankedPrs = 0;

  for (const pr of prs.slice(0, MAX_PRS)) {
    const diff = await fetchDiff(pr.url, TOKEN);
    if (diff === null) {
      noDiff += 1;
      continue;
    }
    // **A candidate is an issue description**, which is what their step2 would have extracted from comments -
    // **and ours is the finding's own title**, because that is what our engine says about a diff.
    //
    // **The view is the arm.** `reviewPullRequest` is handed the pull request's own sections, so each lane sees every
    // file's hunks under one twelve-finding budget - the entry point the CLI ships for a pull request. The `file` arm
    // keeps five calls *per file* and aggregates them, which is the call-count device §283 registered; it is asked for by
    // name and never by default, because it is the arm that produced the invalid figures.
    const sections = sectionsOf(diff);
    // **The facts the ranker reads, collected once per pull request from the diff that produced the findings.** The
    // score is a function of the diff (`grounded` and `quotesDiff` are questions about the added lines), so it cannot be
    // recomputed later from the comment text alone - which is why it is recorded here rather than derived by the reader.
    const rankFacts = collectDiffFacts(diff);
    // **What the pull request offered against what reached the model**, summed over the corpus: the difference is the
    // number a reader needs to interpret recall, and it is knowable only here.
    offeredChars += diff.length;
    let reviewed;
    if (AGENT) {
      // **The reading agent replaces the five lanes** (`ReviewAgent`, R-316 / R-320): it reads the repository at the
      // pull request's head commit through bounded tools - `read_file`, `search_code`, `find_callers`, `find_callees` -
      // and files only findings whose quoted code it can locate. Its findings are labelled `agent` and travel through
      // the same emission gate and budget below, so the arm is a reviewer and not a second scoring path.
      const commits = await pullCommits(pr.url, TOKEN);
      const head = commits?.target ?? null;
      const changedDiffs = new Map(sections.map((section) => [section.path, section.diffText]));
      const checkout = head === null ? null : checkoutAt(pr.url, head);
      // **One working tree at a time.** A clone is a directory and a runner's disk is fixed; the current head is kept
      // and every other checkout the loop built is removed, the same bound the AACR arm applies (R-44).
      if (head !== null) {
        for (const directory of checkoutsToPrune(checkouts, head)) {
          try {
            rmSync(directory, { recursive: true, force: true });
          } catch {
            // A directory the runner cannot remove is a volume bound that stays held, not a review failure.
          }
          for (const [sha, dir] of checkouts) {
            if (dir === directory) checkouts.delete(sha);
          }
        }
      }
      let repository = null;
      let repositorySource = 'none';
      if (checkout !== null) {
        repository = new DirectoryRepository({ root: checkout, changed: changedDiffs });
        repositorySource = 'checkout';
      } else if (head !== null) {
        // **The API fallback, named rather than hidden**: the changed files and nothing else, so a failed clone still
        // measures the agent on a diff-shaped view and the artifact says which repository it read.
        const files = new Map();
        let readable = true;
        for (const section of sections) {
          const fetchedFile = await fetchFileAt(pr.url, head, section.path, TOKEN);
          if (fetchedFile.ok) files.set(section.path, fetchedFile.text);
          else if (fetchedFile.absent === true) continue;
          else {
            readable = false;
            break;
          }
        }
        if (readable && files.size > 0) {
          repository = new MappedRepository({ files, changed: changedDiffs });
          repositorySource = 'api';
        }
      }
      if (repository === null) {
        // **A repository that could not be read is counted rather than reviewed as nothing**: an arm that silently
        // returns zero findings on that pull request would read as a reviewer that had something to say.
        agentCounters.noRepository += 1;
        reviewed = [];
      } else {
        const agent = new AGENT_ARM.ReviewAgent(provider, {
          ...AGENT_ARM.BASELINE_AGENT_OPTIONS,
          fold: AGENT_FOLD,
          discovery: AGENT_DISCOVERY,
          passes: AGENT_PASSES,
          corroboratedFirst: AGENT_CORROBORATED_FIRST,
          title: AGENT_TITLE,
          limits: { ...AGENT_LIMITS },
          tag: 'martian-agent',
        });
        const outcome = await agent.review({
          repository,
          changedPaths: sections.map((section) => section.path),
          title: pr.prTitle,
        });
        agentCounters.pulls += 1;
        agentCounters.modelCalls += outcome.ledger.modelCalls;
        agentCounters.toolCalls += outcome.ledger.toolCalls;
        agentCounters.readChars += outcome.ledger.readChars;
        agentCounters.draftsFiled += outcome.ledger.draftsFiled;
        agentCounters.filtered += outcome.ledger.filtered;
        agentCounters.filterProposed += outcome.ledger.filterReport.proposed;
        agentCounters.filterRejected += outcome.ledger.filterReport.rejected;
        agentCounters.filterReplyChars += outcome.ledger.filterReport.replyChars;
        agentCounters.groundingReads += outcome.ledger.groundingReads;
        agentCounters.disambiguated += outcome.ledger.disambiguated;
        agentCounters.callLookups += outcome.ledger.callLookups;
        agentCounters.callScanFiles += outcome.ledger.callScanFiles;
        agentCounters.callScanChars += outcome.ledger.callScanChars;
        agentCounters.foldedSites += outcome.ledger.foldedSites;
        agentCounters.foldedConcerns += outcome.ledger.foldedConcerns;
        agentCounters.foldedRemoved += outcome.ledger.foldedRemoved;
        agentCounters.discoveryCalls += outcome.ledger.discoveryCalls;
        agentCounters.discoveryFiled += outcome.ledger.discoveryFiled;
        agentCounters.discoveryCapped += outcome.ledger.discoveryCapped;
        agentCounters.passes = Math.max(agentCounters.passes, outcome.ledger.passes);
        outcome.ledger.passDrafts.forEach((count, at) => {
          agentCounters.passDrafts[at] = (agentCounters.passDrafts[at] ?? 0) + count;
        });
        for (const account of outcome.accounts) {
          agentCounters.accounts[account.status] =
            (agentCounters.accounts[account.status] ?? 0) + 1;
        }
        for (const drop of outcome.drops) {
          agentCounters.drops[drop.reason] = (agentCounters.drops[drop.reason] ?? 0) + 1;
        }
        reviewed = outcome.comments.map((comment) => {
          const text = String(comment.content ?? '');
          const breakAt = text.indexOf('\n');
          const title = (breakAt === -1 ? text : text.slice(0, breakAt)).trim();
          return {
            path: comment.path,
            startLine: comment.startLine,
            endLine: comment.endLine,
            severity: comment.severity,
            category: comment.category,
            title: title.length === 0 ? `Finding on ${comment.path}` : title,
            description: text,
            ...(comment.suggestionCode === undefined ? {} : { suggestion: comment.suggestionCode }),
            lane: 'agent',
            ...(typeof comment.agreement === 'number' ? { agreement: comment.agreement } : {}),
            repository: repositorySource,
          };
        });
      }
    } else {
      reviewed =
        SCOPE === 'pull-request'
          ? (await engine.reviewPullRequest(sections))
              .filter((lane) => lane.success)
              .flatMap((lane) => lane.findings)
          : (
              await sections.reduce(
                async (previous, section) => [
                  ...(await previous),
                  ...(
                    await engine.reviewDiff(
                      createDiff(section.path, 'added', section.diffText),
                      section.diffText,
                    )
                  ).filter((lane) => lane.success),
                ],
                Promise.resolve([]),
              )
            ).flatMap((lane) => lane.findings);
    }
    const receipt = engine.lastProjection;
    if (receipt !== null) {
      projectionTotals.calls += 1;
      if (receipt.outcome === 'projected') projectionTotals.projected += 1;
      else projectionTotals.fallback += 1;
      projectionTotals.originalBytes += receipt.originalBytes;
      projectionTotals.projectedBytes += receipt.projectedBytes;
      projectionTotals.savedBytes += receipt.savedBytes;
      projectionTotals.originalTokens += receipt.originalTokens;
      projectionTotals.projectedTokens += receipt.projectedTokens;
      projectionTotals.savedTokens += receipt.savedTokens;
      projectionTotals.reasons[receipt.reason] =
        (projectionTotals.reasons[receipt.reason] ?? 0) + 1;
    }
    const findings = CROSSCHECK ? await correctByTwoSides(reviewed, diff) : reviewed;
    // **The correction returns a rewritten object for a sentence it changed**, so the map from pre-correction to
    // post-correction findings is built by position before either list is turned into a row.
    const correctedFor = new Map(reviewed.map((finding, at) => [finding, findings[at] ?? finding]));
    /**
     * **The order the engine's budget spent, applied to the rows this file writes.**
     *
     * A pull request's budget is filled by `rankFindings`' score, and the lanes' results come back in lane order - so
     * **the array this loop receives is not the order the engine chose.** Every figure this board published before
     * R-258 was scored on the arrival order, which is a property of which lane finished first; a cut at a smaller
     * budget cannot even be asked for without the chosen order, so the board's own "would fewer comments score
     * better" question was unanswerable rather than unanswered.
     *
     * **The map is built from the pre-correction findings**, because the two-sided verifier returns a *rewritten*
     * object for a sentence it changed (`correctByTwoSides`) and an identity map would then miss exactly the comments
     * whose text was corrected. The two arrays are the same length and the same order, so the rank travels by position.
     *
     * **`null` from the engine (the file arm) leaves the arrival order in place and is recorded as such**, because a
     * ranker that did not run must not be reported as one that did.
     */
    const rankOf = new Map();
    for (const [at, finding] of (engine.lastRanking ?? []).entries()) rankOf.set(finding, at);
    const rankedOrder = reviewed
      .map((finding, at) => ({
        finding: findings[at],
        rank: rankOf.get(finding) ?? Number.MAX_SAFE_INTEGER,
        at,
      }))
      .sort((left, right) => left.rank - right.rank || left.at - right.at)
      .map((entry) => entry.finding);
    /**
     * **The pool the emission profile gates, before the engine's budget.**
     *
     * The product applies the policy to the findings the reviewer wrote and spends the profile's budget last
     * (`review pr --emission ...`): the gate decides *which* findings compete for the twelve slots. **This harness
     * applied the engine's cap first and the profile gate afterwards** - so a slot a gated-out finding had taken was
     * lost, and a corroborated finding the cap had left out could not fill it. On run `50994324434`'s own pre-cap pool
     * that order dropped ten corroborated findings the gate-first order keeps (`250` posted against `260`; §337).
     *
     * **`engine.lastRanked` is the engine's pre-cap ranked pool**; the `file` arm ranks nothing (`null`) and keeps its
     * arrival order, as before.
     */
    const rankedPool = AGENT
      ? rankedOrder
      : engine.lastRanked === null
        ? rankedOrder
        : engine.lastRanked.map((entry) => correctedFor.get(entry.finding) ?? entry.finding);
    /**
     * **The emission profile is part of the arm.** `shipped` posts every finding the budget keeps; `defects` posts
     * only the three categories that profile names; `corroborated` only findings at least two producers reached. The
     * gate runs **before** the budget, the same order the command applies, so the harness measures the product's cut.
     */
    const admitted = rankedPool.filter((finding) => admittedByProfile(finding));
    // **The budget is the last step, after the gate** - the profile's own budget step unless the dispatch overrode it.
    // The `file` arm keeps its no-slice contract; the pull-request arm spends `PROFILE_BUDGET` slots.
    const ordered =
      EMISSION_BUDGET !== undefined
        ? admitted.slice(0, EMISSION_BUDGET)
        : SCOPE === 'pull-request'
          ? admitted.slice(0, PROFILE_BUDGET)
          : admitted;
    // **The posted set, read once by the pool rows too**, so an emitted flag in the pre-cap matrix means the comment
    // was actually posted by this arm rather than merely admitted by the profile.
    const posted = new Set(ordered);
    if (engine.lastRanking !== null) rankedPrs += 1;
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
          review_comments: ordered.map((f) => ({
            // **The path the finding names**, which the pull-request scope fills from the section it read and the file
            // arm from the file it was given. It used to be the constant `'unknown'` because the synthetic `PR.diff`
            // path was the only one available, and **a review whose every comment is about a path that does not exist
            // cannot be grounded against the change** - the defect the AACR harness fixed in §79 and this one kept.
            path: String(f.path ?? 'unknown'),
            line: f.startLine ?? 1,
            body: `${f.title ?? ''} :: ${f.description ?? ''}`.slice(0, 2000),
            created_at: new Date().toISOString(),
          })),
          candidates: ordered.map((f) => String(f.title ?? '').slice(0, 300)).filter(Boolean),
        },
      ],
    };
    // **The candidate row, in the order the budget spent**, carrying the two fields their schema has always had and this
    // script left empty: `path` and `line`. They are what turns a candidate from a sentence into a location, which is
    // what the judge's own prompt and every reader of the matrix need - and the matrix records them so a comment that
    // costs precision can be attributed to a file rather than to a mood.
    candidateRows[pr.url] = ordered.map((f) => {
      // **The score the engine ranked by, and the six facts it was built from.** The score is what the current order
      // spent; the facts are what a *different* weighting would spend, and they are the reason a later round can ask
      // that question without a dispatch. `null` for the path is the file arm's `unknown`, which scores what it always
      // scored because no added line can be found under it.
      const weighed = weighFinding({ finding: f, path: String(f.path ?? '') }, rankFacts);
      return {
        text: String(f.title ?? '').slice(0, 300),
        path: String(f.path ?? ''),
        line: Number(f.startLine ?? 1),
        lane: String(f.lane ?? ''),
        severity: String(f.severity ?? ''),
        // **The rank this build gave the severity**, so a reader that sorts the matrix does not need to know the domain
        // ordering - and an unknown severity travels as `0` rather than as a refusal.
        severityRank: SEVERITY_ORDER[f.severity] ?? 0,
        score: weighed.score,
        evidence: {
          grounded: weighed.features.grounded,
          proposesChange: weighed.features.proposesChange,
          quotesDiff: weighed.features.quotesDiff,
          namesSymbol: weighed.features.namesSymbol,
          hedged: weighed.features.hedged,
          agreement: weighed.features.agreement,
        },
      };
    });
    /**
     * **The pool the cap was applied to**, in the engine's own earned order, with the keys that order spent and the
     * emitted flag that separates the shipped slice from the dropped candidates. `lastRanked` is `null` for the file
     * scope, which spends per-lane slots and ranks nothing; that arm records its emitted rows as the pool so a reader
     * never mistakes an unscored arm for a ranked one.
     */
    poolRows[pr.url] = AGENT
      ? rankedOrder.map((f, at) => {
          const weighed = weighFinding({ finding: f, path: String(f.path ?? '') }, rankFacts);
          return {
            text: String(f.title ?? '').slice(0, 300),
            path: String(f.path ?? ''),
            line: Number(f.startLine ?? 1),
            lane: 'agent',
            severity: String(f.severity ?? ''),
            severityRank: SEVERITY_ORDER[f.severity] ?? 0,
            score: weighed.score,
            evidence: {
              grounded: weighed.features.grounded,
              proposesChange: weighed.features.proposesChange,
              quotesDiff: weighed.features.quotesDiff,
              namesSymbol: weighed.features.namesSymbol,
              hedged: weighed.features.hedged,
              agreement: weighed.features.agreement,
            },
            emitted: posted.has(f),
            arrival: at,
            pathCrowding: null,
            rank: at,
          };
        })
      : engine.lastRanked === null
        ? (candidateRows[pr.url] ?? []).map((row) => ({ ...row, emitted: true }))
        : engine.lastRanked.map((entry, rank) => {
            const f = correctedFor.get(entry.finding) ?? entry.finding;
            // **The engine's own keys, not a second reading of the diff**, because the engine ranks from the view it
            // actually showed (`showPullRequestDiff` clips a large section) while this script's full-diff facts can
            // differ on the clipped PRs. Recording the recomputed score made the stored order differ on 4 of 50 pull
            // requests in run `49335672895`; the entry carries the score, terms and crowding the order really spent.
            return {
              text: String(f.title ?? '').slice(0, 300),
              path: String(f.path ?? ''),
              line: Number(f.startLine ?? 1),
              lane: String(f.lane ?? ''),
              severity: String(f.severity ?? ''),
              severityRank: SEVERITY_ORDER[f.severity] ?? 0,
              score: entry.score.score,
              evidence: {
                grounded: entry.score.features.grounded,
                proposesChange: entry.score.features.proposesChange,
                quotesDiff: entry.score.features.quotesDiff,
                namesSymbol: entry.score.features.namesSymbol,
                hedged: entry.score.features.hedged,
                agreement: entry.score.features.agreement,
              },
              // **Emitted means the gate-first order posted it.** A row the profile left out is not counted as posted
              // on the defects arm, and a row the gate re-filled beyond the engine's own cap is.
              emitted: posted.has(f),
              arrival: entry.index,
              pathCrowding: entry.pathCrowding,
              rank,
            };
          });
    // **The engine's own figure, because the budget decides what was shown and only the engine applies it.** `unknown`
    // rather than zero when it is absent: a run whose engine could not say is a run whose figure is missing, and a zero
    // would read as a prompt of nothing.
    if (engine.lastBudget) shownChars += engine.lastBudget.chars;
    scored += 1;
    console.log(
      `MARTIAN-HARNESS ${pr.repo} ${pr.url} findings=${findings.length} shown=${
        engine.lastBudget ? String(engine.lastBudget.chars) : 'unknown'
      }`,
    );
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
  for (const url of Object.keys(benchmark)) {
    // **The row carries the fields their schema has always had**, and the two this script used to leave `null` - `path`
    // and `line` - come from the finding itself. A candidate with no location is a sentence; a candidate with one is a
    // place in the change, which is what a reader of the matrix needs to attribute a false positive to a file.
    perUrl[url] = (candidateRows[url] ?? []).map((row) => ({
      text: row.text,
      path: row.path === '' ? null : row.path,
      line: row.line,
      source: 'extracted',
      // **The lane and the severity travel with the candidate**, because the matrix a later round re-cuts needs to be
      // able to say *which lane's comments carry the goldens* - and their reader takes `c["text"]` and ignores every
      // other key (`step3_judge_comments.get_candidates`), so this adds a field without changing what they read.
      lane: row.lane,
      severity: row.severity,
      severityRank: row.severityRank,
      // **The ranker's own score and its terms**, for the same reason the lane travels: they change no answer their
      // reader gives, and without them a re-weighting cannot be evaluated against the verdicts this run paid for.
      score: row.score,
      evidence: row.evidence,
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
  // **What the run showed against what the corpus offered**, in the same block as the switches it belongs with. Both
  // numbers come from inside the loop - the second from the engine's own report - so a reader can divide them and see the
  // share, which is the figure every earlier Martian row was missing. Written here rather than defaulted above because a
  // record that says `shown: {chars: 0}` for a run that predates the field is a claim that nothing was shown.
  base.configuration.shown = { chars: shownChars, of: offeredChars };
  // **And whether the candidates were written in the engine's chosen order**, which is the field a cut needs: a board
  // that re-cuts a set of comments at a smaller budget is asking *what the engine would have emitted first*, and only
  // the engine can say. `engine` is the shipped state; `arrival` is the file arm, which ranks nothing.
  base.configuration.order = rankedPrs === scored && scored > 0 ? 'engine-rank' : 'arrival';
  /**
   * **The pre-cap pool, in the same merge file shape as the emitted candidates**, so the judge can score every
   * candidate and a policy's top-k at the cap becomes arithmetic over paid verdicts rather than a fresh dispatch.
   */
  const poolPerUrl = {};
  for (const url of Object.keys(benchmark)) {
    poolPerUrl[url] = (poolRows[url] ?? []).map((row) => ({
      text: row.text,
      path: row.path === '' ? null : row.path,
      line: row.line,
      source: 'extracted',
      lane: row.lane,
      severity: row.severity,
      severityRank: row.severityRank,
      score: row.score,
      evidence: row.evidence,
      emitted: row.emitted,
      arrival: row.arrival ?? null,
      pathCrowding: row.pathCrowding ?? null,
    }));
  }
  const preCapCandidates = Object.values(poolRows).reduce((sum, rows) => sum + rows.length, 0);
  const preCapEmitted = Object.values(poolRows).reduce(
    (sum, rows) => sum + rows.filter((row) => row.emitted !== false).length,
    0,
  );
  if (preCapCandidates > 0)
    base.configuration.preCap = { candidates: preCapCandidates, emitted: preCapEmitted };
  const precap = mergeCandidates(join(modelDir, 'precap.json'), poolPerUrl, TOOL);
  console.log(
    `MARTIAN-HARNESS wrote ${String(precap.rows)} pre-cap candidate sets (${String(preCapCandidates)} candidates, ${String(preCapEmitted)} emitted) to ${modelDir}/precap.json`,
  );
  const candidates = mergeCandidates(join(modelDir, 'candidates.json'), perUrl, TOOL);
  console.log(
    `MARTIAN-HARNESS wrote ${String(candidates.rows)} candidate sets (${String(candidates.tools)} tools) to ${modelDir}/candidates.json`,
  );

  write({
    ...base,
    prsScored: scored,
    /**
     * **The reading agent's arm and what it spent**, present only when `MARTIAN_AGENT=on`; `null` otherwise, so an
     * artifact distinguishes "not asked" from "asked and spent nothing". The options are the imported constants, so a
     * stale copy cannot describe an arm that ran differently.
     */
    agentArm: AGENT
      ? {
          options: {
            ...AGENT_ARM.BASELINE_AGENT_OPTIONS,
            fold: AGENT_FOLD,
            discovery: AGENT_DISCOVERY,
            passes: AGENT_PASSES,
            corroboratedFirst: AGENT_CORROBORATED_FIRST,
            title: AGENT_TITLE,
            limits: { ...AGENT_LIMITS },
            tag: 'martian-agent',
          },
          counters: agentCounters,
        }
      : null,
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
    // **The projection's own accounting**, present only when the switch was on; every number comes from the engine's
    // receipt for that pull request, and the reason histogram records fallbacks beside the savings.
    contextProjection: CONTEXT_PROJECTION ? projectionTotals : null,
    // **What the review calls cost**, so the verdict reads the cache split from the artifact rather than from a log line.
    generationSpend: generationSpendOf(ledger),
    skipped: null,
  });
  console.log(
    `MARTIAN-HARNESS scored ${scored} PRs, ${noDiff} without a diff, written to their results/` +
      (CONTEXT_PROJECTION
        ? ` · projection ${String(projectionTotals.projected)}/${String(projectionTotals.calls)} calls, saved ${String(projectionTotals.savedBytes)} bytes (${String(projectionTotals.savedTokens)} tokens)`
        : ''),
  );
}

/**
 * **What the review calls cost, as an artifact block rather than only a log line.**
 *
 * The ledger's own `CostTotals` already carries the vendor's cache split; the exit handler has printed it since
 * R-258, but a log line is not a record a script can read back. The cache-aligned verdict (R-269) needs the hit
 * token count and the priced totals beside the board row, so the same totals are written here with the per-lane
 * split: money is rounded to micro-USD and the ratio to four decimals so a re-read is byte-stable.
 */
function generationSpendOf(ledger) {
  const totals = ledger.totals();
  const round = (value, places) => Number(value.toFixed(places));
  return {
    calls: totals.calls,
    failures: totals.failures,
    retries: totals.retries,
    unpricedCalls: totals.unpricedCalls,
    promptTokens: totals.promptTokens,
    cacheHitTokens: totals.cacheHitTokens,
    cacheMissTokens: totals.cacheMissTokens,
    completionTokens: totals.completionTokens,
    costUsd: round(totals.costUsd, 6),
    cacheNeutralUsd: round(totals.cacheNeutralUsd, 6),
    cacheHitRatio: totals.cacheHitRatio === null ? null : round(totals.cacheHitRatio, 4),
    byTag: ledger.byTag().map(({ tag, totals: tagTotals }) => ({
      tag,
      calls: tagTotals.calls,
      promptTokens: tagTotals.promptTokens,
      cacheHitTokens: tagTotals.cacheHitTokens,
      completionTokens: tagTotals.completionTokens,
      costUsd: round(tagTotals.costUsd, 6),
    })),
  };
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
