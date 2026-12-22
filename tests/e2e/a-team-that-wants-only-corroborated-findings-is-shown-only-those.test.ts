// @code-analyzer — End-to-end: a team that wants only corroborated findings is shown only those (R-313)
//
// **The user story.** A team has seen the Martian same-LLM rows (R-312: 489 comments, 99 credited goldens, F1 29.91 %)
// and decided it would rather read fewer comments if each one was reached by at least two independent findings: the
// offline re-cut of that run's own verdicts prices `agreement >= 2` at **F1 41.45 % all / 41.50 % Core** with 242
// comments against 29.91 % / 28.44 % with 489. `--emission corroborated` is that request.
//
// **How the concurrence is produced here, for real.** `ReviewAgent` absorbs a duplicate draft filed at the same path,
// line and category and records how many drafts the kept comment absorbed as `agreement`; `agentFindings` carries that
// number into the report finding, and `applyShippedPolicy` hands it to the policy. This file drives the real
// `runPrReview --agent` path over a real git checkout with a scripted reviewer that files two drafts for one defect and
// one lone draft for a second, so the assertion is about comments a reader would receive rather than about a constant.
//
// **What is asserted, and why each one is load-bearing.**
//   - The default run posts both distinct findings: the profile is a choice, not a change to the shipped default.
//   - `emissionProfile: 'corroborated'` keeps the finding two drafts agreed on and removes the lone one, counts it as
//     `droppedUncorroborated` (not beyond a budget that never bound), and prints the rule and the reason.
//   - A report whose findings record no agreement at all - the deterministic lanes, no model - keeps everything and
//     names the step inapplicable rather than emptying the report.
//   - The same request through `CODE_ANALYZER_EMISSION_PROFILE` works, the option wins over it, and a name that is not
//     a profile exits 2 with the list of names including `corroborated`.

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

const BASE = [
  'export function charge(total, limit) {',
  '  const bound = Number(limit);',
  '  if (Number.isNaN(bound)) {',
  '    return 0;',
  '  }',
  '  return total;',
  '}',
].join('\n');

const HEAD = [
  'export function charge(total, limit) {',
  '  const bound = Number(limit);',
  '  if (Number.isNaN(bound)) {',
  '    return 0;',
  '  }',
  '  if (bound > 1000) {',
  '    const capped = 1000;',
  '    return capped;',
  '  }',
  '  return total;',
  '}',
].join('\n');

/**
 * **Two drafts for one defect and one lone draft for a second.**
 *
 * The two `bug` drafts quote the same added line with the same category, so the reviewer absorbs the second into the
 * first and the kept comment records `agreement: 2`. The `maintainability` draft quotes a different added line and is a
 * single reviewer's remark, kept by the shipped policy and removed by the corroborated one. Every quote is copied from
 * the head revision and sits on a line the change added, so the grounding gate keeps all of them.
 */
class CorroboratedReviewer implements LLMProvider {
  readonly name = 'corroborated';
  readonly model = 'corroborated-1';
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
            comments: [
              {
                path: 'src/charge.js',
                content:
                  'The `bound > 1000` guard returns `capped`, which is `1000` here, so a caller at 5000 is charged ' +
                  '1000 instead of its own bound. Return `bound` after clamping.',
                existing_code: '  if (bound > 1000) {',
                category: 'bug',
                severity: 'high',
              },
              {
                path: 'src/charge.js',
                content:
                  'A caller with a limit of 5000 receives 1000 because the branch discards `bound` and returns the ' +
                  'literal `capped`; clamp to `bound` instead.',
                existing_code: '  if (bound > 1000) {',
                category: 'bug',
                severity: 'high',
              },
              {
                path: 'src/charge.js',
                content:
                  '`capped` duplicates the magnitude of the limit as a second literal; derive it from the limit so it ' +
                  'cannot drift.',
                existing_code: '    const capped = 1000;',
                category: 'maintainability',
                severity: 'low',
              },
            ],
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
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-corroborated-e2e-'));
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
  git('commit', '--quiet', '-m', 'clamp above the limit');
  return dir;
}

const savedProfile = process.env['CODE_ANALYZER_EMISSION_PROFILE'];

afterEach(() => {
  if (savedProfile === undefined) delete process.env['CODE_ANALYZER_EMISSION_PROFILE'];
  else process.env['CODE_ANALYZER_EMISSION_PROFILE'] = savedProfile;
});

async function reviewWith(
  emissionProfile?: 'shipped' | 'defects' | 'focused' | 'local' | 'corroborated',
) {
  const run = await runPrReview({
    repo: pullRequest(),
    targetBranch: 'main',
    sourceBranch: 'feature',
    agent: true,
    provider: new CorroboratedReviewer(),
    ...(emissionProfile === undefined ? {} : { emissionProfile }),
  });
  if (!run.ok) throw new Error(run.error);
  return run.report;
}

describe('`review pr` with the corroborated profile runs the gate the Martian matrix priced', () => {
  it('the shipped default still posts both distinct findings, and carries the agreement count on the agreed one', async () => {
    const report = await reviewWith();
    expect(report.findings).toHaveLength(2);
    const agreed = report.findings.find((finding) => finding.category === 'bug');
    const lone = report.findings.find((finding) => finding.category === 'maintainability');
    expect(agreed?.agreement).toBe(2);
    expect(lone?.agreement).toBeUndefined();
    expect(report.summary.emissionPolicy?.profile).toBe('shipped');
    expect(report.summary.emissionPolicy?.rule).toBe(
      'drop test, drop path test, require grounded except architecture, budget 12',
    );
  });

  it('`corroborated` keeps only the finding two drafts agreed on and counts the lone one apart', async () => {
    const report = await reviewWith('corroborated');
    expect(report.findings.map((finding) => finding.category)).toEqual(['bug']);
    expect(report.findings[0]?.agreement).toBe(2);
    const policy = report.summary.emissionPolicy;
    expect(policy?.profile).toBe('corroborated');
    expect(policy?.rule).toBe('require agreement 2, budget 12');
    // **Counted as uncorroborated**, not as a category refusal and not as a budget cut: neither device removed it.
    expect(policy?.droppedUncorroborated).toBe(1);
    expect(policy?.droppedByCategory).toEqual([]);
    expect(policy?.truncatedByBudget).toBe(0);
    expect(policy?.inapplicable).toBeUndefined();
    expect(report.summary.truncatedFindings).toBe(1);
  });

  it('says which profile decided and why the lone comment is missing', async () => {
    const report = await reviewWith('corroborated');
    const text = formatPrReviewText(report);
    expect(text).toContain('the corroborated emission policy (require agreement 2, budget 12)');
    expect(text).toContain('1 without a second reviewer');
    // **And a shipped report is not relabelled**, because the label is the profile the run resolved.
    const shipped = formatPrReviewText(await reviewWith());
    expect(shipped).not.toContain('corroborated emission policy');
  });

  it('reads CODE_ANALYZER_EMISSION_PROFILE when no option is given, and the option wins over it', async () => {
    process.env['CODE_ANALYZER_EMISSION_PROFILE'] = 'corroborated';
    expect((await reviewWith()).findings.map((finding) => finding.category)).toEqual(['bug']);
    // The option wins: an explicit `shipped` over the environment's `corroborated` posts both again.
    expect((await reviewWith('shipped')).findings).toHaveLength(2);
  });

  it('ignores an unreadable environment value and keeps the shipped default', async () => {
    for (const value of ['', '   ', 'corroborate', 'CORROBORATED', 'none']) {
      process.env['CODE_ANALYZER_EMISSION_PROFILE'] = value;
      const report = await reviewWith();
      expect(report.summary.emissionPolicy?.profile).toBe('shipped');
      expect(report.findings).toHaveLength(2);
    }
  });

  it('refuses a name that is not a profile with the list of names', async () => {
    const run = await runPrReview({
      repo: pullRequest(),
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider: new CorroboratedReviewer(),
      emissionProfile: 'corroborate' as unknown as 'corroborated',
    });
    expect(run.ok).toBe(false);
    if (run.ok) return;
    expect(run.exitCode).toBe(2);
    expect(run.error).toBe(
      '--emission corroborate is not a profile. Use one of: shipped, defects, focused, local, corroborated',
    );
  });
});

describe('the `--emission corroborated` flag on the command a user types', () => {
  const ROOT = join(__dirname, '..', '..');
  const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');

  it('refuses a name that is not a profile before anything is reviewed, exit 2 with the names', () => {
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
        'corroborate',
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
      },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(
      '--emission corroborate is not a profile. Use one of: shipped, defects, focused, local, corroborated',
    );
  });

  it('writes the resolved profile into the JSON report, and names the agreement step inapplicable without a model', () => {
    // **The deterministic lanes record no agreement** - no second producer agrees on anything there - so the step is
    // inapplicable, keeps every comment the lanes wrote, and says so in the report rather than removing them all.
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
        'corroborated',
        '--severity',
        'info',
        '--format',
        'json',
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
      },
    );
    const report = JSON.parse(result.stdout) as {
      summary: {
        emissionPolicy?: {
          profile?: string;
          rule?: string;
          droppedUncorroborated?: number;
          inapplicable?: Array<{ step: string; reason: string }>;
        };
      };
      findings: Array<{ category: string }>;
    };
    expect(report.summary.emissionPolicy?.profile).toBe('corroborated');
    expect(report.summary.emissionPolicy?.rule).toBe('require agreement 2, budget 12');
    expect(report.summary.emissionPolicy?.droppedUncorroborated).toBe(0);
    expect(report.summary.emissionPolicy?.inapplicable).toEqual([
      {
        step: 'require-agreement',
        reason: 'no finding in this report records how many reviewers concurred',
      },
    ]);
  });
});
