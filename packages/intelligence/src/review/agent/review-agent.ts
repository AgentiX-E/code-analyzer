// @code-analyzer/intelligence — a review that can read the code it is reviewing
//
// **Why this module exists, in one measurement.** On AACR-Bench, 36 pull requests, one judge, one model, the competitor
// scored F1 0.4043 and this repository scored 0.2033. The diagnostic the artifact carries says where the difference is:
// **158 of the 282 goldens we missed had a finding of ours on their path, within ten lines** - we were looking at the
// right code and describing the wrong thing - and **31 sat on files the review never opened**. Our reviewer was given a
// diff. Theirs was given a checkout and six tools, and its prompt says *"when the context is unclear, use tools to
// obtain contextual information rather than judging based on assumptions"*.
//
// **So this is their pipeline, rebuilt on our engine**: group the changed files, plan the risks, run a tool loop that
// may read the repository, accept only findings whose quoted code can be found, then filter the survivors. What is
// copied is copied deliberately and the source is named at each step, because a design this close to a competitor's
// should be legible as a comparison rather than resemble one by accident.
//
// **Three places where this is not a copy:**
//
//   1. **`task_done` must name every file it reviewed and every file it skipped, with a reason.** Theirs takes no
//      arguments, so *did the agent actually read every changed file* is unobservable from its output - and 31 of the
//      goldens we missed were on files nobody looked at. Here an unaccounted file is a counted defect of the review.
//   2. **A quote that cannot be found is dropped, not relocated by a second model call.** Their `re_location_task` asks
//      a model to regenerate the snippet, which is a model deciding where a model's claim belongs. Our locator is
//      deterministic, reports whether it had to disambiguate, and **refuses rather than guesses**.
//   3. **The budget is explicit and reported.** Their template allows 100 tool rounds per group; ours is set from our
//      own measured cost per pull request, and the ledger says which ceiling a run hit.

import { AgentBudget, type AgentLedger, type AgentLimits } from './budget.js';
import { discoveryPrompt } from './discovery.js';
import { AGENT_FOLDS, foldCommentsByFile, type AgentFold } from './fold-file.js';
import { locateInDiff, locateInFile, type LocatedSpan } from './grounding.js';
import {
  AGENT_TOOLS,
  FILING_TOOLS,
  dispatchTool,
  isFilingTool,
  numbered,
  type DraftComment,
  type ReviewDeclaration,
} from './tools.js';
import { classifyRefusal, recordRefusal } from '../llm/validation.js';

import type { ReviewRepository } from './repository.js';
import type { LLMProvider } from '../llm/provider.js';
import type { Telemetry } from '@code-analyzer/core';
import type { ReviewComment } from '@code-analyzer/shared';

/** How a changed file ended up. */
export type FileStatus =
  /** At least one finding survived grounding. */
  | 'commented'
  /** The agent declared it reviewed and filed nothing. **A decision, not an absence.** */
  | 'reviewed-clean'
  /** The agent declared it skipped, with a reason. */
  | 'skipped'
  /** Neither declared nor commented on. **The state this module exists to make countable.** */
  | 'unaccounted';

export interface FileAccount {
  path: string;
  status: FileStatus;
  comments: number;
  reason: string | null;
}

/** Why a filed comment did not survive. */
export interface DropRecord {
  path: string;
  reason: 'snippet-not-found' | 'no-source' | 'off-diff' | 'duplicate' | 'filtered' | 'over-budget';
  detail: string;
  content: string;
}

/** One repository excerpt the precision filter was shown (R-294). **The comments that named it, not just the count**
 * - because "the excerpt was in the prompt" and "it was in front of the filter for this comment" are different claims. */
export interface FilterEvidenceRecord {
  path: string;
  chars: number;
  /** Zero-based positions in the pre-filter comment list that named this file. */
  comments: number[];
}

/** What the precision filter replied (R-294). **Recorded with no new model call**, so a filter that removes nothing is
 * distinguishable from a filter that was never asked, a call that failed, and a removal refused for a fabricated quote. */
export interface FilterReport {
  status: 'skipped' | 'failed' | 'unparseable' | 'answered';
  /** Entries in the model's `remove` array, before validation. */
  proposed: number;
  /** Entries refused because the index was invalid, the line was empty, or the cited line exists nowhere shown. */
  rejected: number;
  /** The refused quotes, truncated, at most five: what a filter tried to cite and could not prove. */
  rejectedQuotes: string[];
  /** Comments the filter removed. */
  removed: number;
  /** Characters of the model's raw reply (0 when the call failed). */
  replyChars: number;
  /** The accepted contradicting lines, truncated to 120 characters, at most five (R-295). */
  removedCitations: string[];
}

export interface AgentReviewOutcome {
  comments: ReviewComment[];
  accounts: FileAccount[];
  drops: DropRecord[];
  /**
   * **What each round did, in one line**, so a run that filed nothing can say why.
   *
   * **The first measured run of this agent needed this and did not have it.** It made 145 model calls over 36 pull
   * requests, filed no comment at all, and the artifact could not say whether the model had been unable to call
   * `file_comment`, had called it and been refused, or had never got to it - three different bugs with the same number.
   * The trace is capped by the caller, not here.
   */
  trace: string[];
  ledger: AgentLedger & {
    modelCalls: number;
    groups: number;
    /** Drafts the model actually filed, before grounding. **Zero here and zero comments is a broken loop, not a quiet
     * reviewer** - and the number was missing from the ledger, which is how that distinction was lost. */
    draftsFiled: number;
    /** Grounding reads are ours, not the model's; they are counted separately rather than hidden. */
    groundingReads: number;
    groundingChars: number;
    /** How many grounding attempts had to break a tie between identical snippets. */
    disambiguated: number;
    /** The agent's own declaration, or null when it never ended the task. */
    declared: ReviewDeclaration | null;
    filtered: number;
    /** Repository files the precision filter was shown, and the characters they cost. **Reads by us, not by the
     * reviewer**, so they are counted apart from the agent's own reads. */
    evidenceFiles: number;
    evidenceChars: number;
    /** Which excerpts each comment was checked against (R-294). */
    evidence: FilterEvidenceRecord[];
    /** What the filter replied, beyond the removed count (R-294). */
    filterReport: FilterReport;
    /** Files the per-file fold merged, findings inside them, and the comments it removed (R-328); zero when off. */
    foldedSites: number;
    foldedConcerns: number;
    foldedRemoved: number;
    /** The one discovery call per pull request (R-340): calls made, drafts it filed, and drafts above the cap. */
    discoveryCalls: number;
    discoveryFiled: number;
    discoveryCapped: number;
    /** Independent reading passes merged before the gates (R-343); 1 when off. **The budget counters above are the
     * sum across passes**, so a two-pass review's `rounds`, `toolCalls` and `readChars` are its whole bill. */
    passes: number;
    /** Drafts each pass filed, in pass order: a second pass that filed nothing is visible rather than inferred. */
    passDrafts: number[];
  };
}

export interface ReviewAgentOptions {
  limits?: Partial<AgentLimits>;
  /** Maximum findings kept per file. Defaults to `SHIPPED_AGENT_OPTIONS.maxFindingsPerFile`. **A file with six defects
   * has six; a file with six opinions has one.** */
  maxFindingsPerFile?: number;
  /** Run the precision filter after grounding. Default true - **it can only remove, so its worst case is recall**. */
  filter?: boolean;
  /** Allow a finding on a file this change did not touch. Default true, **because a change can break an untouched file
   * and the competitor's own filter prompt protects exactly that case**. */
  allowOffDiff?: boolean;
  /** Files per agent call. Default 4. */
  groupSize?: number;
  /**
   * Fold each file's comments into one comment carrying every concern it filed (R-328). Default `'off'` - **per-comment
   * semantics that profiles read by category keep working**; `'file'` is the reading agent's confirmed profile that
   * cleared both Martian floors at all 0.4138 / Core 0.4204 (§375) and is the harness's default arm.
   */
  fold?: AgentFold;
  /**
   * **The one discovery question asked after the reading rounds (R-340).** A whole number 0-8: the most new claims
   * one further call per pull request may file, shown the diffs and the comments the review already posted and asked
   * for claims none of them makes. Default `0` (off) - the reading agent every published figure was measured on asked
   * no second question; `2` is the cap §397 pre-registers at a bar of 0.21 / 0.23 added-comment precision against an
   * incumbent 0.3938 / 0.3758.
   */
  discovery?: number;
  /**
   * **Independent reading passes merged before the gates (R-343, §403).** Default `1` - one reading loop, the arm
   * every published figure was measured on. `2` runs the whole reading loop (groups, rounds, tool calls and the
   * discovery question when asked) a second time on the same pull request with fresh sampling and its own budget,
   * then applies every gate once to the union of the drafts in pass order: a file either pass commented on appears
   * once, the per-file ceiling is the ceiling on what the two passes found together, and a claim both passes filed at
   * the same line and category is kept once with `agreement` two, so `--emission corroborated` reads two independent
   * passes as the second producer. No verdict is re-made and no comment is rewritten. Whole number 1..4; out-of-range
   * values are refused rather than clamped, so a run that asked for two passes cannot silently be priced as one.
   */
  passes?: number;
  /**
   * **Corroboration-first emission order (R-345, §406).** Default `false` — the arm every published two-pass figure
   * was measured on. `true` puts the comments both passes reached (`agreement` two or more) before the rest, each
   * group keeping the arm's own arrival order, so a per-pull-request emission budget spends its slots on corroborated
   * claims first. **No comment is added, removed or rewritten**; a one-pass review has no agreement above one and is
   * left in its arrival order. Priced at $0 on D1/D2: both draws clear both Martian floors at the same comment counts
   * (0.3958 / 0.3846 and 0.3906 / 0.3902), which is what the fresh pair §407 pre-registers.
   */
  corroboratedFirst?: boolean;
  /**
   * **Whether the reading prompt carries the pull request's title (R-355, §421; default moved in §424).** The shipped
   * arm runs with it `true` since both pre-registered title draws cleared both Martian floors (§422 0.4128 / 0.4073,
   * §424 repeat 0.4058 / 0.4061); `BASELINE_AGENT_OPTIONS` keeps `false`, the arm every earlier published figure was
   * measured on. `true` puts a normalised `<pull_request_title>` block above the changed-file list whenever the
   * caller supplies a `title` to `review`, so a claim that only echoes the title can be read against the change; a
   * missing or blank title adds nothing.
   */
  title?: boolean;
  /**
   * Sampling temperature of the reading loop (0-2). Defaults to `DEFAULT_REVIEW_TEMPERATURE` (0.1), the value every
   * published figure was measured at. A run that has to be reproducible pins this to 0; the precision filter stays at
   * 0 because it is a verifier, not a sampler. Out-of-range values are refused rather than clamped.
   */
  temperature?: number;
  /** Tag for the cost ledger. */
  tag?: string;
  /**
   * Telemetry port for refused answers (unparseable tool arguments, an unparseable precision-filter reply). Absent by
   * default and excluded from `AgentArmOptions`, so the published arms stay the same key set.
   */
  telemetry?: Telemetry | undefined;
}

/** The reading loop's sampling temperature when no caller pins one — the value every published figure used. */
export const DEFAULT_REVIEW_TEMPERATURE = 0.1;

/** The most independent reading passes one review may merge (R-343). **Two is the priced device**; four bounds a
 * sweep without letting a dispatch turn one review into an unbounded bill. */
export const MAX_REVIEW_PASSES = 4;

/**
 * **How much repository context the precision filter may be shown.** The filter is one call; its evidence is code the
 * comments themselves name, read from the repository so a claim about an unchanged file can be checked. The ceiling
 * is per review, so a comment list cannot turn one filter call into a checkout — and it is shared **fairly**: each
 * comment with evidence may take an equal part of what is left, capped at its own budget, so a late comment is not
 * left without evidence because an early one spent the list's whole allowance (R-292 measured exactly that).
 */
export const FILTER_EVIDENCE_MAX_FILES = 12;
export const FILTER_EVIDENCE_MAX_CHARS = 36_000;
export const FILTER_EVIDENCE_PER_COMMENT_FILES = 2;
export const FILTER_EVIDENCE_PER_COMMENT_CHARS = 8_000;

/**
 * **The configuration every published figure in this repository was measured on, named so that a number and a behaviour
 * cannot drift apart.**
 *
 * The measurement arm has to be comparable with a competitor, and the competitor comments on the lines the pull request
 * changed: a finding on an untouched file is not a comment either tool can post on the same terms, so `allowOffDiff` is
 * off. **This is the arm `AACR` numbers describe** - `AACR_MAX_FINDINGS_PER_FILE` overrides the cap, and nothing else
 * here is a variable.
 *
 * **Why a constant rather than the same four literals in two files.** These values used to be written twice - once in
 * `.github/scripts/aacr-bench.mjs` and once in `packages/cli/src/commands/pr-review.ts` - and the two copies had already
 * diverged on `allowOffDiff`, which meant **the published configuration was not one any product path offered**. A
 * difference of one key that nobody declared is how a benchmark stops describing the thing it is named after.
 */
/**
 * The keys of the published arm. **`temperature` is not one of them**: it is a run control for reproducibility (R-291),
 * not a difference between the measured and the shipped reviewer — both default to `DEFAULT_REVIEW_TEMPERATURE`.
 */
export type AgentArmOptions = Required<
  Omit<ReviewAgentOptions, 'limits' | 'tag' | 'temperature' | 'telemetry'>
>;

export const BASELINE_AGENT_OPTIONS: Readonly<AgentArmOptions> = Object.freeze({
  maxFindingsPerFile: 3,
  filter: true,
  allowOffDiff: false,
  groupSize: 4,
  // **The reading agent's confirmed profile clears both Martian floors with the fold** (all 0.4138 / Core 0.4204 on
  // run 51382718230, §375), but the class default stays `'off'`: other profiles read individual comments by category,
  // and the fold is an explicit profile (`fold: 'file'`, the harness's default and registered arm).
  fold: 'off',
  // **The discovery question is off in every published arm** (R-340): the bar is priced in §397 and a fresh dispatch
  // with `discovery: 2` reads it; the class default and the shipped command ask no second question.
  discovery: 0,
  // **One reading pass is every published arm** (R-343): the two-pass merge was priced at $0 from two committed
  // draws in §402 and is `two-pass-open`, which is a price rather than a product change - no default moves until a
  // paid arm with its own repeat clears both floors on both draws.
  passes: 1,
  // **Corroboration-first emission order is off in every published arm** (R-345, §406): the two-pass re-cut that
  // puts both-pass comments first clears both floors on both committed draws at the same comment counts, and the fresh
  // pair §407 pre-registers is the only evidence that could move it; the default order stays the arm's arrival order.
  corroboratedFirst: false,
  // **The baseline that every earlier published figure was measured on keeps the title off** (R-355, §421; default
  // moved to the shipped arm in §424): both pre-registered title draws cleared both Martian floors (§422 0.4128 /
  // 0.4073, §424 repeat 0.4058 / 0.4061), so the default move §423.2 wrote down before the repeat executes in
  // `SHIPPED_AGENT_OPTIONS`; the measured baseline itself stays byte for byte the prompt those figures ran on.
  title: false,
});

/**
 * **The configuration `review pr --agent` runs, which differs from the measured baseline in two declared keys.**
 *
 * A change can break an untouched caller, and refusing to say so is the recall this repository exists to keep - so the
 * shipped arm allows an off-diff finding and marks it `inDiff: false`, which is the flag a consumer that cannot post it
 * reads. **The second difference is the pull request's title (§423.2 / §424):** both pre-registered title draws cleared
 * both Martian floors (§422 0.4128 / 0.4073, §424 repeat 0.4058 / 0.4061), so the pre-registered default move sets
 * `title: true` here; an explicit `--no-agent-title` turns it off and an explicit `off` in the harness reproduces the
 * pre-title prompt byte for byte. The two keys are `allowOffDiff` and `title` and nothing else, and
 * `tests/unit/review/the-shipped-review-is-the-measured-review-plus-one-key.test.ts` fails if the list ever grows: a
 * difference nobody declared would make the published number describe a configuration the product does not ship.
 */
export const SHIPPED_AGENT_OPTIONS: Readonly<AgentArmOptions> = Object.freeze({
  ...BASELINE_AGENT_OPTIONS,
  allowOffDiff: true,
  title: true,
});

/** The key the two arms differ in, derived rather than written down twice. */
export const AGENT_ARM_DIVERGENCE: ReadonlyArray<keyof typeof BASELINE_AGENT_OPTIONS> =
  Object.freeze(
    (Object.keys(BASELINE_AGENT_OPTIONS) as Array<keyof typeof BASELINE_AGENT_OPTIONS>).filter(
      (key) => BASELINE_AGENT_OPTIONS[key] !== SHIPPED_AGENT_OPTIONS[key],
    ),
  );

const SYSTEM = `You are a senior engineer reviewing one pull request. You have tools that read the repository at the
revision under review. Use them. A claim about code you have not read is the failure this review exists to prevent: the
diff shows what changed, and almost every defect is only visible in what surrounds it.

## What to report

Only defects this change introduces, in code it adds or changes:

- **Behaviour.** A wrong value, an inverted or missing condition, an unhandled failure path, a resource that is not
  released, a state that is read before it is set, a boundary that is off by one.
- **Semantics.** A name, comment, log line or config key that now says the opposite of what the code does. "The key is
  called X but it does Y" is a defect, and it is the kind a reader cannot recover from.
- **Duplication.** Logic that repeats an existing function closely enough that the two will drift. **Name the function
  you compared it with and say which part is repeated** - an uncompared duplication claim is a guess.
- **Convention.** A new identifier that breaks the casing, naming or ordering the same file already uses, when the break
  is the kind that causes a mistake later.
- **Tests.** A changed behaviour whose test still asserts the old one, or a test that cannot fail.

Do not report: formatting, blank lines, "consider extracting", comments on obvious code, missing documentation for
internal code, or anything whose remedy you cannot state in one sentence.

## How to report

- \`existing_code\` is copied **verbatim** from the file as it stands after the change: whole lines, no ellipsis, no line
  numbers, no re-indentation. **It is how the finding is located; a quote that is not in the file is discarded.**
- \`content\` names the concrete values - which input, which branch, which caller, which function. Say what goes wrong
  and what to do instead. Two sentences are enough; a paragraph is not.
- One finding per defect. If two lines have the same defect, one finding quoting both.

## Method

1. Read every changed file's diff.
2. For anything you suspect, open the file: the surrounding function, the caller, the declaration. Compare the new code
   with how the same file already does the same thing. Use \`find_callers\` before saying a changed signature,
   return value or removed field has no effect on existing callers, and \`find_callees\` to check the contract of a
   helper the change calls. A lookup that reports its scan was not exhaustive does not support an absence claim.
3. Before claiming that a file, module, field or caller does not exist or is never used, make sure the search said
   the whole index was searched. A truncated search is not proof of absence; read the suspected path instead.
4. A finding must rest on code you read. If its claim depends on another file - a route table, a caller, a schema, a
   constant - open that file and name it in \`content\`; do not infer its shape from a name. If the claim depends on
   how a third-party library behaves at runtime and nothing in the repository asserts that behaviour (code, tests,
   types, comments), do not report it.
5. File the findings you can support, then call \`task_done\` naming every changed file you reviewed and every file you
   skipped, with the reason. A file in neither list is recorded as unaccounted for, which is a defect of this review.`;

/**
 * The user message for a group of files.
 *
 * **The title block is the only difference `title: true` makes** (R-355, §421): an empty `title` returns the prompt
 * byte for byte as every published figure saw it, so an arm with the option off cannot differ from the measured one by
 * a whitespace character.
 */
function groupPrompt(
  group: ReadonlyArray<{ path: string; diff: string }>,
  otherPaths: ReadonlyArray<string>,
  title = '',
): string {
  const diffs = group
    .map((entry) => `<file path="${entry.path}">\n${entry.diff.slice(0, 24_000)}\n</file>`)
    .join('\n\n');
  const others =
    otherPaths.length === 0 ? '(none)' : otherPaths.map((path) => `- ${path}`).join('\n');
  const heading =
    title.length === 0 ? '' : `<pull_request_title>\n${title}\n</pull_request_title>\n\n`;
  return `${heading}Other files changed by this pull request, not in this review group:
<other_changed_files>
${others}
</other_changed_files>

<review_files>
${diffs}
</review_files>

Before your first tool call, write at most five lines: the risks you are going to check in these files and which file
each one is in. Then check them, then file what you can support, then call \`task_done\`.`;
}

/**
 * Group changed files for one agent call.
 *
 * **Deterministic, by directory, rather than a model call.** Theirs spends one LLM call to cluster the files
 * semantically, which is better on a repository where `interface.go` and `impl.ts` sit in different trees. Ours groups
 * by the containing directory and caps the group at `groupSize`, so **the same input produces the same groups and the
 * benchmark stays reproducible without a second paid call** - and a file that shares no directory with another is
 * reviewed on its own, which is what the semantic grouping does for unrelated files anyway.
 */
export function groupChangedFiles(
  paths: ReadonlyArray<string>,
  groupSize: number,
): Array<Array<string>> {
  const size = Math.max(1, Math.min(groupSize, 10));
  const byDirectory = new Map<string, string[]>();
  for (const path of paths) {
    const cut = path.lastIndexOf('/');
    const directory = cut === -1 ? '.' : path.slice(0, cut);
    const bucket = byDirectory.get(directory);
    if (bucket === undefined) byDirectory.set(directory, [path]);
    else bucket.push(path);
  }
  const groups: string[][] = [];
  for (const directory of [...byDirectory.keys()].sort()) {
    const bucket = (byDirectory.get(directory) ?? []).slice().sort();
    for (let at = 0; at < bucket.length; at += size) groups.push(bucket.slice(at, at + size));
  }
  return groups;
}

/**
 * **The reviewer.**
 *
 * One instance per pull request: it owns the budget, the ledger and the accounts, and it is deliberately not reusable
 * across pull requests, because a ledger that spans two of them is a cost figure that cannot be attributed.
 */
export class ReviewAgent {
  private readonly provider: LLMProvider;
  private readonly options: AgentArmOptions & {
    limits: Partial<AgentLimits>;
    temperature: number;
    tag: string;
    telemetry: Telemetry | undefined;
  };

  constructor(provider: LLMProvider, options: ReviewAgentOptions = {}) {
    const temperature = options.temperature ?? DEFAULT_REVIEW_TEMPERATURE;
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      throw new RangeError(
        `review agent temperature must be a finite number between 0 and 2, received ${String(temperature)}`,
      );
    }
    const fold = options.fold ?? SHIPPED_AGENT_OPTIONS.fold;
    if (!AGENT_FOLDS.includes(fold)) {
      throw new RangeError(
        `agent fold must be one of ${AGENT_FOLDS.join(', ')}, received ${JSON.stringify(fold)}`,
      );
    }
    const discovery = options.discovery ?? SHIPPED_AGENT_OPTIONS.discovery;
    if (!Number.isInteger(discovery) || discovery < 0 || discovery > 8) {
      throw new RangeError(
        `agent discovery cap must be a whole number from 0 to 8, received ${String(discovery)}`,
      );
    }
    const passes = options.passes ?? SHIPPED_AGENT_OPTIONS.passes;
    if (!Number.isInteger(passes) || passes < 1 || passes > MAX_REVIEW_PASSES) {
      throw new RangeError(
        `agent passes must be a whole number from 1 to ${String(MAX_REVIEW_PASSES)}, received ${String(passes)}`,
      );
    }
    this.provider = provider;
    this.options = {
      // **Every default is read from the shipped arm rather than written here**, so the class and the command it backs
      // cannot disagree about what "the default review" is - they did: this line said 4 while `review pr` said 3, and
      // the class is the lower-level of the two, which made the documented default the one nothing ran.
      maxFindingsPerFile: options.maxFindingsPerFile ?? SHIPPED_AGENT_OPTIONS.maxFindingsPerFile,
      filter: options.filter ?? SHIPPED_AGENT_OPTIONS.filter,
      allowOffDiff: options.allowOffDiff ?? SHIPPED_AGENT_OPTIONS.allowOffDiff,
      groupSize: options.groupSize ?? SHIPPED_AGENT_OPTIONS.groupSize,
      fold,
      discovery,
      passes,
      corroboratedFirst: options.corroboratedFirst === true,
      title: options.title ?? SHIPPED_AGENT_OPTIONS.title,
      limits: options.limits ?? {},
      temperature,
      tag: options.tag ?? 'agent-review',
      telemetry: options.telemetry,
    };
  }

  async review(input: {
    repository: ReviewRepository;
    /** The paths this review covers. **The repository knows them too**; both are checked, because a disagreement
     * between the two is the defect that filed 199 files under the competitor's name in an earlier run. */
    changedPaths: ReadonlyArray<string>;
    /**
     * **The pull request's title**, shown above the changed files only when the `title` option is on (R-355, §421).
     * Collapsed to one line and trimmed; a missing or blank title adds no block, so the prompt stays the one every
     * published figure was measured on when the option is off.
     */
    title?: string;
  }): Promise<AgentReviewOutcome> {
    const repository = input.repository;
    const changed =
      input.changedPaths.length > 0 ? [...input.changedPaths] : [...repository.changedPaths()];
    const changedSet = new Set(changed);
    // **Read once per review, not per group or per pass**: a title the model sees in one group and not another would
    // be a review that read two different pull requests.
    const title = this.options.title ? (input.title ?? '').replace(/\s+/gu, ' ').trim() : '';

    // **Independent passes, merged before the gates (R-343).** Each pass is the whole reading loop with its own
    // budget; the union is then put through the gates exactly as one pass's drafts are, so a claim two passes filed
    // at the same line and category is kept once and counted as agreeing. **The order is pass 1 then pass 2**, so
    // the per-file ceiling spends the first pass's findings before the second pass's - deterministic, not dependent
    // on which model call returned first.
    const passResults: Array<{
      budget: AgentBudget;
      drafts: DraftComment[];
      trace: string[];
      declared: ReviewDeclaration | null;
      modelCalls: number;
      groups: number;
      discoveryCalls: number;
      discoveryFiled: number;
      discoveryCapped: number;
    }> = [];
    for (let pass = 1; pass <= this.options.passes; pass += 1) {
      passResults.push(await this.readPass(pass, repository, changed, title));
    }
    const drafts: DraftComment[] = passResults.flatMap((result) => result.drafts);
    const drops: DropRecord[] = [];
    const trace: string[] = passResults.flatMap((result) => result.trace);
    const declared = passResults.reduce<ReviewDeclaration | null>(
      (merged, result) =>
        result.declared === null ? merged : mergeDeclarations(merged, result.declared),
      null,
    );
    let modelCalls = passResults.reduce((sum, result) => sum + result.modelCalls, 0);
    const groups = passResults.reduce((sum, result) => sum + result.groups, 0);
    const discoveryCalls = passResults.reduce((sum, result) => sum + result.discoveryCalls, 0);
    const discoveryFiled = passResults.reduce((sum, result) => sum + result.discoveryFiled, 0);
    const discoveryCapped = passResults.reduce((sum, result) => sum + result.discoveryCapped, 0);
    const ledger = mergePassLedgers(
      passResults.map((result) => result.budget.report()),
      this.options.passes,
    );
    let groundingReads = 0;
    let groundingChars = 0;
    let disambiguated = 0;

    // **Grounding happens after every group has run**, because a finding filed in one group about a file in another is
    // still a finding, and dropping it because of which call produced it would be an artefact of the grouping.
    const kept: ReviewComment[] = [];
    const perFile = new Map<string, number>();
    for (const draft of drafts) {
      const path = draft.path;
      const inChange = changedSet.has(path);
      if (!inChange && !this.options.allowOffDiff) {
        drops.push({
          path,
          reason: 'off-diff',
          detail: 'the file was not changed by this pull request',
          content: draft.content.slice(0, 200),
        });
        continue;
      }
      const already = perFile.get(path) ?? 0;
      if (already >= this.options.maxFindingsPerFile) {
        drops.push({
          path,
          reason: 'over-budget',
          detail: `the ${String(this.options.maxFindingsPerFile)}-finding limit for this file is spent`,
          content: draft.content.slice(0, 200),
        });
        continue;
      }
      const grounded = this.ground(draft, repository, (chars) => {
        groundingReads += 1;
        groundingChars += chars;
      });
      if (grounded === null) {
        drops.push({
          path,
          reason: 'snippet-not-found',
          detail: `the quoted code is not in ${path}`,
          content: draft.content.slice(0, 200),
        });
        continue;
      }
      if (grounded.span.quality === 'disambiguated') disambiguated += 1;
      const comment: ReviewComment = {
        id: `agent-${String(kept.length)}-${path}`,
        path,
        content: draft.content,
        existingCode: draft.existingCode,
        startLine: grounded.span.startLine,
        endLine: grounded.span.endLine,
        category: draft.category,
        severity: draft.severity,
        filtered: false,
        createdAt: new Date().toISOString(),
        ...(draft.suggestionCode === null ? {} : { suggestionCode: draft.suggestionCode }),
      };
      const duplicate = kept.find(
        (other) =>
          other.path === path &&
          other.startLine === comment.startLine &&
          other.category === comment.category,
      );
      if (duplicate !== undefined) {
        // **The kept comment records how many drafts agreed on it (R-313)**: a second draft about the same line and
        // category is a second producer reaching the same defect, and the count is what `--emission corroborated` reads.
        duplicate.agreement = (duplicate.agreement ?? 1) + 1;
        drops.push({
          path,
          reason: 'duplicate',
          detail: `another finding is already at line ${String(comment.startLine)}`,
          content: draft.content.slice(0, 200),
        });
        continue;
      }
      kept.push(comment);
      perFile.set(path, already + 1);
    }

    let filtered = 0;
    let evidenceFiles = 0;
    let evidenceChars = 0;
    let evidence: FilterEvidenceRecord[] = [];
    let filterReport: FilterReport = {
      status: 'skipped',
      proposed: 0,
      rejected: 0,
      rejectedQuotes: [],
      removed: 0,
      replyChars: 0,
      removedCitations: [],
    };
    if (this.options.filter && kept.length > 0) {
      modelCalls += 1;
      const filterOutcome = await this.filterAndRemove(kept, repository, drops);
      filtered = filterOutcome.removed;
      evidenceFiles = filterOutcome.evidenceFiles;
      evidenceChars = filterOutcome.evidenceChars;
      evidence = filterOutcome.evidence;
      filterReport = filterOutcome.filterReport;
    }

    // **The per-file fold runs last, on what survives grounding and the filter** (R-328): folding before either would
    // merge a claim the filter then cannot remove on its own, and a comment it removed would still have been counted
    // as a denominator the run posted. The ledger records what the switch did even when it merged nothing.
    let foldedSites = 0;
    let foldedConcerns = 0;
    let foldedRemoved = 0;
    let comments = kept;
    if (this.options.fold === 'file' && kept.length > 0) {
      const folded = foldCommentsByFile(kept);
      comments = folded.comments;
      foldedSites = folded.sites;
      foldedConcerns = folded.concerns;
      foldedRemoved = folded.removed;
    }

    // **Corroboration-first order runs last, on the final comment list** (R-345, §406): the fold keeps each file's
    // anchor, and the anchor's `agreement` is how many passes reached that claim. A stable sort by agreement descending
    // moves the corroborated comments ahead of the rest without touching a sentence, a line or a count - only which
    // comments a per-pull-request emission budget spends its slots on first. A one-pass review has no agreement above
    // one, so the order is byte-identical to the arm every published figure was measured on.
    if (this.options.corroboratedFirst && this.options.passes > 1) {
      comments = [...comments].sort(
        (left, right) => (right.agreement ?? 1) - (left.agreement ?? 1),
      );
    }

    const accounts = this.accountFor(changed, comments, declared);
    return {
      comments,
      accounts,
      drops,
      trace,
      ledger: {
        ...ledger,
        modelCalls,
        groups,
        draftsFiled: drafts.length,
        groundingReads,
        groundingChars,
        disambiguated,
        declared,
        filtered,
        evidenceFiles,
        evidenceChars,
        evidence,
        filterReport,
        foldedSites,
        foldedConcerns,
        foldedRemoved,
        discoveryCalls,
        discoveryFiled,
        discoveryCapped,
        passes: this.options.passes,
        passDrafts: passResults.map((result) => result.drafts.length),
      },
    };
  }

  /**
   * **One independent reading pass (R-343).** The whole loop the review has always run - groups, rounds, tool calls
   * and, when asked, the one discovery question - given its own budget so the second pass is a second sample rather
   * than a continuation that inherits the first pass's spent rounds. A pass returns drafts; it runs no gate, because
   * the gates belong to the merged union and are applied once.
   */
  private async readPass(
    pass: number,
    repository: ReviewRepository,
    changed: ReadonlyArray<string>,
    title: string,
  ): Promise<{
    budget: AgentBudget;
    drafts: DraftComment[];
    trace: string[];
    declared: ReviewDeclaration | null;
    modelCalls: number;
    groups: number;
    discoveryCalls: number;
    discoveryFiled: number;
    discoveryCapped: number;
  }> {
    const budget = new AgentBudget(this.options.limits);
    const drafts: DraftComment[] = [];
    const trace: string[] = [];
    let declared: ReviewDeclaration | null = null;
    let modelCalls = 0;
    let groups = 0;
    // **A one-pass review keeps every trace line and tag exactly as published**; a two-pass review prefixes both with
    // the pass number, because two runs of the same round label would otherwise be indistinguishable in a trace.
    const label = this.options.passes > 1 ? `p${String(pass)} ` : '';
    const tag = this.options.passes > 1 ? `${this.options.tag}:p${String(pass)}` : this.options.tag;

    const groupList = groupChangedFiles(changed, this.options.groupSize);
    for (const group of groupList) {
      groups += 1;
      // **Each group gets its own rounds and calls.** The first measured run of this agent spent the entire budget on
      // group one of every pull request - 36 of 36 - so groups two and three never ran and their files were counted
      // unaccounted for. A ceiling meant for one group was being counted once for the review.
      budget.beginGroup(groups);
      const entries = group.map((path) => ({ path, diff: repository.diffOf(path) ?? '' }));
      const others = changed.filter((path) => !group.includes(path));
      const transcript: string[] = [SYSTEM, '', groupPrompt(entries, others, title)];
      let finished = false;
      // **A `while` rather than a `for`, so the round that is refused is refused by the budget** - which records the
      // reason. A `for (round = 1; round <= maxRounds; …)` stops one step earlier and leaves the ledger saying nothing
      // about why the review ended, which is the difference between a run that finished and a run that ran out.
      while (!finished) {
        // **`roundsLeft` counts the round about to be taken**, so `1` means this is it. Asking the budget for the round
        // first is what records a refusal in the ledger: a group that ends because its ceiling is spent and a group that
        // ends because it declared itself done produce the same comments and different explanations.
        const left = budget.roundsLeft();
        const started = budget.startRound();
        if (!started.ok) break;
        // **The last round cannot read.** One round of every group is reserved for concluding: the run that produced
        // nothing did so by reading until the budget ended, so the ceiling now ends in a round where the only two tools
        // are `file_comment` and `task_done`. A budget that can be spent entirely on reading is a budget that measures
        // how much an agent likes reading.
        const filing = left === 1;
        transcript.push(
          `BUDGET: round ${String(budget.policy().maxRounds - left + 1)} of ${String(budget.policy().maxRounds)} for this group of ${String(group.length)} file(s).` +
            (filing
              ? ' **This is the last round: reading is over.** File the findings you can support from what you have read, then call `task_done` naming every file you reviewed and every file you skipped.'
              : ` ${String(left - 1)} round(s) remain after this one, and the last cannot read.`),
        );
        const round = budget.report().rounds;
        modelCalls += 1;
        const result = await this.provider.completeWithTools(
          transcript.join('\n\n'),
          filing ? [...FILING_TOOLS] : [...AGENT_TOOLS],
          {
            maxTokens: 4_000,
            temperature: this.options.temperature,
            tag: `${tag}:g${String(groups)}:r${String(round)}`,
          },
        );
        const calls = result.toolCalls ?? [];
        const said = result.content.trim();
        trace.push(
          `${label}g${String(groups)} r${String(round)}${filing ? ' filing' : ''}: ${
            calls.length === 0 ? '(no tool call)' : calls.map((call) => call.name).join(', ')
          } | ${said.replace(/\s+/g, ' ').slice(0, 160)}`,
        );
        if (calls.length === 0) {
          // **A round that called nothing is a round the model spent talking.** It is recorded in the transcript so the
          // next round can answer it, and it is not treated as `task_done`: an agent that stops without declaring its
          // coverage is an agent whose files are unaccounted for, and that is a fact about the review.
          transcript.push(
            `ASSISTANT: ${said.length > 0 ? said : '(no tool call)'}`,
            'Continue with a tool call.',
          );
          continue;
        }
        const rendered: string[] = [];
        for (const call of calls) {
          // **A tool the round did not offer is refused here rather than dispatched.** The provider has the list, but a
          // model can name anything, and a filing round that quietly executed `read_file` would be the round this was
          // built to prevent.
          if (filing && !isFilingTool(call.name)) {
            trace.push(
              `${label}g${String(groups)} r${String(round)} refused ${call.name} (filing round)`,
            );
            rendered.push(
              `TOOL ${call.name} -> refused: the reading budget is spent, so this round offers only file_comment and task_done`,
            );
            continue;
          }
          let parsed: unknown = {};
          try {
            parsed = JSON.parse(call.arguments.length > 0 ? call.arguments : '{}');
          } catch {
            recordRefusal(this.options.telemetry, 'review.agent', 'json', 'invalid-json');
            parsed = {};
          }
          const outcome = dispatchTool(
            { name: call.name, arguments: parsed },
            {
              repository,
              round,
              changedPaths: changed,
              takeToolCall: (name) => budget.takeToolCall(name),
              chargeRead: (path, chars) => budget.chargeRead(path, chars),
              callScan: {
                maxFiles: budget.policy().maxCallScanFiles,
                maxChars: budget.policy().maxCallScanChars,
                onScan: (files, chars) => budget.recordCallScan(files, chars),
              },
            },
          );
          drafts.push(...outcome.comments);
          if (outcome.done !== null) {
            declared = mergeDeclarations(declared, outcome.done);
            finished = true;
          }
          rendered.push(`TOOL ${call.name} -> ${outcome.text}`);
        }
        transcript.push(
          `ASSISTANT: ${said.length > 0 ? said : '(tool calls)'}`,
          rendered.join('\n\n'),
        );
      }
    }

    // **The one discovery question, after every group has run** (R-340). The reading rounds end on a filing round that
    // cannot read; this call is the opposite: it reads what the review **said** beside the diff and asks for a claim
    // none of it makes. Its drafts join the reading rounds' drafts and pass the same gates - off-diff, the per-file
    // ceiling, grounding, the duplicate check, the precision filter and the fold - in arrival after them, because a
    // second question competes for the same slots as the first. It is one call per pull request and is counted in the
    // ledger even when it files nothing. **With `passes: 2` each pass asks its own question**, because the device the
    // price was read from is two complete reading runs, and a pass that skipped the question would not be that device.
    let discoveryCalls = 0;
    let discoveryFiled = 0;
    let discoveryCapped = 0;
    if (this.options.discovery > 0 && changed.length > 0) {
      const entries = changed.map((path) => ({ path, diff: repository.diffOf(path) ?? '' }));
      const question = discoveryPrompt(entries, drafts, this.options.discovery);
      modelCalls += 1;
      discoveryCalls += 1;
      const result = await this.provider.completeWithTools(question, [...FILING_TOOLS], {
        maxTokens: 4_000,
        temperature: this.options.temperature,
        tag: `${tag}:discovery`,
      });
      const calls = result.toolCalls ?? [];
      trace.push(
        `${label}discovery: ${
          calls.length === 0 ? '(no tool call)' : calls.map((call) => call.name).join(', ')
        } | ${result.content.trim().replace(/\s+/g, ' ').slice(0, 160)}`,
      );
      for (const call of calls) {
        // **Only `file_comment` is dispatchable here**; the call was offered the filing tools and nothing else, and a
        // name it was not offered is refused rather than run, the same guard the filing round carries.
        if (call.name !== 'file_comment') {
          trace.push(`${label}discovery refused ${call.name}`);
          continue;
        }
        let parsed: unknown = {};
        try {
          parsed = JSON.parse(call.arguments.length > 0 ? call.arguments : '{}');
        } catch {
          recordRefusal(this.options.telemetry, 'review.agent', 'json', 'invalid-json');
          parsed = {};
        }
        const outcome = dispatchTool(
          { name: call.name, arguments: parsed },
          {
            repository,
            round: 0,
            changedPaths: changed,
            takeToolCall: () => ({ ok: true }),
            chargeRead: () => ({ ok: true }),
          },
        );
        for (const comment of outcome.comments) {
          if (discoveryFiled >= this.options.discovery) {
            discoveryCapped += 1;
            continue;
          }
          drafts.push(comment);
          discoveryFiled += 1;
        }
      }
    }

    return {
      budget,
      drafts,
      trace,
      declared,
      modelCalls,
      groups,
      discoveryCalls,
      discoveryFiled,
      discoveryCapped,
    };
  }

  /**
   * **Find the quoted code, or refuse.** A file read is not charged to the model's budget: it is ours, for a purpose the
   * model did not ask for, and hiding it inside the tool budget would make the budget report a number that is not the
   * agent's spend.
   */
  private ground(
    draft: DraftComment,
    repository: ReviewRepository,
    charge: (chars: number) => void,
  ): { span: LocatedSpan } | null {
    const file = repository.readFile(draft.path);
    if (file !== null) {
      charge(file.text.length);
      const span = locateInFile(file, draft.existingCode, draft.startLine);
      if (span !== null) return { span };
    }
    const diff = repository.diffOf(draft.path);
    if (diff !== null) {
      charge(diff.length);
      const span = locateInDiff(diff, draft.existingCode, draft.startLine);
      if (span !== null) return { span };
    }
    return null;
  }

  /**
   * **The precision pass, with the asymmetry the competitor's own prompt spells out**: keeping a wrong comment costs a
   * reader a few seconds, and removing a right one destroys a finding nobody will ever hear about. So the model is asked
   * to remove only what the diff *proves* wrong, and a removal without a named contradicting line is ignored.
   *
   * **The repository is the second witness (R-292).** Three repeats of the ReviewBench slice produced the same false
   * claim twice about an *unchanged* file the comment named, and the old prompt told the filter it could see only the
   * diffs - so it could never contradict it. The filter is now shown the files the comments name or whose symbols they
   * quote, read from the repository under a fixed ceiling, and a cited line must exist in a diff or in that evidence:
   * **a model cannot remove a comment by inventing a quote.**
   */
  private async filterAndRemove(
    comments: ReviewComment[],
    repository: ReviewRepository,
    drops: DropRecord[],
  ): Promise<{
    removed: number;
    evidenceFiles: number;
    evidenceChars: number;
    evidence: FilterEvidenceRecord[];
    filterReport: FilterReport;
  }> {
    const evidence = this.collectFilterEvidence(comments, repository);
    const records: FilterEvidenceRecord[] = evidence.files.map((file) => ({
      path: file.path,
      chars: file.text.length,
      comments: [...file.comments],
    }));
    const base = {
      evidenceFiles: evidence.files.length,
      evidenceChars: evidence.chars,
      evidence: records,
    };
    const noRemoval = (
      status: FilterReport['status'],
      replyChars = 0,
    ): {
      removed: number;
      evidenceFiles: number;
      evidenceChars: number;
      evidence: FilterEvidenceRecord[];
      filterReport: FilterReport;
    } => ({
      removed: 0,
      ...base,
      filterReport: {
        status,
        proposed: 0,
        rejected: 0,
        rejectedQuotes: [],
        removed: 0,
        replyChars,
        removedCitations: [],
      },
    });
    const diffs = [...new Set(comments.map((comment) => comment.path))]
      .map(
        (path) =>
          `<file path="${path}">\n${(repository.diffOf(path) ?? '(not changed)').slice(0, 12_000)}\n</file>`,
      )
      .join('\n\n');
    const evidenceBlock =
      evidence.files.length === 0
        ? ''
        : `\n\n<repository_evidence>\n${evidence.files
            .map(
              (file) =>
                `<file path="${file.path}">\n${numbered({
                  path: file.path,
                  text: file.text,
                  truncated: false,
                  firstLine: 1,
                })}\n</file>`,
            )
            .join('\n\n')}\n</repository_evidence>`;
    const listed = comments
      .map(
        (comment, at) =>
          `${String(at)}. path=${comment.path}\ncontent: ${comment.content}\nquoted:\n${comment.existingCode}`,
      )
      .join('\n\n');
    const prompt = `You are a fact-checker for code review comments. You see the diffs below and, when a comment names a
file or a symbol from elsewhere in the repository, excerpts from those files under <repository_evidence>; the
reviewer saw the whole repository, so anything you cannot see it may well have seen.

Remove a comment only when you can name a line in these diffs or in a repository excerpt that **literally contradicts**
its central claim, or when the code it describes is **not in its own file's diff at all**. Style, low value, "I would
not have raised this", "I cannot verify this" and "the code looks fine" are all reasons to keep it. Keeping a wrong
comment costs a reader a few seconds; removing a right one destroys a finding.

Answer with one JSON object: {"remove": [{"index": 0, "line": "the contradicting diff or repository line"}]}. The line
must be copied from the diffs or an excerpt above; a line that appears in neither is ignored. In <repository_evidence>
each line is prefixed with \`number| \`; quote the code text only, without that prefix. Answer {"remove": []}
when nothing is provably wrong - which is the usual answer.

<diffs>
${diffs}
</diffs>${evidenceBlock}

<comments>
${listed}
</comments>`;
    const lines = filterEvidenceLines(comments, repository, evidence.files);
    let raw: string;
    try {
      const result = await this.provider.complete(prompt, {
        maxTokens: 600,
        temperature: 0,
        tag: `${this.options.tag}:filter`,
      });
      raw = result.content;
    } catch {
      // **A filter that could not run removes nothing**, and says so by leaving the count at zero. The alternative -
      // treating a failed filter as an empty removal list with no record - is the same result with no evidence.
      return noRemoval('failed');
    }
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end <= start) {
      recordRefusal(this.options.telemetry, 'review.agent', 'json', classifyRefusal(raw));
      return noRemoval('unparseable', raw.length);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.slice(start, end + 1));
    } catch {
      recordRefusal(this.options.telemetry, 'review.agent', 'json', classifyRefusal(raw));
      return noRemoval('unparseable', raw.length);
    }
    const list =
      typeof parsed === 'object' &&
      parsed !== null &&
      Array.isArray((parsed as { remove?: unknown }).remove)
        ? (parsed as { remove: unknown[] }).remove
        : [];
    const doomed: Array<{ index: number; line: string }> = [];
    const rejectedQuotes: string[] = [];
    let rejected = 0;
    for (const entry of list) {
      if (typeof entry !== 'object' || entry === null) {
        rejected += 1;
        continue;
      }
      const record = entry as { index?: unknown; line?: unknown };
      const index = typeof record.index === 'number' ? record.index : Number.NaN;
      // **A removal without the contradicting line is not a removal.** That is the whole instruction, enforced here
      // rather than trusted, because the model's default under uncertainty is to agree with the instruction's spirit.
      if (!Number.isInteger(index) || index < 0 || index >= comments.length) {
        rejected += 1;
        continue;
      }
      if (typeof record.line !== 'string' || record.line.trim().length === 0) {
        rejected += 1;
        continue;
      }
      // **And a line that exists nowhere is not evidence.** The filter may quote only a line from the diffs or the
      // repository excerpts it was shown (or the comment's own file); anything else is a fabricated citation.
      if (!quoteIsSupported(record.line, lines)) {
        rejected += 1;
        if (rejectedQuotes.length < 5) rejectedQuotes.push(record.line.trim().slice(0, 80));
        continue;
      }
      doomed.push({ index, line: record.line.trim() });
    }
    for (const { index, line } of doomed) {
      // **No `undefined` check**: `doomed` only holds indices that were bounds-checked against this array above, and a
      // guard that cannot fire is a branch nobody can test and everybody has to read.
      const comment = comments[index]!;
      drops.push({
        path: comment.path,
        reason: 'filtered',
        detail: `the filter named a contradicting line: ${line.slice(0, 120)}`,
        content: comment.content.slice(0, 200),
      });
    }
    const removed = new Set(doomed.map((entry) => entry.index));
    const removedCitations = doomed.slice(0, 5).map((entry) => entry.line.slice(0, 120));
    const survivors = comments.filter((_, at) => !removed.has(at));
    comments.length = 0;
    comments.push(...survivors);
    return {
      removed: removed.size,
      ...base,
      filterReport: {
        status: 'answered',
        proposed: list.length,
        rejected,
        rejectedQuotes,
        removed: removed.size,
        replyChars: raw.length,
        removedCitations,
      },
    };
  }

  /**
   * **The files each comment names, read under a fair budget.** A path mentioned in a comment is resolved against the
   * index (exact, or the longest suffix - `auth.ts` names `packages/.../auth.ts`); a backticked identifier is searched
   * only when it is a plain identifier of at least four characters (a member expression like `r.pattern` belongs to a
   * local variable and names no symbol worth a repository-wide search), and the files of its first hits are taken.
   * Candidates are ranked per comment — paths first, then symbols — and every comment with candidates may take an
   * **equal share of what remains** (capped at its own file and character budget), de-duplicated across comments.
   */
  private collectFilterEvidence(
    comments: ReadonlyArray<ReviewComment>,
    repository: ReviewRepository,
  ): { files: Array<{ path: string; text: string; comments: number[] }>; chars: number } {
    const all = repository.listFiles();
    const resolve = (candidate: string): string[] => {
      const normalized = candidate.replace(/^\.\//, '').replace(/^\/+/, '');
      return all.includes(normalized)
        ? [normalized]
        : all.filter((path) => path.endsWith(`/${normalized}`)).slice(0, 2);
    };
    const candidates = comments.map((comment) => {
      const list: string[] = [];
      const add = (path: string): void => {
        if (!list.includes(path)) list.push(path);
      };
      for (const match of comment.content.matchAll(EVIDENCE_PATH_RE)) {
        for (const path of resolve(match[0])) add(path);
      }
      let symbols = 0;
      for (const match of comment.content.matchAll(EVIDENCE_CODE_SPAN_RE)) {
        if (symbols >= EVIDENCE_SYMBOLS_PER_COMMENT) break;
        const token = match[1]!.trim();
        if (token.length < EVIDENCE_SYMBOL_MIN_LENGTH) continue;
        if (!EVIDENCE_IDENTIFIER_RE.test(token)) continue;
        symbols += 1;
        const outcome = repository.search(token, { limit: 6 });
        const hits = [...new Set(outcome.hits.map((hit) => hit.path))].sort();
        for (const path of hits.slice(0, 2)) add(path);
      }
      return list;
    });

    const files: Array<{ path: string; text: string; comments: number[] }> = [];
    const seen = new Map<string, { path: string; text: string; comments: number[] }>();
    let chars = 0;
    let remaining = candidates.filter((list) => list.length > 0).length;
    for (const [index, list] of candidates.entries()) {
      if (list.length === 0) continue;
      const filesLeft = FILTER_EVIDENCE_MAX_FILES - files.length;
      if (filesLeft <= 0) break;
      // **Fair share of what is left, capped by the per-comment budget.** The last comment in a long list gets the
      // same first slice as the first; an early comment that names nothing keeps its share for the later ones.
      const fileShare = Math.min(
        FILTER_EVIDENCE_PER_COMMENT_FILES,
        Math.max(1, Math.floor(filesLeft / remaining)),
      );
      const charShare = Math.min(
        FILTER_EVIDENCE_PER_COMMENT_CHARS,
        Math.max(1, Math.floor((FILTER_EVIDENCE_MAX_CHARS - chars) / remaining)),
      );
      remaining -= 1;
      let taken = 0;
      let spent = 0;
      for (const path of list) {
        if (taken >= fileShare || spent >= charShare) break;
        const shared = seen.get(path);
        if (shared !== undefined) {
          shared.comments.push(index);
          continue;
        }
        const file = repository.readFile(path);
        if (file === null) continue;
        const budget = Math.min(charShare - spent, FILTER_EVIDENCE_MAX_CHARS - chars);
        const text = file.text.length > budget ? file.text.slice(0, budget) : file.text;
        const entry = { path: file.path, text, comments: [index] };
        seen.set(path, entry);
        files.push(entry);
        chars += text.length;
        spent += text.length;
        taken += 1;
      }
    }
    return { files, chars };
  }

  /** Every changed file gets a status. **`unaccounted` is the one that is a finding about the review itself.** */
  private accountFor(
    changed: ReadonlyArray<string>,
    comments: ReadonlyArray<ReviewComment>,
    declared: ReviewDeclaration | null,
  ): FileAccount[] {
    const reviewed = new Set(declared?.reviewed ?? []);
    const skipped = new Map((declared?.skipped ?? []).map((entry) => [entry.path, entry.reason]));
    const counts = new Map<string, number>();
    for (const comment of comments) counts.set(comment.path, (counts.get(comment.path) ?? 0) + 1);
    return changed.map((path) => {
      const own = counts.get(path) ?? 0;
      const skipReason = skipped.get(path) ?? null;
      if (own > 0) {
        return { path, status: 'commented', comments: own, reason: null };
      }
      if (skipReason !== null) return { path, status: 'skipped', comments: 0, reason: skipReason };
      if (reviewed.has(path)) return { path, status: 'reviewed-clean', comments: 0, reason: null };
      return {
        path,
        status: 'unaccounted',
        comments: 0,
        reason:
          declared === null ? 'the review ended without a declaration' : 'named in neither list',
      };
    });
  }
}

/**
 * Paths a comment can name: a slash-separated path ending in a source extension, with or without a directory.
 * **Deliberately narrow**: a bare word like `middleware.ts` matches by suffix against the index, while a URL or
 * sentence fragment is not a path and is not searched for.
 */
const EVIDENCE_PATH_RE =
  /(?:[\w.@-]+\/)*[\w.@-]+\.(?:[cm]?[jt]sx?|go|py|java|kt|kts|swift|ets|groovy|xml|ya?ml|json)\b/g;
const EVIDENCE_CODE_SPAN_RE = /`([^`\n]{2,80})`/g;
/** **A plain identifier, not a member expression.** `r.pattern` is a local variable's field and says nothing about
 * where the definition lives; searching for it returns every file that happens to loop over a `r`. */
const EVIDENCE_IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/;
const EVIDENCE_SYMBOL_MIN_LENGTH = 4;
const EVIDENCE_SYMBOLS_PER_COMMENT = 4;

/** Normalise one line for comparison: no indentation, no diff prefix, collapsed whitespace. */
function comparableLine(line: string): string {
  return line
    .trim()
    .replace(/^[+-]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every line a filter may legitimately quote: the diffs, the comments' own files and the repository excerpts. */
function filterEvidenceLines(
  comments: ReadonlyArray<ReviewComment>,
  repository: ReviewRepository,
  evidence: ReadonlyArray<{ path: string; text: string }>,
): ReadonlyArray<string> {
  const lines: string[] = [];
  const add = (text: string): void => {
    for (const line of text.split('\n')) {
      const comparable = comparableLine(line);
      if (comparable.length > 0) lines.push(comparable);
    }
  };
  for (const comment of comments) {
    const diff = repository.diffOf(comment.path);
    if (diff !== null) add(diff);
    const file = repository.readFile(comment.path);
    if (file !== null) add(file.text);
  }
  for (const file of evidence) add(file.text);
  return lines;
}

/**
 * **A quote is supported when it is a real line, or part of one.** Four characters is the floor: a single brace or
 * variable name matches any file and would let a model cite nothing. Whitespace is collapsed on both sides so a
 * re-indented quote still matches the line it came from.
 */
function quoteIsSupported(quote: string, lines: ReadonlyArray<string>): boolean {
  const normalized = comparableLine(quote);
  // **A quote copied from the numbered evidence block carries its `  12| ` prefix**; the code text without it is the
  // same line. Both forms are accepted, and neither is accepted when it identifies less than four characters.
  const bare = normalized.replace(/^\d+\|\s?/, '');
  const candidates = bare === normalized ? [normalized] : [normalized, bare];
  return candidates.some(
    (candidate) => candidate.length >= 4 && lines.some((line) => line.includes(candidate)),
  );
}

/** Merge two declarations from two groups. **A file reviewed in either group is reviewed.** */
/** Sum the per-pass budgets into the review's ledger (R-343). **A one-pass review is its own budget**, unchanged in
 * every field; a multi-pass review's refusals name the pass that hit the ceiling, because "rounds spent" is a
 * two-pass figure and "which pass was refused" is not recoverable from the sum. */
function mergePassLedgers(reports: ReadonlyArray<AgentLedger>, passes: number): AgentLedger {
  const first = reports[0];
  if (first === undefined) {
    return {
      rounds: 0,
      toolCalls: 0,
      readChars: 0,
      filesRead: 0,
      searches: 0,
      callLookups: 0,
      callScanFiles: 0,
      callScanChars: 0,
      refusals: [],
    };
  }
  if (passes === 1) return first;
  return {
    rounds: reports.reduce((sum, report) => sum + report.rounds, 0),
    toolCalls: reports.reduce((sum, report) => sum + report.toolCalls, 0),
    readChars: reports.reduce((sum, report) => sum + report.readChars, 0),
    filesRead: reports.reduce((sum, report) => sum + report.filesRead, 0),
    searches: reports.reduce((sum, report) => sum + report.searches, 0),
    callLookups: reports.reduce((sum, report) => sum + report.callLookups, 0),
    callScanFiles: reports.reduce((sum, report) => sum + report.callScanFiles, 0),
    callScanChars: reports.reduce((sum, report) => sum + report.callScanChars, 0),
    refusals: reports.flatMap((report, at) =>
      report.refusals.map((refusal) => ({
        kind: refusal.kind,
        reason: `p${String(at + 1)}: ${refusal.reason}`,
      })),
    ),
  };
}

function mergeDeclarations(
  current: ReviewDeclaration | null,
  next: ReviewDeclaration,
): ReviewDeclaration {
  if (current === null)
    return { reviewed: [...new Set(next.reviewed)], skipped: [...next.skipped] };
  const reviewed = new Set([...current.reviewed, ...next.reviewed]);
  const skipped = new Map(current.skipped.map((entry) => [entry.path, entry.reason]));
  for (const entry of next.skipped)
    if (!skipped.has(entry.path)) skipped.set(entry.path, entry.reason);
  return {
    reviewed: [...reviewed],
    skipped: [...skipped].map(([path, reason]) => ({ path, reason })),
  };
}
