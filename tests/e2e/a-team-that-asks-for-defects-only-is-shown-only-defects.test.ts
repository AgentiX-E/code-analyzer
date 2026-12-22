// @code-analyzer — End-to-end: a team that asks `review pr` for defects only is shown defects only (R-310)
//
// **The user story.** A team has decided its reviewers want the three categories a defect key pays for - `bug`,
// `security`, `performance` - and none of the design, documentation or style remarks. `scripts/martian-decomposition.mjs`
// priced that policy on the committed Martian artifact: the shipped arm posts 429 comments for 83 credited goldens (F1
// 27.57) and the same comments filtered to those three categories post 273 for 75 (F1 33.63). **The measurement existed
// and the product could not be told to run it.** `--emission defects` is that request, and this file drives the real
// `runPrReview --agent` path over a real git checkout with a scripted reviewer that files one finding in each of three
// categories, so the assertion is about comments a reader would receive rather than about a constant.
//
// **What is asserted, and why each one is load-bearing.**
//   - The default run posts all three categories: the profile is a choice and not a change to the shipped default.
//   - `emissionProfile: 'defects'` keeps the `bug` finding and removes the `maintainability` and `documentation` ones.
//   - The report says which profile decided, names the rule, and counts the removals as **outside the profile** rather
//     than beyond a budget that never bound.
//   - The same request through `CODE_ANALYZER_EMISSION_PROFILE` works, an unreadable value falls back to the shipped
//     policy, and a name that is not a profile is refused with the list of names rather than silently posting everything.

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
 * **Three findings on three added lines, one in each of three categories.**
 *
 * `bug` is the category the defects profile keeps; `maintainability` and `documentation` are the two it must leave out.
 * Every quote is copied from the head revision and sits on a line the change added, so the grounding gate keeps all
 * three - the removals this file measures are the profile's and not another device's.
 */
class ThreeCategoryReviewer implements LLMProvider {
  readonly name = 'three-category';
  readonly model = 'three-category-1';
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
                  '`capped` duplicates the magnitude of the limit as a second literal; derive it from the limit so it ' +
                  'cannot drift.',
                existing_code: '    const capped = 1000;',
                category: 'maintainability',
                severity: 'low',
              },
              {
                path: 'src/charge.js',
                content:
                  'The new branch has no JSDoc explaining what a caller receives above the limit.',
                existing_code: '    return capped;',
                category: 'documentation',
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
  const dir = mkdtempSync(join(tmpdir(), 'code-analyzer-emission-e2e-'));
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
    provider: new ThreeCategoryReviewer(),
    ...(emissionProfile === undefined ? {} : { emissionProfile }),
  });
  if (!run.ok) throw new Error(run.error);
  return run.report;
}

describe('`review pr` with a named emission profile runs the policy the corpus priced', () => {
  it('the shipped default still posts every category the reviewer filed', async () => {
    const report = await reviewWith();
    expect(report.findings.map((finding) => finding.category).sort()).toEqual([
      'bug',
      'documentation',
      'maintainability',
    ]);
    expect(report.summary.emissionPolicy?.profile).toBe('shipped');
    expect(report.summary.emissionPolicy?.rule).toBe(
      'drop test, drop path test, require grounded except architecture, budget 12',
    );
  });

  it('`defects` keeps the bug finding and leaves the maintainability and documentation ones out', async () => {
    const report = await reviewWith('defects');
    expect(report.findings.map((finding) => finding.category)).toEqual(['bug']);
    const policy = report.summary.emissionPolicy;
    expect(policy?.profile).toBe('defects');
    expect(policy?.rule).toBe('keep bug+security+performance, budget 12');
    // **Counted as outside the profile**, not as a category refusal and not as a budget cut: neither device removed
    // these two findings.
    expect(policy?.outsideProfile).toBe(2);
    expect(policy?.droppedByCategory).toEqual([]);
    expect(policy?.truncatedByBudget).toBe(0);
    expect(report.summary.truncatedFindings).toBe(2);
  });

  it('says which profile decided and why the two comments are missing', async () => {
    const report = await reviewWith('defects');
    const text = formatPrReviewText(report);
    expect(text).toContain(
      'the defects emission policy (keep bug+security+performance, budget 12)',
    );
    expect(text).toContain("2 outside the profile's categories");
    // **And a shipped report is not relabelled**, because the label is the profile the run resolved.
    const shipped = formatPrReviewText(await reviewWith());
    expect(shipped).not.toContain('defects emission policy');
  });

  it('reads CODE_ANALYZER_EMISSION_PROFILE when no option is given, and the option wins over it', async () => {
    process.env['CODE_ANALYZER_EMISSION_PROFILE'] = 'defects';
    expect((await reviewWith()).findings.map((finding) => finding.category)).toEqual(['bug']);
    // The option wins: an explicit `shipped` over the environment's `defects` posts all three again.
    expect((await reviewWith('shipped')).findings).toHaveLength(3);
  });

  it('ignores an unreadable environment value and keeps the shipped default', async () => {
    for (const value of ['', '   ', 'defect', 'SHIPPED', 'none']) {
      process.env['CODE_ANALYZER_EMISSION_PROFILE'] = value;
      const report = await reviewWith();
      expect(report.summary.emissionPolicy?.profile).toBe('shipped');
      expect(report.findings).toHaveLength(3);
    }
  });

  it('refuses a name that is not a profile with the list of names', async () => {
    const run = await runPrReview({
      repo: pullRequest(),
      targetBranch: 'main',
      sourceBranch: 'feature',
      agent: true,
      provider: new ThreeCategoryReviewer(),
      emissionProfile: 'defect' as unknown as 'defects',
    });
    expect(run.ok).toBe(false);
    if (run.ok) return;
    expect(run.exitCode).toBe(2);
    expect(run.error).toBe(
      '--emission defect is not a profile. Use one of: shipped, defects, focused, local, corroborated',
    );
  });
});

describe('the `--emission` flag on the command a user types', () => {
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
        'defect',
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
      },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(
      '--emission defect is not a profile. Use one of: shipped, defects, focused, local, corroborated',
    );
  });

  it('writes the resolved profile into the JSON report the flag asked for', () => {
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
    // The deterministic lanes run without a model: a report is produced and its policy block names the profile.
    const report = JSON.parse(result.stdout) as {
      summary: { emissionPolicy?: { profile?: string; rule?: string } };
      findings: Array<{ category: string }>;
    };
    expect(report.summary.emissionPolicy?.profile).toBe('defects');
    expect(report.summary.emissionPolicy?.rule).toBe('keep bug+security+performance, budget 12');
    for (const finding of report.findings) {
      expect(['bug', 'security', 'performance']).toContain(finding.category);
    }
  });
});
