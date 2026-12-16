// @code-analyzer/intelligence — ReviewBench contract tests (R-288)
//
// The fixture is a verbatim excerpt from review-bench/ReviewBench at a pinned commit: two test-set tasks, their
// manifest entries, and one full golden file. The rejection cases pin the contract's fail-closed rules.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  REVIEWBENCH_PROTOCOL_VERSION,
  ReviewBenchProtocolError,
  assertReviewBenchSubmission,
  composeReviewBenchMessage,
  parseReviewBenchGolden,
  parseReviewBenchOptionalPositiveInt,
  parseReviewBenchTasks,
  parseReviewBenchTasksJson,
  reviewBenchFindingErrors,
  reviewBenchPathErrors,
  reviewBenchPrKey,
  reviewBenchSubmissionErrors,
  reviewBenchSubmissionFromFindings,
  splitUnifiedDiffByFile,
  summarizeReviewBenchGoldens,
  summarizeReviewBenchTasks,
} from '@code-analyzer/intelligence';
import type {
  ReviewBenchGoldenFile,
  ReviewBenchSubmission,
  ReviewBenchTask,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const fixture = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'reviewbench', 'corpus-sample.json'), 'utf-8'),
) as {
  version: string;
  provenance: { commit: string; tarballSha256: string; license: string };
  testTasks: unknown[];
  manifest: unknown[];
  golden: unknown;
};

const testTasks = parseReviewBenchTasks(fixture.testTasks);
const golden = parseReviewBenchGolden(fixture.golden);
const task = testTasks[0] as ReviewBenchTask;

function taskWith(overrides: Record<string, unknown>): unknown {
  return { ...(fixture.testTasks[0] as Record<string, unknown>), ...overrides };
}

function rejection(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ReviewBenchProtocolError);
    return (error as Error).message;
  }
  throw new Error('expected the call to throw ReviewBenchProtocolError');
}

const validSubmission: ReviewBenchSubmission = {
  pr: {
    repo: task.repo,
    pr_number: task.pr_number,
    base: task.base,
    head: task.head,
  },
  agent: 'code-analyzer',
  findings: [
    {
      file: 'src/index.ts',
      start_line: 10,
      end_line: 12,
      message: 'The cache is updated without holding the mutex.',
      producer: 'code-analyzer',
    },
  ],
};

describe('ReviewBench protocol: corpus input', () => {
  it('pins the published protocol version and fixture provenance', () => {
    expect(REVIEWBENCH_PROTOCOL_VERSION).toBe('1.0');
    expect(fixture.version).toBe('1.0');
    expect(fixture.provenance.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(fixture.provenance.tarballSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(fixture.provenance.license).toBe('MIT');
  });

  it('parses the real test-set tasks and derives the published golden key', () => {
    expect(testTasks).toHaveLength(2);
    expect(testTasks.map((entry) => entry.language)).toEqual(['TypeScript', 'Python']);
    expect(reviewBenchPrKey(task)).toBe('PierreJanineh_TechDebtMCP_135-16a54f0f');
    expect(reviewBenchPrKey(task)).toBe(golden.pr_key);
    expect(parseReviewBenchTasks(fixture.manifest)).toHaveLength(2);
    expect(parseReviewBenchTasksJson(JSON.stringify(fixture.testTasks))).toEqual(testTasks);
  });

  it('refuses non-JSON text, non-arrays, empty lists and malformed entries with named errors', () => {
    expect(rejection(() => parseReviewBenchTasksJson('{not json'))).toContain('not valid JSON');
    expect(rejection(() => parseReviewBenchTasks({}))).toContain('must be a JSON array');
    expect(rejection(() => parseReviewBenchTasks([]))).toContain('must not be empty');
    expect(rejection(() => parseReviewBenchTasks(['x']))).toContain('tasks[0] must be an object');
    expect(
      rejection(() => parseReviewBenchTasks([taskWith({ repo: 'https://gitlab.com/a/b' })])),
    ).toContain('repo must be a GitHub repository URL');
    expect(rejection(() => parseReviewBenchTasks([taskWith({ pr_number: 0 })]))).toContain(
      'pr_number must be a positive integer',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ pr_number: 1.5 })]))).toContain(
      'pr_number must be a positive integer',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ base: 'abc' })]))).toContain(
      'base must be a 40-character lowercase SHA',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ head: 'A'.repeat(40) })]))).toContain(
      'head must be a 40-character lowercase SHA',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ nwo: 'someone/else' })]))).toContain(
      "nwo must name the repository URL's owner/name",
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ title: '  ' })]))).toContain(
      'title must be a non-empty string',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ body: 7 })]))).toContain(
      'body must be a string',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ language: null })]))).toContain(
      'language must be a string',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ pr_url: 4 })]))).toContain(
      'pr_url must be a string',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ files_changed: -1 })]))).toContain(
      'files_changed must be a non-negative integer',
    );
    expect(rejection(() => parseReviewBenchTasks([taskWith({ lines_added: '3' })]))).toContain(
      'lines_added must be a non-negative integer',
    );
    expect(
      rejection(() => parseReviewBenchTasks([fixture.testTasks[0], fixture.testTasks[0]])),
    ).toContain('duplicate ReviewBench task');
  });

  it('summarizes tasks deterministically and handles optional numeric fields', () => {
    expect(summarizeReviewBenchTasks(testTasks)).toEqual({
      prs: 2,
      repos: 2,
      languages: { Python: 1, TypeScript: 1 },
      filesChanged: 3,
      linesAdded: 47,
      linesRemoved: 1,
    });
    expect(
      summarizeReviewBenchTasks([
        {
          repo: 'https://github.com/acme/solo',
          pr_number: 1,
          base: 'a'.repeat(40),
          head: 'b'.repeat(40),
          nwo: 'acme/solo',
          title: 't',
        },
      ]),
    ).toEqual({
      prs: 1,
      repos: 1,
      languages: { unknown: 1 },
      filesChanged: 0,
      linesAdded: 0,
      linesRemoved: 0,
    });
    expect(summarizeReviewBenchTasks([]).prs).toBe(0);
  });
});

describe('ReviewBench protocol: golden files', () => {
  it('parses the real golden file and summarizes verdicts, severities, categories and producers', () => {
    expect(golden.pr_key).toBe('PierreJanineh_TechDebtMCP_135-16a54f0f');
    expect(golden.pr.pr_number).toBe(135);
    expect(golden.findings).toHaveLength(19);
    const summary = summarizeReviewBenchGoldens([golden]);
    expect(summary.files).toBe(1);
    expect(summary.findings).toBe(19);
    expect(summary.byVerdict).toEqual({ fp: 10, tp: 9 });
    expect(summary.bySeverity).toEqual({ high: 1, low: 14, medium: 4 });
    expect(summary.byCategory).toEqual({
      'api-architecture': 1,
      correctness: 5,
      documentation: 1,
      maintainability: 4,
      reliability: 1,
      security: 5,
      testing: 2,
    });
    expect(summary.byProducer).toEqual({
      'ccr:gpt-5.5[ReasoningEffort=medium]': 1,
      'deterministic_tool:semgrep': 2,
      'llm_review:claude-sonnet-4.6': 7,
      'llm_review:gemini-2.5-pro': 4,
      'llm_review:gpt-4o': 5,
    });
    expect(summary.findingsPerFile).toEqual({ min: 19, median: 19, max: 19 });
  });

  it('summarizes unlabelled findings, empty sets and even-sized sets deterministically', () => {
    const bare: ReviewBenchGoldenFile = {
      pr_key: 'acme_proj_1-aaaaaaaa',
      pr: {
        repo: 'https://github.com/acme/proj',
        pr_number: 1,
        base: 'a'.repeat(40),
        head: 'b'.repeat(40),
      },
      findings: [
        {
          file: 'src/a.ts',
          start_line: 1,
          end_line: 1,
          message: 'm',
          producer: 'acme-bot',
        },
      ],
    };
    expect(summarizeReviewBenchGoldens([bare]).byVerdict).toEqual({ unlabelled: 1 });
    expect(summarizeReviewBenchGoldens([bare]).bySeverity).toEqual({ unlabelled: 1 });
    expect(summarizeReviewBenchGoldens([bare]).byCategory).toEqual({ unlabelled: 1 });
    expect(summarizeReviewBenchGoldens([bare]).byProducer).toEqual({ 'acme-bot': 1 });
    const empty: ReviewBenchGoldenFile = { ...bare, findings: [] };
    expect(summarizeReviewBenchGoldens([empty, bare]).findingsPerFile).toEqual({
      min: 0,
      median: 0,
      max: 1,
    });
    expect(summarizeReviewBenchGoldens([]).findingsPerFile).toEqual({ min: 0, median: 0, max: 0 });
  });

  it('refuses malformed golden files with named errors', () => {
    expect(rejection(() => parseReviewBenchGolden(null))).toContain('must be an object');
    expect(rejection(() => parseReviewBenchGolden({ pr_key: '', pr: {}, findings: [] }))).toContain(
      'pr_key must be a non-empty string',
    );
    expect(
      rejection(() => parseReviewBenchGolden({ pr_key: 'k', pr: null, findings: [] })),
    ).toContain('k.pr must be an object');
    expect(
      rejection(() =>
        parseReviewBenchGolden({
          pr_key: 'k',
          pr: { repo: 'https://github.com/acme/p', pr_number: 1, base: 'x', head: 'y' },
          findings: [],
        }),
      ),
    ).toContain('pr.base must be a 40-character lowercase SHA');
    expect(
      rejection(() =>
        parseReviewBenchGolden({
          pr_key: 'k',
          pr: {
            repo: 'https://github.com/acme/p',
            pr_number: 1,
            base: 'a'.repeat(40),
            head: 'b'.repeat(40),
          },
          findings: {},
        }),
      ),
    ).toContain('k.findings must be an array');
    const goldenWithPr = (pr: Record<string, unknown>): unknown => ({
      pr_key: 'k',
      pr: {
        repo: 'https://github.com/acme/p',
        pr_number: 1,
        base: 'a'.repeat(40),
        head: 'b'.repeat(40),
        ...pr,
      },
      findings: [],
    });
    expect(
      rejection(() => parseReviewBenchGolden(goldenWithPr({ repo: 'https://gitlab.com/a/b' }))),
    ).toContain('k.pr.repo must be a GitHub repository URL');
    expect(rejection(() => parseReviewBenchGolden(goldenWithPr({ pr_number: 0 })))).toContain(
      'k.pr.pr_number must be a positive integer',
    );
    expect(rejection(() => parseReviewBenchGolden(goldenWithPr({ head: 'short' })))).toContain(
      'k.pr.head must be a 40-character lowercase SHA',
    );

    const finding = {
      file: 'src/a.ts',
      start_line: 1,
      end_line: 1,
      message: 'm',
      producer: 'p',
    };
    const wrap = (overrides: Record<string, unknown>): unknown => ({
      pr_key: 'k',
      pr: {
        repo: 'https://github.com/acme/p',
        pr_number: 1,
        base: 'a'.repeat(40),
        head: 'b'.repeat(40),
      },
      findings: [{ ...finding, ...overrides }],
    });
    expect(rejection(() => parseReviewBenchGolden(wrap({ tp_fp: 'maybe' })))).toContain(
      'k.findings[0].tp_fp must be "tp" or "fp"',
    );
    expect(rejection(() => parseReviewBenchGolden(wrap({ severity: 2 })))).toContain(
      'k.findings[0].severity must be a string',
    );
    expect(rejection(() => parseReviewBenchGolden(wrap({ category: 2 })))).toContain(
      'k.findings[0].category must be a string',
    );
    expect(rejection(() => parseReviewBenchGolden(wrap({ producer: 2 })))).toContain(
      'k: findings[0].producer must be a non-empty string',
    );
    expect(rejection(() => parseReviewBenchGolden(wrap({ file: '../x.ts' })))).toContain(
      'must not contain empty, . or .. segments',
    );
    expect(parseReviewBenchGolden(wrap({})).findings[0]).toEqual(finding);
  });
});

describe('ReviewBench protocol: submission validation', () => {
  it('accepts the contract-shaped submission and refuses each identity mismatch', () => {
    expect(reviewBenchSubmissionErrors(validSubmission, task)).toEqual([]);
    expect(() => assertReviewBenchSubmission(validSubmission, task)).not.toThrow();

    const withoutPr: Record<string, unknown> = { ...validSubmission, pr: undefined };
    expect(reviewBenchSubmissionErrors(withoutPr, task)).toEqual([
      'submission.pr must be an object',
    ]);
    expect(
      reviewBenchSubmissionErrors(
        { ...validSubmission, pr: { ...validSubmission.pr, repo: 'x' } },
        task,
      ),
    ).toEqual(['submission.pr.repo must equal the task repository URL']);
    expect(
      reviewBenchSubmissionErrors(
        { ...validSubmission, pr: { ...validSubmission.pr, pr_number: 2 } },
        task,
      ),
    ).toEqual(['submission.pr.pr_number must equal the task PR number']);
    expect(
      reviewBenchSubmissionErrors(
        { ...validSubmission, pr: { ...validSubmission.pr, base: 'c'.repeat(40) } },
        task,
      ),
    ).toEqual(['submission.pr.base must equal the task base SHA']);
    expect(
      reviewBenchSubmissionErrors(
        { ...validSubmission, pr: { ...validSubmission.pr, head: 'd'.repeat(40) } },
        task,
      ),
    ).toEqual(['submission.pr.head must equal the task head SHA']);
  });

  it('refuses malformed top-level fields, findings and usage blocks', () => {
    expect(reviewBenchSubmissionErrors('nope', task)).toEqual(['submission must be an object']);
    expect(reviewBenchSubmissionErrors({ ...validSubmission, agent: '  ' }, task)).toEqual([
      'submission.agent must be a non-empty string',
    ]);
    expect(reviewBenchSubmissionErrors({ ...validSubmission, findings: {} }, task)).toEqual([
      'submission.findings must be an array',
    ]);
    expect(
      reviewBenchSubmissionErrors(
        { ...validSubmission, findings: [{ ...validSubmission.findings[0], start_line: 0 }, null] },
        task,
      ),
    ).toEqual([
      'findings[0].start_line must be a positive integer',
      'findings[1] must be an object',
    ]);
    expect(reviewBenchSubmissionErrors({ ...validSubmission, usage: 'free' }, task)).toEqual([
      'submission.usage must be an object when present',
    ]);
    expect(
      reviewBenchSubmissionErrors(
        {
          ...validSubmission,
          usage: { time_in_ms: -1, cost_usd: Infinity, total_tokens: 5, mystery: 1 },
        },
        task,
      ),
    ).toEqual([
      'submission.usage.time_in_ms must be a non-negative number',
      'submission.usage.cost_usd must be a non-negative number',
      'submission.usage.mystery is not a supported usage field',
    ]);
    expect(
      reviewBenchSubmissionErrors(
        { ...validSubmission, usage: { prompt_tokens: 1, cost_usd: 0.25, time_in_ms: 10 } },
        task,
      ),
    ).toEqual([]);
  });

  it('refuses every path, line, message and producer violation with field-qualified messages', () => {
    expect(reviewBenchPathErrors('', 'file')).toEqual([
      'file must be a non-empty repository-relative path',
    ]);
    expect(reviewBenchPathErrors(7, 'file')).toEqual([
      'file must be a non-empty repository-relative path',
    ]);
    expect(reviewBenchPathErrors(' src/a.ts', 'file')).toEqual([
      'file must not carry surrounding whitespace',
    ]);
    expect(reviewBenchPathErrors('/etc/passwd', 'file')).toEqual([
      'file must be relative, not absolute',
      'file must not contain empty, . or .. segments',
    ]);
    expect(reviewBenchPathErrors('src\\a.ts', 'file')).toEqual(['file must use forward slashes']);
    expect(reviewBenchPathErrors('./src/a.ts', 'file')).toEqual([
      'file must not start with ./',
      'file must not contain empty, . or .. segments',
    ]);
    expect(reviewBenchPathErrors('src/../a.ts', 'file')).toEqual([
      'file must not contain empty, . or .. segments',
    ]);
    expect(reviewBenchPathErrors('src/a.ts', 'file')).toEqual([]);

    const finding = validSubmission.findings[0] as unknown as Record<string, unknown>;
    expect(reviewBenchFindingErrors(validSubmission.findings[0], 0)).toEqual([]);
    expect(reviewBenchFindingErrors(validSubmission.findings[0], 2)).toEqual([]);
    expect(reviewBenchFindingErrors({ ...finding, end_line: 0 }, 0)).toEqual([
      'findings[0].end_line must be a positive integer',
    ]);
    expect(reviewBenchFindingErrors({ ...finding, start_line: 1.2 }, 0)).toEqual([
      'findings[0].start_line must be a positive integer',
    ]);
    expect(reviewBenchFindingErrors({ ...finding, start_line: 20, end_line: 10 }, 0)).toEqual([
      'findings[0].end_line must be greater than or equal to start_line',
    ]);
    expect(reviewBenchFindingErrors({ ...finding, message: ' ' }, 0)).toEqual([
      'findings[0].message must be a non-empty string',
    ]);
    expect(reviewBenchFindingErrors({ ...finding, producer: '' }, 0)).toEqual([
      'findings[0].producer must be a non-empty string',
    ]);
    expect(reviewBenchFindingErrors({ ...finding, file: 'src\\a.ts', start_line: 0 }, 0)).toEqual([
      'findings[0].file must use forward slashes',
      'findings[0].start_line must be a positive integer',
    ]);
  });

  it('asserts with a singular or plural count and maps product findings with defaults', () => {
    expect(() => assertReviewBenchSubmission({ ...validSubmission, agent: '' }, task)).toThrow(
      /\(1 issue\): submission\.agent/,
    );
    expect(() =>
      assertReviewBenchSubmission({ ...validSubmission, agent: '', usage: 'x' }, task),
    ).toThrow(/\(2 issues\):/);

    const built = reviewBenchSubmissionFromFindings({
      task,
      agent: 'code-analyzer',
      findings: [
        { file: 'src/a.ts', line: 4, message: 'one' },
        { file: 'src/b.ts', line: 7, endLine: 9, message: 'two', producer: 'lane:security' },
      ],
      usage: { total_tokens: 120, cost_usd: 0.01 },
    });
    expect(built.findings).toEqual([
      {
        file: 'src/a.ts',
        start_line: 4,
        end_line: 4,
        message: 'one',
        producer: 'code-analyzer',
      },
      {
        file: 'src/b.ts',
        start_line: 7,
        end_line: 9,
        message: 'two',
        producer: 'lane:security',
      },
    ]);
    expect(built.usage).toEqual({ total_tokens: 120, cost_usd: 0.01 });
    expect(
      reviewBenchSubmissionFromFindings({ task, agent: 'x', findings: [] }).usage,
    ).toBeUndefined();
    expect(() =>
      reviewBenchSubmissionFromFindings({
        task,
        agent: 'x',
        findings: [{ file: './a.ts', line: 1, message: 'bad' }],
      }),
    ).toThrow(ReviewBenchProtocolError);
  });
});

describe('ReviewBench protocol: message composition', () => {
  it('keeps a description that already starts with the title and joins distinct parts', () => {
    expect(
      composeReviewBenchMessage(
        'Race condition',
        'Race condition: conns is read without the mutex.',
      ),
    ).toBe('Race condition: conns is read without the mutex.');
    expect(composeReviewBenchMessage('  Title  ', '  Body text  ')).toBe('Title\n\nBody text');
    expect(composeReviewBenchMessage('Title only', '   ')).toBe('Title only');
    expect(composeReviewBenchMessage('', 'Body only')).toBe('Body only');
    expect(composeReviewBenchMessage('', '')).toBe('');
  });
});

describe('ReviewBench protocol: diff sections', () => {
  it('splits a unified diff by file and drops header-only sections', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1..2 100644',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      'diff --git a/empty.txt b/empty.txt',
      'diff --git a/src/b.py b/src/b.py',
      'index 3..4 100644',
      '@@ -1 +1 @@',
      '+print(1)',
    ].join('\n');
    const sections = splitUnifiedDiffByFile(diff);
    expect(sections.map((section) => section.path)).toEqual(['src/a.ts', 'src/b.py']);
    expect(sections[0]?.diffText).toBe(
      ['diff --git a/src/a.ts b/src/a.ts', 'index 1..2 100644', '@@ -1 +1 @@', '-old', '+new'].join(
        '\n',
      ),
    );
    expect(sections[1]?.diffText).not.toContain('old');
    expect(splitUnifiedDiffByFile('not a diff\n+line')).toEqual([]);
    expect(splitUnifiedDiffByFile('')).toEqual([]);
  });

  it('reads diff headers with spaces in paths and refuses malformed headers without backtracking', () => {
    const diff = [
      'diff --git a/src/a b.ts b/src/a b.ts',
      'index 1..2 100644',
      '+const a = 1;',
      'diff --git a/ b/x',
      '+orphan',
      'diff --git a/x b/',
      'diff --git a/x',
      '+orphan',
      `diff --git a/${'a b/'.repeat(2000)}`,
    ].join('\n');
    const sections = splitUnifiedDiffByFile(diff);
    expect(sections).toHaveLength(1);
    expect(sections[0]?.path).toBe('src/a b.ts');
  });
});

describe('ReviewBench protocol: harness limits', () => {
  it('parses an optional positive integer and refuses malformed bounds', () => {
    expect(parseReviewBenchOptionalPositiveInt('REVIEWBENCH_MAX_FILES', undefined)).toBeUndefined();
    expect(parseReviewBenchOptionalPositiveInt('REVIEWBENCH_MAX_FILES', '   ')).toBeUndefined();
    expect(parseReviewBenchOptionalPositiveInt('REVIEWBENCH_MAX_FILES', ' 40 ')).toBe(40);
    for (const bad of ['0', '-1', '3.5', 'abc', '4 files']) {
      expect(
        rejection(() => parseReviewBenchOptionalPositiveInt('REVIEWBENCH_MAX_FILES', bad)),
      ).toContain('REVIEWBENCH_MAX_FILES must be a positive integer');
    }
  });
});
