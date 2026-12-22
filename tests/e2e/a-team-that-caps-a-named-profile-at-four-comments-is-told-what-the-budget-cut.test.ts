// @code-analyzer — End-to-end: a team that caps a named emission profile at four comments is told what the budget cut (R-311)
//
// **The user story.** A team has chosen the `defects` profile, which keeps `bug`, `security` and `performance`, and
// wants no more than four comments on a pull request. `scripts/martian-decomposition.mjs` priced exactly that arm on
// the committed Martian artifact's selection curve: shipped F1 27.57, defects at twelve 33.63, and the same verdicts
// cut at budget four read **P 34.59 / R 36.99 / F1 35.75** (185 emitted, 64 credited). **A budget is a property of a
// reading, not of a separate hard-coded profile**, so the product takes it as an override on any named profile:
// `--emission defects --emission-budget 4` in the command, `CODE_ANALYZER_EMISSION_BUDGET` in the environment, and the
// `emission_budget` input in the Martian harness.
//
// **What is asserted, and why each one is load-bearing.**
//   - The reviewer files six grounded `bug` findings and two grounded `maintainability` findings in one changed file.
//   - `defects` at budget four keeps four bugs, counts the two maintainability findings as **outside the profile** and
//     two of the six admitted bugs as **beyond the budget** - the two reasons stay apart in the report.
//   - The paragraph a reader sees names both the profile and the effective budget (`keep bug+security+performance,
//     budget 4`) and repeats each count under the reason that actually applied.
//   - The budget is applied to the shipped policy too when only the budget is named, and an explicit `--max-findings`
//     still replaces the whole policy.
//   - `CODE_ANALYZER_EMISSION_BUDGET` works, the option wins over it, a malformed environment value is ignored, and an
//     explicit budget outside 1..64 is refused with exit status 2 before any model is called.
//   - The spawned CLI writes `profile: 'defects'`, `budgetOverride: 4` and the effective rule into the JSON report.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { formatPrReviewText, runPrReview } from '../../packages/cli/src/commands/pr-review.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
  ToolDefinition,
} from '../../packages/intelligence/src/review/llm/provider.js';

const BASE = ['export function charge(total, limit) {', '  return total;', '}'].join('\n');

/** Eleven added lines, each a unique anchor for one grounded finding. */
const HEAD = [
  'export function charge(total, limit) {',
  '  const bound = Number(limit);',
  '  const normalized = bound < 0 ? 0 : bound;',
  '  if (normalized > 1000) {',
  '    const capped = 1000;',
  '    return capped;',
  '  }',
  '  const remainder = total - normalized;',
  '  const adjusted = remainder < 0 ? 0 : remainder;',
  '  const fee = Math.round(adjusted * 0.01);',
  '  const totalWithFee = adjusted + fee;',
  '  const finalAmount = totalWithFee > 0 ? totalWithFee : 0;',
  '  return normalized + finalAmount;',
  '}',
].join('\n');

interface FiledComment {
  readonly existing_code: string;
  readonly content: string;
  readonly category: 'bug' | 'maintainability';
  readonly severity: 'high' | 'low';
}

/** Six grounded bugs and two grounded maintainability remarks, all on lines the change added. */
const COMMENTS: readonly FiledComment[] = [
  {
    existing_code: '  const normalized = bound < 0 ? 0 : bound;',
    content:
      'A negative limit is normalised to zero, so a negative credit limit is charged as if the limit were zero.',
    category: 'bug',
    severity: 'high',
  },
  {
    existing_code: '  if (normalized > 1000) {',
    content:
      'The guard accepts exactly 1000 and then returns the cap for the next value; an account at the limit should not ' +
      'be clamped.',
    category: 'bug',
    severity: 'high',
  },
  {
    existing_code: '    return capped;',
    content:
      'Above 1000 the function returns `capped` (1000) instead of `normalized`, silently discarding the caller limit.',
    category: 'bug',
    severity: 'high',
  },
  {
    existing_code: '  const remainder = total - normalized;',
    content:
      'When `total` is smaller than the limit the remainder is negative, so the added branch later charges a fee on a ' +
      'negative base.',
    category: 'bug',
    severity: 'high',
  },
  {
    existing_code: '  const fee = Math.round(adjusted * 0.01);',
    content:
      'After the branch above, `adjusted` is no longer the original remainder; the fee is computed on the wrong base.',
    category: 'bug',
    severity: 'low',
  },
  {
    existing_code: '  return normalized + finalAmount;',
    content:
      'The final line adds the normalised limit to the remainder and fee, double-counting the limit in the charge.',
    category: 'bug',
    severity: 'low',
  },
  {
    existing_code: '    const capped = 1000;',
    content:
      '`capped` duplicates the magnitude of the limit as a second literal; derive it from the limit.',
    category: 'maintainability',
    severity: 'low',
  },
  {
    existing_code: '  const finalAmount = totalWithFee > 0 ? totalWithFee : 0;',
    content:
      '`finalAmount` restates the clamp that `adjusted` already applied; one clamp is enough.',
    category: 'maintainability',
    severity: 'low',
  },
];

/** Reads the file, files all eight comments in one call, and finishes. */
class EightFindingReviewer implements LLMProvider {
  readonly name = 'eight-finding';
  readonly model = 'eight-finding-1';
  private round = 0;

  async complete(_prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
    return this.result('{"remove": []}');
  }

  async completeWithTools(
    _prompt: string,
    _tools: ToolDefinition[],
    _options?: CompletionOptions,
  ): Promise<CompletionResult> {
    this.round += 1;
    if (this.round === 1) {
      return this.result('Reading the changed file.', [
        { name: 'read_file', arguments: JSON.stringify({ path: 'src/charge.js' }) },
      ]);
    }
    if (this.round === 2) {
      return this.result('Filing what the file shows.', [
        {
          name: 'file_comment',
          arguments: JSON.stringify({
            comments: COMMENTS.map((comment) => ({
              path: 'src/charge.js',
              content: comment.content,
              existing_code: comment.existing_code,
              category: comment.category,
              severity: comment.severity,
            })),
          }),
        },
      ]);
    }
    return this.result('Done.', [
      {
        name: 'task_done',
        arguments: JSON.stringify({ reviewed: ['src/charge.js'], skipped: [] }),
      },
    ]);
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }

  private result(
    content: string,
    calls: ReadonlyArray<{ name: string; arguments: string }> = [],
  ): CompletionResult {
    return {
      content,
      model: this.model,
      createdAt: new Date(0).toISOString(),
      finishReason: calls.length > 0 ? 'tool_calls' : 'stop',
      ...(calls.length === 0
        ? {}
        : {
            toolCalls: calls.map((call, at) => ({
              id: `call-${String(at)}`,
              name: call.name,
              arguments: call.arguments,
            })),
          }),
    };
  }
}

function pullRequest(): string {
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-budget-e2e-'));
  const git = (...args: string[]): void => {
    execFileSync('git', args, {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'fixture',
        GIT_AUTHOR_EMAIL: 'fixture@example.com',
        GIT_COMMITTER_NAME: 'fixture',
        GIT_COMMITTER_EMAIL: 'fixture@example.com',
      },
    });
  };
  git('init', '--initial-branch=main', '--quiet');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'charge.js'), `${BASE}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  git('checkout', '--quiet', '-b', 'feature');
  writeFileSync(join(dir, 'src', 'charge.js'), `${HEAD}\n`, 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'normalise and fee');
  return dir;
}

const savedProfile = process.env['CODE_ANALYZER_EMISSION_PROFILE'];
const savedBudget = process.env['CODE_ANALYZER_EMISSION_BUDGET'];

afterEach(() => {
  if (savedProfile === undefined) delete process.env['CODE_ANALYZER_EMISSION_PROFILE'];
  else process.env['CODE_ANALYZER_EMISSION_PROFILE'] = savedProfile;
  if (savedBudget === undefined) delete process.env['CODE_ANALYZER_EMISSION_BUDGET'];
  else process.env['CODE_ANALYZER_EMISSION_BUDGET'] = savedBudget;
});

interface ReviewChoices {
  readonly emissionProfile?: 'shipped' | 'defects' | 'focused' | 'local';
  readonly emissionBudget?: number;
}

async function reviewWith(choices: ReviewChoices = {}) {
  const run = await runPrReview({
    repo: pullRequest(),
    targetBranch: 'main',
    sourceBranch: 'feature',
    agent: true,
    provider: new EightFindingReviewer(),
    // **The per-file cap belongs to the reviewer and not to the emission policy.** The shipped default keeps three
    // findings per file; the question here is what the policy does with eight readings, so the reader is allowed to
    // file them.
    maxFindingsPerFile: 8,
    ...(choices.emissionProfile === undefined ? {} : { emissionProfile: choices.emissionProfile }),
    ...(choices.emissionBudget === undefined ? {} : { emissionBudget: choices.emissionBudget }),
  });
  if (!run.ok) throw new Error(run.error);
  return run.report;
}

describe('`review pr` applies a caller-chosen budget after the named profile', () => {
  it('keeps four of the six defects and counts the two outside the profile and the two beyond the budget apart', async () => {
    const report = await reviewWith({ emissionProfile: 'defects', emissionBudget: 4 });
    expect(report.findings).toHaveLength(4);
    expect(report.findings.every((finding) => finding.category === 'bug')).toBe(true);
    const policy = report.summary.emissionPolicy;
    expect(policy?.profile).toBe('defects');
    expect(policy?.budgetOverride).toBe(4);
    expect(policy?.rule).toBe('keep bug+security+performance, budget 4');
    // **Two reasons, two counts**: the profile never asked for the maintainability remarks, and the budget refused
    // two of the six bugs it did admit.
    expect(policy?.outsideProfile).toBe(2);
    expect(policy?.truncatedByBudget).toBe(2);
    expect(policy?.droppedByCategory).toEqual([]);
    expect(report.summary.truncatedFindings).toBe(4);
  });

  it('names the effective rule and both reasons in the sentence a reader sees', async () => {
    const report = await reviewWith({ emissionProfile: 'defects', emissionBudget: 4 });
    const text = formatPrReviewText(report);
    expect(text).toContain('the defects emission policy (keep bug+security+performance, budget 4)');
    expect(text).toContain("2 outside the profile's categories");
    expect(text).toContain('and 2 beyond the per-pull-request budget');
  });

  it('applies the budget to the shipped policy when only the budget is named', async () => {
    const report = await reviewWith({ emissionBudget: 4 });
    expect(report.findings).toHaveLength(4);
    const policy = report.summary.emissionPolicy;
    expect(policy?.profile).toBe('shipped');
    expect(policy?.budgetOverride).toBe(4);
    expect(policy?.rule).toBe(
      'drop test, drop path test, require grounded except architecture, budget 4',
    );
    expect(policy?.truncatedByBudget).toBe(4);
    expect(policy?.outsideProfile).toBe(0);
  });

  it('reads CODE_ANALYZER_EMISSION_BUDGET when no option is given, and the option wins over it', async () => {
    process.env['CODE_ANALYZER_EMISSION_BUDGET'] = '4';
    const fromEnvironment = await reviewWith({ emissionProfile: 'defects' });
    expect(fromEnvironment.findings).toHaveLength(4);
    expect(fromEnvironment.summary.emissionPolicy?.budgetOverride).toBe(4);
    expect(fromEnvironment.summary.emissionPolicy?.rule).toBe(
      'keep bug+security+performance, budget 4',
    );
    // The option wins: six is enough for every admitted defect, so all six are kept and none is cut.
    const fromOption = await reviewWith({ emissionProfile: 'defects', emissionBudget: 6 });
    expect(fromOption.findings).toHaveLength(6);
    expect(fromOption.summary.emissionPolicy?.budgetOverride).toBe(6);
    expect(fromOption.summary.emissionPolicy?.truncatedByBudget).toBe(0);
  });

  it('ignores a budget environment value that is not a whole number from 1 to 64', async () => {
    for (const value of ['', '   ', '0', '65', '4.5', 'four', '-1']) {
      process.env['CODE_ANALYZER_EMISSION_BUDGET'] = value;
      const report = await reviewWith({ emissionProfile: 'defects' });
      expect(report.findings).toHaveLength(6);
      expect(report.summary.emissionPolicy?.rule).toBe('keep bug+security+performance, budget 12');
      expect(report.summary.emissionPolicy?.budgetOverride).toBeUndefined();
    }
  });

  it('refuses an explicit budget outside 1..64 before any model is called', async () => {
    for (const bad of [0, 65, 2.5]) {
      const run = await runPrReview({
        repo: pullRequest(),
        targetBranch: 'main',
        sourceBranch: 'feature',
        agent: true,
        provider: new EightFindingReviewer(),
        emissionProfile: 'defects',
        emissionBudget: bad,
      });
      expect(run.ok).toBe(false);
      if (run.ok) return;
      expect(run.exitCode).toBe(2);
      expect(run.error).toBe(
        `--emission-budget ${String(bad)} is not a budget. Use a whole number from 1 to 64`,
      );
    }
  });

  it('leaves an explicit --max-findings in charge of the whole policy, as before', async () => {
    const report = await reviewWith({ emissionProfile: 'defects', emissionBudget: 4 });
    expect(report.summary.emissionPolicy).toBeDefined();
    const capped = await runPrReview({
      repo: pullRequest(),
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider: new EightFindingReviewer(),
      maxFindingsPerFile: 8,
      emissionProfile: 'defects',
      emissionBudget: 4,
      maxFindings: 2,
    });
    if (!capped.ok) throw new Error(capped.error);
    expect(capped.report.findings).toHaveLength(2);
    expect(capped.report.summary.emissionPolicy).toBeUndefined();
  });
});

describe('the `--emission-budget` flag on the command a user types', () => {
  const ROOT = join(__dirname, '..', '..');
  const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');

  function cleanEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      TSX_TSCONFIG_PATH: 'tsconfig.tests.json',
    };
    delete env['CODE_ANALYZER_EMISSION_PROFILE'];
    delete env['CODE_ANALYZER_EMISSION_BUDGET'];
    return env;
  }

  it('writes the effective rule and the override into the JSON report the flags asked for', () => {
    const result = spawnSync(
      TSX,
      [
        'packages/cli/src/index.ts',
        'review',
        'pr',
        '--repo',
        pullRequest(),
        '--target-branch',
        'main',
        '--source-branch',
        'feature',
        '--emission',
        'defects',
        '--emission-budget',
        '4',
        '--severity',
        'info',
        '--format',
        'json',
      ],
      { cwd: ROOT, encoding: 'utf8', env: cleanEnv() },
    );
    const report = JSON.parse(result.stdout) as {
      summary: {
        emissionPolicy?: { profile?: string; rule?: string; budgetOverride?: number };
      };
      findings: Array<{ category: string }>;
    };
    expect(report.summary.emissionPolicy?.profile).toBe('defects');
    expect(report.summary.emissionPolicy?.budgetOverride).toBe(4);
    expect(report.summary.emissionPolicy?.rule).toBe('keep bug+security+performance, budget 4');
    for (const finding of report.findings) {
      expect(['bug', 'security', 'performance']).toContain(finding.category);
    }
  });

  it('refuses a budget that is not a whole number from 1 to 64, exit 2 with the sentence', () => {
    for (const raw of ['0', '65', 'four']) {
      const result = spawnSync(
        TSX,
        [
          'packages/cli/src/index.ts',
          'review',
          'pr',
          '--repo',
          pullRequest(),
          '--target-branch',
          'main',
          '--source-branch',
          'feature',
          '--emission-budget',
          raw,
        ],
        { cwd: ROOT, encoding: 'utf8', env: cleanEnv() },
      );
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(
        `--emission-budget ${raw} is not a budget. Use a whole number from 1 to 64`,
      );
    }
  });
});
